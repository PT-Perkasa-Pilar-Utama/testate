import { describe, expect, it } from "bun:test";

import { createAdaptersHarness } from "../../test/adapters.ts";
import { createTestSettings } from "../../test/settings.ts";
import { parseCoreConfig } from "./core.config.ts";
import { syncCoreSettings } from "./core.settings.ts";

const FILE = `
[monitor]
interval_seconds = 10
samples_days = 2

[network]
deny = []
`;

describe("the settings testate-core.toml owns", () => {
  it("writes Monitor's interval and retention and the deny list, as the system", async () => {
    const h = await createAdaptersHarness();
    const settings = createTestSettings(h.db, h.audit, h.now);
    const keys = await syncCoreSettings(settings, parseCoreConfig(FILE));
    expect(keys).toStrictEqual([
      "limits.monitor_interval_seconds",
      "retention.monitor_days",
      "netguard.deny",
    ]);
    const after = await settings.get();
    expect([
      after.limits.monitor_interval_seconds,
      after.retention.monitor_days,
      after.netguard.deny,
    ]).toStrictEqual([10, 2, []]);
    const rows = (await h.audit.list({ limit: 5, action: "settings.updated" })).rows;
    expect(rows.map((row) => row.actor.label)).toStrictEqual(["system"]);
  });

  it("writes nothing when the store already says what the file says", async () => {
    const h = await createAdaptersHarness();
    const settings = createTestSettings(h.db, h.audit, h.now);
    await syncCoreSettings(settings, parseCoreConfig(FILE));
    expect(await syncCoreSettings(settings, parseCoreConfig(FILE))).toStrictEqual([]);
  });

  it("leaves a setting the file does not name as it was", async () => {
    const h = await createAdaptersHarness();
    const settings = createTestSettings(h.db, h.audit, h.now);
    const before = await settings.get();
    expect(await syncCoreSettings(settings, parseCoreConfig(""))).toStrictEqual([]);
    expect((await settings.get()).netguard.deny).toStrictEqual(before.netguard.deny);
  });
});
