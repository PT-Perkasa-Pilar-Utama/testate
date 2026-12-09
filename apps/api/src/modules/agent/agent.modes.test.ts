import { describe, expect, it } from "bun:test";
import * as v from "valibot";

import { coreAgentGuide } from "./agent.guide.ts";
import { createHarness } from "./agent.harness.ts";
import type { Harness } from "./agent.harness.ts";
import { createAgentService } from "./agent.service.ts";
import type { AgentRuntime, JsonRpcResponse } from "./agent.service.ts";

// Literal lists on purpose: a tool added to either set fails here until someone adds it on
// purpose, which is the check docs/decisions/2026-12-09-testate-core.md (Q5) asks for.
const FULL_TOOLS = [
  "help",
  "list_projects",
  "list_adapters",
  "list_tables",
  "describe_table",
  "page_rows",
  "get_row",
  "run_readonly_query",
  "extract_fixture",
  "list_states",
  "get_state",
  "diff_summary",
  "list_files",
  "preview_file",
  "read_logs",
  "get_latest_reading",
  "get_reading_series",
  "run_write_query",
  "end_write_session",
  "take_snapshot",
  "checkout_state",
  "get_job",
  "upload_file",
  "delete_file",
];

// Testate Core: the read set and nothing else. A write tool, or any tool nobody chose for Core,
// fails this test until it is added here on purpose.
const CORE_TOOLS = [
  "help",
  "list_projects",
  "list_adapters",
  "list_tables",
  "describe_table",
  "page_rows",
  "get_row",
  "run_readonly_query",
  "read_logs",
  "get_latest_reading",
  "get_reading_series",
];

const service = createAgentService("0.1.0");
const listed = v.object({
  result: v.object({ tools: v.array(v.object({ name: v.string() })) }),
});

describe("agent tool sets", () => {
  it("lists every tool of the full product, in this order", async () => {
    const h = await createHarness();
    expect(await namesOn(h, h.runtime)).toStrictEqual(FULL_TOOLS);
  });

  it("lists only the read set on Testate Core", async () => {
    const h = await createHarness();
    expect(await namesOn(h, h.core)).toStrictEqual(CORE_TOOLS);
  });

  it("answers a dropped tool on Core exactly as it answers a name that does not exist", async () => {
    const h = await createHarness();
    const dropped = await callOn(h, h.core, "take_snapshot");
    const unknown = await callOn(h, h.core, "no_such_tool");
    expect(dropped).toStrictEqual(unknown);
  });

  it("offers Core no states resource and refuses to read one", async () => {
    const h = await createHarness();
    const uris = (await h.core.listResources(h.ctx)).map((resource) => resource.uri);
    expect(uris).toStrictEqual([
      "testate://guide",
      `testate://projects/shop/adapters/${h.adapterId}/schema`,
    ]);
    await expect(h.core.readResource("testate://projects/shop/states", h.ctx)).rejects.toThrow(
      "resource not found"
    );
  });

  it("answers help on Core with Core's guide", async () => {
    const h = await createHarness();
    expect(await h.core.runTool("help", {}, h.ctx)).toBe(coreAgentGuide());
  });
});

async function namesOn(h: Harness, runtime: AgentRuntime): Promise<string[]> {
  const reply = v.parse(
    listed,
    await service.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" }, runtime, h.ctx)
  );
  return reply.result.tools.map((tool) => tool.name);
}

async function callOn(
  h: Harness,
  runtime: AgentRuntime,
  name: string
): Promise<JsonRpcResponse | null> {
  return service.handle(
    { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: {} } },
    runtime,
    h.ctx
  );
}
