/**
 * The step that removes one adapter for good: its state manifests are marked removed, its row goes
 * (every table that references an adapter cascades), its pushed log lines go, and one audit row
 * says so. The `adapter_delete` job runs it after it has restored what needed restoring; Testate
 * Core's boot sync runs it on an adapter its file no longer lists, where nothing needs restoring
 * (docs/decisions/2026-12-09-testate-core.md, Q9).
 */
import type { Actor, JsonObject } from "@testate/shared";

import type { IngestStore } from "../../lib/logs/ingest/store.ts";
import type { AuditService } from "../audit/audit.service.ts";
import type { AdaptersRepository } from "./adapters.repository.ts";

export type AdapterRemovalDeps = {
  repo: Pick<AdaptersRepository, "remove" | "markManifestsRemoved">;
  ingest: Pick<IngestStore, "clear">;
  audit: Pick<AuditService, "record">;
};

export type AdapterRemoval = {
  adapter: { id: string; name: string };
  /** As the audit row names it; a job may carry no project id of its own. */
  project: { id: string | null; slug: string };
  /** `null` is the system: Core's boot sync, which no person or token started. */
  actor: Actor | null;
  details: JsonObject;
};

/** Returns how many state manifests were marked removed. */
export async function removeAdapter(
  deps: AdapterRemovalDeps,
  removal: AdapterRemoval
): Promise<number> {
  const marked = deps.repo.markManifestsRemoved(removal.adapter.id);
  deps.repo.remove(removal.adapter.id);
  await deps.ingest.clear(removal.adapter.id);
  deps.audit.record({
    actor: removal.actor,
    action: "adapter.deleted",
    target_type: "adapter",
    target_id: removal.adapter.id,
    target_label: removal.adapter.name,
    project: removal.project,
    adapter: removal.adapter,
    details: { ...removal.details, manifests_marked: marked },
    outcome: "succeeded",
  });
  return marked;
}
