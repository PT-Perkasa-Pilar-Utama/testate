/**
 * The read tools every agent surface offers: the full product and Testate Core alike
 * (docs/decisions/2026-12-09-testate-core.md, Q5). Nothing here reaches states, checkouts, diffs,
 * jobs, storage or a write path, so Core can register this set and nothing else.
 */
import type { JsonObject, JsonValue, QueryRequest, Role, TableSchema } from "@testate/shared";
import { AGENT_TOOL_INPUTS, jsonValueSchema, mongoOperationSchema } from "@testate/shared";
import * as v from "valibot";

import type { RowFilter } from "../../lib/engines/index.ts";
import { AppError, notFound } from "../../lib/http/index.ts";
import type { AdapterRecord } from "../adapters/adapters.repository.ts";
import { parseFilter } from "../data/data.handler.ts";
import type { DataService } from "../data/data.service.ts";
import type { AgentToolDeps, Tool } from "./agent.catalog.ts";
import type { SeriesQuery } from "../readings/readings.service.ts";
import { AGENT_CAPS, cap, json, optional, text } from "./agent.catalog.ts";
import { logTools } from "./agent.logs.ts";
import type { AgentContext } from "./agent.service.ts";

export type ReadToolDeps = Pick<
  AgentToolDeps,
  "projects" | "adapters" | "data" | "logs" | "readings"
> & {
  /** What `help` answers. The full product and Core describe different tool sets. */
  guide: (role: Role) => string;
};

export type ReadToolName =
  | "help"
  | "list_projects"
  | "list_adapters"
  | "list_tables"
  | "describe_table"
  | "page_rows"
  | "get_row"
  | "run_readonly_query"
  | "read_logs"
  | "get_latest_reading"
  | "get_reading_series";

function tableOf(schema: { tables: TableSchema[] }, wanted: string): TableSchema {
  const table = schema.tables.find(
    (item) =>
      `${item.schema ?? ""}.${item.name}`.replace(/^\./, "") === wanted || item.name === wanted
  );
  if (table === undefined) throw notFound("table");
  return table;
}

function keyFilters(pk: JsonObject): RowFilter[] {
  return Object.entries(pk).map(([column, value]) => ({
    column,
    op: "eq",
    value: v.is(v.string(), value) ? value : JSON.stringify(value),
  }));
}

/** The parent's key from the child's FK columns; null when any part is NULL (no parent). */
function parentKey(row: JsonObject, columns: string[], refColumns: string[]): JsonObject | null {
  const key: JsonObject = {};
  for (const [index, column] of refColumns.entries()) {
    const value = row[columns[index] ?? ""] ?? null;
    if (value === null) return null;
    key[column] = value;
  }
  return key;
}

/** One row plus its parents one level up, every side masked (18 §18.3 `get_row`). */
async function getRow(
  deps: ReadToolDeps,
  ctx: AgentContext,
  adapter: AdapterRecord,
  table: string,
  pk: JsonObject
): Promise<JsonValue> {
  const schema = await deps.data.schema(adapter.id);
  const source = tableOf(schema, table);
  const page = await deps.data.rows(ctx.actor, adapter.id, table, {
    limit: 1,
    filters: keyFilters(pk),
  });
  const row = page.data[0];
  if (row === undefined) throw notFound("row");
  const parents: Record<string, JsonObject[]> = {};
  const masked = new Set(page.masked_columns);
  for (const fk of source.foreign_keys_out) {
    const key = parentKey(row, fk.columns, fk.ref_columns);
    if (key === null) continue;
    const ref = `${fk.ref.schema ?? ""}.${fk.ref.name}`.replace(/^\./, "");
    const parent = await deps.data.rows(ctx.actor, adapter.id, ref, {
      limit: 5,
      filters: keyFilters(key),
    });
    parents[ref] = [...(parents[ref] ?? []), ...parent.data];
    for (const column of parent.masked_columns) masked.add(`${ref}.${column}`);
  }
  return json({ row, parents, masked_columns: [...masked] });
}

/** Builds a read-only `QueryRequest` from either `sql` or `mongo`, the way `POST .../query` does. */
function readonlyQueryOf(args: JsonObject): QueryRequest {
  const sql = optional(args, "sql", v.string());
  const mongo = optional(args, "mongo", mongoOperationSchema);
  const base = {
    mode: "read" as const,
    row_cap: cap(optional(args, "limit", v.number())),
    byte_budget: AGENT_CAPS.byteBudget,
    time_budget_ms: AGENT_CAPS.timeBudgetMs,
    tag: "mcp",
  };
  if (mongo !== undefined) return { ...base, dialect: "mongo", mongo };
  if (sql !== undefined) return { ...base, dialect: "sql", text: sql };
  throw new AppError("VALIDATION_ERROR", "sql or mongo is required");
}

function pageQuery(args: JsonObject): Parameters<DataService["rows"]>[3] {
  const query: Parameters<DataService["rows"]>[3] = {
    limit: cap(optional(args, "limit", v.number())),
    filters: (optional(args, "filter", v.array(v.string())) ?? []).map(parseFilter),
  };
  const sort = optional(args, "sort", v.string());
  const cursor = optional(args, "cursor", v.string());
  if (sort !== undefined) query.sort = sort;
  if (cursor !== undefined) query.cursor = cursor;
  return query;
}

export function readTools(deps: ReadToolDeps): Record<ReadToolName, Tool> {
  return {
    // First in the map so it leads the registry: an agent that reads top to bottom is told how
    // to use the rest before it calls one and guesses.
    help: async (_args, ctx) => json(deps.guide(ctx.actor.role)),
    list_projects: async (_args, ctx) =>
      json(
        (await deps.projects.list(ctx.scope, { limit: 200, sort: "name", order: "asc" })).map(
          (project) => ({ slug: project.slug, name: project.name, head: project.head })
        )
      ),
    list_adapters: async (args, _ctx, scope) =>
      json(
        (await deps.adapters.list(scope.project(text(args, "project")).slug, {})).map(
          (adapter) => ({
            id: adapter.id,
            name: adapter.name,
            kind: adapter.kind,
            engine: adapter.engine,
            tier: adapter.tier,
            mode: adapter.mode,
          })
        )
      ),
    list_tables: async (args, _ctx, scope) => {
      const adapter = scope.adapter(scope.project(text(args, "project")), text(args, "adapter"));
      const schema = await deps.data.schema(adapter.id);
      return json(
        schema.tables.map((table) => ({
          schema: table.schema,
          name: table.name,
          kind: table.kind,
          row_estimate: table.row_estimate,
          primary_key: table.primary_key,
          unsupported: table.unsupported,
        }))
      );
    },
    describe_table: async (args, _ctx, scope) => {
      const adapter = scope.adapter(scope.project(text(args, "project")), text(args, "adapter"));
      return json(tableOf(await deps.data.schema(adapter.id), text(args, "table")));
    },
    page_rows: async (args, ctx, scope) => {
      const adapter = scope.adapter(scope.project(text(args, "project")), text(args, "adapter"));
      const page = await deps.data.rows(
        ctx.actor,
        adapter.id,
        text(args, "table"),
        pageQuery(args)
      );
      return json({
        rows: page.data,
        next_cursor: page.page.next_cursor,
        masked_columns: page.masked_columns,
      });
    },
    get_row: async (args, ctx, scope) =>
      getRow(
        deps,
        ctx,
        scope.adapter(scope.project(text(args, "project")), text(args, "adapter")),
        text(args, "table"),
        v.parse(v.record(v.string(), jsonValueSchema), args["pk"])
      ),
    run_readonly_query: async (args, ctx, scope) => {
      const adapter = scope.adapter(scope.project(text(args, "project")), text(args, "adapter"));
      const result = await deps.data.query(ctx.actor, adapter.id, readonlyQueryOf(args));
      return json({
        columns: result.columns,
        rows: result.rows,
        truncated: result.truncated,
        masked_columns: result.masked_columns,
      });
    },
    ...logTools(deps),
    get_latest_reading: async (args, _ctx, scope) => {
      const input = v.parse(AGENT_TOOL_INPUTS.get_latest_reading, args);
      const page = await deps.readings.list(scope.project(input.project).slug, 1);
      return json(page.rows[0] ?? null);
    },
    get_reading_series: async (args, _ctx, scope) => {
      const input = v.parse(AGENT_TOOL_INPUTS.get_reading_series, args);
      const window: SeriesQuery = {};
      if (input.from !== undefined) window.from = input.from;
      if (input.to !== undefined) window.to = input.to;
      if (input.step !== undefined) window.step = input.step;
      return json(await deps.readings.series(scope.project(input.project).slug, window));
    },
  };
}
