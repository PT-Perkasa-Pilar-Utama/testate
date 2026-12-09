/**
 * Makes the Inspect project's adapters match `testate-core.toml` at boot (decision log Q9). The
 * file is the only source, so an adapter it no longer lists goes, and one it lists under the same
 * name keeps its id across boots, which keeps its audit rows and Monitor samples attached. Every
 * write is the system's (`actor: null`). An unchanged file writes nothing, and a target that is
 * down is recorded by the probe as always and never stops boot; only a malformed entry does.
 */
import type { AdapterDraft, Project } from "@testate/shared";

import { AppError } from "../lib/http/index.ts";
import type { RequestMeta } from "../lib/http/auth.ts";
import type { KeyRing } from "../lib/sealed/index.ts";
import { validateConfig } from "../modules/adapters/adapters.config.ts";
import { removeAdapter } from "../modules/adapters/adapters.removal.ts";
import type { AdapterRemovalDeps } from "../modules/adapters/adapters.removal.ts";
import type { AdapterRecord, AdaptersRepository } from "../modules/adapters/adapters.repository.ts";
import { CONFIG_COLUMN, openSecrets } from "../modules/adapters/adapters.secrets.ts";
import type { AdapterPatch, AdaptersService } from "../modules/adapters/adapters.service.ts";
import type { CoreAdapterEntry } from "./core.config.ts";
import { CoreConfigError } from "./core.config.ts";

export type ReconcileDeps = {
  adapters: Pick<AdaptersService, "create" | "update">;
  repo: Pick<AdaptersRepository, "list">;
  ring: KeyRing;
  removal: AdapterRemovalDeps;
};

export type ReconcileResult = {
  created: string[];
  updated: string[];
  removed: string[];
  unchanged: string[];
};

const META: RequestMeta = { ip: null, user_agent: "testate-core", request_id: null };

function draftOf(entry: CoreAdapterEntry): AdapterDraft {
  const draft: AdapterDraft = {
    kind: entry.kind,
    engine: entry.engine,
    name: entry.name,
    config: entry.config,
    secrets: entry.secrets,
  };
  if (entry.excluded_tables !== undefined) draft.excluded_tables = entry.excluded_tables;
  return draft;
}

/** Same engine and kind; a change there is a removal and a create, never an update. */
function sameTarget(record: AdapterRecord, entry: CoreAdapterEntry): boolean {
  return record.engine === entry.engine && record.kind === entry.kind;
}

/** Whether the stored adapter already says what the entry says, secrets included. */
async function unchanged(
  ring: KeyRing,
  record: AdapterRecord,
  entry: CoreAdapterEntry
): Promise<boolean> {
  const validated = validateConfig(entry.engine, entry.kind, entry.config, entry.secrets);
  if (!Bun.deepEquals(validated.config, record.config)) return false;
  if (!Bun.deepEquals(entry.excluded_tables ?? [], record.excluded_tables)) return false;
  const stored = await openSecrets(ring, record.id, CONFIG_COLUMN, record.config_sealed);
  return Bun.deepEquals(stored, entry.secrets);
}

async function applyEntry(
  deps: ReconcileDeps,
  project: Project,
  record: AdapterRecord | undefined,
  entry: CoreAdapterEntry
): Promise<"created" | "updated" | "unchanged"> {
  if (record === undefined) {
    await deps.adapters.create(null, project.slug, draftOf(entry), META);
    return "created";
  }
  if (await unchanged(deps.ring, record, entry)) return "unchanged";
  // ponytail: a patch merges secrets over the stored ones, so a key dropped from the file stays
  // stored and the next boot updates again. Ceiling: an engine whose secret keys change. Upgrade
  // path: a replace-secrets flag on the patch.
  const patch: AdapterPatch = { config: entry.config, secrets: entry.secrets };
  patch.excluded_tables = entry.excluded_tables ?? [];
  await deps.adapters.update(null, project.slug, record.id, patch, META);
  return "updated";
}

/**
 * Core writes every adapter as the system, so one a person added is from the full product on the
 * same data directory. Removing it would delete their work, so boot stops instead, before any
 * removal. ponytail: an adapter a token added has no creator either and is not caught. Ceiling:
 * a full install whose Inspect adapters came from agent tokens. Upgrade path: mark Core's writes.
 */
function assertCoreOwns(gone: AdapterRecord[]): void {
  const theirs = gone.filter((record) => record.created_by !== null).map((record) => record.name);
  if (theirs.length > 0)
    throw new CoreConfigError(
      `Inspect holds adapters a person added in the web app (${theirs.join(", ")}); Testate Core will not remove them: list them in testate-core.toml, or give Core its own data directory`
    );
}

/** An engine's own validation names the field it refused; the file is then malformed. */
async function applyChecked(
  deps: ReconcileDeps,
  project: Project,
  record: AdapterRecord | undefined,
  entry: CoreAdapterEntry,
  index: number
): Promise<"created" | "updated" | "unchanged"> {
  try {
    return await applyEntry(deps, project, record, entry);
  } catch (cause: unknown) {
    if (cause instanceof AppError && cause.code === "VALIDATION_ERROR")
      throw new CoreConfigError(`adapters.${index} (${entry.name}): ${cause.message}`);
    throw cause;
  }
}

export async function reconcileAdapters(
  deps: ReconcileDeps,
  project: Project,
  entries: CoreAdapterEntry[]
): Promise<ReconcileResult> {
  const result: ReconcileResult = { created: [], updated: [], removed: [], unchanged: [] };
  const wanted = new Map(entries.map((entry) => [entry.name, entry]));
  const kept = new Map<string, AdapterRecord>();
  const gone: AdapterRecord[] = [];
  for (const record of deps.repo.list(project.id, {})) {
    const entry = wanted.get(record.name);
    if (entry !== undefined && sameTarget(record, entry)) kept.set(record.name, record);
    else gone.push(record);
  }
  assertCoreOwns(gone);
  for (const record of gone) {
    const entry = wanted.get(record.name);
    await removeAdapter(deps.removal, {
      adapter: { id: record.id, name: record.name },
      project: { id: project.id, slug: project.slug },
      actor: null,
      details: { reason: entry === undefined ? "not in testate-core.toml" : "engine changed" },
    });
    result.removed.push(record.name);
  }
  // In parallel, so several targets that are down cost one probe timeout at boot, not one each.
  const outcomes = await Promise.all(
    entries.map((entry, index) => applyChecked(deps, project, kept.get(entry.name), entry, index))
  );
  for (const [index, outcome] of outcomes.entries())
    result[outcome].push(entries[index]?.name ?? "");
  return result;
}
