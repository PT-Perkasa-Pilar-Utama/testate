import { describe, expect, it } from "bun:test";
import { readingSchema, readingSeriesSchema } from "@testate/shared";
import * as v from "valibot";

import { createHarness } from "./agent.harness.ts";

/**
 * Monitor's two read tools (#105, Q5), run on the Core surface, which is the one that needs them:
 * an agent debugging a server reads the trend before the failure from here.
 */
describe("what an agent may read from Monitor", () => {
  it("answers null before any sample, then the newest sample", async () => {
    const h = await createHarness();
    expect(await h.core.runTool("get_latest_reading", { project: "shop" }, h.ctx)).toBeNull();
    const first = await h.readings.take(h.harness.qa, "shop");
    const second = await h.readings.take(h.harness.qa, "shop");
    const latest = v.parse(
      readingSchema,
      await h.core.runTool("get_latest_reading", { project: "shop" }, h.ctx)
    );
    expect(latest.id).toBe(second.reading.id);
    expect(latest.id).not.toBe(first.reading.id);
  });

  it("answers the series over the window and the step the agent asks for", async () => {
    const h = await createHarness();
    await h.readings.take(h.harness.qa, "shop");
    const to = new Date(h.harness.now().getTime() + 60_000);
    const from = new Date(to.getTime() - 3_600_000);
    const series = v.parse(
      readingSeriesSchema,
      await h.core.runTool(
        "get_reading_series",
        { project: "shop", from: from.toISOString(), to: to.toISOString(), step: 60 },
        h.ctx
      )
    );
    expect(series.step_seconds).toBe(60);
    expect(series.from).toBe(from.toISOString());
    expect(series.to).toBe(to.toISOString());
  });

  it("refuses a window that ends before it starts", async () => {
    const h = await createHarness();
    await expect(
      h.core.runTool(
        "get_reading_series",
        { project: "shop", from: "2026-12-09T10:00:00.000Z", to: "2026-12-09T09:00:00.000Z" },
        h.ctx
      )
    ).rejects.toThrow("from must be before to");
  });

  it("answers not found for a project outside the token's scope", async () => {
    const h = await createHarness();
    await expect(
      h.core.runTool("get_latest_reading", { project: "shop" }, { ...h.ctx, scope: [] })
    ).rejects.toThrow("project not found");
  });
});
