/**
 * Testate API composition root.
 *
 * AI AGENTS: boot order is fixed by docs/technical-specs/22-base-path-and-boot.md.
 * Wire modules here; put no business logic in this file.
 */
import "./lib/http/context.ts";

import { Hono } from "hono";

import { scopeDeps } from "./wiring.ts";
import { opsDeps, resetHandler } from "./wiring.store.ts";
import { createLogsHandlers } from "./modules/logs/logs.handler.ts";
import { createIngestHandlers } from "./modules/ingest/ingest.handler.ts";
import { createReadingsHandlers } from "./modules/readings/readings.handler.ts";
import { createTimers } from "./wiring.timers.ts";
import { createServices } from "./wiring.services.ts";
import { loadConfig } from "./lib/config/index.ts";
import { requireReader } from "./lib/http/auth.ts";
import { errorResponse, hardeningFor, installHardening, notFound } from "./lib/http/index.ts";
import { mountApiReference, mountOpenApi } from "./lib/openapi.ts";
import { createAdaptersHandlers } from "./modules/adapters/adapters.handler.ts";
import { agentHandlers } from "./wiring.agent.ts";
import { createAuditHandlers } from "./modules/audit/audit.handler.ts";
import { createAuthHandlers } from "./modules/auth/auth.handler.ts";
import { createCheckoutsHandlers } from "./modules/checkouts/checkouts.handler.ts";
import { createDataHandlers } from "./modules/data/data.handler.ts";
import { createDiffsHandlers } from "./modules/diffs/diffs.handler.ts";
import { createImportsHandlers } from "./modules/imports/imports.handler.ts";
import { createV1 } from "./modules/index.ts";
import { createJobsHandlers } from "./modules/jobs/jobs.handler.ts";
import { mountSpa } from "./modules/ops/ops.basepath.ts";
import { createOpsHandlers } from "./modules/ops/ops.handler.ts";
import { createProjectsHandlers } from "./modules/projects/projects.handler.ts";
import { createSettingsHandlers } from "./modules/settings/settings.handler.ts";
import { createStatesHandlers } from "./modules/states/states.handler.ts";
import { createStorageHandlers } from "./modules/storage/storage.handler.ts";
import { createToolsHandlers } from "./modules/tools/tools.handler.ts";
import { createToolsService } from "./modules/tools/tools.service.ts";
import { createUsersHandlers } from "./modules/users/users.handler.ts";
import { VERSION } from "./version.ts";
import { run } from "./cli/index.ts";

export type App = {
  fetch: Hono["fetch"];
  port: number;
  /** Step 10 of 22 §22.2: dispatcher and retention timer start once the listener is up. */
  start: () => void;
  /** 22 §22.4: drain running jobs (30 s), then close the sink and the database. */
  close: () => Promise<void>;
};

/** Runs the boot sequence and returns the Hono app. Throws a named error on any refusal. */
export async function boot(env: Readonly<Record<string, string | undefined>>): Promise<App> {
  const config = loadConfig(env);
  const services = await createServices(config);
  const {
    bootId,
    bootedAt,
    ring,
    logger,
    rollbackCopy,
    db,
    migrationsDir,
    migration,
    sealed,
    prefix,
    web,
    now,
    audit,
    captureAudit,
    usersRepo,
    projectsRepo,
    auth,
    users,
    bootstrapped,
    bootstrap,
    adminReset,
    inspectCreated,
    netguard,
    wiring,
    settings,
    jobs,
    dispatcher,
    storeTarget,
    recovery,
    core,
    storage,
    logs,
    readings,
    sources,
    ingest,
    adapters,
    projects,
  } = services;
  let ready = false;
  const live = { jobs, adapters: wiring.adapters };
  const resyncPolicy = async (): Promise<void> =>
    netguard.setDeny((await settings.get()).netguard.deny);
  const seedServices = { users, projects, adapters, states: core.states, jobs, usersRepo };

  const handlers = {
    ops: createOpsHandlers(
      opsDeps(config, db, VERSION, bootId, bootedAt, storeTarget, wiring.blobs, ring, logger, live),
      () => ready
    ),
    resetState: resetHandler(
      config,
      db,
      migrationsDir,
      bootstrap,
      jobs,
      resyncPolicy,
      seedServices,
      dispatcher,
      audit
    ),
    auth: createAuthHandlers(auth, {
      env: config.TESTATE_ENV,
      basePath: config.TESTATE_BASE_PATH,
      secureCookies: config.TESTATE_TRUST_PROXY,
      trustProxy: config.TESTATE_TRUST_PROXY,
      now,
      settings,
    }),
    users: createUsersHandlers(users, config.TESTATE_TRUST_PROXY),
    projects: createProjectsHandlers(projects, prefix, config.TESTATE_TRUST_PROXY, jobs),
    ...scopeDeps(projectsRepo, wiring.adapters),
    adapters: createAdaptersHandlers(adapters, prefix, config.TESTATE_TRUST_PROXY, jobs),
    data: createDataHandlers(core.data, config.TESTATE_TRUST_PROXY),
    imports: createImportsHandlers(core.imports, prefix, config.TESTATE_TRUST_PROXY),
    states: createStatesHandlers(core.states, prefix, config.TESTATE_TRUST_PROXY, jobs),
    checkouts: createCheckoutsHandlers(core.checkouts, prefix, config.TESTATE_TRUST_PROXY, jobs),
    diffs: createDiffsHandlers(core.diffs, prefix, config.TESTATE_TRUST_PROXY, jobs),
    storage: createStorageHandlers(
      storage,
      config.TESTATE_TRUST_PROXY,
      config.TESTATE_MAX_UPLOAD_MB * 1024 * 1024
    ),
    logs: createLogsHandlers(logs),
    ingest: createIngestHandlers(ingest, config.TESTATE_TRUST_PROXY, now),
    readings: createReadingsHandlers(readings),
    jobs: createJobsHandlers(jobs),
    audit: createAuditHandlers(audit),
    settings: createSettingsHandlers(settings, prefix, config.TESTATE_TRUST_PROXY),
    tools: createToolsHandlers(createToolsService()),
    agent: agentHandlers(
      {
        projects,
        projectsRepo,
        adapters,
        adaptersRepo: wiring.adapters,
        storage,
        logs,
        readings,
        jobs,
        audit,
        ...core,
      },
      { settings, trustProxy: config.TESTATE_TRUST_PROXY, now }
    ),
  };

  const app = new Hono();
  app.use("*", logger.middleware());
  installHardening(app, hardeningFor(config, prefix, auth, now));
  // Below the hardening so the body limits and the rate limits have said no before a body is read.
  app.use("*", captureAudit);
  app.onError((cause, c) => errorResponse(c, cause, c.get("event"), config.TESTATE_LOG_STACKS));
  app.notFound((c) => errorResponse(c, notFound("route"), c.get("event"), false));

  const v1 = createV1(handlers);
  // The reference and the document it renders both ask for a session. Health does not: a liveness
  // probe has no credential and blocking it would break every deployment that has one.
  const reader = requireReader(config.TESTATE_BASE_PATH);
  v1.use("/openapi.json", reader);
  v1.use("/docs", reader);
  mountOpenApi(v1, VERSION);
  mountApiReference(v1, `${prefix}/openapi.json`);
  app.route(prefix, v1);
  if (web !== null) mountSpa(app, config.TESTATE_BASE_PATH, prefix, web.dir);

  const bootEvent = logger.create("boot");
  bootEvent.add("op", {
    name: "boot",
    migrations_applied: migration.applied,
    migrations_skipped: migration.skipped,
    pre_migration_copy: rollbackCopy !== null,
    reset_state_mounted: config.TESTATE_ENV !== "production",
    bootstrap_admin_created: bootstrapped,
    admin_password_reset: adminReset,
    inspect_project_created: inspectCreated,
    jobs_interrupted: recovery.interrupted,
    jobs_head_unknown: recovery.head_unknown,
    sealed_re_sealed: sealed.reSealed,
    sealed_unreadable: sealed.unreadable.length,
    sealed_banner: sealed.banner,
    web_files: web?.files ?? 0,
    web_rewritten: web?.rewritten ?? 0,
  });
  bootEvent.emit();
  ready = true;

  const timers = createTimers({ logger, jobs, settings, core, ingest, readings, sources, now });
  return {
    fetch: app.fetch,
    port: config.PORT,
    start: () => {
      dispatcher.start();
      timers.start();
    },
    close: async () => {
      await timers.stop();
      const survivors = await dispatcher.drain(30_000);
      const event = logger.create("shutdown");
      event.add("op", { name: "shutdown", jobs_interrupted: survivors.length });
      event.emit();
      logger.sink.close();
      db.close();
    },
  };
}

if (import.meta.main) await run(Bun.argv.slice(2), { env: Bun.env, version: VERSION, boot });
