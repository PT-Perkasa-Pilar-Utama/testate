import { describe, expect, it } from "bun:test";
import type { Project } from "@testate/shared";

import { TEST_META } from "../../test/accounts.ts";
import { PG, createAdaptersHarness } from "../../test/adapters.ts";
import type { AdaptersHarness } from "../../test/adapters.ts";
import { ensureInspectProject } from "../modules/projects/projects.inspect.ts";
import type { CoreAdapterEntry } from "./core.config.ts";
import { reconcileAdapters } from "./core.reconcile.ts";
import type { ReconcileDeps } from "./core.reconcile.ts";

const ORDERS: CoreAdapterEntry = {
  name: "orders",
  kind: "database",
  engine: "postgres",
  config: PG.config,
  secrets: { password: "pg-secret" },
};

async function inspect(): Promise<{ h: AdaptersHarness; project: Project; deps: ReconcileDeps }> {
  const h = await createAdaptersHarness();
  ensureInspectProject(h.projectsRepo, () => h.admin.id, h.now);
  const project = h.projectsRepo.bySlug("inspect");
  if (project === null) throw new Error("the harness made no Inspect project");
  const deps: ReconcileDeps = {
    adapters: h.adapters,
    repo: h.repo,
    ring: h.ring,
    removal: { repo: h.repo, ingest: h.ingest, audit: h.audit },
  };
  return { h, project, deps };
}

async function auditCount(h: AdaptersHarness): Promise<number> {
  return (await h.audit.list({ limit: 200 })).rows.length;
}

describe("Core's boot sync of testate-core.toml", () => {
  it("creates each adapter in Inspect, read-only, as the system", async () => {
    const { h, project, deps } = await inspect();
    const result = await reconcileAdapters(deps, project, [ORDERS]);
    expect(result.created).toStrictEqual(["orders"]);
    const [record] = h.repo.list(project.id, {});
    expect([record?.name, record?.mode, record?.created_by]).toStrictEqual([
      "orders",
      "read_only",
      null,
    ]);
    const rows = (await h.audit.list({ limit: 5, action: "adapter.created" })).rows;
    expect(rows.map((row) => row.actor.label)).toStrictEqual(["system"]);
  });

  it("writes nothing on a second boot with the same file", async () => {
    const { h, project, deps } = await inspect();
    await reconcileAdapters(deps, project, [ORDERS]);
    const ids = h.repo.list(project.id, {}).map((record) => record.id);
    const before = await auditCount(h);
    const again = await reconcileAdapters(deps, project, [ORDERS]);
    expect(again).toStrictEqual({ created: [], updated: [], removed: [], unchanged: ["orders"] });
    expect(h.repo.list(project.id, {}).map((record) => record.id)).toStrictEqual(ids);
    expect(await auditCount(h)).toBe(before);
  });

  it("updates an adapter in place when its password changes", async () => {
    const { h, project, deps } = await inspect();
    await reconcileAdapters(deps, project, [ORDERS]);
    const ids = h.repo.list(project.id, {}).map((record) => record.id);
    const result = await reconcileAdapters(deps, project, [
      { ...ORDERS, secrets: { password: "rotated" } },
    ]);
    expect(result.updated).toStrictEqual(["orders"]);
    expect(h.repo.list(project.id, {}).map((record) => record.id)).toStrictEqual(ids);
  });

  it("removes an adapter the file no longer lists", async () => {
    const { h, project, deps } = await inspect();
    await reconcileAdapters(deps, project, [ORDERS]);
    const result = await reconcileAdapters(deps, project, []);
    expect(result.removed).toStrictEqual(["orders"]);
    expect(h.repo.list(project.id, {})).toStrictEqual([]);
  });

  it("replaces an adapter whose engine changed under the same name", async () => {
    const { h, project, deps } = await inspect();
    await reconcileAdapters(deps, project, [ORDERS]);
    const [before] = h.repo.list(project.id, {}).map((record) => record.id);
    const result = await reconcileAdapters(deps, project, [{ ...ORDERS, engine: "mysql" }]);
    expect([result.removed, result.created]).toStrictEqual([["orders"], ["orders"]]);
    const [after] = h.repo.list(project.id, {});
    expect([after?.engine, after?.id === before]).toStrictEqual(["mysql", false]);
  });

  it("names the entry an engine refuses", async () => {
    const { project, deps } = await inspect();
    const broken = { ...ORDERS, config: { port: 5432 } };
    await expect(reconcileAdapters(deps, project, [broken])).rejects.toThrow("adapters.0 (orders)");
  });

  it("keeps an adapter whose target is down, and records why, instead of stopping boot", async () => {
    const { h, project, deps } = await inspect();
    h.blocked.add("pg.sit.internal");
    // A second host, so this one reaches the probe and answers below the version floor.
    const old = {
      ...ORDERS,
      name: "old",
      config: { ...PG.config, host: "pg-old.sit.internal", database: "ancient" },
    };
    const result = await reconcileAdapters(deps, project, [ORDERS, old]);
    expect(result.created.toSorted()).toStrictEqual(["old", "orders"]);
    const statuses = h.repo
      .list(project.id, {})
      .map((record) => [record.name, record.status])
      .toSorted();
    expect(statuses).toStrictEqual([
      ["old", "error"],
      ["orders", "disabled"],
    ]);
  });

  it("keeps the stored config of a target that went down, and records why", async () => {
    const { h, project, deps } = await inspect();
    await reconcileAdapters(deps, project, [ORDERS]);
    h.blocked.add("pg.sit.internal");
    await reconcileAdapters(deps, project, [{ ...ORDERS, config: { ...PG.config, port: 6543 } }]);
    const [record] = h.repo.list(project.id, {});
    expect([record?.status, record?.config["port"]]).toStrictEqual(["disabled", 5432]);
  });

  it("stops, and removes nothing, when Inspect holds an adapter a person added", async () => {
    const { h, project, deps } = await inspect();
    await reconcileAdapters(deps, project, [ORDERS]);
    await h.adapters.create(
      h.qa,
      "inspect",
      { ...PG, name: "theirs", mode: "read_only" },
      TEST_META
    );
    await expect(reconcileAdapters(deps, project, [])).rejects.toThrow(
      "adapters a person added in the web app (theirs)"
    );
    const names = h.repo
      .list(project.id, {})
      .map((record) => record.name)
      .toSorted();
    expect(names).toStrictEqual(["orders", "theirs"]);
  });
});
