/**
 * `testate-core.toml`: the one place Testate Core learns its adapters, Monitor's settings and
 * Netguard's deny list (docs/decisions/2026-12-09-testate-core.md, Q2). The file holds database
 * passwords, so it is read only at mode 600, and no error printed from it carries a value.
 */
import { statSync } from "node:fs";
import { adapterDraftSchema } from "@testate/shared";
import * as v from "valibot";

const count = (min: number) => v.pipe(v.number(), v.integer(), v.minValue(min));

const adapterEntrySchema = v.strictObject({
  name: adapterDraftSchema.entries.name,
  kind: adapterDraftSchema.entries.kind,
  // An ingest adapter needs the push route and its token, and Core mounts neither (deferred).
  engine: v.pipe(
    adapterDraftSchema.entries.engine,
    v.check(
      (engine) => engine !== "ingest",
      "Testate Core has no ingest route; use another log engine"
    )
  ),
  config: adapterDraftSchema.entries.config,
  secrets: v.optional(adapterDraftSchema.entries.secrets, {}),
  excluded_tables: adapterDraftSchema.entries.excluded_tables,
});

export const coreConfigSchema = v.strictObject({
  monitor: v.optional(
    v.strictObject({
      /** Seconds between samples; 0 pauses polling. */
      interval_seconds: v.optional(count(0)),
      /** Days a polled sample is kept. */
      samples_days: v.optional(count(1)),
    }),
    {}
  ),
  /** Replaces Netguard's deny list. The default denies loopback, so a local database needs this. */
  network: v.optional(v.strictObject({ deny: v.optional(v.array(v.string())) }), {}),
  adapters: v.pipe(
    v.optional(v.array(adapterEntrySchema), []),
    v.check(
      (entries) => new Set(entries.map((entry) => entry.name)).size === entries.length,
      "two adapters share a name"
    )
  ),
});

export type CoreConfig = v.InferOutput<typeof coreConfigSchema>;
export type CoreAdapterEntry = CoreConfig["adapters"][number];

/** Thrown for a file Core cannot start from; the message names the field and never its value. */
export class CoreConfigError extends Error {
  override name = "CoreConfigError";
}

function where(issue: v.BaseIssue<unknown>): string {
  const path = issue.path?.map((item) => String(item.key)).join(".") ?? "";
  return path === "" ? "the file" : path;
}

/**
 * Valibot's own messages end with what it received, which here can be a password typed into the
 * wrong field. Only the path and what was expected leave this function.
 */
function describe(issue: v.BaseIssue<unknown>): string {
  if (issue.kind === "schema") return `${where(issue)}: expected ${issue.expected ?? issue.type}`;
  if (issue.type === "check") return `${where(issue)}: ${issue.message}`;
  return `${where(issue)}: fails ${issue.type}${issue.expected === null ? "" : ` (${issue.expected})`}`;
}

export function parseCoreConfig(text: string): CoreConfig {
  let raw: unknown;
  try {
    raw = Bun.TOML.parse(text);
  } catch (cause: unknown) {
    // Bun's TOML errors name keys, never values, so the message is safe to print.
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new CoreConfigError(`testate-core.toml is not valid TOML: ${message}`);
  }
  const parsed = v.safeParse(coreConfigSchema, raw);
  if (parsed.success) return parsed.output;
  throw new CoreConfigError(
    `testate-core.toml is not valid: ${parsed.issues.map(describe).join("; ")}`
  );
}

/**
 * Reads and parses the file. Refuses one that a group or other user may read, because it holds
 * passwords; Windows keeps no such bits, so the check is skipped there.
 */
export async function readCoreConfig(
  path: string,
  platform = process.platform
): Promise<CoreConfig> {
  const file = Bun.file(path);
  if (!(await file.exists())) throw new CoreConfigError(`no Core configuration file at ${path}`);
  if (platform !== "win32" && (statSync(path).mode & 0o077) !== 0)
    throw new CoreConfigError(
      `${path} holds passwords; make it readable by you alone: chmod 600 ${path}`
    );
  return parseCoreConfig(await file.text());
}
