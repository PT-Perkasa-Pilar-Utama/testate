import { describe, expect, it } from "bun:test";

import { PG, createAdaptersHarness, createSettled } from "../../../test/adapters.ts";
import { removeAdapter } from "./adapters.removal.ts";

function shopId(h: Awaited<ReturnType<typeof createAdaptersHarness>>): string {
  const project = h.projectsRepo.bySlug("shop");
  if (project === null) throw new Error("the harness has no shop project");
  return project.id;
}

describe("removing an adapter for good", () => {
  it("drops the row, marks its manifests, and records the system as the one who did it", async () => {
    const h = await createAdaptersHarness();
    const adapter = await createSettled(h, PG);
    const marked = await removeAdapter(
      { repo: h.repo, ingest: h.ingest, audit: h.audit },
      {
        adapter: { id: adapter.id, name: adapter.name },
        project: { id: shopId(h), slug: "shop" },
        actor: null,
        details: { reason: "not in testate-core.toml" },
      }
    );
    // The init state holds one manifest for the adapter, and the removal marks it.
    expect(marked).toBe(1);
    expect(h.repo.byId(adapter.id)).toBeNull();
    const rows = (await h.audit.list({ limit: 5, action: "adapter.deleted" })).rows;
    expect(rows.map((row) => [row.actor.label, row.target_id, row.details])).toStrictEqual([
      ["system", adapter.id, { reason: "not in testate-core.toml", manifests_marked: 1 }],
    ]);
  });
});
