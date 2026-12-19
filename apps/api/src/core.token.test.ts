import { afterEach, describe, expect, it } from "bun:test";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as v from "valibot";

import { mintCoreToken } from "./cli/token.ts";
import { loadConfig } from "./lib/config/index.ts";
import { boot } from "./index.ts";
import type { App } from "./index.ts";

const KEY = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
const opened: App[] = [];

afterEach(async () => {
  for (const app of opened.splice(0)) await app.close();
});

type BootEnv = Parameters<typeof boot>[0];

function coreEnv(file = ""): BootEnv {
  const dir = mkdtempSync(join(tmpdir(), "testate-core-token-"));
  const path = join(dir, "testate-core.toml");
  writeFileSync(path, file);
  chmodSync(path, 0o600);
  return {
    TESTATE_MODE: "core",
    TESTATE_CORE_CONFIG: path,
    TESTATE_DATA_DIR: join(dir, "data"),
    TESTATE_SECRETS_ACTIVE_KEY: KEY,
    TESTATE_ADMIN_PASSWORD: "core-admin-password-1",
    TESTATE_LOG_STDOUT: "false",
    TESTATE_ENV: "test",
  };
}

async function started(env: BootEnv): Promise<App> {
  const app = await boot(env);
  opened.push(app);
  return app;
}

const listed = v.object({
  result: v.object({ tools: v.array(v.object({ name: v.string() })) }),
});

/** One JSON-RPC call an agent sends; `id` and `jsonrpc` are added here. */
type RpcCall = { method: string; params?: { name: string; arguments: { project: string } } };

async function rpc(app: App, token: string, body: RpcCall): Promise<Response> {
  return app.fetch(
    new Request("http://core.test/api/v1/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }),
    })
  );
}

async function listTools(app: App, token: string): Promise<Response> {
  return rpc(app, token, { method: "tools/list" });
}

const called = v.object({
  result: v.object({ content: v.array(v.object({ text: v.string() })) }),
});
const latest = v.nullable(v.object({ source: v.string() }));

/** `get_latest_reading` over /mcp, as an agent calls it. */
async function latestReading(app: App, token: string): Promise<{ source: string } | null> {
  const reply = await rpc(app, token, {
    method: "tools/call",
    params: { name: "get_latest_reading", arguments: { project: "inspect" } },
  });
  const text = v.parse(called, await reply.json()).result.content[0]?.text ?? "null";
  return v.parse(latest, JSON.parse(text));
}

/** Asks until the first sample lands, for ten seconds at most. */
async function firstReading(app: App, token: string): ReturnType<typeof latestReading> {
  let reading = await latestReading(app, token);
  for (let tries = 0; reading === null && tries < 40; tries += 1) {
    await Bun.sleep(250);
    reading = await latestReading(app, token);
  }
  return reading;
}

// A database on a closed local port: the probe and every sample fail fast, and the sample says so.
const SAMPLED = `[monitor]
interval_seconds = 1

[network]
deny = []

[[adapters]]
name = "closed"
kind = "database"
engine = "postgres"
config = { host = "127.0.0.1", port = 1, database = "x", user = "x" }
secrets = { password = "x" }
`;

describe("Testate Core's agent token", () => {
  it("lets an agent list Core's read tools over /mcp with the token it prints", async () => {
    const env = coreEnv();
    const app = await started(env);
    const { token } = mintCoreToken(loadConfig(env), "new");
    const reply = await listTools(app, token);
    expect(reply.status).toBe(200);
    const names = v.parse(listed, await reply.json()).result.tools.map((tool) => tool.name);
    expect(names).toContain("get_reading_series");
    expect(names).not.toContain("take_snapshot");
  });

  it("refuses a second token, and a rotation retires the first", async () => {
    const env = coreEnv();
    const app = await started(env);
    const config = loadConfig(env);
    const first = mintCoreToken(config, "new");
    expect(() => mintCoreToken(config, "new")).toThrow("a Core token already exists");
    const second = mintCoreToken(config, "rotate");
    expect(second.revoked?.id).toBe(first.record.id);
    expect((await listTools(app, first.token)).status).toBe(401);
    expect((await listTools(app, second.token)).status).toBe(200);
  });

  it("asks for a first start before there is a database to write the token into", () => {
    expect(() => mintCoreToken(loadConfig(coreEnv()), "new")).toThrow("start Testate Core once");
  });

  it("samples its adapters on Monitor's interval, and an agent reads the sample", async () => {
    const env = coreEnv(SAMPLED);
    const app = await started(env);
    app.start();
    const { token } = mintCoreToken(loadConfig(env), "new");
    const reading = await firstReading(app, token);
    expect(reading?.source).toBe("poll");
  });
});
