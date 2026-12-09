/**
 * Testate Core's composition root: the read-only agent surface alone
 * (docs/decisions/2026-12-09-testate-core.md). Boot steps 1 to 9 run in `createServices`, the
 * same function the full product runs. Then `testate-core.toml` is synced into the store, and the
 * app mounts health and `/mcp` and nothing else: no SPA, no session or user route, no route of
 * states, checkouts, diffs, imports or jobs, and no job dispatcher.
 *
 * AI AGENTS: wire here only. `core.boundary.test.ts` fails if this file reaches a handler or
 * router of an excluded module.
 */
import { Hono } from "hono";

import { CoreConfigError, readCoreConfig } from "./core/core.config.ts";
import type { CoreConfig } from "./core/core.config.ts";
import { reconcileAdapters } from "./core/core.reconcile.ts";
import type { ReconcileResult } from "./core/core.reconcile.ts";
import { syncCoreSettings } from "./core/core.settings.ts";
import type { Config } from "./lib/config/index.ts";
import { errorResponse, hardeningFor, installHardening, notFound } from "./lib/http/index.ts";
import type { Project } from "@testate/shared";
import { createMcpRouter } from "./modules/agent/agent.router.ts";
import { createOpsHandlers } from "./modules/ops/ops.handler.ts";
import { createOpsRouter } from "./modules/ops/ops.router.ts";
import { coreAgentHandlers } from "./wiring.agent.ts";
import { createServices } from "./wiring.services.ts";
import type { App, Services } from "./wiring.services.ts";
import { opsDeps } from "./wiring.store.ts";
import { createTimers } from "./wiring.timers.ts";
import { VERSION } from "./version.ts";

/** The project Core serves; the first admin from `setup --core` owns it (decision log Q7). */
function inspectOf(s: Services): Project {
  const project = s.projectsRepo.byKind("inspect");
  if (project !== null) return project;
  throw new CoreConfigError(
    "Testate Core needs a first admin to own its project: run testate setup --core, or set TESTATE_ADMIN_PASSWORD"
  );
}

/** The file's settings first, so a database on this host is not refused by the default deny list. */
async function syncFile(
  s: Services,
  file: CoreConfig
): Promise<{ settings: string[]; adapters: ReconcileResult }> {
  const settings = await syncCoreSettings(s.settings, file);
  s.netguard.setDeny((await s.settings.get()).netguard.deny);
  const adapters = await reconcileAdapters(
    {
      adapters: s.adapters,
      repo: s.wiring.adapters,
      ring: s.ring,
      removal: { repo: s.wiring.adapters, ingest: s.wiring.ingest, audit: s.audit },
    },
    inspectOf(s),
    file.adapters
  );
  return { settings, adapters };
}

function coreApp(s: Services, isReady: () => boolean): Hono {
  const { config } = s;
  const ops = createOpsHandlers(
    opsDeps(
      config,
      s.db,
      VERSION,
      s.bootId,
      s.bootedAt,
      s.storeTarget,
      s.wiring.blobs,
      s.ring,
      s.logger,
      {
        jobs: s.jobs,
        adapters: s.wiring.adapters,
      }
    ),
    isReady
  );
  const agent = coreAgentHandlers(
    {
      projects: s.projects,
      adapters: s.adapters,
      data: s.core.data,
      logs: s.logs,
      readings: s.readings,
      projectsRepo: s.projectsRepo,
      adaptersRepo: s.wiring.adapters,
      audit: s.audit,
    },
    { settings: s.settings, trustProxy: config.TESTATE_TRUST_PROXY, now: s.now }
  );
  const app = new Hono();
  app.use("*", s.logger.middleware());
  installHardening(app, hardeningFor(config, s.prefix, s.auth, s.now));
  app.use("*", s.captureAudit);
  app.onError((cause, c) => errorResponse(c, cause, c.get("event"), config.TESTATE_LOG_STACKS));
  app.notFound((c) => errorResponse(c, notFound("route"), c.get("event"), false));
  const v1 = new Hono();
  v1.route("/", createOpsRouter(ops, null));
  v1.route("/", createMcpRouter(agent));
  app.route(s.prefix, v1);
  return app;
}

/** Runs Core's boot. A malformed file stops it before the store is touched; a down target never does. */
export async function bootCore(config: Config, path: string): Promise<App> {
  // Parsed before the services, so a malformed file stops boot ahead of the migrations.
  const file = await readCoreConfig(path);
  const s = await createServices(config);
  const synced = await syncFile(s, file);
  let ready = false;
  const app = coreApp(s, () => ready);

  const bootEvent = s.logger.create("boot");
  bootEvent.add("op", {
    name: "boot",
    mode: "core",
    migrations_applied: s.migration.applied,
    migrations_skipped: s.migration.skipped,
    pre_migration_copy: s.rollbackCopy !== null,
    bootstrap_admin_created: s.bootstrapped,
    inspect_project_created: s.inspectCreated,
    sealed_re_sealed: s.sealed.reSealed,
    sealed_unreadable: s.sealed.unreadable.length,
    core_settings_written: synced.settings.length,
    core_adapters_created: synced.adapters.created.length,
    core_adapters_updated: synced.adapters.updated.length,
    core_adapters_removed: synced.adapters.removed.length,
    core_adapters_unchanged: synced.adapters.unchanged.length,
  });
  bootEvent.emit();
  ready = true;

  const timers = createTimers(s);
  return {
    fetch: app.fetch,
    port: config.PORT,
    // No dispatcher: Core never enqueues a job (Inspect takes no init snapshot), so none would run.
    start: () => timers.start(),
    close: async () => {
      await timers.stop();
      const event = s.logger.create("shutdown");
      event.add("op", { name: "shutdown", mode: "core" });
      event.emit();
      s.logger.sink.close();
      s.db.close();
    },
  };
}
