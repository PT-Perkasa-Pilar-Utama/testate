import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

// What Testate Core leaves out is the surface (decision log, "What the build found"): no handler
// or router of these modules, and not the router that mounts every module.
const EXCLUDED =
  /^modules\/(states|checkouts|diffs|imports|jobs|users|auth)\/[^/]+\.(handler|router)\.ts$/;
const ALL_ROUTES = "modules/index.ts";
const SRC = resolve(import.meta.dir);
const transpiler = new Bun.Transpiler({ loader: "ts" });

/** Every source file the entry reaches at run time; type-only imports are not followed. */
function reached(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [resolve(SRC, entry)];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const item of transpiler.scanImports(readFileSync(file, "utf8")))
      if (item.path.startsWith(".")) queue.push(resolve(dirname(file), item.path));
  }
  return new Set([...seen].map((file) => relative(SRC, file)));
}

function isExcluded(file: string): boolean {
  return EXCLUDED.test(file) || file === ALL_ROUTES;
}

describe("what Testate Core reaches", () => {
  it("reaches no handler or router of an excluded module, and not the full router", () => {
    const files = [...reached("core.ts")];
    expect(files.filter(isExcluded)).toStrictEqual([]);
  });

  it("does reach the two routers it mounts, so the walk sees the graph", () => {
    const files = reached("core.ts");
    expect(
      ["modules/ops/ops.router.ts", "modules/agent/agent.router.ts"].filter((file) =>
        files.has(file)
      )
    ).toStrictEqual(["modules/ops/ops.router.ts", "modules/agent/agent.router.ts"]);
  });
});
