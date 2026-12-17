# deployment-data

What crosses between the two Convex deployments (B07 §2, §3, §5): the seed that fills production
from a snapshot of dev once, the refresh that copies production's refresh set onto dev, `verify`
and the census that check them, and the environment preflight. Every table's ruling lives in
`packages/convex/rulings/tableRulings.ts`; this package applies it.

**Only `import-data` writes to a deployment**, and only to the one it names and proves. Every other
command reads a file or a deployment and writes a new file, refusing a path that exists.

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

**Exports and imports go through `export-data` and `import-data`**, never the Convex CLI by hand.
Each runs the CLI as the preflight does: from an empty temporary folder (a `package.json` naming
convex, no env file), without `REFRESH_SOURCE_KEY`, `CONVEX_DEPLOY_KEY`, `CONVEX_DEPLOYMENT_TOKEN`,
`CONVEX_DEPLOYMENT` or the self-hosted pair in its environment, with `--deployment <its own name>`.
Before anything is read or written, the deployment that answers is proven to be the one named and of
the tier's type (the probe below); an *Ignoring `--…`* line from the CLI stops the run.

- `export-data -- --tier <production|dev> --deployment <name> --out <file.zip>`: without file
  storage, into `<file>.partial.zip`, moved into place when the CLI has finished (removed if it
  fails). An existing output or partial is refused first.
- `import-data -- --tier <production|dev> --deployment <name> --file <file.zip>`: onto production in
  the CLI's default mode, which refuses any table holding rows, and only a seed (one profile row at
  most); onto dev with `--replace`, and only a refresh's ZIP (every table it lists in the refresh
  set), so a full export can never replace dev's own tables. Both pass `--yes`, the CLI's
  confirmation, which a child without a terminal can't give otherwise. Before it writes, it prints
  `about to import into <type> deployment <name>: <file>, <n> table(s), <n> row(s)`, and on
  production how many tables production lists now. A failed import onto production ends by saying
  whether production is still empty (*it lists no tables*) or may not be (*now lists N table(s)*:
  clear every table before trying again), or that it couldn't tell.

These two are for the commands the founder runs by hand. B07-5's workflow keeps its own import and
export steps with dev's deploy key: both commands strip every deploy key, so in a job with no
`convex login` they would have no credential.

The functions run by hand on the day (`convex run` for the rebuilds) still name their deployment:
unset the variables above for the day (check by name only: `env | grep -o '^CONVEX_[A-Z_]*='` prints
nothing), run from a folder with no `.env.local` or `.env`, and pass `--deployment <its own name>`.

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

   `R2_BUCKET` and `FLY_APP` on dev go by `DEV_WRITES_SHARED_DATA`. Until the cutover dev uses
   production's names, set or by default, and gets its own at the handover, in the same step that
   unsets the switch (B07 §2.3). So while the switch is set they are listed as owed at the handover
   and don't fail; once it is gone they are required, since unset they would default to production's.

   It also fails on a proof-only knob that is set and on `DEV_WRITES_SHARED_DATA` on production;
   warns on a name the code doesn't read and a half-set pair; and always prints the one check it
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
   each field that dropped or cleaned rows, and the chunked snapshots' line. Then:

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

   `--staff` is required: production's staff profile ids (the founder's, each moderator's), each
   checked as an id from the profiles table, whose drawn bodies come to dev; `--staff none` keeps
   every drawing on production, and leaving it out stops the run. Anyone else's drawing stays on
   production with its bays and every row naming either at the top level (a put-in loses only the
   bay), and the library's counts lose its share. Pass tasks, legacy report put-ins and the backfill
   run are dropped on every refresh too. Nothing that crosses names a row that didn't: a reference
   deeper in a row to a dropped row drops that row or loses its list entry, as at the seed (plan
   §2.1), and one the rulings give no treatment stops the run once the set is read, every such field
   named with its count. Each table is read after the tables its drops depend on; asked for alone, a
   table reads those without writing them (`read for what they drop, not written: …`). Each table's
   line adds `N by rule`, `N with a dropped row`, `N dropped` and `N changed`; then the drawings left
   off, the library and Corpus queue counts adjusted, and each field that dropped or cleaned rows,
   with its count. A refresh-set table missing from dev's list stops the run, named, and so does a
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
   `corpusPasses:startNow` with `{ "season": <season>, "dryRun": false }`, which recomputes
   `hazardRecurrence` from dev's own hazards and files the tasks again; then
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

Not proven for `export-data` and `import-data`: the probe and `--deployment` against a **cloud**
deployment (a local backend has no such name, and none was contacted), the sign-in by hand
(`convex login`), whether the production import's confirmation differs on a cloud production
deployment, and whether a cloud import is all or nothing as the local one was.

Not proven here: the sync endpoint and the table mapping on a **cloud** deployment with a view-only
key (the rehearsal of 2026-12-15 read cloud pages with an admin key), and a refresh while production
is writing (each table is read to `upToDate` on its own, so two tables can be read at different
moments).
