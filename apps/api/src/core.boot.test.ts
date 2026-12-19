import { afterEach, describe, expect, it } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { boot } from "./index.ts";
import type { App } from "./index.ts";

const KEY = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
const opened: App[] = [];

afterEach(async () => {
  for (const app of opened.splice(0)) await app.close();
});

/** A data directory and a Core file at mode 600, and the environment `setup --core` would write. */
type BootEnv = Parameters<typeof boot>[0];

function coreEnv(file: string): BootEnv {
  const dir = mkdtempSync(join(tmpdir(), "testate-core-boot-"));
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

async function status(app: App, method: string, path: string): Promise<number> {
  return (await app.fetch(new Request(`http://core.test${path}`, { method }))).status;
}

/** Routes of the full product, which Core does not mount. */
const ABSENT: readonly [method: string, path: string][] = [
  ["GET", "/"],
  ["POST", "/api/v1/auth/login"],
  ["GET", "/api/v1/projects"],
  ["GET", "/api/v1/users"],
  ["GET", "/api/v1/jobs"],
  ["GET", "/api/v1/openapi.json"],
  ["GET", "/api/v1/docs"],
  ["GET", "/api/v1/agent/guide"],
];

describe("Testate Core's boot", () => {
  it("serves health and /mcp and nothing else", async () => {
    const app = await started(coreEnv("[network]\ndeny = []\n"));
    expect(await status(app, "GET", "/api/v1/health/live")).toBe(204);
    // The endpoint is there and asks for an agent token.
    expect(await status(app, "POST", "/api/v1/mcp")).toBe(401);
    for (const [method, path] of ABSENT)
      expect([path, await status(app, method, path)]).toStrictEqual([path, 404]);
  });

  it("refuses core mode without the file's path", async () => {
    const env = coreEnv("");
    const { TESTATE_CORE_CONFIG: _path, ...rest } = env;
    await expect(boot(rest)).rejects.toThrow("TESTATE_CORE_CONFIG");
  });

  it("stops on a malformed file before it touches the data directory", async () => {
    const env = coreEnv("[monitor]\ninterval = 30\n");
    const { TESTATE_DATA_DIR: dataDir = "" } = env;
    await expect(boot(env)).rejects.toThrow("monitor.interval");
    expect(existsSync(join(dataDir, "metadata.db"))).toBe(false);
  });

  it("refuses to start with no first admin to own its project (decision log Q7)", async () => {
    const { TESTATE_ADMIN_PASSWORD: _password, ...env } = coreEnv("");
    await expect(boot(env)).rejects.toThrow("TESTATE_ADMIN_PASSWORD: required");
  });
});
