# deployment-data

What crosses between the two Convex deployments (B07 §2, §3, §5): the seed that fills production
from a snapshot of dev once, the refresh that copies production's refresh set onto dev, `verify`
and the census that check them, and the environment preflight. Every table's ruling lives in
`packages/convex/rulings/tableRulings.ts`; this package applies it.

**Only `import-data`, `empty-production`, `run-function` and `set-variables` write to a
deployment**, each only to the one it names and proves. Every other command, `read-group-mail` among
them, reads a file or a deployment and writes a new file, refusing a path that exists.

**Files stay outside the repository.** A snapshot, a seed and an export hold everyone's data. Run
every command from the folder that holds the files, outside the repository, as `pnpm --dir <the
repository> --filter @skating/deployment-data <command> -- …`: pnpm can't find the workspace from
outside it without `--dir`, and it keeps that folder as `INIT_CWD`, from which a relative path is
taken (`pnpm --filter` itself runs in this package's folder). An output inside the repository is
refused, in whatever letter case it is reached, and so is one whose folder doesn't exist, before any
work; the root `.gitignore` ignores `*.zip` and `*.partial` too. A missing input stops naming the
path it looked for, and a `.partial` (or an export's `.partial.zip`) left by a stopped run stops the
next one, named: delete it once no other run is writing it. When the launch is done, delete every
snapshot and export and check they are gone (B07 §3.6).

**Output is counts only.** B07-5 runs the refresh in a public repository's workflow, so no command
prints a row, a name, an email or an id. The one exception is a profile id in a crossing row that is
neither the founder's nor one to re-point: the census lists each (it is the founder's call), and the
seed stops naming it.

## Commands, in the order the launch runs them

Below, `<cmd>` is `pnpm --dir <the repository> --filter @skating/deployment-data`, run from the
files' folder.

**Everything run by hand on the day goes through this package**, never the Convex CLI by hand: CLI
1.50 needs a `package.json` naming convex in the folder it runs in, so a bare `convex run`, `convex
env`, `convex export` or `convex import` from the files' folder fails. Each command runs the CLI as
the preflight does: from an empty temporary folder (that `package.json`, no env file), without
`REFRESH_SOURCE_KEY`, `CONVEX_DEPLOY_KEY`, `CONVEX_DEPLOYMENT_TOKEN`, `CONVEX_DEPLOYMENT` or the
self-hosted pair in its environment, with `--deployment <its own name>`. Before anything is read or
written, the deployment that answers is proven to be the one named and of the tier's type (the probe
below); an *Ignoring `--…`* line from the CLI stops the run. Each says what it is about to do first.

The loaders are not this package's: they take `--prod` and prove the deployment that answers by
its own tier and name before their first write (`scripts/run-log/README.md`'s *The target*,
D473), and a shell script's single call goes through `run-log call`, never `convex run` by hand.

- `export-data -- --tier <production|dev> --deployment <name> --out <file.zip>`: without file
  storage, into `<file>.partial.zip`, moved into place when the CLI has finished (removed if it
  fails). An existing output or partial is refused first.
- `read-group-mail -- --tier <production|dev> --deployment <name> [--since <YYYY-MM-DD>] --out
  <file.jsonl>`: the group emails the deployment has archived (`groupMail`, B08 §9), oldest first, one
  JSON line each: `receivedAt`, `status`, `group` (its name, or null when none matched), `fromName`,
  `fromEmail`, `subject`, `text`, `textCut` and `headers`; a field the archive doesn't hold is absent,
  so a row that isn't `stored` has no text. `--since` starts at that day's midnight, UTC. It writes
  nothing to the deployment: it reads by `convex run --inline-query`, a read-only query, 40 rows a
  page, and never touches the mail provider, whose reading key stays on Convex. Lines go to
  `<file>.partial`, moved into place after the last page (removed if it fails); an existing output or
  partial is refused first. It prints counts by status and by group. **The file is people's private
  mail**: outside the repository like every output, readable by you alone, and deleted when done.
- `import-data -- --tier <production|dev> --deployment <name> --file <file.zip>`: onto production in
  the CLI's default mode, which refuses any table that exists, and only a seed (one profile row at
  most); onto dev with `--replace`, and only a refresh's ZIP (every table it lists in the refresh
  set), so a full export can never replace dev's own tables. Before it writes, it prints `about to
  import into <type> deployment <name>: <file>, <n> table(s), <n> row(s)`, and on production how
  many tables production lists now. Onto production it passes no `--yes`: an import into empty
  tables asks nothing, and with another import still running there the CLI refuses to start a
  second (it can't ask without a terminal) rather than start one. Dev's passes `--yes`, which
  answers the confirmation of the tables it replaces. A failure is read from the CLI's own words:
  - *Import is continuing to run on the server*: `The import is still running on …`: wait for it on
    the dashboard (Data lists snapshot imports and their state) before doing anything else;
  - *There is already a snapshot import in progress* then *(Start another import?)*: `Nothing was
    started: another import is still running on …`, the same wait;
  - *Importing data from … failed*: the import ended, writing nothing (an import is all or nothing);
    on production it then lists the tables again and says whether production is still empty (*it
    lists no tables*) or may not be (*now lists N table(s)*), or that it couldn't tell;
  - anything else, a killed command among them: `The import may still be running on …`: look for
    one in progress on the dashboard and wait for it before doing anything else.

  The rule is `src/importOutcome.ts`, which the refresh workflow's own import reads too. *Still
  empty* is never said while an import may still be running. A table of ours keeps its name
  through the redaction even where the CLI quotes it (`Table auditBodyLinks already exists`).
- `empty-production -- --tier production --deployment <name>`: deletes every table on production,
  only while it has never been deployed (`convex function-spec` lists no function), for a cutover
  abandoned after the seed's import. The empty-tables mode refuses a table that exists even with no
  rows, so the tables must go, not only their rows: it imports a ZIP listing no table with
  `--replace-all`, which on a deployment with no schema deletes every table, then lists the tables
  again (none). A deployed production is refused: after the first deploy the cutover is done.
- `run-function -- --tier <production|dev> --deployment <name> --function <module:export> [--args
  <json object>]`: `convex run` (never `--push`), its result printed as the CLI gives it.
- `set-variables -- --tier <production|dev> --deployment <name> [--set <NAME>]… [--unset <NAME>]…`:
  one change. Every set and every unset goes in a single `convex env set --force`, whose dotenv lines
  on standard input the CLI applies in one update call: a set with its value, an unset as an empty
  value, which the code reads as unset (`||` defaults). Each emptied name is
  then removed; if a removal fails it says the change is made and which name to unset again. The
  names are checked before any value is asked for: each one the code reads, once, not a secret (a
  name holding `SECRET`, `_KEY` or `TOKEN`: set those on the dashboard), not one the tier never sets;
  `DEPLOYMENT_TIER` must be the tier. Each value comes from a hidden prompt on a terminal, or one
  line each on standard input in the order given, never an argument; only names are printed. It
  ends by listing the names again: each set is there, each unset gone. For example, dev's own
  imagery names (`FLY_IMAGE` names the cutter image in the registry of the app dev cuts on):

  ```sh
  <cmd> set-variables -- --tier dev --deployment <dev's name> --set R2_BUCKET --set FLY_APP --set FLY_IMAGE
  ```

These are for the founder's hand. B07-5's workflow keeps its own import and export steps with dev's
deploy key: the commands strip every deploy key, so in a job with no `convex login` they would have
no credential.

1. **Preflight** (§3.1): the variables a tier needs against the names set on a deployment.

   ```sh
   <cmd> preflight -- --tier production --deployment <production's name>
   <cmd> preflight -- --tier dev --deployment <dev's name>
   <cmd> preflight -- --tier production --deployment <production's name> --launch
   ```

   The deployment is named by its own name (`happy-animal-123`, as the dashboard shows it); `--prod`,
   `prod`, `dev`, `local` and `team:project` references are refused, since the CLI resolves those
   against a project, an env file or a key. The CLI runs from an empty temporary folder (a
   `package.json` naming convex, no env file) without `REFRESH_SOURCE_KEY`, `CONVEX_DEPLOY_KEY`,
   `CONVEX_DEPLOYMENT_TOKEN`, `CONVEX_DEPLOYMENT` and the self-hosted pair in its environment. It is
   asked first for `DEPLOYMENT_DATA_PREFLIGHT_PROBE`, a name never set: its *not found (on <type>
   deployment <name>)* must name the deployment given and the tier's type (`prod` for production),
   and the report opens with `checked <type> deployment <name>`. An *Ignoring `--…`* line, another
   name or type, or a probe that is set stops the run (the probe's value is never shown). Then
   `convex env list --names-only`, read only as lines that are names; no value reaches it. Every
   variable has a level on each tier, and all three lists always print:

   - **required**: an unset one fails the run;
   - **owed by launch**: listed as still owed, and fails only under `--launch`, production's last
     check before the doors open (`--launch` on dev stops);
   - **optional**: listed with what is off without it.

   `R2_BUCKET` and `FLY_APP` are required on dev, since unset they would default to production's,
   which dev refuses (B07 §2.3). The switch that let dev write production's shared data until the
   cutover, `DEV_WRITES_SHARED_DATA`, is gone from the code; left set somewhere, it is warned about
   as a name the code doesn't read, and deleted on the dashboard (`set-variables` takes only names
   the code reads).

   It also fails on a proof-only knob that is set and on a dev-only one on production; warns on a name the code doesn't read and a half-set pair; and always prints the one check it
   can't make (Clerk's delivery stays on while `AUTH_FROM_EMAIL` is unset). The list is
   `src/variables.ts`; `packages/guards` holds it equal to what the backend reads.

2. **Snapshot of dev** (§3.2.5), after the quiesce, clean-up and experiments of §3.2; it starts the
   freeze on dev that the first production deploy ends (§3):

   ```sh
   <cmd> export-data -- --tier dev --deployment <dev's name> --out dev.zip
   ```

   The filter stops on `_components/` (delete the dead components first) and on `_storage/`.

3. **Census** (§3.2.6), over the snapshot:

   ```sh
   <cmd> census -- --snapshot dev.zip --founder <id> --repoint <id,id>
   ```

   Everything that would stop the seed, in one run, and exit 2 on any:

   - every profile reference a crossing row would carry, grouped by profile; any id but the
     founder's and the staff he re-points is listed with its role on dev. Re-point ids are numbered
     by their place in `--repoint`, never shown; one given twice stops;
   - every field that would still name a row that won't cross, with its count;
   - each §3.2 condition the snapshot shows, with its count and how to settle it (`not quiet (§3.2):
     <what>: <n>; <how>`): pending group mail, running imports, attempts still cutting, imagery mail
     queued, undrained library and geo-mark queues (a mark queue row is also its chain's lease),
     unmerge locks, and Corpus job runs mid-phase;
   - **drawings left on dev**, by the drawer's role there (counts only). One by an admin or moderator
     who isn't carried is a finding: production would start without it and every row about it.
     Carry that person (`--repoint`), or accept the loss with `--leave-staff-drawings` on both the
     census and the seed;
   - **chunked audit snapshots**: an id cut across two parts is re-pointed whole (the founder's
     needs nothing), and counted. One missing a part can't be read for its profile ids and is a
     finding: if dev holds the part, the export was cut short, so take the snapshot again; if dev
     lacks it too (dev can't read that snapshot either), pass `--leave-incomplete-audit` to both
     commands, which leaves its parts on dev, counted, and carries its action and links (the action
     then reads as having no snapshot, as a merge's does).

4. **Seed** (§3.3):

   ```sh
   <cmd> seed -- --snapshot dev.zip --out seed.zip \
     --founder <id> --repoint <id,id> --founder-clerk <subject> --target-empty
   ```

   `--target-empty` before production's first deploy, and it needs `--founder-clerk`, the subject of
   his user on production's Clerk, made first (§3.1), which the seed writes onto his row; otherwise
   `--target-tables <file>` from the `tables` command. Besides the per-table counts it prints the
   drawings left on dev by the drawer's role, the library and Corpus queue counts it moved for them,
   each field that dropped rows (rows) or cleaned lists (entries), and the chunked snapshots' line.
   A reference the rulings treat on a refresh alone (a body, landmark or run merged into or born of
   one that stays on dev, a place name placed by such a landmark, the season watch's roster and
   records, the July pass's list) stops the census and the seed, each field with its count and what
   to settle on dev; `--clean-references` on both treats each as a refresh does, counted. Then:

   ```sh
   <cmd> import-data -- --tier production --deployment <production's name> --file seed.zip
   <cmd> export-data -- --tier production --deployment <production's name> --out prod.zip
   ```

   both **before the first deploy**, and:

5. **Verify** (§3.3.3): `<cmd> verify -- --expected seed.zip --actual prod.zip` compares every
   table's rows, ids, creation times, content (key order aside, numbers as written) and table number,
   so it also shows that every table the seed left empty is empty. Exit 1 on any difference. After
   the first deploy production's crons write tables of their own; compare then with `--seed-set`
   (only the tables the seed carries). A table name in `--tables` that neither export holds stops
   the run. Then the Inbox seed is re-applied on dev (`scripts/seed-inbox`): only now, with the seed
   file written.

6. **Refresh** (§5, B07-5). The `tables` and `refresh` commands read a deployment's key from
   `REFRESH_SOURCE_KEY` and nothing else, and never pass it to a child process. It is never named
   `CONVEX_DEPLOY_KEY`: the Convex CLI prefers that over `--deployment`, in a job that also imports
   into dev. For the refresh it is production's read key (`deployment:data:view`); the refresh reads
   production through `/api/v1/data/sync` alone and never asks it for its table numbers. An empty
   table's number comes from dev's own list, either written by `tables` (dev's key, which calls
   `getTableMapping`) or, with no mapping call at all, the `_tables` list of a dev export:

   ```sh
   <cmd> refresh -- --url <production url> --target-tables dev.zip --out refresh.zip --staff <id,id>
   ```

   `imports -- --url <deployment url>` (its key from `REFRESH_SOURCE_KEY` too) prints `imports in
   progress: N`, read from the list `convex import` itself checks before it starts one
   (`_system/cli/queryImport:list`, counting `in_progress` as the CLI does), and exits 2 for any; a
   state it doesn't know, or a list it can't read, stops it. The refresh workflow asks it, with dev's
   key, before it changes dev and again right before its import, since the import's `-y` (like
   `import-data`'s `--yes` onto dev) would start a second import beside one running.

   `--staff` is required: production's staff profile ids (the founder's, each moderator's), each
   checked as an id from the profiles table, whose drawn bodies come to dev; `--staff none` keeps
   every drawing on production, and leaving it out stops the run. Anyone else's drawing stays on
   production with its bays and every row naming either at the top level (a put-in loses only the
   bay), and the library's counts lose its share. Pass tasks, legacy report put-ins and the backfill
   run are dropped on every refresh too. Nothing that crosses names a row that didn't: a reference
   deeper in a row to a dropped row drops that row or loses its list entry, at any depth (plan §2.1).
   Every reference a refresh judges has a treatment (`references.test.ts` holds the rulings to it), so
   no row anyone makes on production can stop a refresh for good: a body or landmark merged into a
   dropped one goes too (read to a fixed point, so a chain goes whole), and the season watch's roster
   and records lose the entry, counted by entries. Each table is read after the tables its drops depend on; asked for alone, a
   table reads those without writing them (`read for what they drop, not written: …`). Each table's
   line adds `N by rule`, `N with a dropped row`, `N dropped` and `N changed`; then the drawings left
   off, the library and Corpus queue counts adjusted, and each field that dropped rows or cleaned
   list entries, with its count. A refresh-set table missing from dev's list stops the run, named, and so does a
   table named twice in `--tables`. Only the refresh set is ever asked for: the allowlist is checked
   in the function that builds each request, and an answer naming another table stops the run.

   Then, on dev, with the Inbox seed cleared first (by hand as below; the workflow does the import
   and export with its own steps and dev's deploy key):

   ```sh
   <cmd> import-data -- --tier dev --deployment <dev's name> --file refresh.zip
   <cmd> export-data -- --tier dev --deployment <dev's name> --out dev-after.zip
   <cmd> verify -- --expected refresh.zip --actual dev-after.zip --refresh-set
   ```

   The refresh ZIP is production's side, already through the transforms, drops and cleaning and
   under dev's numbers, so `--refresh-set` compares it with dev as it is, over the tables it lists,
   numbers included. No step needs a full export of production, and an expected side that lists a
   table a refresh never writes (any full export) is refused with what to give instead. Take the dev
   export right after the import, before the Inbox seed and the rebuilds; then the only tables that
   may differ are those dev's own running jobs write in between: the weather caches and alerts
   (`weatherCache`, `weatherForecastCache`, `weatherAlerts`, and the hourly hazard-weather refresh),
   `waterBodies` (body summaries swept as they come due) and the Bodies library's tables
   (`bodyLibraryQueue`, `bodyLibraryRows`, `bodyLibraryCounts`, as its queue drains). Any other
   difference is a failed import.

   **Dev's Pre-Season Pass after a refresh.** Production's pass tasks never come and the import
   deletes dev's own, so dev's pass row keeps its counts with no tasks behind them. **Decisions made
   on dev's pass tasks are lost.** To bring the pass back on dev, in this order: delete dev's
   `corpusPasses` row for the season (an open row makes the rollover do nothing); run
   `corpusPasses:startNow` with `run-function -- … --args '{"season": "<season>", "dryRun": false}'`,
   which recomputes `hazardRecurrence` from dev's own hazards and files the tasks again; then
   `corpusTaskJobs:repair`, which confirms `corpusTaskCounts`.

## What the files look like (read from a local backend's export, 2026-12-17)

- `_tables/documents.jsonl` lists `{"name","id"}` for every table; a fresh deployment's schema push
  numbers its tables from 10001 in name order. A row's id carries its table's number.
- Each table has `documents.jsonl` and `generated_schema.jsonl`, the latter exactly `"uniform"`.
  Without it the import refuses `$bytes`; with it, the import reads `2.0` as a float and `2` as an
  int64, so a float field rewritten as `2` fails the schema. The filter writes rows as read unless it
  changes them, and then through a parse that keeps every number's text.
- Entries are deflated with data descriptors and ZIP64 extra fields.
- `import --replace` with a table whose number differs on the target **replaces the table under the
  incoming number** (proven: `regionStats` moved from 10116 to 10300, its id kept). So the commands
  stop only when an incoming number belongs to *another* table on the target, naming both.

## The proof (throwaway local backends, 2026-12-17)

- A synthetic dev snapshot with one case of every row rule, cascade, transform, re-point (declared
  fields and `any` fields) and refusal, imported into an empty backend and exported from it, so the
  filter read a real export. The census and the seed stopped on the unknown moderator until he was
  re-pointed, and on a pending group message; the seed then imported into an empty backend, a schema
  push validated every carried row, and `verify` found all 153 tables equal (27 rows).
- The refresh read 63 tables from that backend into a ZIP, `import --replace` put it on a second
  backend holding the seed plus a dev-only row, and `verify --refresh-set` found all 63 equal;
  seed-only tables were untouched.
- At size: a 113 MB `weatherDays` (172,000 rows, 40 MB zipped). Seed 3 s, 212 MB peak; import into an
  empty backend, schema push and `verify` equal (13 s, 238 MB). Refresh of the 63 tables over the sync
  endpoint 14 s, 758 MB peak (each sync page is parsed whole); `import --replace` and `verify` equal.

**The review round** (same day): an unkind fixture (pass tasks, a place name on a skater's drawing,
a derived put-in and the backfill run, each with audit rows; a drawing staff had accepted; a chunked
audit snapshot; library counts including the drawing; the founder's new fields; home paths in a run's
notes, failures and error) through a real export: census clean, seed 42 of 81 rows, every audit row
about a dropped row kept off, 24 counts moved or dropped, all 153 tables equal after import and a
schema push. A snapshot with §3.2's conditions, and one with an id cut across two parts, each stopped
in one message. A refresh with `--staff` left the skater's drawing, its bay and rows, the pass tasks
and the derived marker on production; imported with `--replace` into the seeded backend, all 63
tables equal and the seed-only tables untouched. A relative `--out` from the package folder was
refused as inside the repository; from the files' folder it landed there.

**The third round** (same day, at this README's commit), every command run from the files' folder
as `pnpm --dir <repo> --filter …`: a fixture adding a pair task and a geometry link to the skater's
drawing, a duplicate candidate naming it, and a finished Corpus job run, through a real export. The
census was clean (exit 0); its variants each failed it in one run: an id cut across two parts
re-pointed (`1 profile id(s) re-pointed across a cut`, clean), a missing part (clean with
`--leave-incomplete-audit`), an uncarried admin's drawing (clean with `--leave-staff-drawings`), and
three conditions not quiet, each with how to settle it. The seed (42 of 83 rows; the pair task and
the link dropped, the candidate list cleaned) imported in the CLI's default mode with `--yes` into an
empty backend, a schema push validated it, and `verify` found all 153 tables equal; the same import
again was refused (*Table auditBodyLinks already exists*). The refresh stopped without `--staff`;
with it, imported with `--replace --yes`, `verify --refresh-set` found the refresh ZIP and a dev
export taken after it equal on all 63 tables, and refused the snapshot as the expected side. The
`export-data` and `import-data` functions drove the real CLI on local backends (the probe answered by
a stand-in, `--deployment` left out): an export moved into place, a second refused; a seed imported
onto the production stand-in and refused the second time, the error reaching the operator; a
refresh ZIP imported onto the dev stand-in. Each import printed its plan line first. A seed with a
row the import can't parse failed on an empty backend, which then listed no tables (*Production is
still empty*), so a failed import there was all or nothing; the seed refused a second time ended
*Production now lists 153 table(s)*. Their refusals ran as commands: a reference name, an
output in the repository or in a missing folder, `--prod`, a full export to either tier. Through
`pnpm --filter`, any non-zero exit (the census's 2) reads as pnpm's 1.

**The fourth round** (2026-12-17, at this README's commit), the new commands' functions driving the
real CLI on local backends as above. `run-function` ran a query on both stand-ins, printing its plan
line first. `set-variables` made the handover in one `env set` (two set, one unset, which was
already unset and said so), and undid it; the names listed after matched. On a backend with
`auditBodyLinks` already there, `import-data` was refused with the table's name intact through
redaction. Without `--yes`, a production import into an empty backend ran to the end with no prompt.
`empty-production` deleted every table (153) on a backend with no functions, then the seed imported
there again, and refused a backend with functions deployed. A fixture with a waterBodies tombstone
merged into a member's drawing, and a Seasons roster naming that drawing, failed the census and the
seed, each dangling line naming its field and what to do. With `--clean-references` both were clean,
and the seed dropped the tombstone and took the drawing out of the roster (43 rows). The seed was
imported without `--yes` onto the emptied production stand-in, and `verify` found all 153 tables
equal. A refresh from there ran with `--staff none` after rows were added on production: a member's
drawing, a two-step merge chain into it, and a roster version naming it. The refresh dropped the
chain (`waterBodies.mergedIntoId: 2`), cleaned both roster lists (1 each), and stopped on nothing.
Imported into the dev stand-in, `verify --refresh-set` found all 63 tables equal.

Not proven for `export-data` and `import-data`: the probe and `--deployment` against a **cloud**
deployment (a local backend has no such name, and none was contacted), the sign-in by hand
(`convex login`), whether a cloud production import without `--yes` asks anything a local one
doesn't, and whether a cloud import is all or nothing as the local one was. The same goes for
`empty-production`, `run-function` and `set-variables`. No import was left running on a backend, so
the *still running* and *may still be running* messages are proven only by tests, against the CLI's
own text.

Not proven here: the sync endpoint and the table mapping on a **cloud** deployment with a view-only
key (the rehearsal of 2026-12-15 read cloud pages with an admin key), and a refresh while production
is writing (each table is read to `upToDate` on its own, so two tables can be read at different
moments).
