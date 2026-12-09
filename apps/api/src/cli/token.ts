/**
 * `testate token new|rotate`: Testate Core's one agent token (docs/decisions/2026-12-09-testate-
 * core.md, Q8). It opens the metadata database beside a running server, which WAL mode and the
 * busy timeout allow, and runs none of the boot: Core has to have started once, so the migrations
 * have run and the Inspect project exists.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { loadConfig } from "../lib/config/index.ts";
import type { Config } from "../lib/config/index.ts";
import { openMetadataDb } from "../lib/db/index.ts";
import { AppError } from "../lib/http/index.ts";
import { createAuditModule } from "../modules/audit/audit.wiring.ts";
import { issueCoreToken } from "../modules/auth/auth.core-token.ts";
import type { CoreTokenIssue } from "../modules/auth/auth.core-token.ts";
import { createAuthRepository } from "../modules/auth/auth.repository.ts";
import { createProjectsRepository } from "../modules/projects/projects.repository.ts";
import { envFileFor, withEnvFile } from "./envfile.ts";
import { CliError, say, usage } from "./io.ts";
import type { CliContext } from "./io.ts";

const NOT_STARTED = "start Testate Core once first (testate start), so its database exists";

export function mintCoreToken(config: Config, action: "new" | "rotate"): CoreTokenIssue {
  if (config.TESTATE_MODE !== "core")
    throw new CliError(1, "this install runs the full product; make an agent token under Tokens");
  const path = join(config.TESTATE_DATA_DIR, "metadata.db");
  if (!existsSync(path)) throw new CliError(1, NOT_STARTED);
  const db = openMetadataDb(path);
  try {
    const inspect = createProjectsRepository(db).byKind("inspect");
    if (inspect === null) throw new CliError(1, NOT_STARTED);
    const now = (): Date => new Date();
    const { audit } = createAuditModule(db, now);
    return issueCoreToken({ repo: createAuthRepository(db), audit, now }, inspect.id, action);
  } catch (cause: unknown) {
    if (cause instanceof AppError) throw new CliError(1, cause.message);
    throw cause;
  } finally {
    db.close();
  }
}

export async function token(ctx: CliContext): Promise<void> {
  const { values, positionals } = usage(() =>
    parseArgs({
      args: ctx.args,
      options: { "env-file": { type: "string" } },
      allowPositionals: true,
      strict: true,
    })
  );
  const action = positionals[0];
  if (positionals.length !== 1 || (action !== "new" && action !== "rotate"))
    throw new CliError(2, "usage: testate token new|rotate [--env-file <path>]");
  const config = loadConfig(withEnvFile(ctx.env, envFileFor(values["env-file"], ctx.env)));
  const issued = mintCoreToken(config, action);
  if (issued.revoked !== null) say(`Revoked the previous token (${issued.revoked.prefix}…).`);
  say(issued.token);
  say(
    `Shown once. It expires ${issued.record.expires_at ?? "never"}; testate token rotate makes a new one.`
  );
  say(
    `Connect an agent: claude mcp add --transport http testate-core http://localhost:${config.PORT}/api/v1/mcp --header "Authorization: Bearer <token>"`
  );
}
