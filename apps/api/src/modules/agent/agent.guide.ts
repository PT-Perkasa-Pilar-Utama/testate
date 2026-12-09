import type { Role } from "@testate/shared";

/**
 * What an agent reads before it calls anything (23 §23.1).
 *
 * `tools/list` used to describe every tool as "Testate read-only tool <name>", which tells an
 * agent nothing it could not read off the name. An agent that has to guess spends calls guessing,
 * and every call is audited and capped. So the descriptions say what the tool answers and what it
 * costs, and the guide below says the order to call them in.
 *
 * It is served three ways because agents arrive by different doors: as the `help` tool, as the
 * `testate://guide` resource, and over REST for anyone building the integration.
 */

/** One line per tool, shown in `tools/list`. Say what it answers, not what it is. */
export const TOOL_DESCRIPTIONS = new Map<string, string>(
  Object.entries({
    help: "Start here. How Testate is laid out, the order to call the other tools in, and the limits that refuse a call.",
    list_projects:
      "The projects this token may see. A project owns the databases behind one system under test. Start here, then use its slug everywhere else.",
    list_adapters:
      "The databases, file stores and REST targets in a project. `kind` says which. Only `database` adapters hold tables.",
    list_tables:
      "Table names in one database adapter, with row counts where the engine reports them cheaply. Cheaper than describe_table. Use it to find the name you want.",
    describe_table:
      "One table's columns, types, primary key and foreign keys. Read this before page_rows: it says what you can filter and sort on.",
    page_rows:
      "A page of rows, newest cursor last. Pass `cursor` from the previous reply to continue. Masked columns arrive already masked.",
    get_row:
      "One row by primary key. Use it after page_rows when you want a single record rather than a page.",
    run_readonly_query:
      "A SELECT against a SQL adapter, or a mongo find/aggregate against a MongoDB one, in a read-only transaction. The database refuses a write, not a filter. Do not try to work around it.",
    extract_fixture:
      "One row and the rows it references, as SQL or JSON, following foreign keys up to three hops. Use it to reproduce a bug on another database.",
    list_states:
      "The snapshots taken of a project. A state is data only, taken across every database in the project at one moment.",
    get_state: "One state's tables and row counts. Read it before diffing the state.",
    diff_summary:
      "What changed between two states, or between a state and the live database, per table. Ask for the diff you need rather than paging both sides yourself.",
    list_files: "Entries in a file adapter (S3, SFTP, FTP). Directories first, then files.",
    read_logs:
      "Entries from one source of a Logs adapter, newest first: time, level, file, message and fields, with secrets masked. Narrow with from, to, level and text; page older with the cursor it returns.",
    preview_file:
      "The head of one file from a file adapter, as text. Binary content is refused rather than mangled.",
    get_latest_reading:
      "The newest Monitor sample of a project: each host's CPU, load, memory and disk, each pm2 app, and each database server's connections and size, with every value that could not be read and why. Null when Monitor has taken no sample yet.",
    get_reading_series:
      "Monitor samples over a window, bucketed into min, mean and max per value. The window defaults to the last hour, and `step` sets the bucket in seconds. Read it to see what led up to a failure.",
    run_write_query:
      "An INSERT, UPDATE or DELETE against a sandbox adapter. The first write of a session stashes the adapter first. You can go back to it. Tester tokens only.",
    end_write_session:
      "Closes your write session on an adapter. The next write opens a new one and takes a new stash. Tester tokens only.",
    take_snapshot:
      "Keeps the data of every database in the project as a named state. Restore it later with checkout_state. Tester tokens only.",
    checkout_state:
      "Restores a state over the live databases. This overwrites data. Pass `force` only after reading what the refusal said. Tester tokens only.",
    get_job:
      "The status of a snapshot or checkout that was still running when it answered. Poll this rather than holding a call open. Tester tokens only.",
    upload_file:
      "Writes a file to a sandbox file adapter, overwriting whatever is at that path. Send text in `content`, or bytes as base64 with `base64: true`. Tester tokens only.",
    delete_file:
      "Deletes one file from a sandbox file adapter. Directories are refused. Testate keeps no copy of what you delete. Tester tokens only.",
  })
);

/** Two paragraphs, and which one you get is the role on your token. */
const READER = `You are connected read-only. You can look at anything in scope and change nothing.`;
const TESTER = `Your token has the tester role. You can read anything in scope, write to sandbox
adapters, take a state and put one back. Everything you change is somebody's test environment. Say
what you are about to do before you do it.`;

const READER_LIMITS = `- **No writes.** There is no tool that inserts, updates, deletes, restores or snapshots. \`run_readonly_query\` runs inside a read-only transaction. The database refuses a write even if you construct one.`;
const TESTER_LIMITS = `- **Writes go to sandbox adapters only.** A read-only adapter refuses every write tool, database or file store, and no argument overrides that.
- **A file delete is final.** A database write stashes first and a state can be checked out again. A file store has neither: what you delete there is gone.
- **You cannot administer.** No tool creates a token, changes a setting, or touches a user. That is a person's job.`;

const TESTER_ORDER = `5. \`run_write_query\` changes rows. The first one stashes the adapter. A mistake is recoverable.
6. \`take_snapshot\` keeps the result. \`checkout_state\` puts an earlier one back. Both answer with a job. Poll \`get_job\` when it is still running.
7. \`upload_file\` and \`delete_file\` change a file store. Nothing stashes a file store. A delete there is final.`;

const MONITOR = `\`get_latest_reading\` gives you Monitor's newest sample of the project's hosts, pm2 apps and
database servers. \`get_reading_series\` gives you the same values over a window, so you can see
what led up to a failure.`;

const NO_UNMASKING = `- **No unmasking.** Columns under a mask policy arrive masked. There is no option to see through them, and asking is a refused call.`;

const FILTER_FIRST = `Read \`describe_table\` before filtering or sorting. A filter on a column that does not exist is a
refused call, and refused calls cost you the same budget as useful ones.`;

const LIMIT_ROWS = `| Limit | Value |
| --- | --- |
| rows per page, default | 200 |
| rows per page, maximum | 1000 |
| bytes per reply | 1 MiB |
| seconds per query | 15 |`;

const LIMITS_AFTER = `A reply that would exceed the byte budget is truncated with a cursor rather than dropped. A query
past the time budget is cancelled and refused. Prefer a filter over a wide scan.`;

const AUDITED = `## Every call is audited

Each tool call writes an audit row: the tool name, a hash of the arguments, the project and adapter
it touched, and whether it succeeded. Assume a person reads it.`;

/**
 * The guide itself. Markdown, because every agent reads it, and short, because an agent pays for
 * it in context on every session.
 */
export function agentGuide(role: Role): string {
  const tester = role !== "viewer";
  return `# Testate for agents

Testate holds snapshots of the databases behind a system under test, and can restore them.
${tester ? TESTER : READER}

## What is where

A **project** is one system under test. It owns **adapters**, which are the databases, file stores
and REST targets behind it. A **state** is a snapshot of every database in a project, taken at one
moment, holding data and not schema. A **diff** compares two states, or a state against the live
database.

## The order to call things

1. \`list_projects\` gives you slugs. Every other call takes one.
2. \`list_adapters\` gives you the adapters in a project. Only \`kind: "database"\` ones hold tables.
3. \`list_tables\` gives you names. \`describe_table\` gives you columns, keys and types.
4. \`page_rows\` reads rows. Pass the \`cursor\` from the previous reply to continue.
${tester ? TESTER_ORDER : ""}

${MONITOR}

${FILTER_FIRST}

## What you cannot do

${tester ? TESTER_LIMITS : READER_LIMITS}
${NO_UNMASKING}
- **No reaching outside your scope.** An agent token may be scoped to certain projects. Anything outside answers "not found" rather than "forbidden", on purpose.

## Limits that refuse a call

${LIMIT_ROWS}
| foreign-key hops in extract_fixture | 3 |

${LIMITS_AFTER}

${AUDITED}

## Getting a person to act

${
  tester
    ? `You can reset a database. This can destroy a day of somebody's work. Name the project and
the state before you check one out.`
    : `You cannot reset a database. If the data you need is not there, say which project and state a
person should check out. Let them run it.`
}
`;
}

/**
 * What \`help\` answers on Testate Core (docs/decisions/2026-12-09-testate-core.md, Q5). Core has
 * no states, diffs or writes, and its tokens are always viewers, so the guide names only the read
 * set and has no tester variant.
 */
export function coreAgentGuide(): string {
  return `# Testate Core for agents

Testate Core reads the databases and logs behind one server, so you can find out why it fails.
${READER}

## What is where

Everything sits in one **project**, which \`list_projects\` returns. It owns **adapters**: the
databases and log sources that the server's owner listed in Core's configuration file. Every
adapter is read-only.

## The order to call things

1. \`list_projects\` gives you the project's slug. Every other call takes it.
2. \`list_adapters\` gives you the adapters. \`kind: "database"\` ones hold tables, and
   \`kind: "logs"\` ones hold log lines.
3. \`list_tables\` gives you names. \`describe_table\` gives you columns, keys and types.
4. \`page_rows\` reads rows, \`get_row\` reads one row with its parents, and
   \`run_readonly_query\` runs a SELECT or a MongoDB find.
5. \`read_logs\` reads one log source. Pass the \`cursor\` from the previous reply to continue.

${MONITOR}

${FILTER_FIRST}

## What you cannot do

${READER_LIMITS}
${NO_UNMASKING}

## Limits that refuse a call

${LIMIT_ROWS}

${LIMITS_AFTER}

${AUDITED}

## Getting a person to act

You cannot change anything here. When the fix needs a write, say what to change and where, and let
the server's owner make the change.
`;
}
