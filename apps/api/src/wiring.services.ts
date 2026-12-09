/**
 * The store and the services both surfaces stand on: the full product (`index.ts`) and Testate
 * Core (`core.ts`). Boot steps 1 to 9 of docs/technical-specs/22-base-path-and-boot.md run here in
 * their fixed order; each surface then mounts its own handlers. Wiring only.
 *
 * Core constructs every service here, the jobs runtime included, because the services it uses
 * take them as dependencies; what it leaves out is the surface (decision log "What the build found").
 */
import { join } from "node:path";
import type { Hono } from "hono";

import {
  bootstrapAdmin,
  createJobsRuntime,
  createNetguard,
  preMigrationCopy,
  ensureDirs,
  migrateOrRefuse,
  resetAdminPassword,
  sweepSealed,
} from "./boot.ts";
import { createEngineWiring, createStateServices, settingsDeps } from "./wiring.ts";
import type { EngineWiring, StateServices } from "./wiring.ts";
import {
  bootStore,
  lazyJobs,
  logsService,
  ingestService,
  readingsService,
  adaptersService,
  storageDeps,
} from "./wiring.store.ts";
import { apiPrefix, logDir } from "./lib/config/index.ts";
import type { Config } from "./lib/config/index.ts";
import { openMetadataDb } from "./lib/db/index.ts";
import type { MetadataDb } from "./lib/db/index.ts";
import { createLogger } from "./lib/logger/index.ts";
import type { Logger } from "./lib/logger/index.ts";
import { createPasswordHasher } from "./lib/password/index.ts";
import { loadKeyRing } from "./lib/sealed/index.ts";
import type { KeyRing } from "./lib/sealed/keyring.ts";
import type { AdaptersService } from "./modules/adapters/adapters.service.ts";
import { createAuditModule } from "./modules/audit/audit.wiring.ts";
import { createAuthRepository } from "./modules/auth/auth.repository.ts";
import { createAuthService } from "./modules/auth/auth.service.ts";
import type { AuthService } from "./modules/auth/auth.service.ts";
import type { IngestService } from "./modules/ingest/ingest.service.ts";
import type { JobsService } from "./modules/jobs/jobs.service.ts";
import type { LogsService } from "./modules/logs/logs.service.ts";
import { prepareWeb } from "./modules/ops/ops.basepath.ts";
import { unpackEmbedded } from "./modules/ops/ops.embedded.ts";
import { ensureInspectProject } from "./modules/projects/projects.inspect.ts";
import { createProjectsRepository } from "./modules/projects/projects.repository.ts";
import type { ProjectsRepository } from "./modules/projects/projects.repository.ts";
import { createProjectsService } from "./modules/projects/projects.service.ts";
import type { ProjectsService } from "./modules/projects/projects.service.ts";
import type { ReadingSources } from "./modules/readings/readings.sources.ts";
import type { ReadingsService } from "./modules/readings/readings.service.ts";
import { createSettingsService } from "./modules/settings/settings.service.ts";
import type { SettingsService } from "./modules/settings/settings.service.ts";
import { createStorageService } from "./modules/storage/storage.service.ts";
import type { StorageService } from "./modules/storage/storage.service.ts";
import { createUsersRepository } from "./modules/users/users.repository.ts";
import type { UsersRepository } from "./modules/users/users.repository.ts";
import { createUsersService } from "./modules/users/users.service.ts";
import type { UsersService } from "./modules/users/users.service.ts";
import { EMBEDDED } from "./embedded.ts";
import { VERSION } from "./version.ts";

/** What `start` runs: either surface, the full product or Testate Core. */
export type App = {
  fetch: Hono["fetch"];
  port: number;
  /** Step 10 of 22 §22.2: dispatcher and retention timer start once the listener is up. */
  start: () => void;
  /** 22 §22.4: drain running jobs (30 s), then close the sink and the database. */
  close: () => Promise<void>;
};

type AuditModule = ReturnType<typeof createAuditModule>;
type JobsRuntime = ReturnType<typeof createJobsRuntime>;
type Bootstrap = Awaited<ReturnType<typeof bootstrapAdmin>>;

/** Everything boot steps 1 to 9 produce, for a surface to mount. */
export type Services = {
  config: Config;
  bootId: string;
  bootedAt: number;
  ring: KeyRing;
  logger: Logger;
  rollbackCopy: ReturnType<typeof preMigrationCopy>;
  db: MetadataDb;
  migrationsDir: string;
  migration: ReturnType<typeof migrateOrRefuse>;
  sealed: Awaited<ReturnType<typeof sweepSealed>>;
  prefix: string;
  web: ReturnType<typeof prepareWeb>;
  now: () => Date;
  audit: AuditModule["audit"];
  captureAudit: AuditModule["captureAudit"];
  usersRepo: UsersRepository;
  projectsRepo: ProjectsRepository;
  auth: AuthService;
  users: UsersService;
  bootstrapped: Bootstrap["bootstrapped"];
  bootstrap: Bootstrap["bootstrap"];
  adminReset: Awaited<ReturnType<typeof resetAdminPassword>>;
  inspectCreated: boolean;
  netguard: ReturnType<typeof createNetguard>;
  wiring: EngineWiring;
  settings: SettingsService;
  jobs: JobsService;
  dispatcher: JobsRuntime["dispatcher"];
  storeTarget: Awaited<ReturnType<typeof bootStore>>;
  recovery: Awaited<ReturnType<JobsService["recover"]>>;
  core: StateServices;
  storage: StorageService;
  logs: LogsService;
  readings: ReadingsService;
  sources: ReadingSources;
  ingest: IngestService;
  adapters: AdaptersService;
  projects: ProjectsService;
};

export async function createServices(config: Config): Promise<Services> {
  const bootId = Bun.randomUUIDv7();
  const bootedAt = Date.now();
  const ring = await loadKeyRing(config.TESTATE_SECRETS_ACTIVE_KEY);
  ensureDirs(config);
  const logger = createLogger({
    dir: logDir(config),
    retentionDays: config.TESTATE_LOG_RETENTION_DAYS,
    stdout: config.TESTATE_LOG_STDOUT,
    service: {
      name: "testate",
      version: VERSION,
      boot_id: bootId,
      base_path: config.TESTATE_BASE_PATH,
    },
    sampleRate: config.TESTATE_LOG_SAMPLE_RATE,
    slowMs: config.TESTATE_LOG_SLOW_MS,
    stacks: config.TESTATE_LOG_STACKS,
  });
  const rollbackCopy = preMigrationCopy(config.TESTATE_DATA_DIR, bootId);
  const db = openMetadataDb(join(config.TESTATE_DATA_DIR, "metadata.db"));
  // A compiled binary carries the migrations and the SPA inside itself and unpacks them first;
  // the image and a source checkout read both from disk next to this entry.
  const unpacked = await unpackEmbedded(config.TESTATE_DATA_DIR, VERSION, EMBEDDED);
  const migrationsDir = unpacked.migrations ?? join(import.meta.dir, "db", "migrations");
  const migration = migrateOrRefuse(db, migrationsDir, config.TESTATE_DATA_DIR);
  const sealed = await sweepSealed(ring, db, config);
  const prefix = apiPrefix(config);
  const web = prepareWeb(
    unpacked.web,
    import.meta.dir,
    config.TESTATE_DATA_DIR,
    config.TESTATE_BASE_PATH
  );

  const now = (): Date => new Date();
  const password = createPasswordHasher();
  const { audit, payloads, captureAudit } = createAuditModule(db, now);
  const usersRepo = createUsersRepository(db);
  const authRepo = createAuthRepository(db);
  const projectsRepo = createProjectsRepository(db);
  const auth = createAuthService({
    users: usersRepo,
    repo: authRepo,
    audit,
    password,
    now,
    projectKind: (id) => projectsRepo.byId(id)?.kind ?? null,
    tokenBudget: async () => (await settings.get()).limits.token_requests_per_minute,
  });
  const users = createUsersService({
    repo: usersRepo,
    sessions: { revokeAll: (id) => authRepo.deleteUserSessions(id) },
    audit,
    password,
    now,
    projectExists: (id) => projectsRepo.exists(id),
  });
  const { bootstrapped, bootstrap } = await bootstrapAdmin(usersRepo.count(), users, config);
  const adminReset = await resetAdminPassword(users, config);
  const inspectCreated = ensureInspectProject(projectsRepo, () => usersRepo.firstAdminId(), now);
  const netguard = createNetguard(config);
  const wiring = createEngineWiring(config, ring, db, netguard, projectsRepo);
  const settings = createSettingsService(
    settingsDeps(config, audit, db, now, {
      setDeny: (deny) => netguard.setDeny(deny),
      recheck: () => adapters.recheckDenyList(),
      removeState: (id) => core.states.removeNow(id),
      pruneAuditPayloads: payloads.prune,
      jobs: lazyJobs(() => jobs),
      ring,
      netguard,
    })
  );
  netguard.setDeny((await settings.get()).netguard.deny);
  const { jobs, dispatcher } = createJobsRuntime(db, logger, audit, config, now, {
    ...wiring,
    quota: async () => (await settings.get()).quota,
  });
  const storeTarget = await bootStore(config, db, ring, wiring, dispatcher, audit, now, VERSION);
  // Steps 8 and 9 of 22 §22.2: recover interrupted jobs, then sweep old ones.
  const recovery = await jobs.recover();
  const core = createStateServices(wiring, projectsRepo, jobs, audit, settings, config, now, {
    createAdapter: async (actor, project, draft, meta) =>
      (await adapters.create(actor, project.slug, draft, meta)).adapter,
  });
  const storage = createStorageService(storageDeps(wiring, projectsRepo, audit, now));
  const logs = logsService(wiring, projectsRepo);
  const { readings, sources } = readingsService(db, wiring, projectsRepo, now);
  const shared = { projects: projectsRepo, audit, now };
  const ingest = ingestService(db, wiring, { ...shared, settings });
  const adapters = adaptersService(db, wiring, { ...shared, ring, netguard, jobs, ingest });
  const projects = createProjectsService({
    repo: projectsRepo,
    audit,
    settings,
    adapters,
    jobs,
    now,
  });
  return {
    config,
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
  };
}
