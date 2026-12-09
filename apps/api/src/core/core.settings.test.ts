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

  it("puts a setting the file no longer names back to the product's default", async () => {
    const h = await createAdaptersHarness();
    const settings = createTestSettings(h.db, h.audit, h.now);
    const defaults = await settings.get();
    await syncCoreSettings(settings, parseCoreConfig(FILE));
    await syncCoreSettings(settings, parseCoreConfig(""));
    const after = await settings.get();
    expect([
      after.limits.monitor_interval_seconds,
      after.retention.monitor_days,
      after.netguard.deny,
    ]).toStrictEqual([
      defaults.limits.monitor_interval_seconds,
      defaults.retention.monitor_days,
      defaults.netguard.deny,
    ]);
  });

  it("writes nothing for an empty file on a store that holds the defaults", async () => {
    const h = await createAdaptersHarness();
    const settings = createTestSettings(h.db, h.audit, h.now);
    expect(await syncCoreSettings(settings, parseCoreConfig(""))).toStrictEqual([]);
  });
});
