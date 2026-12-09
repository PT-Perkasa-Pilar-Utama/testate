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

function coreEnv(): BootEnv {
  const dir = mkdtempSync(join(tmpdir(), "testate-core-token-"));
  const path = join(dir, "testate-core.toml");
  writeFileSync(path, "");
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

async function listTools(app: App, token: string): Promise<Response> {
  return app.fetch(
    new Request("http://core.test/api/v1/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    })
  );
}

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
});
