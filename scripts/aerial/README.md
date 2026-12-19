# `scripts/aerial` — the summer aerial (B05)

One region-wide raster PMTiles archive of NAIP's summer photographs, cut by us, so the console's
aerial opens in about a second anywhere and seamlessly across state lines. Phase doc:
[`plans/phases/B05-summer-aerial.md`](../../plans/phases/B05-summer-aerial.md) — §2 is the pipeline,
§3.1 the entry point, §7.4 the pilot. Decisions D314–D318.

The shape is the winter cutter's (D148): **what to cut** is TypeScript (`src/`, core's
`naip*.ts`), **how** is one container (`Dockerfile`, `cut-aerial.sh`, `assemble-aerial.sh`), **where
it runs** is one file (`spawn.sh`). The winter cutter's image, scripts and `FLY_IMAGE` are never
touched: the aerial has its own image, pushed to the same Fly app under its own label.

---

## ⚠ Read before any `fly` command

The imagery README's [*Seven ways to get this wrong*](../imagery/README.md#-seven-ways-to-get-this-wrong-each-of-which-costs-money)
all apply here — each costs money silently. The six that bite this directory:

1. **`fly secrets set` needs `--stage`**, and **`Staged` is the finished state**: never `fly secrets
   deploy`. The app's R2 secrets are staged already; a new one is a founder task.
2. **Never plain `fly deploy`.** It creates an always-on Machine. Only `fly deploy --build-only
   --push` (below), which builds, pushes and creates nothing.
3. **`--rm --restart no` on every Machine** (`spawn.sh` always passes them): flyctl's default
   `on-failure` crash-loops a failing work tile on the bill.
4. **`fly machine run` ignores `fly.toml`'s `[[vm]]` block, and `--vm-size` sets CPUs, not memory.**
   `spawn.sh` passes both: `performance-4x` with 8192 MB for a work tile (performance sizes need 2 GB
   a CPU), `performance-2x` with 4096 MB for the assembler (its region layout measured ~1.4 GB RSS,
   ~2 GB with buffers). The pilot's ran in 97 s on `shared-cpu-4x`, inside the burst balance a shared
   Machine starts with; the region's ~1.5 h runs far past it, and the assembly is the one stage
   nothing overlaps, so it runs on a performance size (the governor, 2026-11-28): a few cents more for
   the run, never throttled. `FLY_ASSEMBLE_VM_SIZE`/`FLY_ASSEMBLE_MEMORY` override it.
   ⚠ **A `shared-cpu-4x` throttles a work tile** (the pilot, 2026-11-26): its burst balance drained in
   about three minutes and it ran at ~0.44 of a core after. On `performance-4x`: 256 s a work tile,
   no throttling, under 0.6 GB used — so it is the work tiles' default (the governor, 2026-11-27);
   `FLY_VM_SIZE`/`FLY_VM_MEMORY` override it.
5. **No comment between backslash-continuations** — it ends the command and drops every argument
   after it, silently (twenty winter Machines once ran with no granule).
6. **The live-Machine cap is shared with the winter pump, one way.** `spawn.sh` counts every live
   Machine on `skating-imagery` against `MAX_PARALLEL` (25), the pump's included, so the build waits
   for room; the pump counts only its own cuts, so it goes on cutting while a build runs, and the app
   can go a few past 25 for a while (phase doc §11.2, G-14).

And one that is the aerial's own:

7. **Planetary Computer's anonymous SAS tokens live 15 minutes, and the endpoint hands out the
   current one however little is left** (measured 2026-11-25: minted 03:23:19, expiring 03:38:20,
   served at 03:26 with 12 minutes left). A token fetched once per work tile dies mid-tile.
   `cut-aerial.sh` checks before every read (`AERIAL_SAS_MARGIN`, 180 s), waits out a dying token,
   and tiles a z13 chunk at a time so each run outlives its token. GDAL's error lines quote the
   signed URL; the worker's stderr is filtered so a signature never reaches `fly logs`.

`fly machine list --app skating-imagery` is **empty between runs** (or shows only the winter pump's
`granule-*` Machines): anything named `aerial-*` while no build runs is on the bill —
`fly machine destroy <id> --force`.

---

## The stages

```text
run-aerial.sh <campaign> [--stage select|tiles|assemble|verify|cleanup|all]
              [--states NH,VT] [--cells <file>] [--from-current] [--pilot <name>] [--dry-run]
              [--old <key> --live-since <YYYY-MM-DD>]
```

| Stage | Runs on | What | Run row |
| --- | --- | --- | --- |
| `select` | laptop | the frame rule over the whole catalog (cloud and foliage reviews applied) → `.scratch/<campaign>/manifest.json`, the snapshot in `inventory/` | `aerial_select`, a beat per catalog page and thumbnail scored, and around each long step |
| `tiles` | laptop → Fly `ams` | uploads the manifest and snapshot, writes a unit per work tile, spawns, drains, reconciles by done record, three rounds | `aerial_tiles`, a beat at least every 10 minutes in every phase: what landed, the round, the Machines up |
| `assemble` | laptop → one Fly Machine | the streaming PMTiles writer, the overviews (tile zooms 7–10), the date index | `aerial_assemble`, the Machine's beat (at least every 5 minutes while it writes) relayed, with its write rate |
| `verify` | laptop | counts, every copied work tile read back (a `--from-current` build), spot reads from the public URL, coverage, dates, seams, the viewer page | `aerial_assemble` (label `verify …`), a beat per check and every 25 work tiles of the counts and copies checks |
| `cleanup` | laptop | deletes an old archive: never the newest, never the one the web points at, never before its replacement has been live a week (`--live-since`, below), never while a build based on it has no assembly record yet (its assembler reads it); its build prefix first and the archive last, so a cleanup stopped part way finishes on its re-run | — |

`all` is select → tiles → assemble → verify, stopping at the first refusal. **Every argument is
checked first** (`src/tilesRunArgs.ts`, through the same `parseStageArgs` every stage reads): a
pilot (`--pilot`, a `naip-pilot-<YYYYMMDD>` campaign) writes its rows to a throwaway local backend
only, is refused against dev or prod, and never takes `--prod`. A build writes its rows to dev
without `--prod`, and to production with it: the founder's F-4 a ("dev only", from before
production was initialized) is superseded by his ruling of 2026-12-18, so after the cutover a build
records on production when given `--prod`. **Before any row, the deployment is asked what it is
and who** (`deployment:current`, `src/runTarget.ts`' `confirmedOpen`): without `--prod` it must say
dev, with it production (a dev answer to `--prod` is refused, and so is a production answer
without it), a pilot's local backend must say dev too, and one that states no `DEPLOYMENT_TIER`
(or runs code from before that query) is refused with what to set. Every row after the answer goes
to the deployment that gave it, with the same `--prod`, whatever `.env.local` says later (D473). A
dry run asks nothing.

**A build's tiles go to the imagery of the deployment it records on** (D474). The bucket is
`R2_BUCKET` (the laptop's, from `scripts/aerial/.env.local`) and the Machines' is the Fly app's own
staged `R2_BUCKET`, on `FLY_APP` (`spawn.sh`'s default, `skating-imagery`): neither is chosen by the
deployment, so both are checked against it (`src/preflight.ts`' `checkedTarget`):

- **with `--prod`**, before the deployment is asked: both `R2_BUCKET` and `FLY_APP` (unset: the
  default) must name `skating-imagery`, production's, so a production-recorded build can't cut into
  dev's bucket;
- **without it**, once dev has answered: while dev writes the shared data (until the cutover's
  handover, `docs/deployment-and-release.md` step 4.1) its builds write `skating-imagery` by design
  and nothing changes. **After the handover** dev says it no longer writes the shared data, and a
  build naming production's imagery is refused, an unset `FLY_APP` included (it means
  `skating-imagery`): set dev's own bucket and Fly app (made at step 1.3) as `R2_BUCKET` and
  `FLY_APP` in `scripts/aerial/.env.local`. A deployment whose answer doesn't say whether it writes
  the shared data (code older than that field) is refused the same way while production's names
  are given, never guessed. A pilot isn't checked: its throwaway backend never writes the shared
  data, so its answer can't tell.

The archive's `dev/naip/` prefix is historical and names no deployment: a `--prod` build writes
under it too, and renaming it would orphan the archives already there.

**It logs itself and refuses to be piped** — `| tee` reports `tee`'s status, not the run's
(`run-corpus.sh`'s trap). Every line is stamped into `scripts/aerial/.scratch/run-<campaign>.log`.
From a process runner whose stdout is a pipe or socket (an agent's shell), send the output to a
file and read the status: `scripts/aerial/run-aerial.sh … > /dev/null 2>&1; echo $?`, then the log.

The laptop orchestrates for the build's wall time (7–9 h; the first full run took 7 h 24 min):
run under `caffeinate -i`. Every stage resumes —
a done record whose input hash is the manifest's is landed, anything else is re-spawned. The one
exception is an assembly that stops after its archive (or index) went up but before its manifest,
the last write: the published keys are never overwritten, so it refuses again, naming what it left —
nothing names those objects, nothing has served them; `rclone deletefile` them and assemble again.
One that fails, refuses or is stopped mid-stream leaves no archive: its upload is killed before its
input ends, never completed with the bytes so far (at most an unfinished multipart upload, phase doc
§7.6's H5).

**A laptop that sleeps or loses its network never fails what runs on Fly.** A work tile's Machine
lands its own shard; a re-run waits for any work tile whose Machine is still up rather than
spawning a second (`spawn.sh`), and a listing it can't read starts nothing. **Nothing is called
landed while a worker runs**: a worker keeps its work tile's old done record until the end of its
cut and then replaces the shard, so the tiles stage waits before every reconcile until none of the
campaign's work-tile Machines is up — an earlier selection's, left running when the laptop lost a
stage, included (`spawn.sh drain`, which says how many are up and how long it will wait) — and
fails, rather than succeeding, if that wait gives up.
`assemble` refuses while any of them is up (`assemble.workTilesRunning`), and the assembler itself
reads every cut work tile's done record again after its last pack read: one that changed abandons
the upload and refuses (`assemble.shardReplaced`), publishing nothing. The assembly's follower
counts quiet only while it is awake and can read the bucket; the assembler beats at least every five
minutes inside a zoom, stops itself after twenty minutes without progress (its error object says
so), and the laptop calls one stuck only after thirty minutes of reading an unmoving progress object
while Fly lists its Machine. A re-run of `assemble` takes a finished assembly from its record — when
the record's inputs are the build manifest's — and attaches to a running one — never a second
assembler. While the campaign's assembler is up, `spawn.sh tiles` re-cuts nothing (a re-cut would
overwrite the shards it is reading); and a select whose thumbnail reads failed refuses rather than
decide on them, so running the same command again decides the same build.

**Every stage decides before it writes** (phase doc §2.8). Each is a preflight (`src/preflight.ts`)
that reads every fact a refusal depends on — the arguments, where its rows go, the variables,
whether the campaign is published and from what, the bucket's build manifest and record, whether
its assembler or any of its work tiles' Machines is up (`spawn.sh status <campaign>`, read-only),
which work tiles have landed — and a
body (`src/stage/`) that only carries the plan out. **A refusal has written nothing**: no object, no
scratch file a later stage reads, no Machine, nothing on its row but the open and the failed close.
Every refusal has an id (`src/refusals.ts`), and `refusals.test.ts` fails on one without a case.
While the campaign's assembler is up, `tiles` writes nothing at all (a changed selection is refused
before its upload, `tiles.assembling`); a published campaign whose build manifest drifted is put
back by the next `tiles` run once no assembler is up.

**One stage of a campaign at a time, on this machine.** Each stage takes
`${XDG_CACHE_HOME:-$HOME/.cache}/skating-aerial/locks/<campaign>.lock` first — one directory for every
checkout and worktree of the repo, created on demand — and drops it however it ends (Ctrl-C, a
`kill`, `process.exit`, a crash it survives long enough to see; not `kill -9` or a power loss). A
second terminal's stage, from any checkout, refuses, naming the holder and its checkout. A lock left
behind is refused as stale, naming the file and the holder's log — read the log, then `rm` that
file. Across machines nothing is exclusive: never run one campaign's stages from two machines.

**What a re-run can't finish, by hand** (each refused with these words, before any Machine starts):

- *An archive (and index) no manifest names* — an assembly stopped mid-publish: `rclone deletefile`
  them and assemble again (above).
- *Published from these inputs but no assembly record* — it stopped in the second between its
  manifest and its record: verify can't check it. **Only while nothing has served them** (no env
  file or deploy points the web at this archive), delete exactly the three published keys the
  refusal names — `for k in .pmtiles -cells.json -manifest.json; do rclone deletefile
  "${R2_REMOTE:-r2}:$R2_BUCKET/dev/naip/naip-summer-<YYYYMMDD>$k"; done` (a pilot's are under
  `dev/naip/pilot/<name>/`) — and assemble again. Nothing under the build prefix is deleted: the
  assembly reads its manifest and shards.
- *A lock whose process has gone*: above.

**A campaign is published once.** Once its manifest is published, what its archive was built from is
fixed (core's `naipBuildInputsHash`): re-running a stage with the same inputs finds it done (tiles has
nothing to cut, assemble takes the record), and with other inputs — picks changed by a new strike,
a new walk — select (not a dry run), tiles, assemble and verify refuse, saying what differs. Make the
change a new campaign: `run-aerial.sh naip-<YYYYMMDD> --from-current` with `NAIP_MANIFEST_URL` at the
published campaign's manifest copies its unchanged work tiles. **A pilot is never a base**: it built
only its own area, so a build from it would cut every other work tile of the region
(`select.fromCurrentPilot`); a changed pilot is a new pilot, from nothing (`run-aerial.sh
naip-pilot-<YYYYMMDD> --pilot <name> --cells <file>`). And **a pilot takes `--cells` only** (the
governor's ruling): `--states` on any stage of a pilot (`args.pilotStates`: a state is no pilot), or
a pilot's select — alone or in `all` — without `--cells` (`args.pilotNoCells`), is refused before
anything is read; its later stages (`--stage tiles`, `assemble`, `verify`) need no `--cells`, and a
`--cells` file reaching every work tile of the region is still refused (`select.pilotUnbounded`). A work tile's worker is killed past
`AERIAL_TILE_DEADLINE` (an hour; the pilot's slowest took six minutes) and re-cut by the next round.

### Watching a build in the console

`run-aerial.sh` prints the build's page first and last: Machinery › Summer aerial,
`/admin/machinery/aerial?build=<campaign>` on the console of the deployment its rows go to (dev for a
build, the throwaway local backend for a pilot; a dry run writes no row, so it prints none). The page
draws the four stages from their rows, the Machines your laptop last counted, what to watch and what
to type next.

Every stage beats while it works — select per catalog page and thumbnail, tiles at least every ten
minutes whatever has landed, assemble whenever the Machine reports (five minutes at most while it
writes), verify every 25 work tiles — so the page judges each by its gap (core's `RUN_QUIET_MS`:
select 5 minutes, tiles and assemble/verify 10). **Late** is twice that without a beat, **stalled**
ten times. Late or stalled says your laptop has stopped reporting — asleep, closed, its network gone,
or a step hung — not that Fly has stopped: work tiles land their shards and the assembler carries on
either way, and a stage run again picks up what they finished. Look at the terminal and the log
file first. A stage refused before its row opened writes nothing there: its reason is in the
terminal and the log. One refused after (select's catalog-side checks, the assembler's own) reads
*Refused*, not *Failed*.

**Mark failed stops nothing on Fly.** It closes the stage's row in the console, and that is all: your
laptop's run carries on (and its own close lands beside the mark), and every Machine runs on. To stop
a build's Machines, stop the run in its terminal (Ctrl-C), then (the page gives this line for its own
campaign; here for `naip-20261201`):

```bash
fly machine list --app skating-imagery --json | jq -r '.[] | select((.name // "") | test("^aerial-(asm-)?20261201(-|$)")) | .id' | xargs -r -n1 fly machine stop --app skating-imagery
```

### Before a full build: the foliage review (D319, D354)

```bash
pnpm --filter @skating/aerial foliage naip-<YYYYMMDD> [--threshold 0.6]
```

Not a stage, and no run row: it reads the campaign's walk (walking the catalog if there is none),
scores every candidate flown from 1 September from its thumbnail (`src/foliage.ts`: the share of its
vegetation that isn't autumn-colored, cached in `.scratch/foliage-scores-v2.json` — the measure's
version is in the name, and an older cache is never read), applies **the founder's strike rule**
(`src/foliageReview.ts`, approved 2026-11-28: a turned pick, under 0.6, is struck only under 0.4 or
when its cell's replacement is as sharp and under two years older; frame by frame, never a whole
day), and writes to `.scratch/<campaign>/report/foliage/`: the review sheet (`index.html`), the review
file (`<campaign>-foliage.json`: the strikes, every turned pick kept with its replacement and why,
and the known off-season cells), and the select stage's dry run with the strikes applied
(`manifest-applied.json`, its cloud sheet in `cloud/`). **The founder approved the rule, not each
frame**, so the rule's list is the reviewed list once committed: copy the review file to
`review/<campaign>-foliage.json`, its strikes into core's `NAIP_FOLIAGE_STRIKES` (every entry
`reviewedBy: 'founder'`) and its `campaign`, `walkedOn`, `items`, `catalogHash` and `exclusionsHash`
into `NAIP_FOLIAGE_STRIKES_WALK`, by a reviewed commit; the sheet and the run's log say whether the committed list matches. The select
stage refuses to build — anything but a dry run — with an unconfirmed entry, and a review run at
another `--threshold` than the founder's 0.6 writes only proposed entries.
New picks the strikes make are not cloud-reviewed: read the applied cloud sheet before the build.

**The list is confirmed for one catalog walk and one cloud review** (D354): the rule weighs each
turned pick against what its cell offers, so a frame another walk adds or reprocesses was never
weighed, and a frame struck for cloud since may be the replacement a decision counted on. The select
stage refuses to build the committed list on any walk or exclusion list but those
`NAIP_FOLIAGE_STRIKES_WALK` names (`select.foliageWalk`; a dry run says so and goes on), and core's
test fails on an edit to `NAIP_EXCLUSIONS` until this review is re-run on the same walk and its list
committed. A new campaign walks afresh, so either build
it on the reviewed walk — copy that campaign's `inventory/` into the new one before its select, as
the full region's step 3 does — or run this review on the new campaign and commit what it writes, as
above (a later rebuild, which should see the catalog's newer frames, does this).

### The worker, one work tile (`cut-aerial.sh`)

A z11 work tile in, a shard out (`shard.ts`: the pack, its index, then the done record). Per cell,
every frame of its stack is warped to the counts' grid (pixel zoom 16, the 256-px z16 grid, over the
cell and a ring of one more pixel) and counted in the rule's order — the pick first, each fallback
only where everything above it is empty (`aerial-counts.py`); only the frames that supply a pixel are
warped at full resolution, so a fallback under a pick that covers its cell is never read. **A counts'
pixel is ~2.4 m and samples its center**, so a strip narrower than that — an upper frame's data
stopping just short of the cell's edge, or of another frame's — can hold deepest-zoom pixels nothing
above fills while the frame below counts zero. Where an upper frame's data ends within two counts'
pixels of a lower one's, the helper checks at the deepest zoom over just that band; a frame that
fills anything there is counted (so the date index names it) and warped on those windows only
(`<cell>.windows.json`, `-w<n>.vrt` in the mosaic), so it is read only there. Each frame is cut to **exactly its cell's
pixels** (`tiles.ts`' `pixelExtent`: the pixels whose centers are in the cell), not by a cutline: a
cutline is applied on each source's own grid, and two frames on different grids disagreed about the
edge pixel (measured). The mosaic composes them pick last; `gdal raster tile` writes WebP q80 at
512 px a z13 chunk at a time; the zooms above the chunks are built from the chunks' tiles. Every
shallower zoom is a 2×2 average: cubic read past the window's edge and left a translucent rim and a
one-pixel spill at every work tile's edge (measured).

### ⚠ Changing how a pixel is drawn means bumping `NAIP_TILING_VERSION`

A rebuild re-cuts only the work tiles whose input hash changed (core's `naipWorkTileInputHash`: the
rule's version, `NAIP_TILING_VERSION`, each cell's pick, stack, `partial` and the frames it cuts —
core's `naipFramesToCut`, which also reads whether the cell is on a state line). The worker's GDAL
arguments and `tiles.ts`' `TILE_SETTINGS` aren't in it. Change one so the same stack draws
different pixels, and bump `NAIP_TILING_VERSION` in core in the same commit — or a
`--from-current` build copies stale tiles beside new ones. `tiles.test.ts` fingerprints both and
fails until the bump and the new fingerprint land together.

---

## Where it runs, and which bucket (G-6)

- **The work tiles: `ams`.** NAIP's COGs are in Azure West Europe (Amsterdam); a work tile reads
  2–9 GB in and writes ~100–500 MB out. Reads from a Machine in the same metro are what make a
  work tile minutes rather than the laptop's half hour.
- **The assembler: `iad`** (`FLY_ASSEMBLE_REGION`). It reads nothing from Azure: it range-reads the
  shards from R2 and streams the archive back, the whole archive each way, with many small ranged
  reads — so it should sit nearest the bucket. R2 places a bucket near where it was created unless
  hinted, and the team works from the US east; but the bucket's location has **not** been read
  (Cloudflare's dashboard shows it). If it says Western Europe, set `FLY_ASSEMBLE_REGION=ams`. Fly
  bills outbound transfer at the same rate in both.
- **The winter cutter's `sjc`** is beside AWS `us-west-2`, its source; nothing here reads AWS.
- **The bucket: `skating-imagery`** (G-6, checked 2026-11-25 by hosts and names only). The web's
  `VITE_IMAGERY_ARCHIVE_URL` is served from an `r2.dev` public host of its own — not the bathymetry's
  and basemap's host (`skating-basemap`) — at the bucket's root, where it serves the winter
  `index/*.json` that the cutter writes to `R2_BUCKET` (default `skating-imagery`). So
  `skating-imagery` is public, and the archive goes there under `dev/naip/`; the app's staged R2
  token is the one the winter cutter writes that bucket with. No new credential.

---

## The gated steps (each only on the governor's go)

Credentials, by name only (never display a value — `grep -o '^[A-Z_][A-Z0-9_]*=' <file>` lists
names; `set -a; source <file> >/dev/null 2>&1; set +a` loads them):

- `flyctl`'s own login on this machine (or the app's scoped `FLY_API_TOKEN`);
- the Fly app's staged secrets `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT`,
  `R2_BUCKET`, read only on the Machines;
- on the laptop, in `scripts/aerial/.env.local` (gitignored): `AERIAL_IMAGE` (the pinned digest,
  step 1), `R2_BUCKET=skating-imagery`, `R2_REMOTE` (default `r2`, the laptop's rclone remote, which
  must reach `skating-imagery` to read the done records and upload the manifest — unverified);
- `CONVEX_DEPLOYMENT` pointing at a throwaway local backend for a pilot, and `DEPLOYMENT_TIER=dev`
  set on that backend (`pnpm --filter @skating/convex exec convex env set DEPLOYMENT_TIER dev` with
  the same `CONVEX_DEPLOYMENT`): a backend that states no tier is refused before any row.
- `DEPLOYMENT_TIER=dev` on dev itself, for a build (set once; `convex env list` shows the name),
  and `DEPLOYMENT_TIER=production` on production, for a `--prod` build (the cutover sets it).

**1. The image**, under its own label; never re-pin `FLY_IMAGE`:

```bash
scripts/aerial/bundle.sh                       # the two bundles → scripts/aerial/.scratch/image/
fly deploy . --config scripts/aerial/fly.toml --dockerfile scripts/aerial/Dockerfile \
  --ignorefile scripts/aerial/Dockerfile.dockerignore --remote-only \
  --build-only --push --image-label "aerial-$(date +%Y%m%d)"
```

`--ignorefile` names the context's allow-list outright (the pilot's context was 324 kB), and
`--remote-only` keeps the build on Fly's builder — never a local Docker. The digest to pin is in the
build's own output (`pushing manifest for registry.fly.io/skating-imagery:aerial-<date>@sha256:…`);
the registry confirms it without Docker: a `HEAD` of `/v2/skating-imagery/manifests/aerial-<date>`
on `registry.fly.io` with the flyctl token answers `docker-content-digest`. Pin it as
`AERIAL_IMAGE=registry.fly.io/skating-imagery@sha256:<digest>`.

**The image and the checkout must be one build.** `spawn.sh assemble` hands the Machine the
assembly record version this checkout reads (`--assembly-record <n>`), and the assembler refuses
another before it reads a byte (`assemble.imageVersion`, relayed as `assemble.machine`); an image
built before that flag refuses the flag itself, and the stage then says the Machine stopped without
a record — its log says `unknown flag --assembly-record`. Either way nothing was read or written:
rebuild the image from the checkout you run the stage from, pin the new digest, assemble again.

**2. The pilot** (§7.4, `champlain-nhma-me-ny`, ~63 cells), from the integrated branch:

```bash
caffeinate -i scripts/aerial/run-aerial.sh naip-pilot-<YYYYMMDD> --pilot champlain-nhma-me-ny \
  --cells scripts/aerial/pilots/champlain-nhma-me-ny.txt > /dev/null 2>&1; echo $?
```

**3. The full region** — the founder's go, from main after the merge and the run kinds' widen are
deployed, after his foliage review is committed (above), and on an image rebuilt from main by step
1 (the pilot's predates the review fixes in the worker and the assembler). It builds on the walk
the foliage list was made from (`naip-20261127`'s, walked 2026-11-26; the select stage refuses
another), copied into the new campaign before it starts, in the checkout that holds that walk:

```bash
mkdir -p scripts/aerial/.scratch/naip-<YYYYMMDD>/inventory
cp scripts/aerial/.scratch/naip-20261127/inventory/* scripts/aerial/.scratch/naip-<YYYYMMDD>/inventory/
caffeinate -i scripts/aerial/run-aerial.sh naip-<YYYYMMDD> > /dev/null 2>&1; echo $?
```

**Paste these lines as they are, with nothing after them.** zsh doesn't take a `# comment` on a
command line unless `setopt interactivecomments` is on, so a pasted line with a trailing note
complains instead of running. The first full run's first launch went that way (2026-11-30) and was
stopped with a Ctrl-C. **A Ctrl-C stops the build at the stage it interrupts**: that stage closes
its run row as failed and frees its lock, and the script runs nothing after it and exits 130. Run it
again to carry on. (Before D369 the laptop's `pnpm` launcher reported 0 for the interrupted stage,
so the script went on to the next one.)

Its select stage logs the off-season cells by name (`noLeafOn`, `allTurned`); the manifest keeps
them for the July check.

**Publish and clean up** are §2.5's: `VITE_NAIP_PMTILES_URL` set by the founder, and an old archive
deleted by `--stage cleanup --old <key> --live-since <day>` a week after its replacement went live.
**Keep the campaign's build prefix** (`naip/build/<campaign>/`: its shards, `manifest.json`,
`assembly.json` and, for a `--from-current` build, `assembly-copied.json`) after verify passes: a
re-run of assemble takes the record from it, verify reads the record and the build manifest from it,
and tiles compares that manifest to the published one. It goes only when a later campaign's cleanup
removes it as the old build's, with that build's archive. **So a published build is stored about
twice over until then**: the first full run's build prefix was 224.9 GB beside its 223.8 GB archive,
about 449 GB in all, **about $6.70 a month** at R2's $0.015 a GB-month (the archive alone is about
$3.40). **A `--from-current` build never needs
its base again once assembled**: the assembler records each copied work tile's tile set and a digest
of the bytes it copied (`assembly-copied.json`, ~350 KB at region scale, named in the record by its
hash), and verify holds the published archive to those — never to the base, which may be cleaned
up like any other. **Verify reads every copied byte back** (the governor's ruling, F-11): a
`--from-current` build after one state's new flight copies most of the region, ~180 GB of a ~260 GB
archive, so its verify is about an hour from the laptop at ~50 MB/s and several on a slower link
(R2 charges no egress). It prints a line every 25 copied work tiles read back. It isn't resumable —
a re-run reads everything again — but it is always safe to re-run: it only reads R2, and rewrites
its report. What cleanup does wait for is a build based on the old archive that has no
`assembly.json` yet (`cleanup.baseInUse`): its assembler, running or still to run, copies out of it
— assemble it first, or delete its build prefix by hand if it is abandoned. **Note the day you publish** (the redeploy that put the new
URL on Vercel): nothing in the pipeline records it, and the upload's time says nothing about it —
an archive can sit uploaded for weeks before it is published. Cleanup refuses without
`--live-since`, with one in the future or before the replacement was uploaded, when the web's env
files don't point at the replacement (it has never been live), and until seven days have passed
from the end of that day. A pilot is never published: its week counts from its upload, and it
takes no `--live-since`.

---

## A local end-to-end run, no cloud

The integration's recipe (2026-11-26), for a change that crosses stages: every stage CLI for real
on one pilot work tile, with Planetary Computer, R2 and Fly stood in for locally.

1. **Select and tiles** through `run-aerial.sh <naip-pilot-…> --pilot <name> --cells <file> --stage
   select --dry-run`, then `--stage tiles --dry-run`: the manifest and the units under `.scratch/`.
   Copy a kept walk (`.scratch/<campaign>/inventory/`) and `scores.json` first, and nothing is read.
2. **The cut**: `cut-aerial.sh <unit> --local <bucket dir>`, with `PC_STAC` and `PC_SAS` as
   `file://` URLs (a STAC item per frame, a token file), `CPL_AZURE_ENDPOINT=http://127.0.0.1:<port>`
   and `CPL_AZURE_USE_HTTPS=NO` over `rclone serve http` of a directory of synthetic COGs, a fake
   `AERIAL_IMAGE` digest, and `AERIAL_PACK="node .scratch/image/tiles-pack.mjs"` (the bundle).
3. **Assemble**: copy the manifest to its build key, then `AERIAL_LOCAL_BUCKET=<bucket dir> node
   .scratch/image/assemble.mjs <campaign> --pilot <name>`.
4. **Verify** through `run-aerial.sh … --stage verify --dry-run`, with the bucket dir at
   `<root>/aerial-local`, `RCLONE_CONFIG` a file of its own holding an `alias` remote over
   `<root>`, and `R2_PUBLIC_BASE_URL` a static server over the bucket dir that answers ranges and
   serves the gzip-bodied `-cells.json` with `Content-Encoding: gzip`, as R2 does. The stages take
   only a plain name as `R2_BUCKET` and `R2_REMOTE`, so the bucket dir's absolute path is refused
   (`env.notPlain`): on an S3 remote `r2:/skating-imagery/x` may name production's bucket, and
   nothing in the stages can tell a remote's type. The remote, with `<root>` the bucket dir's
   parent as an absolute path:

   ```ini
   [loc]
   type = alias
   remote = <root>
   ```

   and the two names:

   ```bash
   R2_REMOTE=loc
   R2_BUCKET=aerial-local
   ```

What it can't stand in for: the run rows (a dry run writes none), the Machines, R2 itself and real
frames — the warp proof below covers the frames, the pilot the rest.

## The local warp proof

```bash
scripts/aerial/proofs/warp-proof.sh            # three z14 windows of real frames, ~7 minutes
```

The worker run for real on the laptop (GDAL 3.13.2, Homebrew's Python 3.14 for the bindings) over
three hand-written manifests (`proofs/windows.json`): Champlain's VT/NY line, the 72°W UTM seam on
the NH/MA strip, and a Maine 2023 pick with an unflown strip. `proofs/warp-proof.py` asserts the
cells partition each window, no frame paints a neighbor, no pixel inside the cells is transparent,
the pick shows wherever it has pixels and its fallback fills its holes, the counted frames are
exactly the visible ones, and the two flights at each join register within a pixel. Planetary
Computer is read anonymously; nothing is written but `.scratch/warp-proof/`.

Measured 2026-11-25 (laptop in the US, so network-bound; a Machine in `ams` reads ~10× faster):

| Window | Frames shown / in stacks | Source read | Wall | 512-px tiles at the deepest zoom, mean |
| --- | --- | --- | --- | --- |
| Champlain, NY 2024 0.6 m \| VT 2025 0.3 m | 2 / 9 | 142 MB | 77 s | 42.7 KB |
| 72°W, NH 2023 0.3 m, UTM 18 \| 19 | 2 / 16 | 321 MB | 130 s | 80.0 KB |
| Maine 2023 0.3 m partial → 2021, \| 2018 | 3 / 4 | 135 MB | 71 s | 75.5 KB |

Seams: 72°W registers at 0.00 px both ways (the zone seam is exact); NY 2024 | VT 2025 at 0.00 /
−0.24 px; the Maine forest join at −0.51 px along it (no edge crosses it to register the other
axis). The image itself was built locally and ran the Champlain window to the same counts.
