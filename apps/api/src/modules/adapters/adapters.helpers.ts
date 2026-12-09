import { inContainer } from "./adapters.hosts.ts";
import type {
  Actor,
  Adapter,
  AdapterDraft,
  EngineWarning,
  JsonObject,
  ProbeOutcome,
} from "@testate/shared";

import type { RequestMeta } from "../../lib/http/auth.ts";
import { AppError } from "../../lib/http/index.ts";
import type { Check, Verdict } from "../../lib/netguard/index.ts";
import type { Target } from "./adapters.config.ts";
import type {
  AdapterRecord,
  AdaptersRepository,
  NewAdapter,
  ProbeColumns,
  TargetShare,
} from "./adapters.repository.ts";
import type { Secrets } from "./adapters.secrets.ts";
import type { Sealed } from "../../lib/sealed/index.ts";
import type { AuditService } from "../audit/audit.service.ts";

/** The API shape: the sealed envelopes and the target hash never leave the module. */
export function toPublic(record: AdapterRecord): Adapter {
  const {
    config_sealed: _sealed,
    readonly_config_sealed: _readonly,
    target_hash: _hash,
    ...adapter
  } = record;
  return adapter;
}

export function purposeOf(kind: Adapter["kind"]): Check["purpose"] {
  return kind === "database" ? "database" : "files";
}

const HOST_GATEWAY = "--add-host=host.docker.internal:host-gateway";
const BY_NAME =
  "A database in another container is reached by its container name once both share a network (docker network connect)";
const BY_HOST = `one on the machine itself by host.docker.internal, which Docker on Linux defines only when Testate starts with ${HOST_GATEWAY}`;
const IPV6_ONLY =
  "If the name resolves on your machine, it points only to an IPv6 address, which Docker's resolver drops when the host has no IPv6; use the provider's IPv4 endpoint (on Supabase, the Session pooler on port 5432)";

/**
 * A name that does not resolve is nearly always Docker in the way, and the way out depends on
 * which side of it Testate runs: a container reaches a database by container name or through the
 * host alias; a native install reaches a container at this machine's address and the port it
 * publishes. A dotted name inside a container is more often a cloud host whose only address is
 * IPv6, and that lead comes first.
 */
export function unresolvable(host: string, contained: boolean): string {
  if (!contained) {
    return `${host} does not resolve. Testate runs outside Docker here, so a database in a container is reached at this machine's address and the port the container publishes, not by the container's name.`;
  }
  if (host.toLowerCase() === "host.docker.internal") {
    return `${host} does not resolve: Docker on Linux defines it only when Testate starts with ${HOST_GATEWAY}. ${BY_NAME}.`;
  }
  if (host.includes(".")) {
    return `${host} does not resolve from inside the container. ${IPV6_ONLY}. ${BY_NAME}; ${BY_HOST}.`;
  }
  return `${host} does not resolve. ${BY_NAME}; ${BY_HOST}.`;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1"]);

/** Inside a container, loopback is the one address a person means as "this machine" and is not. */
function blocked(verdict: { reason: string }, target: Target, contained: boolean): string {
  const where = `${target.host}:${target.port} is blocked (${verdict.reason})`;
  if (!LOOPBACK.has(target.host.toLowerCase())) return where;
  if (!contained) {
    return `${where}: the deny list refuses loopback. Use this machine's own address, or an admin removes 127.0.0.0/8 from the deny list in Settings.`;
  }
  return `${where}: inside the container it is Testate itself. ${BY_NAME}; ${BY_HOST}.`;
}

/** A denied target answers HOST_BLOCKED; an unresolvable one ADAPTER_UNREACHABLE (05 §5.2). */
export function refusal(
  verdict: Exclude<Verdict, { allowed: true }>,
  target: Target,
  contained: boolean = inContainer()
): AppError {
  if (verdict.reason === "unresolvable") {
    return new AppError("ADAPTER_UNREACHABLE", unresolvable(target.host, contained), {
      reason: "dns",
      host: target.host,
    });
  }
  return new AppError("HOST_BLOCKED", blocked(verdict, target, contained), {
    reason: verdict.reason,
    matched: verdict.matched,
  });
}

/** What a probe outcome stores on the row; file probes carry no engine facts. */
export function probeColumns(outcome: ProbeOutcome, at: string): ProbeColumns {
  if ("reachable" in outcome) {
    return {
      status: "ok",
      status_message: null,
      engine_version: null,
      dialect: null,
      capabilities: null,
      strategy: null,
      read_only_enforcement: null,
      last_probe_at: at,
    };
  }
  return {
    status: "ok",
    status_message: null,
    engine_version: outcome.version,
    dialect: outcome.dialect,
    capabilities: outcome.capabilities,
    strategy: outcome.strategy,
    read_only_enforcement: outcome.read_only_enforcement,
    last_probe_at: at,
  };
}

export function readonlySecretsOf(draft: AdapterDraft): Secrets | null {
  if (draft.kind !== "database") return null;
  return draft.readonly_secrets ?? null;
}

/** Names the adapters that already track this target, in the order an operator reads them. */
export function sharedTargetWarning(shared: TargetShare[]): EngineWarning {
  const names = shared.map((item) => `${item.project_slug}/${item.name}`).join(", ");
  return {
    code: "target_shared",
    message: `${names} already tracks this database. A reset through either one rewinds the other's work.`,
  };
}

export type AdapterRecorder = (
  actor: Actor | null,
  action: string,
  adapter: AdapterRecord,
  slug: string,
  meta: RequestMeta,
  details?: JsonObject
) => void;

/** One audit row about an adapter, with its project and its name (15 §15.2). */
export function adapterRecorder(audit: Pick<AuditService, "record">): AdapterRecorder {
  return (actor, action, adapter, slug, meta, details = {}) =>
    audit.record({
      actor,
      action,
      target_type: "adapter",
      target_id: adapter.id,
      target_label: adapter.name,
      project: { id: adapter.project_id, slug },
      adapter: { id: adapter.id, name: adapter.name },
      details,
      outcome: "succeeded",
      meta,
    });
}

/**
 * A failed probe on an adapter: a blocked host disables it, anything else marks it in error with
 * the reason. A retest and the system's writes record a target fault this way.
 */
export function failProbe(
  repo: Pick<AdaptersRepository, "setStatus">,
  id: string,
  cause: AppError,
  at: string
): void {
  if (cause.code === "HOST_BLOCKED") repo.setStatus(id, "disabled", "policy", at);
  else repo.setStatus(id, "error", cause.message, at);
}

/**
 * The system's write (Testate Core's boot sync, \`actor: null\`) goes on past a target fault and
 * returns it to be recorded, because Core runs when a target is down (decision log Q9). A person's
 * write is refused as before. A validation error is the file's own fault and still throws.
 */
export async function unlessTargetFault<T>(
  actor: Actor | null,
  run: () => Promise<T>
): Promise<T | AppError> {
  if (actor !== null) return run();
  try {
    return await run();
  } catch (cause: unknown) {
    if (cause instanceof AppError && cause.code !== "VALIDATION_ERROR") return cause;
    throw cause;
  }
}

/** What a create decided before the row exists: its id, mode, checked config and sealed secrets. */
export type NewAdapterParts = {
  id: string;
  projectId: string;
  mode: AdapterRecord["mode"];
  validated: { config: AdapterRecord["config"]; targetHash: string };
  sealed: Sealed;
  readonlySealed: Sealed | null;
  /** A token is not a user, so a token-made adapter has no creator and is an admin's. */
  createdBy: string | null;
  at: string;
};

/** The row a create inserts, with the defaults the draft may leave out. */
export function newAdapterRow(draft: AdapterDraft, parts: NewAdapterParts): NewAdapter {
  return {
    id: parts.id,
    project_id: parts.projectId,
    kind: draft.kind,
    engine: draft.engine,
    name: draft.name,
    mode: parts.mode,
    config_public: parts.validated.config,
    config_sealed: parts.sealed,
    readonly_config_sealed: parts.readonlySealed,
    excluded_tables: draft.excluded_tables ?? [],
    restore_mode: draft.restore_mode ?? "atomic",
    lock_timeout_ms: draft.lock_timeout_ms ?? 60000,
    target_hash: parts.validated.targetHash,
    has_secrets: Object.keys(draft.secrets).length > 0,
    created_by: parts.createdBy,
    created_at: parts.at,
  };
}
