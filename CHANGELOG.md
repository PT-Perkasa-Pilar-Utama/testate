# Changelog

## 2.2.0

The same binary now also runs as Testate Core, which gives one agent read-only access to a server's
databases and logs, and Testate moves to Bun 1.5. Upgrading runs no migration and changes no
setting.

### New

- **Testate Core.** The same binary with `TESTATE_MODE=core` runs the read-only agent surface
  alone, for an agent that debugs a server: no web app, no users' routes, no states, checkouts,
  diffs or imports. It reads its databases, logs and Monitor settings from `testate-core.toml`
  at every start, serves `/mcp` to one agent token, and samples the hosts with Monitor.
  `testate setup --core` writes both files; `testate token new` and `testate token rotate` mint
  the token. See the README.
- Agents read Monitor's samples with two MCP tools, `get_latest_reading` and
  `get_reading_series`, in the full product and in Core.

### Changed

- Testate runs on Bun 1.5.0, with its security fixes for TLS, HTTP, WebSocket and the database
  clients. Bun itself grew, so the downloads did too: 40 to 44 MB for Linux and Windows and 31 to
  34 MB for macOS, up to 6 MB more than 2.1.0. The base of the Docker image is about 40 MB larger.

### Security

- hono 4.13.27 fixes middleware that did not run on some routes with a constrained parameter, and
  a validator that skipped a body sent with two content types (GHSA-4g8q-x826-x59j,
  GHSA-j3r2-rrfw-mq2r). Testate uses neither kind of route nor that validator.

### Fixed

- `testate service status` and `testate service logs` exit with 128 plus the signal when a signal
  ended the command they ran. They exited 0.

## 2.1.0

Testate graphs the hosts, pm2 apps and database servers behind each project, and its dependencies
move past their open advisories. Upgrading runs migration 0014 on boot and adds two settings.

### New

- **Monitor.** Testate samples the hosts, the pm2 apps and the database servers behind every
  project every 30 seconds and draws them as graphs over 15 minutes to 7 days: CPU and I/O wait,
  load, memory and disk used, network throughput, each pm2 app's CPU, memory and uptime, and each
  database server's connections, size and rates. The project tab Readings is now Monitor, and a
  Monitor menu lists every host and server you can see. Two settings: Monitor interval (0 turns
  polling off) and Monitor samples (days, default 7). No command runs on a host; Testate reads
  `/proc` and pm2's pid files over SFTP, and keeps one SSH login per host open between samples.
- `GET /projects/{slug}/readings/series` answers the samples bucketed into min, mean and max.

### Changed

- **A reading has a `source`** (`manual` or `poll`), and a polled one's actor is
  `{ "kind": "system" }`. Upgrading runs migration 0014.
- The two-reading compare is gone; `?tab=readings` opens the Monitor tab.
- `/docs` shows Scalar's own theme. Testate writes the reference page itself instead of taking
  Scalar's Hono package, which brought zod with it.
- The web app runs on Solid 2.0.5, the first stable line, and its forms on Formisch's own Solid 2
  build. The Formisch patch is gone.
- The macOS arm64 binary is 64.0 MB (2.0.0: 67.0 MB). Bun stays at 1.4.2: 1.4.5 still has no
  `--trim`, and the same binary built on Bun 1.4.4 was 94.0 MB.

### Fixed

- Dependencies past advisories: mongodb 7.10.0 (SRV validation and a timeout that could expose
  another caller's reply), hono 4.13.23, seroval 1.9.0 and basic-ftp 6.2.6; zod, minimatch and
  cross-spawn leave the tree. In the pm2 smoke lockfile: pm2 7.1.4 with ws 8.23.1, and
  follow-redirects 1.16.3.

## 2.0.0

Testate becomes one binary you install with one line, gains a fourth tier for logs, and scopes
each viewer and tester to the projects someone chose. Upgrading runs five migrations on boot
(0009 to 0013). Read "Before you upgrade" first: four changes break a script or delete data,
and two change a URL or a name.

### Before you upgrade

[Upgrade from 1.x](docs/MIGRATING.md) walks both ways forward: a newer image, or the binary in
place of the container.

- **The first boot deletes old rows.** The daily retention sweep now runs the settings sweep,
  which never ran in production before. The first boot after the upgrade deletes stashes past
  `stash_keep`, audit rows past `audit_days`, audit payloads past `audit_payload_days`, query
  history past `query_history_days`, old import runs, and expired download backups. Check those
  settings first.
- **`POST /tokens` needs `project_ids`.** Send a list of project IDs, or `null` for every
  project. A body without it answers `400 VALIDATION_ERROR`.
- **Release archives have new names.** They are `testate_<os>_<arch>.tar.gz` (`.zip` on Windows),
  with one `checksums.txt` and a `testate.intoto.jsonl` attestation. A script that downloads by
  the old name breaks.
- **The binary reads no `.env` beside it.** It no longer loads a `.env` or `bunfig.toml` from its
  own folder. Pass `--env-file`, or put the file at `~/.config/testate/testate.env`. An unknown
  argument now exits with code 2.
- **`inspect` is a reserved project slug.** An existing project named `inspect` keeps its slug;
  the built-in Inspect project takes `inspect-2`.
- **The project page has no Databases tab.** Databases moved to their own menu.
  `?tab=adapters` redirects to `/databases?project=<slug>`.

Migration 0011 rebuilds the `adapters` table for the Logs tier. It runs in one transaction with
foreign keys held and rolls back whole on failure; boot keeps a copy of the database from before
the migration. Migration 0013 adds the `resource_readings` table.

### New

**Native binaries for five platforms.** Linux amd64 and arm64, macOS amd64 and arm64, and
Windows amd64. Install with
`curl -fsSL https://pt-perkasa-pilar-utama.github.io/testate/install.sh | sh`, which checks the
archive against `checksums.txt`. Linux amd64 is Bun's baseline build, so it runs on a CPU
without AVX2.

**A `testate` CLI on the same binary.** `testate setup` writes `testate.env` and keeps the
sealing key. `testate service install|start|stop|status|logs|uninstall` runs it as a per-user
systemd service or LaunchAgent. `testate update` installs the latest release after checking it,
and `testate update --check` only says whether one exists. `testate whereis` prints where this
install keeps its data, logs and pushed logs. `testate --version` prints the version. A systemd
unit and a pm2 file ship for servers.

**Project access for viewers and testers.** An admin chooses each viewer's and tester's projects:
every project, or a list. Existing users keep every project on upgrade. A token states its
projects too, and a token that reaches Inspect is a viewer.

**A built-in Inspect project.** Every instance has one read-only project for looking at live
databases, files and logs. It refuses snapshots, checkouts, diffs and imports
(`PROJECT_READ_ONLY`, 403). An adapter there stays read-only and is managed by its creator or an
admin. One click makes an Inspect agent token. `GET /projects` returns each project's `kind`
and takes a `kind` filter.

**A tier is a menu.** The sidebar reads Projects, Databases, Storage, Logs. Databases lists every
database adapter in scope, grouped by project with Inspect first (`GET /database-adapters`). A
project page keeps its states and activity.

**Move an adapter to another project.** "Move to project…" on the adapter page, Inspect included
(`POST /projects/{slug}/adapters/{id}/move`). The source project's states for it are marked
removed (ADR 0005).

**The Logs tier.** Log adapters read logs and never write them. The viewer filters by source,
level, text and a window of up to 7 days, pages back, follows new lines every 3 seconds, and
downloads what it shows as JSON lines. Viewers and agents see secrets masked: built-in patterns
plus a source's own, where it has them. "Logs during this run" on a checkout or a job opens the
viewer on its window. Agents read logs with the MCP tool `read_logs`, always masked.

| Engine          | Reads                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `logfile`       | Log files over SFTP or S3: pm2, JSON lines, Testate's own format, syslog, plain text, or a regex                               |
| `ingest`        | Lines your app pushes to `POST /api/v1/ingest/{id}` with the adapter's own token, kept on disk with a retention and a size cap |
| `journald`      | A Linux host's systemd journal over SSH, by unit                                                                               |
| `docker`        | Container logs through the Engine API, over SSH to the socket or over TCP                                                      |
| `loki`          | Grafana Loki or Grafana Cloud with LogQL log queries                                                                           |
| `elasticsearch` | Elasticsearch 7.10+ or OpenSearch 1.0+ with an index pattern and a Lucene query                                                |

Database adapters gain a **Server logs** tab: recent statements on PostgreSQL, MySQL, MariaDB and
MongoDB, and the server, error or slow log where the adapter's user may read it. A source the
user cannot read shows the grant that opens it.

New API surface: `GET /log-adapters`; `GET .../logs`, `.../logs/download` and `.../logs/sources`
on an adapter; `POST /api/v1/ingest/{id}`; `POST .../ingest-token/rotation` to rotate a token;
`POST .../logs/clear` (admin). New error `INGEST_FULL` (507). New setting
`limits.ingest_requests_per_minute` (600). The probe result gains `capabilities.serverLogs`.

**Resource readings.** A Readings tab on the project page takes one point-in-time reading of the
hosts and database servers behind the project. It reads an SFTP host's load, CPUs, memory, swap,
uptime and disk from four fixed `/proc` files and `statvfs`, and runs no command there. It also
reads each database server's counters (Postgres, MySQL, MariaDB, MongoDB). Pick two readings to
compare them. A value the login may not read names the grant that opens it. Readings are kept
for `retention.job_history_days`. API: `POST` and `GET /projects/{slug}/readings`, and
`GET .../readings/{id}`.

**A warning before you overwrite someone's data.** The checkout dialog, the import page and the
Write mode switch say who else last changed the project's data, and when: "tina checked out
before-refund 4 minutes ago". It is a warning, not a lock. API:
`GET /projects/{slug}/last-change`.

**A demo in your browser.** The real app and API run in the page on sample data, at
`https://pt-perkasa-pilar-utama.github.io/testate/demo/`: take a state, break the data, check it out,
read the logs. Nothing leaves the tab, and a reload starts over.

**The table diagram draws the whole schema.** It used to draw only the first table above 40.
Each foreign key now runs from its own column to the column it references, and boxes fit their
widest line.

### Changed

- Testate names its own PostgreSQL connections `application_name = 'testate'`, so they are
  easy to tell apart in `pg_stat_activity`.
- An S3 endpoint over plain `http` always uses path-style addressing, whatever the adapter's
  `virtual_hosted` says (ADR 0004). A MinIO adapter over `http` with `virtual_hosted` on now
  addresses its bucket by path.
- Long cell values open in full in one dialog, with JSON over several lines and a copy button,
  in the grid, the query console and the diff.
- CI runs on Bun 1.4.2.
- A tester guide in English and Indonesian, under `docs/user-guide/`.

### Fixed

- An adapter route now checks that the adapter belongs to the project in the path, and every
  outbound connection uses the address netguard approved. An HTTPS endpoint keeps its host
  name, so TLS still checks it (ADR 0004).
- A caller limited to some projects no longer reaches instance-wide reads: instance jobs, the
  full health report, and instance audit rows go to an unscoped admin only.
- The project pickers and Home listed only the first 50 projects.
- A MongoDB browse no longer fails with "client was closed" when a checkout ends beside it.
- HEAD refreshes after a checkout even when you leave the States tab before it ends.
- The log file being written is never deleted by its own retention sweep.
- "New database" no longer picks the Inspect project by default.
- Calls made together on one SFTP connection no longer each open their own SSH session and
  leave all but one open.
- The compose MinIO comes from `pgsty`: `minio/minio` left Docker Hub.
- Dependencies past advisories: hono 4.13.12, brace-expansion 5.0.12, seroval, source-map-js,
  and in the pm2 smoke lockfile js-yaml 4.3.2, chokidar 4 and basic-ftp 6.2.2.

## 1.2.0

The query console completes what you type. Upgrading changes nothing on disk: no migration, no
new setting.

### New

**Completion and highlighting in the query console.** The SQL box is a CodeMirror 6 editor: it
completes keywords in the engine's dialect and the adapter's tables and columns, under their
schema, and colours what you wrote. The Mongo filter and pipeline complete operators on `$` and
the chosen collection's fields on a bare word, and the Collection box offers the collection names.
The completion data loads beside the editor, never in front of it. The editor is its own chunk,
fetched the first time a console is opened, so the app's own bundle stays the size it was.

### Changed

- The compose MongoDB for development publishes on 17017, not 27017, beside Postgres on 15432
  and MySQL on 13306, so it no longer collides with any other MongoDB on the machine. MongoDB's
  own default of 27017 stays where it belongs: in the adapter form and the protocol defaults.

## 1.1.1

One fix, for pointing a Testate container at a Supabase database.

### Fixed

- The direct Supabase host, `db.<ref>.supabase.co`, has only an IPv6 address. Docker Desktop's
  resolver drops it on a machine without IPv6, so the probe said the name does not resolve and
  sent the person to container names and `host.docker.internal`, neither of which applies. A
  dotted name that fails to resolve inside a container now leads with the IPv6-only cause and the
  provider's IPv4 endpoint: on Supabase, the Session pooler on port 5432.
- Where the resolver does return the IPv6 address, Linux Docker fails the connect with
  `ENETUNREACH`. The Postgres and MySQL engines reported that as a failed batch; it is now an
  unreachable host, like a refused connection.
- `docs/CONNECTING.md` said to use the direct Supabase host and avoid the pooler. It now says the
  reverse: the Session pooler on 5432 with user `postgres.<ref>` probes and restores cleanly; the
  transaction pooler on 6543 stays the one to avoid.

## 1.1.0

An audit row can show what was sent and what came back. Upgrading applies one migration on boot
and adds one retention setting with its default; nothing else changes shape.

### New

**The request and the response behind an audit row.** An admin opens them from the Audit screen,
request left and response right, as coloured JSON with a Copy button each. The API keeps both
bodies for any request that wrote an audit row, redacted before they are stored: a secret is
replaced whole (any key naming a password, token, secret, passphrase, authorization or cookie,
everything under `secrets`), an identifier keeps its first and last three characters (username,
email, user, host, ip), a password change keeps no body at all, and each body is cut at 64 KiB.
A failed request keeps its error envelope too. The bodies roll off on their own clock,
`retention.audit_payload_days` (default 30), apart from the rows, which keep their 365 and say
"expired" once the bodies are gone. `GET /audit-logs/{id}/payload` is admin only: a stored
response was masked by the column policies for whoever asked, not for whoever reads it.

### Fixed

- An unreachable file store answered "an unexpected error has occurred" with the reason hidden in
  a code. The message now says where and why: "the bucket exports at http://minio:9000 refused the
  connection", "files.internal:22 does not resolve", "ftp.local:21 did not answer in time".
- Six screens printed an API error raw, class name and all: home, a comparison, a state, the
  files of a store, the stores list, and the import screen. Each reads as one sentence now.

## 1.0.1

One fix, for the first thing a person does after the quick start: pointing Testate at a database.

### Fixed

- Inside a container, the chips under the Host field offered the container's own bridge address,
  which no database sits behind. A container offers only `host.docker.internal`, and only when the
  name resolves; a native install keeps its own addresses.
- A host that does not resolve, or a loopback address, was refused with the bare reason. The
  refusal now names the way out for the side of Docker Testate runs on: from a container, the
  database container's name on a shared network or `host.docker.internal` with
  `--add-host=host.docker.internal:host-gateway`; from the binary, this machine's address and
  the port the container publishes, or the loopback entry removed from the deny list.

### Changed

- The image is mirrored to Docker Hub as `snowfluke/testate`, under the same tags and the same
  digest, with its own signature. `docs/CONNECTING.md` gains the `docker run` form of the host
  alias, another machine on the network, and Testate running as the binary against a database in
  Docker.

## 1.0.0

The first release without a suffix. Upgrading from the beta keeps the volume: no migration was
added since.

### New

**A state has a page.** The list's names link to it. A rail names each database and how many
of its tables moved; the pane lists the tables with what each did against the parent state, in
rows added, removed and changed, and a changed table opens its own comparison. Past eight tables
the list takes a search and a sort. The page also says how the state was used: how many
checkouts and comparisons, and when it was last put back. A MongoDB database reads in
collections and documents there, as it does everywhere else.

**Snapshot sits in the project header, on every tab.** It takes every database, always; the
dialog is a viewfinder that lists them, with the name, notes and tags. Taking one runs a shutter
across the page and the snapshot starts when it closes. Edit and Delete sit behind a gear beside
it.

**A document store browses as its console does.** A MongoDB collection opens on the adapter's
own page, switches in place, and shows documents as key and value pairs. The grid filter matches
the typed form the grid shows, so an ObjectId, a Long or a date finds its document. In the query
console the Mongo sample fills every box from real documents, an answer comes back as coloured
JSON, and a saved or past query runs on a click. Results are bounded to the screen. There is no
CSV of documents.

**A comparison that finds nothing is not kept.** The job answers `moved: false` and leaves no
diff behind. The diff page shows only the databases and tables that moved, renders documents as
documents, and opens on the table you came from. The seed now carries a story: a baseline,
a failed refund, and the comparison between them, in every engine.

**A database joins only at the starting point.** Connecting a database, or repointing one, is
refused with `409 CONFLICT` unless HEAD stands on `init` with nothing changed since. The
Databases tab says so and offers the checkout. This is what keeps a snapshot project-wide: every
database in a project shares one history from one root.

**Deleting a project can leave the databases as they are.** The dialog fits one screen, lists
what each database would get, and a switch turns every step into "kept as is".

**Storage stands on its own.** A store is made from the Storage screen as object storage. Its
crumb runs from Storage to the open folder and never hands off to a project. An admin can open a
store for writes, and the batch bar moves, copies or deletes the ticked files; `POST
.../entries/copy` is the endpoint behind it. The seeded store holds an image.

**Every table owns its import.** Import opens from the table's row or from the grid, with sample
CSV and XLSX files beside the picker. The column panel is a table: column, what the file gives
it, how it is read, and its setting. A SHA hash takes a salt; an HMAC takes its secret. The
report counts what went in and what was rejected. Import from a store is gone.

**Checkouts read plainly.** The databases column is one line that opens the details; a failed
checkout offers Put back, Retry, and the sessions that block it; the repair counters appear only
when something failed.

**Smaller things a person will notice.** Help hides behind a (?) that opens on a click and moves
nothing. A back arrow sits beside every title under a project, and column names stand apart from
their types. Activity filters comparisons too. The masks screen takes one table at a time. The
adapter crumb switches to the project's other databases, a connection test answers in a
sentence, the tabs read States, Databases and Activity, and a screen reopens on the tab, view
and chip it was left on. The states screen gains a Compare button; its tree scrolls, opens on HEAD
and checks out from a node; a stash reads apart from a state and takes no editing. Fixture stands
beside Edit on a row, the checkout dialog folds the restore strategy away, the projects list says
who created each project, and the edit adapter dialog explains under its fields rather than in
its labels. Every sentence a person sees states one fact.

**The API and MCP.** `?wait=` now holds a snapshot, an archive import and a comparison the way
it holds a checkout. `run_readonly_query` takes a `mongo` operation. `GET /agent/guide` answers
for the caller's role. `POST /admin/reset-state` drains the dispatcher, wipes blobs, uploads and
imports, and records `reset_state.run`. `docs/SECURITY_STANDARDS.md` gains the ISO map and the
homepage a `security.txt`.

### Changed

- An agent token reaches `/mcp` and nothing else, the session routes included: off it the
  answer is `403`, and `401` once revoked. `get_job` refuses a viewer token like its
  neighbours, and a `resources/read` failure is a JSON-RPC error, `-32002` when the resource is
  missing.
- Instance-wide audit rows, the boot and the resets, are shown to admins only.
- The storage listing answers the limit that applied instead of `200` every time.
- The reset guard counts queued jobs as running.
- Changing an adapter's mode is an admin's, in either direction.
- The `@solidjs/signals` patch is gone: `2.0.0-rc.6` ships the fix.

### Fixed

- A retarget reclaims the orphaned blobs, and cannot fail a live init.
- A project with no database offered Take state; the "consistent snapshot" badge named the
  normal case.
- A click on a saved or past query did nothing.
- A job's progress label overflowed its column.
- A date past what `Date` can hold threw; it shows its digits. The diagram kept its selection on
  a canvas click.
- `reset:dev` removed the checkout along with the environment.

## 1.0.0-beta

The first beta. The number goes down from `1.1.0-alpha`: the alpha line ended at 1.1 and the
beta line starts at 1.0, so `1.0.0-beta` sorts after every alpha in the release list and in
`ghcr.io/pt-perkasa-pilar-utama/testate` tags is read as a name, not compared.

### New

**Ready for a public address, if it must have one.** Strangers share 120 requests a minute per
address under the API, health excepted. The session cookie carries the `__Host-` prefix behind
TLS on a root-path deploy. A new password cannot be on the common list.
`docs/SECURITY_STANDARDS.md` maps the controls to OWASP, the IEEE secure-design flaws and IBM's
practices, and lists what to do before exposing an instance.

**One starting point per project.** Connecting a database used to take a protected init state
of its own, so a project with four databases had four roots and a comparison could pair two of
them by mistake. A project now holds one `init` state that gains each database's baseline as it
connects; retargeting a database replaces its entry; deleting one keeps it. HEAD moves to the
starting point only while the project has no HEAD.

**The dashboard matches the project's homepage.** Near-black ground, one raised surface, teal
for what you can act on, the mark's green for identity, mono labels, tight headings. Every
screen under a project starts with a breadcrumb path. Take state and Check out are the two
solid teal buttons on the states screen.

**HEAD knows when the databases have moved off it.** A write session's first change or an
import marks it; a checkout or a snapshot clears it; "Check for changes" on the HEAD row diffs it
against the live databases and reports whether anything moved. The badge reads "HEAD · modified"
once it has, and Check out on that row goes quiet until then.

**One binary per platform.** Each release attaches a standalone executable for macOS on Apple
silicon, Linux on x86-64 and Windows on x86-64, with the dashboard and the migrations inside it.
See "Without Docker: one binary" in the README.

**Any S3-compatible store.** The S3 engine speaks to Amazon S3, Cloudflare R2, Google Cloud
Storage, Backblaze B2, MinIO and anything else that speaks the protocol; the README's table says
what to put in the endpoint field for each.

**Write mode is a strip under the grid toolbar** with Insert row, the foreign-key switch and End
write mode. The diff page's rail names each database and colours what moved, and opens on the
first table that did. Every action that finished in silence now says so.

### Fixed

- Signing in from `/login` left the address bar on `/login`.
- A succeeded job showed its last progress fraction for good, and a backup's phase read `tar`.
- A list of one said "1 file stores". The sessions table printed `::ffff:127.0.0.1`.
- A state created while the states list was open never appeared until a reload.
- Two Solid diagnostics on every dialog dismissed with Escape or the ✕.
- A checkout or a comparison watched from Activity finished without the project header hearing
  of it: HEAD kept its old state and `modified` stayed put until a reload.

## 1.1.0-alpha

### Breaking

**The default port moves from 3000 to 7378, and the dev server from 5173 to 7379.**

Port 3000 is the default for Next, Rails, Express and most of the JavaScript world, and 5173 is
Vite's, so Testate collided with whatever else you were running. It now uses two ports that IANA
does not assign and nothing else reaches for by habit.

Nothing changes if you set `PORT` yourself. If you rely on the default, the container's internal
port moved, so the mapping has to move with it:

```diff
-  ports: ["3000:3000"]
+  ports: ["7378:7378"]
```

You can keep reaching it on 3000 from outside by mapping `3000:7378`, and `PORT=3000` still works
if you would rather not move at all.

### New

**The sidebar folds away.** It takes 15rem whether or not you are using it, which on a grid with
twenty columns is the difference between reading a row and scrolling for it. The choice is
remembered per browser.

**Action columns stay put.** Edit and Delete used to scroll off the right edge of a wide table, so
you found the row you wanted and then scrolled back to act on it. The column is frozen in all
thirteen tables that have one.

## 1.0.2-alpha

Published for `linux/arm64` as well as `linux/amd64`.

Earlier releases were amd64 only, so Apple Silicon and ARM servers ran the image under emulation:
slower, and with Bun and SQLite that is a failure mode of its own rather than only a delay. Docker
said so on every run:

```
WARNING: The requested image's platform (linux/amd64) does not match the detected host platform
(linux/arm64/v8) and no specific platform was requested
```

Each architecture is now built and slimmed on a runner of its own architecture, boots on that
architecture before anything is pushed, and the two are joined into one manifest list. The same tag
serves both, so nothing changes about how you pull it.

## 1.0.1-alpha

Republishes 1.0.0-alpha, whose image could not start.

`docker-slim` dropped `/data` from the published image. The directory is empty there, because the
app writes into it at runtime and the volume hides it, so nothing touched it while the slimmer
profiled the container. A fresh named volume inherits the ownership of the path it covers, so with
no `/data` in the image Docker created the mount point as root, the container ran as `bun`, and boot
refused:

```
Testate refused to start
TESTATE_DATA_DIR is not writable: /data/blobs (EACCES: permission denied, mkdir '/data/blobs')
```

Only the published artifact was affected. Local builds and the CI image job build the unslimmed
image, where `/data` has always been present and owned by `bun`. The deploy workflow now puts the
directory back after slimming.

Do not use 1.0.0-alpha. It cannot boot against an empty volume, which is every first install.

## 1.0.0-alpha

First release. Testate snapshots the databases behind a system under test, puts them back on
demand, and shows what changed in between.

```sh
docker pull ghcr.io/pt-perkasa-pilar-utama/testate:1.0.1-alpha
```

The [README](README.md) walks through install, first boot, and connecting a database in three
situations: a container beside Testate, a process on the host, and a managed instance.

### What works

**Snapshots.** A state holds data, not schema. Testate takes one across every database in a project
and restores the one you pick, then reports what happened per database.

**Diffs.** Compare two states, or a state against the live database. The summary says how many rows
moved. Drill into a table to see which ones.

**The grid.** Filter, sort, page by keyset, follow a foreign key into the next table. Turn on write
mode to edit rows, and Testate stashes the table before the first write.

**SQL.** A read-only console with saved queries, so the check you run after every reset stays where
you left it.

**Fixtures.** Upload a CSV or XLSX, map the columns, dry-run it, then import. Rejected rows come
back as a file you can fix and re-import.

**Agents.** Testate speaks MCP. Point Claude or any MCP client at `/api/v1/mcp` with an agent token
and it can read schemas, page rows, run read-only queries, and extract fixtures. It gets no write
tool, and column policies mask values before the agent sees them.

**Pipelines.** Every screen sits on the REST API. `POST /projects/{slug}/checkouts` resets a
database before a test run. The endpoint matrix is in
[docs/api-specs](docs/api-specs/_index.md), and a running instance serves the same contract at
`/api/v1/openapi.json`.

### Engines

| Tier     | Engines                    | What you get                                          |
| -------- | -------------------------- | ----------------------------------------------------- |
| Tabular  | PostgreSQL, MySQL, MariaDB | view, snapshot, checkout, diff, extract, edit, import |
| Document | MongoDB                    | view, snapshot, checkout, diff, extract               |
| Files    | S3, SFTP, FTP              | view, download                                        |
| REST     | any HTTP API               | saved requests, hooks around checkouts                |

Every engine in that table is real. None of them is a stand-in.

### Why alpha

The product works and the tests say so: 336 unit tests, contract suites against every engine, and a
browser suite covering 150 user stories. What it lacks is mileage. Nobody has run it against a
system it did not expect.

Three limits are worth knowing before you install it. Testate resets databases one after another,
not together, so keep the app idle while it runs. It only touches databases you add to it, and it
cannot warn you about the ones you forgot. Microservices are untested, and the limits compound
there.

The README has the full list, and each entry says what to do about it.

### Known issues

Testate ships a one-line patch to `@solidjs/signals`. A node kept a stale transaction stamp after
committing, which made the scheduler spin forever on the data grid. In a development build that
throws. In production it hangs the tab.

The patch is in [patches/](patches/README.md) with the evidence. The same fix is upstream as
[solidjs/solid#3143](https://github.com/solidjs/solid/pull/3143). It goes away when a Solid release
carries it.

### Requirements

Docker 24 with Compose v2, one CPU, 1 GiB of RAM, and a volume for `/data`. Testate needs a route
to every database you point it at. It runs on your own network, and nothing leaves it.
