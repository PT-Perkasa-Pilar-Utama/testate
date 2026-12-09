import type { JsonObject, JsonValue, Project } from "@testate/shared";
import { jsonValueSchema } from "@testate/shared";
import * as v from "valibot";

import { AppError } from "../../lib/http/index.ts";
import type { AdapterRecord, AdaptersRepository } from "../adapters/adapters.repository.ts";
import type { AdaptersService } from "../adapters/adapters.service.ts";
import type { AuditService } from "../audit/audit.service.ts";
import type { CheckoutsService } from "../checkouts/checkouts.service.ts";
import type { DataService } from "../data/data.service.ts";
import type { DiffsService } from "../diffs/diffs.service.ts";
import type { JobsService } from "../jobs/jobs.service.ts";
import type { LogsService } from "../logs/logs.service.ts";
import type { ProjectsRepository } from "../projects/projects.repository.ts";
import type { ProjectsService } from "../projects/projects.service.ts";
import type { ReadingsService } from "../readings/readings.service.ts";
import type { StatesService } from "../states/states.service.ts";
import type { StorageService } from "../storage/storage.service.ts";
import type { AgentContext } from "./agent.service.ts";

export type AgentToolDeps = {
  projects: ProjectsService;
  projectsRepo: Pick<ProjectsRepository, "bySlug">;
  adapters: AdaptersService;
  adaptersRepo: Pick<AdaptersRepository, "list">;
  data: DataService;
  states: StatesService;
  checkouts: CheckoutsService;
  diffs: DiffsService;
  storage: StorageService;
  logs: LogsService;
  readings: Pick<ReadingsService, "list" | "series">;
  jobs: Pick<JobsService, "get" | "wait">;
  audit: AuditService;
};

/** Agent caps (18 §18.1): lower than the dashboard because an agent loops. */
export const AGENT_CAPS = {
  rowsDefault: 200,
  rowsMax: 1000,
  byteBudget: 1024 * 1024,
  timeBudgetMs: 15000,
  fixtureDepth: 3,
} as const;

export type Tool = (args: JsonObject, ctx: AgentContext, scope: Scope) => Promise<JsonValue>;

/** The project and adapter a call resolved, so audit rows and refusals name them. */
export type Scope = {
  project: (slug: string) => Project;
  adapter: (project: Project, ref: string) => AdapterRecord;
};

export function text(args: JsonObject, key: string): string {
  return v.parse(v.string(`${key} is required`), args[key]);
}

export function optional<TSchema extends v.GenericSchema>(
  args: JsonObject,
  key: string,
  schema: TSchema
): v.InferOutput<TSchema> | undefined {
  return args[key] === undefined ? undefined : v.parse(schema, args[key]);
}

export function json<T>(value: T): JsonValue {
  return v.parse(jsonValueSchema, value);
}

export function cap(limit: number | undefined): number {
  return Math.min(limit ?? AGENT_CAPS.rowsDefault, AGENT_CAPS.rowsMax);
}

export type FullReadToolName =
  | "extract_fixture"
  | "list_states"
  | "get_state"
  | "diff_summary"
  | "list_files"
  | "preview_file";

/** Reads only the full product offers: fixtures, states, diffs and file stores (Core drops them, Q5). */
export function fullReadTools(deps: AgentToolDeps): Record<FullReadToolName, Tool> {
  return {
    extract_fixture: async (args, ctx, scope) => {
      const adapter = scope.adapter(scope.project(text(args, "project")), text(args, "adapter"));
      return json(
        await deps.data.fixture(
          ctx.actor,
          adapter.id,
          {
            table: text(args, "table"),
            pk: v.parse(v.record(v.string(), jsonValueSchema), args["pk"]),
            depth: Math.min(optional(args, "depth", v.number()) ?? 2, AGENT_CAPS.fixtureDepth),
            direction:
              optional(args, "direction", v.picklist(["parents", "children", "both"])) ?? "parents",
            format: optional(args, "format", v.picklist(["sql", "json"])) ?? "sql",
          },
          ctx.meta
        )
      );
    },
    list_states: async (args, _ctx, scope) => {
      const kind = optional(args, "kind", v.picklist(["init", "manual", "stash", "diff"]));
      const query: Parameters<StatesService["list"]>[1] = {
        limit: 200,
        sort: "created_at",
        order: "desc",
        includeStash: kind === "stash",
      };
      if (kind !== undefined) query.kind = kind;
      const states = await deps.states.list(scope.project(text(args, "project")).slug, query);
      return json(
        states.map((state) => ({
          id: state.id,
          name: state.name,
          kind: state.kind,
          parent_state_id: state.parent_state_id,
          created_at: state.created_at,
        }))
      );
    },
    get_state: async (args, _ctx, scope) => {
      const detail = await deps.states.get(
        scope.project(text(args, "project")).slug,
        text(args, "state")
      );
      return json({
        ...detail,
        adapters: detail.adapters.map((adapter) => ({
          ...adapter,
          tables: adapter.tables.map(({ blob_hash: _hash, ...table }) => table),
        })),
      });
    },
    diff_summary: async (args, _ctx, scope) =>
      json(await deps.diffs.get(scope.project(text(args, "project")).slug, text(args, "diff"))),
    list_files: async (args, ctx, scope) => {
      const project = scope.project(text(args, "project"));
      const adapter = scope.adapter(project, text(args, "adapter"));
      const query: Parameters<StorageService["list"]>[3] = { limit: AGENT_CAPS.rowsDefault };
      const path = optional(args, "path", v.string());
      const cursor = optional(args, "cursor", v.string());
      if (path !== undefined) query.path = path;
      if (cursor !== undefined) query.cursor = cursor;
      const page = await deps.storage.list(ctx.actor, project.slug, adapter.id, query);
      return json({ entries: page.data, next_cursor: page.next_cursor });
    },
    preview_file: async (args, ctx, scope) => {
      const project = scope.project(text(args, "project"));
      const adapter = scope.adapter(project, text(args, "adapter"));
      const result = await deps.storage.preview(
        ctx.actor,
        project.slug,
        adapter.id,
        text(args, "path")
      );
      if (result.kind === "binary")
        throw new AppError("VALIDATION_ERROR", "binary files have no text preview", {
          content_type: result.contentType,
        });
      return json(result.payload);
    },
  };
}
