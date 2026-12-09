# Testate Core (#105): decisions

Date: 2026-12-09

Every question below was decided by the advisor at the user's request, for the user's review.

The name changed from testate-lite to **Testate Core**, as the issue's discussion agreed: the
read-only agent surface is the core product, and the SPA and its workflows sit on top of it.

Two decisions depart from the issue's recommendations:

- **Q1:** Core is a mode of the one `testate` binary, not a second binary. The measured size saving
  is too small to justify five more release archives, and the issue's own rule then favours a mode.
- **Q3:** Core keeps the existing Streamable HTTP endpoint and defers stdio. Q4's trend history
  needs a long-running process, and an agent spawns a stdio server for each session.

## What was measured first

| Check | Result |
| --- | --- |
| The 2.1.0 binary, macOS arm64 | 64.0 MB |
| `bun build --compile` of a one-line file, Bun 1.4.2 | 59.3 MB |
| What a separate entry point could save at most | 64.0 − 59.3 = 4.7 MB, about 7% |
| Of those 4.7 MB, what Core still needs | The 3.4 MB API bundle holds the engine drivers and log engines, which Inspect and Logs use |
| The Inspect project refuses writes to Testate's own records | Yes: `writableProject` in `projects.inspect.ts:47` raises `PROJECT_READ_ONLY`, and Inspect adapters are always `read_only` |
| A token can exist without a user | Yes: `api_tokens.created_by` is nullable (`0001_init.sql:40`), and bearer verification reads only `api_tokens` (`auth.tokens.ts:104`) |
| A project can exist without a user | No: `projects.created_by` is `NOT NULL REFERENCES users` (`0001_init.sql:56`). See Q7 |
| Adapter create stops on a failed probe | Yes, read wrongly at first: the probe runs before the write, and an unreachable target throws `ADAPTER_UNREACHABLE`. A real boot with two dead databases proved it. The system's write now records the fault on the adapter instead (Q9) |
| `tools/list` and `tools/call` follow the registered tools | No: both read the static `AGENT_TOOL_INPUTS` map (`agent.service.ts:50`). The split must make the registry the one source |
| Bun 1.4.2 parses TOML | Yes: `Bun.TOML.parse` |
| The agent has a tool for Monitor readings | No. The readings log deferred one for lack of a use case; this issue is that use case |

## Decisions

| # | Question | Decision | Why |
| --- | --- | --- | --- |
| Q1 | A separate binary or a mode of `testate`? | A mode. `TESTATE_MODE=core` in the env file selects a second boot function in its own entry file, `apps/api/src/core.ts`. `testate setup --core` writes the key. `start`, `service` and `update` stay unchanged, because the service unit already runs `start` with the env file | The saving is at most 4.7 MB (7%), and the issue's own rule says a `--lite` flag wins when the saving is small. A separate boot function keeps the write guarantee: Core never wires the states, checkouts, diffs, imports, jobs or users modules. The separate entry file leaves a second compile target possible later |
| Q2 | How does Core learn its adapters? | One file, `testate-core.toml`, parsed with valibot at boot, is the only source of adapters and Monitor settings. A field that fails names itself and stops boot. Boot loads the file into the store as the adapters of the Inspect project. The file is written and kept at mode 600, as `setup` writes `testate.env`. `testate token new` and `testate token rotate` mint and rotate the one agent token through the existing token code: an agent token, viewer role, scoped to Inspect, with no creating user | One source means no rule is written twice: Inspect already makes every adapter `read_only` and refuses what writes. TOML because Bun parses it natively. One secret mechanism, the mode-600 file that `testate.env` already uses. The file also carries Netguard's deny list, because the default denies loopback (spec 18, §18.1) and Core usually reads a database on its own host |
| Q3 | Transport? | The existing `POST /mcp` with the bearer token, over Streamable HTTP, for local and remote agents alike | Q4 needs a process that keeps sampling between sessions. A stdio server spawned for each session would have no history unless it shared the store with a second process |
| Q4 | Does Core keep state? | Yes: the same `metadata.db`, the same migrations and the same retention settings. Tables Core never writes stay empty. Core runs the full product's timers, so the daily sweep covers every table; on the empty ones it deletes nothing | One schema, so an upgrade migrates Core and the full product the same way. One set of timers keeps the two retention paths from drifting |
| Q5 | Which tools? | Keep `help`, `list_projects`, `list_adapters`, `list_tables`, `describe_table`, `page_rows`, `get_row`, `run_readonly_query` and `read_logs`. Drop `list_states`, `get_state`, `diff_summary`, `extract_fixture`, `get_job` and every tool in `agent.write.ts`. Add two Monitor read tools to the shared read set, one for the latest sample and one for a series; the build names them | The issue's keep and drop table. The new Monitor tools serve the full product too |
| Q6 | Any UI? | None. Core serves the health routes and `/mcp`. It has no SPA fallback and no `/docs` | As the issue recommends. `GET /health` and the CLI cover status |
| Q7 | Which project does Core serve? | The Inspect project, created at boot as it is today. Tools keep their `project` argument, so an agent's calls are the same against Core and the full product. `testate setup --core` still creates the first admin, because `projects.created_by` must name a user (`0001_init.sql:56`). Core serves no login and no user route, so nobody signs in as that admin while the data directory runs as Core. Changed after the build's first reads; the user chose this over a migration and over a disabled service user | Inspect already holds the read-only rules. Keeping the admin needs no schema change, and the same data directory can later boot as full Testate with a working admin. A disabled service user would make that boot skip creating the first admin |
| Q8 | How is the one token minted? | `testate token new` writes an agent token, viewer role, scoped to Inspect, with no creating user, and the agent default expiry of 90 days, and prints it once with its expiry. It refuses when an active Core token exists. `testate token rotate` revokes that token and issues a new one. Both write an audit row with the `system` actor. They open `metadata.db` beside a running server, which WAL mode and the 5 s busy timeout allow (`lib/db/index.ts:10-13`) | The issue's scope gate allows one token. `createToken` checks the caller's role, and the CLI has no caller, so Core gets its own path with the same fixed rules |
| Q9 | Who writes the adapters from the file? | The boot reconcile, recorded as the `system` actor, with `created_by` left empty, as `adapters.created_by` allows. It matches adapters by name, so ids stay the same across boots, and it removes adapters that are no longer in the file. A failed connection probe is recorded, as it is today, and never stops boot; only a malformed file does. Removal deletes the row directly, the same step the `adapter_delete` job runs after its restore (`jobs.runners.ts:146`), moved into one shared function; every table that references an adapter cascades. The reconcile runs before the poller and timers start. An engine change under one name is a removal and a create. A second boot with an unchanged file writes nothing | Core runs when a target is broken, so a down database must not stop it. Matching by name keeps the audit trail and the Monitor samples attached to the same adapter |

## What the build found

Q8 and Q9 were added, and Q2 and Q7 changed, after the user accepted the log, when the build's first
reads checked what the log had assumed.

Every service Core needs takes the jobs service in its dependencies: adapters, data, projects and
settings all do, and adapters also takes the states repository, ingest and moves. Core therefore
constructs those internally. What it leaves out is the surface: no route, handler or tool from
states, checkouts, diffs, imports, jobs or users, and no dispatcher. Nothing in Core enqueues a job,
because Inspect adapters take no init snapshot. The import-boundary test checks the surface the same
way.

## What the build must do first

- Split `tools(deps)` in `agent.catalog.ts` into a read set, a state set and the write set, then
  check that the full product's tool list is identical before and after the split.
- The test that fails when a write tool is registered compares Core's registered tool names to an
  explicit allowlist. A new tool then fails the test until someone adds it on purpose.
- Check that `agentGuide` and `TOOL_DESCRIPTIONS` describe no dropped tool in Core.

## Deferred

| Branch | Reason | Who decides |
| --- | --- | --- |
| MCP over stdio | Q3: a process per session has no trend unless it shares the store with another process | The user |
| `list_files` and `preview_file` in Core | The issue's keep list names databases, logs and Monitor, not storage files | The user |
| `ingest` adapters in Core | They need the push route and their token, which Core does not mount; the file refuses the engine by name | Tech Lead |
| Telling Core's adapters from a token's | The sync refuses to remove an Inspect adapter a person created; one an agent token created has no creator either | Tech Lead |
| A separate `testate-core` binary | Q1 reverses if a later measurement finds a saving well above 4.7 MB, for example once Bun's `--trim` lands | Tech Lead |

## Docs changed

- None yet. The issue body takes the rename and the two changed Done-when lines. The build adds
  the README section, spec 01, PRD §6, the API spec tool list and a **Testate Core** glossary entry.
