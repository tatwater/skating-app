# deployment-data

What crosses between the two Convex deployments (B07 §2, §3, §5): the seed that fills production
from a snapshot of dev once, the refresh that copies production's refresh set onto dev, `verify`
and the census that check them, and the environment preflight. Every table's ruling lives in
`packages/convex/rulings/tableRulings.ts`; this package applies it.

**Nothing here writes to a deployment.** Each command reads a file or a deployment and writes a new
file, refusing a path that exists. Imports and exports are the Convex CLI's, run by the founder (or
B07-5's workflow) on the files these commands write.

**Files stay outside the repository.** A snapshot, a seed and an export hold everyone's data. A
relative path is taken from where the command was run (pnpm's `INIT_CWD`; `pnpm --filter` itself runs
in this package's folder), an output inside the repository is refused, and the root `.gitignore`
ignores `*.zip` and `*.partial` too. A missing input stops naming the path it looked for, and a
`.partial` left by a stopped run stops the next one, named: delete it once no other run is writing
it. When the launch is done, delete every snapshot and export and check they are gone (B07 §3.6).

**Output is counts only.** B07-5 runs the refresh in a public repository's workflow, so no command
prints a row, a name, an email or an id. The one exception is a profile id in a crossing row that is
neither the founder's nor one to re-point: the census lists each (it is the founder's call), and the
seed stops naming it.

## Commands, in the order the launch runs them

Run with `pnpm --filter @skating/deployment-data <command> -- …` from the folder that holds the
files (outside the repository), with `--dir <the repository>` if pnpm can't find the workspace from
there.

**The Convex CLI by hand** (`export`, `import`, `env`): unset `CONVEX_DEPLOY_KEY`,
`CONVEX_DEPLOYMENT_TOKEN`, `CONVEX_DEPLOYMENT`, `CONVEX_SELF_HOSTED_URL` and
`CONVEX_SELF_HOSTED_ADMIN_KEY` for the day (check by name only: `env | grep -o '^CONVEX_[A-Z_]*='`
prints nothing), run it from a folder with no `.env.local` or `.env`, and name the deployment with
`--deployment <its own name>`. `export` and `import` print a dashboard link naming the deployment
that answered; a line starting *Ignoring `--prod`* means the CLI chose another: stop.

1. **Preflight** (§3.1): the variables a tier needs against the names set on a deployment.

   ```sh
   pnpm --filter @skating/deployment-data preflight -- --tier production --deployment <production's name>
   pnpm --filter @skating/deployment-data preflight -- --tier dev --deployment <dev's name>
   pnpm --filter @skating/deployment-data preflight -- --tier production --deployment <production's name> --launch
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

2. **Snapshot of dev** (§3.2.5), after the quiesce, clean-up and experiments of §3.2: `convex
   export --deployment <dev's name> --path dev.zip` without `--include-file-storage`. The filter
   stops on `_components/` (delete the dead components first) and on `_storage/`.

3. **Census** (§3.2.6), over the snapshot:

   ```sh
   pnpm --filter @skating/deployment-data census -- --snapshot dev.zip --founder <id> --repoint <id,id>
   ```

   Every profile reference a crossing row would carry, grouped by profile; any id but the founder's
   and the staff he re-points is listed with its role on dev, and every field that would still name
   a row that won't cross is listed with its count, and so is each §3.2 condition the snapshot
   shows (`not quiet (§3.2): <what>: <n>`: pending group mail, running imports, attempts still
   cutting, imagery mail queued, undrained library and geo queues, unmerge locks). Exits 2 while
   anything would stop the seed. The seed's own stops list every unknown id, every such field and
   every condition in one message each, so one run tells the operator everything. Re-point ids are
   numbered by their place in `--repoint`, never shown; one given twice stops.

4. **Seed** (§3.3):

   ```sh
   pnpm --filter @skating/deployment-data seed -- --snapshot dev.zip --out seed.zip \
     --founder <id> --repoint <id,id> --target-empty
   ```

   `--target-empty` before production's first deploy; otherwise `--target-tables <file>` from the
   `tables` command. `--founder-clerk <subject>` writes production's Clerk subject onto his row: make
   his user on production's Clerk first, so it is known (§3.1). Besides the per-table counts it
   prints how many drawn bodies stay on dev and how many library counts it moved for them. Then the
   founder runs `convex import --deployment <production's name> seed.zip` and, **before the first
   deploy**, `convex export --deployment <production's name> --path prod.zip`, and:

5. **Verify** (§3.3.3): `verify -- --expected seed.zip --actual prod.zip` compares every table's rows,
   ids, creation times, content (key order aside, numbers as written) and table number, so it also
   shows that every table the seed left empty is empty. Exit 1 on any difference. After the first
   deploy production's crons write tables of their own; compare then with `--seed-set` (only the
   tables the seed carries). A table name in `--tables` that neither export holds stops the run.

6. **Refresh** (§5, B07-5). The `tables` and `refresh` commands read a deployment's key from
   `REFRESH_SOURCE_KEY` and nothing else, and never pass it to a child process. It is never named
   `CONVEX_DEPLOY_KEY`: the Convex CLI prefers that over `--prod`, in a job that also imports into
   dev. For the refresh it is production's read key (`deployment:data:view`); the refresh reads
   production through `/api/v1/data/sync` alone and never asks it for its table numbers. An empty
   table's number comes from dev's own list, either written by `tables` (dev's key, which calls
   `getTableMapping`) or, with no mapping call at all, the `_tables` list of a dev `convex export`:

   ```sh
   pnpm --filter @skating/deployment-data refresh -- \
     --url <production url> --target-tables dev.zip --out refresh.zip --staff <id,id>
   ```

   `--staff` names production's staff profiles (the founder's, each moderator's) whose drawn bodies
   come to dev. Anyone else's drawing stays on production with its bays and every row naming either
   at the top level (a put-in loses only the bay), and the library's counts lose its share; without
   `--staff` every drawing stays. Pass tasks, legacy report put-ins and the backfill run are dropped
   on every refresh too. Nothing that crosses names a row that didn't: a reference deeper in a row
   to a dropped row drops that row or loses its list entry, as at the seed (plan §2.1), and one the
   rulings give no treatment stops the run once the set is read, every such field named with its
   count. Each table is read after the tables its drops depend on; asked for alone, a table reads
   those without writing them (`read for what they drop, not written: …`). Each table's line adds
   `N by rule`, `N with a dropped row`, `N dropped` and `N changed`; then the drawings left off, the
   library and Corpus queue counts adjusted, and each field that dropped or cleaned rows, with its
   count. A refresh-set table missing from dev's list stops the run, named, and so does a table
   named twice in `--tables`.

   **Dev's Pre-Season Pass after a refresh.** Production's pass tasks never come and the import
   deletes dev's own, so dev's pass row keeps its counts with no tasks behind them. **Decisions made
   on dev's pass tasks are lost.** To bring the pass back on dev, in this order: delete dev's
   `corpusPasses` row for the season (an open row makes the rollover do nothing); run
   `corpusPasses:startNow` with `{ "season": <season>, "dryRun": false }`, which recomputes
   `hazardRecurrence` from dev's own hazards and files the tasks again; then
   `corpusTaskJobs:repair`, which confirms `corpusTaskCounts`.

   Then `convex import --replace refresh.zip` on dev. Only the refresh set is ever asked for: the
   allowlist is checked in the function that builds each request, and an answer naming another table
   stops the run. `verify -- --expected prod.zip --actual dev.zip --refresh-set` compares production
   with dev afterwards: the refresh set, production's rows through the refresh's transforms, and an
   empty table's number left out (the refresh lists it under dev's own number).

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

Not proven here: the sync endpoint and the table mapping on a **cloud** deployment with a view-only
key (the rehearsal of 2026-12-15 read cloud pages with an admin key), and a refresh while production
is writing (each table is read to `upToDate` on its own, so two tables can be read at different
moments).
