import { describe, expect, it } from "bun:test";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseCoreConfig, readCoreConfig } from "./core.config.ts";

const FULL = `
[monitor]
interval_seconds = 15
samples_days = 3

[network]
deny = []

[[adapters]]
name = "orders"
kind = "database"
engine = "postgres"
config = { host = "127.0.0.1", port = 5432, database = "orders", user = "reader" }
secrets = { password = "hunter2-secret" }

[[adapters]]
name = "app-logs"
kind = "logs"
engine = "journald"
config = { unit = "orders.service" }
`;

function fileWith(text: string, mode: number): string {
  const path = join(mkdtempSync(join(tmpdir(), "testate-core-")), "testate-core.toml");
  writeFileSync(path, text);
  chmodSync(path, mode);
  return path;
}

describe("testate-core.toml", () => {
  it("reads adapters, Monitor's settings and the deny list", () => {
    const config = parseCoreConfig(FULL);
    expect(config.monitor).toStrictEqual({ interval_seconds: 15, samples_days: 3 });
    expect(config.network.deny).toStrictEqual([]);
    expect(config.adapters.map((entry) => entry.name)).toStrictEqual(["orders", "app-logs"]);
    expect(config.adapters[0]?.secrets).toStrictEqual({ password: "hunter2-secret" });
    expect(config.adapters[1]?.secrets).toStrictEqual({});
  });

  it("starts with no adapters and the defaults when the file is empty", () => {
    expect(parseCoreConfig("")).toStrictEqual({ monitor: {}, network: {}, adapters: [] });
  });

  it("refuses a key it does not know, by name", () => {
    expect(() => parseCoreConfig("[monitor]\ninterval = 30\n")).toThrow("monitor.interval");
  });

  it("names the field of a secret with the wrong type and never prints the value", () => {
    const text = FULL.replace('{ password = "hunter2-secret" }', "{ password = 424242 }");
    const thrown = (() => {
      try {
        parseCoreConfig(text);
        return "";
      } catch (cause: unknown) {
        return String(cause);
      }
    })();
    expect(thrown).toContain("adapters.0.secrets.password");
    expect(thrown).not.toContain("424242");
  });

  it("refuses two adapters with one name", () => {
    const twice = `${FULL}\n[[adapters]]\nname = "orders"\nkind = "logs"\nengine = "journald"\nconfig = {}\n`;
    expect(() => parseCoreConfig(twice)).toThrow("two adapters share a name");
  });

  it("refuses text that is not TOML without echoing the line", () => {
    expect(() => parseCoreConfig('[adapters\npassword = "hunter2-secret"')).toThrow(
      "testate-core.toml is not valid TOML"
    );
    expect(() => parseCoreConfig('[adapters\npassword = "hunter2-secret"')).not.toThrow(
      "hunter2-secret"
    );
  });

  it("reads a file only its owner can read, and refuses one others can", async () => {
    expect((await readCoreConfig(fileWith(FULL, 0o600), "linux")).adapters).toHaveLength(2);
    await expect(readCoreConfig(fileWith(FULL, 0o644), "linux")).rejects.toThrow("chmod 600");
    await expect(readCoreConfig("/nonexistent/testate-core.toml", "linux")).rejects.toThrow(
      "no Core configuration file"
    );
  });

  it("refuses an ingest adapter, which needs a route Core does not mount", () => {
    const text = `[[adapters]]\nname = "pushed"\nkind = "logs"\nengine = "ingest"\nconfig = {}\n`;
    expect(() => parseCoreConfig(text)).toThrow(
      "adapters.0.engine: Testate Core has no ingest route"
    );
  });
});
