# deployment-data

What crosses between the two Convex deployments (B07 §2, §3, §5): the seed that fills production
from a snapshot of dev once, the refresh that copies production's refresh set onto dev, `verify`
and the census that check them, and the environment preflight. Every table's ruling lives in
`packages/convex/rulings/tableRulings.ts`; this package applies it.

**Nothing here writes to a deployment.** Each command reads a file or a deployment and writes a new
file, refusing a path that exists. Imports and exports are the Convex CLI's, run by the founder (or
B07-5's workflow) on the files these commands write.

**Output is counts only.** B07-5 runs the refresh in a public repository's workflow, so no command
prints a row, a name, an email or an id. The one exception is a profile id in a crossing row that is
neither the founder's nor one to re-point: the census lists each (it is the founder's call), and the
seed stops naming it.

## Commands, in the order the launch runs them

Run from the repository root with `pnpm --filter @skating/deployment-data <command> -- …`.

1. **Preflight** (§3.1): the variables a tier needs against the names set on a deployment.

   ```sh
   pnpm --filter @skating/deployment-data preflight -- --tier production --prod
   pnpm --filter @skating/deployment-data preflight -- --tier dev --deployment dev
   pnpm --filter @skating/deployment-data preflight -- --tier production --prod --launch
   ```

   It runs `convex env list --names-only` from `packages/convex` and reads only lines that are names;
   no value reaches it. The CLI runs without `REFRESH_SOURCE_KEY`, `CONVEX_DEPLOY_KEY`,
   `CONVEX_DEPLOYMENT` and the self-hosted pair in its environment, since a deploy key there makes it
   ignore `--prod`. Every variable has a level on each tier, and all three lists always print:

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

2. **Snapshot of dev** (§3.2.6), after the quiesce and clean-up of §3.2: `convex export --path
   dev.zip` without `--include-file-storage`. The filter stops on `_components/` (delete the dead
   components first) and on `_storage/`.

3. **Census** (§3.2.4), over the snapshot:

   ```sh
   pnpm --filter @skating/deployment-data census -- --snapshot dev.zip --founder <id> --repoint <id,id>
   ```

   Every profile reference a crossing row would carry, grouped by profile; any id but the founder's
   and the staff he re-points is listed with its role on dev, and every field that would still name
   a row that won't cross is listed with its count. Exits 2 while anything would stop the seed (an
   unknown id, a reference to a row that won't cross, a pending group message). The seed's own stop
   lists every unknown id and every such field in one message too, so one run tells the operator
   everything.

4. **Seed** (§3.3):

   ```sh
   pnpm --filter @skating/deployment-data seed -- --snapshot dev.zip --out seed.zip \
     --founder <id> --repoint <id,id> --target-empty
   ```

   `--target-empty` before production's first deploy; otherwise `--target-tables <file>` from the
   `tables` command. `--founder-clerk <subject>` writes production's Clerk subject onto his row if it is
   known. Then the founder runs `convex import --prod seed.zip` and, **before the first deploy**,
   `convex export --prod --path prod.zip`, and:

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
     --url <production url> --target-tables dev.zip --out refresh.zip
   ```

   A refresh-set table missing from dev's list stops the run, named.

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

Not proven here: the sync endpoint and the table mapping on a **cloud** deployment with a view-only
key (the rehearsal of 2026-12-15 read cloud pages with an admin key), and a refresh while production
is writing (each table is read to `upToDate` on its own, so two tables can be read at different
moments).
