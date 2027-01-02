# @skating/bathymetry — state-agency bathymetry ETL (A06b)

Turns five states' published bathymetry into (a) an isobath **PMTiles** overlay drawn inside an open
lake's drawer, and (b) measured **rung-1 depths** for the D68 ladder. Manual and run-on-demand, like
[`scripts/etl`](../etl/README.md) and [`scripts/lake-depth`](../lake-depth/README.md) — **not** built
or deployed with the apps.

Phase doc: [`plans/phases/A06b-bathymetry-layer.md`](../../plans/phases/A06b-bathymetry-layer.md).
**Read first if you are about to change an interpolator or a gate:**
[`docs/bathymetry-challenges.md`](../../docs/bathymetry-challenges.md) — the five interpolation
methods and five gates that were tried and abandoned, and what each one actually drew.

---

## The two caches, and why the split is a directory boundary

Every other ETL here keeps its downloads in a `.scratch/` a person is expected to `rm -rf`, with
provenance recorded by hand in a README line reading *"record the download date and md5 in your run
notes."* That is provenance by human memory. This phase needs better, because **the transform is the
part we iterate on** — interpolation, density gates, contour intervals, tiling parameters — and if
each iteration costs a refetch from five state portals, we iterate less.

| | `.raw/` | `.scratch/` |
| --- | --- | --- |
| Holds | exactly what the agency served, plus a manifest | reprojected GeoJSON, interpolation grids, `gdal_contour` output, `.pmtiles` |
| Rebuilt by | a network fetch from a third party | one local command, no network |
| Deleted | **never** — mirror it, don't remove it | freely, any time |
| Gitignored | yes | yes |

Both are gitignored, so the distinction would evaporate as a convention. It is a directory boundary
because a convention does not survive the first `rm -rf` typed at 1am.

### What the manifest carries that the payload doesn't

`.raw/<key>/manifest.json` records the source URL, fetch timestamp, sha256 + byte count per file,
record count, and the **full ArcGIS service descriptor**. That last one matters more than it sounds:
`copyrightText` is where an agency's required credit wording actually lives, it is what §5 renders in
the lake drawer, and it changes without notice.

```bash
pnpm --filter @skating/bathymetry verify        # two cheap requests per source, no payload
```

`verify` diffs today's service against the stored manifest and grades what it finds:

- **breaking** (exit 2) — a field we read has gone, or changed type, or the geometry type changed.
  A transform written against the archive is now wrong for the live source.
- **notable** (exit 0) — the record count moved, or the license wording changed. One changes what we
  render; the other changes what we *may* render. A human looks.
- **cosmetic** — a field was added, or an HTTP validator moved with nothing else to corroborate it.

The severity split exists because these failures are silent by nature: a renamed column reads zero
contours and reports success. A06a's transform already fails loudly on a header rename; this is that
discipline moved one stage earlier, to where the change is observable.

### The committed record: `PROVENANCE.md`

`.raw/` is gitignored, so on a fresh clone the repo would know nothing about what we hold. [
`PROVENANCE.md`](./PROVENANCE.md) is the committed half — **generated, never hand-edited**:

```bash
pnpm --filter @skating/bathymetry provenance
```

Per source it records where the data came from, **when we captured it**, how many records and bytes, a
content **fingerprint**, the agency's own `copyrightText` *as captured*, the vertical datum, and the
field notes for the traps in that dataset. It is organized **per state**, because agencies republish
independently and so "our records are out of date" is a per-state judgment.

Two details that matter:

- **The fingerprint ignores the fetch timestamp**, so re-capturing identical data compares equal. It
  answers "is my archive the one that produced the current tiles?", which a manifest hash could not.
- **The agency's copyright and the credit we render are shown as two separate rows.** They are
  different things — what they say today vs. what we agreed to display — and a drift between them is
  for a human to read, not for the tool to auto-resolve.

The renderer takes its date as an argument rather than reading the clock, so re-running it on an
unchanged archive produces no diff.

### Refreshing a single state

Staleness is per-state, so refreshing is too. Check first; re-capture only what moved.

```bash
pnpm --filter @skating/bathymetry verify --state=NH             # cheap: no payload pulled
pnpm --filter @skating/bathymetry snapshot --state=NH --refresh # re-capture just NH
scripts/bathymetry/mirror-r2.sh push                            # mirror it
pnpm --filter @skating/bathymetry provenance                    # regenerate the record
```

`--state=` is repeatable and comma-separated, and it **throws on a state with no sources** rather than
matching nothing — a typo'd `--state=NY` silently selecting zero sources would make `verify` report
*"all sources unchanged"*, which is true and completely misleading.

A refresh **replaces** a snapshot. If the old one still matters, `mirror-r2.sh pull` it first — the
mirror is `rclone copy`, never `sync`, so a previous push survives a local overwrite.

### The mirror

An archive on one laptop is not an archive.

```bash
scripts/bathymetry/mirror-r2.sh push      # after a fetch
scripts/bathymetry/mirror-r2.sh pull      # on a second machine
scripts/bathymetry/mirror-r2.sh status
```

⚠ **A different, private bucket from the basemap.** `skating-basemap` has r2.dev public access on so
browsers can range-read the `.pmtiles`; mirroring third-party state data there would republish it as
a side effect of backing it up. `mirror-r2.sh` also uses `rclone copy`, never `sync` — a backup must
not propagate a local deletion.

---

## Prerequisites

| Tool | Install | Role |
| --- | --- | --- |
| [GDAL](https://gdal.org/) | `brew install gdal` | `ogr2ogr` reprojection, `gdal_grid` interpolation, `gdal_contour` |
| [tippecanoe](https://github.com/felt/tippecanoe) | `brew install tippecanoe` | GeoJSON → vector tiles |
| [`pmtiles`](https://docs.protomaps.com/pmtiles/cli) | `brew install pmtiles` | mbtiles → `.pmtiles` |
| [rclone](https://rclone.org/) | `brew install rclone` | the raw mirror + the tile upload |

---

## Sources — what each state actually publishes

Verified live 2026-07-31. **Four of the phase plan's premises were wrong**, and the corrections are
in `src/sources.ts` as `notes` on each entry, because the person who re-runs this will be standing
there rather than in a plan doc.

| State | Agency | Lane | Records | Lakes |
| --- | --- | --- | --- | --- |
| **NH** | NH GRANIT (NHDES + Fish & Game) | **contours** | 9,285 lines | 558 |
| **MA** | MassGIS / MassWildlife | **contours** | 27,989 lines | — |
| **VT** | VT ANR (BioBase sonar) | **soundings** | 2,442,512 points | 66 |
| **VT** | VCGI / NOAA (Champlain) | **soundings** | 104,910 points | 1 |
| **ME** | Maine DEP + IF&W | **soundings** | 147,755 points | 5,000+ |
| **NY** | — | *none published* | — | — |

Two lanes, and the difference is a **provenance claim**, not a file format:

- **contours** — the agency surveyed the lake and published isobaths. We reproject and tile. We invent
  nothing, and the UI says *state-surveyed*.
- **soundings** — the agency published measured depth points. **We** fit the surface, so the UI says
  *interpolated from state soundings*. This lane needs a density gate: a lake with too few points gets
  no contours at all, and every dropped lake is logged.

### The corrections worth knowing before you touch this

- **Vermont publishes points, not isobaths.** The plan's source table said otherwise, which inverted
  the phase's sequencing argument — VT is the *hardest* lane, not the easiest. Its density makes the
  interpolation defensible anyway: the sparsest VT lake carries 5,034 soundings.
- **Maine's IF&W depth maps have already been digitized by the state.** The plan calls them "PDFs, a
  digitization project, not an ETL." They are the `FMSRC=depthmap` rows.
- **Maine's layer is two datasets in one schema**, and `FMSRC` separates them: digitized IF&W map
  soundings vs. Maine DEP GPS depth-sounder tracks.
- **Maine's meter column was computed with a 3.3 ft/m constant**, so the published `DEPTHF` is
  systematically **0.58% shallow**. Recover feet as `DEPTHM * 3.3` for the depthmap rows.
- **Contour interval is per lake, not per state.** The plan's example label — *"NH GRANIT, 10 ft
  contours"* — describes a uniformity that does not exist in any of the three contour sets.
- **Everything is feet.** D83 assumed a VT-meters / NH-feet seam at a state line. There isn't one.

---

## 1. Probe — before adding a state

```bash
pnpm --filter @skating/bathymetry probe <layer-url> [--save=<key>]
```

Answers the three questions that decide which lane a state is in: lines or points, how much, and what
we are required to say. This exists as its own command because the plan got the first question wrong
for Vermont, and a probe is thirty seconds.

## 2. Fetch — fill the archive

Use `snapshot`, not `fetch`: `pnpm fetch` is a package-store command, not this pipeline.

```bash
pnpm --filter @skating/bathymetry snapshot                     # every source lacking a snapshot
pnpm --filter @skating/bathymetry snapshot nh-granit-contours  # one
pnpm --filter @skating/bathymetry snapshot --refresh           # re-pull, overwriting
```

**An existing snapshot is never overwritten without `--refresh`.** Pages are stored byte-faithful and
gzipped, one file per page, zero-padded so a directory listing sorts into fetch order. A snapshot that
comes up short of the reported count warns loudly rather than reporting success.

Direct file sources (not ArcGIS pages) stream into a staging directory before replacing the
archived file (D281). A failed or interrupted transfer leaves the previous snapshot intact.

Then mirror it: `scripts/bathymetry/mirror-r2.sh push`.

## 3. Sweep — size the density gate against the real distribution

```bash
pnpm --filter @skating/bathymetry sweep [--ratios=0.10,0.15,0.20]
```

Runs the gate over every archived sounding lane at a range of thresholds and prints how many lakes
each keeps. §Maine says to *"pick the threshold from the real distribution"*, and this is the thing to
point at — but note what the sample grid then found: **visual quality does not track the gap ratio.**
The table tells you how many lakes a threshold keeps, not whether the kept ones look like basins.
Only step 5 answers that.

## 4. Join — resolve source lakes to our water bodies

```bash
pnpm --filter @skating/bathymetry join [--states=VT,NH] [--refresh]
```

Calls `waterBodies:matchBathymetryLakes` — the same geometric join A06a's depth ETL uses, running
server-side because that is where the cell index lives. Writes `.scratch/join/<key>.json`: the matched
body's `externalId` (what tiles are stamped with) and its polygon (the shoreline constraint).

Three things to know before running it:

- **The representative point is the deepest sounding, not a centroid.** A centroid is not guaranteed
  to be on water — on a crescent lake it lands on the headland in the middle. Found by watching a
  hand-rolled centroid join miss 4 of 6 real Maine lakes.
- **Batching is adaptive, and has to be.** A Convex function may read 16 MB per execution, and the
  cost per lake ranges over three orders of magnitude between a farm pond and a point in the middle
  of Champlain. Batches that trip the cap are split and retried; a lake that fails alone is recorded
  as a named reject rather than dropped.
- **A source key that holds two water bodies is split first.** 17 keys do (4 NH, 12 ME, 1 MA) — NH files two
  ponds 51 km apart under one `au_id`, and Maine's MIDAS `870` scatters over 379 km. One key resolves
  to one polygon, so an unsplit key sends the second pond's geometry to be clipped against a shoreline
  miles away and it vanishes without an error. Split parts are suffixed `#1`, `#2`… largest first, so
  the principal body keeps a stable name.

## 5. Samples — look at what the chain actually draws

```bash
pnpm --filter @skating/bathymetry samples                       # the standard grid
pnpm --filter @skating/bathymetry samples --per-state=8         # more per state
pnpm --filter @skating/bathymetry samples --states=VT,NH        # narrower
pnpm --filter @skating/bathymetry samples --only=<src>:<key>,…  # named lakes
pnpm --filter @skating/bathymetry samples --list                # the eligible pool, as TSV
```

Writes an HTML page of one card per lake: our water-body polygon, the source's measurements, and the
contours the chain produces, **framed to the whole lake**. It picks a few lakes the founder named plus
a spanning set per state — ranked by size, cut into buckets, one from each, preferring a shape unlike
anything already picked. Taking the first N of this corpus returns farm ponds every time.

**Both lanes render in the same grid on purpose.** A state-surveyed lake beside an interpolated one is
the only honest calibration for how good the interpolated ones look.

**Contour levels come off a fixed 5 ft ladder (D89)**, so ring count reads as depth across lakes. The
ladder only steps coarser — for depth, or for thin data — never finer. Contour lanes reach it by
subtraction: the agency's published levels are thinned toward it and never moved or added to, and the
deepest published level is always kept.

**One gate, and it is on the input.** The density gate — `MIN_SOUNDINGS`, then `MAX_GAP_RATIO` asking
*how far is the nearest measurement* — is the only thing that refuses a lake. `--ungated` draws what
it declines, so a threshold can be judged by looking rather than by argument.

**Two further measurements are printed on every card and gate nothing**, deliberately. *Shore share*
asks how much of the fit is measurement at all (a lake fitted mostly to its own outline is
approximately a distance transform, which this phase opens by refusing) and *fragments per level*
asks whether a depth traced as one ring or as eight. Both were tried as gates and both were falsified
by a render within hours — see `plans/phases/A06b-bathymetry-layer.md` §*The gate that measured the
wrong thing*. **Read them before changing anything about the interpolation; do not re-add either as a
gate without rendering the lakes either side of the threshold first.**

**This is the step that finds things.** Every failure in this phase was invisible in code review and
obvious on a render — the isotropic fit splitting a real trough into isolated pits, the anisotropy
smearing every lake into a lens, a source key holding two ponds 51 km apart. Run it after any change
to the interpolation, and *look at it*, before believing a green test suite.

Prerequisites for this step specifically: **GMT** (`brew install gmt`) and **GDAL**.

## 6. Build — run the chain over everything

```bash
pnpm --filter @skating/bathymetry build-contours [--states=VT,NH] [--limit=50]
```

Runs the chain over every joined lake and writes newline-delimited GeoJSON to
`.scratch/build/contours.geojsonl`. Every feature carries `bodyId` (the body's `externalId` — an
OSM, NHD or 3DHP id, whichever catalog the corpus holds it in — that the client filters on for D81),
`depthFt`, `lane` (`surveyed` vs `interpolated` — the provenance claim),
`agency`, `state` and `intervalFt`.

**Everything dropped is named**, in `.scratch/build/dropped.json` and in the printed tally. This
matters more here than anywhere else in the package: in the finished layer, a lake that silently
failed to build is indistinguishable from a lake nobody ever surveyed.

## 7. Tile — PMTiles, and optionally upload

```bash
scripts/bathymetry/tile.sh                                    # -> .scratch/build/bathymetry.pmtiles
scripts/bathymetry/tile.sh --upload dev/bathymetry-20260801.pmtiles
```

z9–z14 for every lake, and z6–z8 for the few that open wider than 9 (`BANDS.md`). The ceiling is set
by D81 rather than by cartography — contours are detail-view furniture, so the only zoom that has to
look right is the one a drawer opens at, and z14 is already finer than the 25 m grid the surfaces
were solved on. Every lake in the wide tiles would be a lot of tile for a picture that draws one of
them. `--drop-densest-as-needed` rather than `--drop-fraction-as-needed`, so a sparse lake keeps
every line it has instead of being thinned alongside a dense one.

Uploads go to the **public** basemap bucket via the Phase 02b lane — browsers range-read the overlay
exactly like the basemap. That is the opposite of `.raw/`, which is third-party source data and is
mirrored privately.

### 7b. Filled depth bands (B03 §2)

```bash
pnpm --filter @skating/bathymetry build-bands   # before tile.sh; -> .scratch/build/bands.geojsonl
```

Traces the band polygons between the lines `build-contours` drew, checks each lake, and `tile.sh`
then tiles them as a second layer, `bathymetry_bands`, in the same archive. The layer contract,
band edges, checks and the dev override are in [`BANDS.md`](./BANDS.md).

## 8. Provenance — regenerate the committed record

```bash
pnpm --filter @skating/bathymetry provenance
```

Run this after any `snapshot`, so `PROVENANCE.md` matches the archive it describes.

---

## 9. Wire it — the last step, and the one that is easy to forget

Set the archive's public URL in both apps (`VITE_BATHYMETRY_PMTILES_URL`,
`EXPO_PUBLIC_BATHYMETRY_PMTILES_URL`). **Blank means the layer never mounts, and that is correct
rather than degraded**: under D82 contours make no claim, so an unconfigured deployment shows a flat
lake exactly as it does for the majority of bodies no agency ever surveyed. There is nothing to warn
about and no fallback tile source to reach for — which also means a mis-set URL is silent. If a lake
you know is in `contours.geojsonl` draws flat, check this first.

Newest: `dev/bathymetry-20270102.pmtiles` — the lines and the filled depth bands (`BANDS.md`) in one archive, with the wide tiles.
`dev/bathymetry-20261109.pmtiles` is the same without them, and stays: apps already installed read it.

**Always upload under a new key rather than overwriting one.** The public R2 URL is CDN-cached, so
replacing the bytes behind a key that clients already hold is how a fix appears not to have worked.
The date suffix exists for that, and a second build the same day takes `-2`.

---

## 9b. Coverage — tell the app which lakes the tiles draw (D371)

```bash
pnpm --filter @skating/bathymetry coverage --dry-run [--searched=NAME:ST[,ST…][@YYYY-MM-DD] …]
```

Reads `.scratch/build/contours.geojsonl` and writes `bathymetryCoverage`: one row per lake the
tiles carry a line for, **under the lake's own catalog**. The tiles know a lake only by its external
id, so the run asks the corpus which catalog holds each id (`contourCoverage:catalogs`, 50 ids a
call) and files the row there — a row under each, for an id two catalogs hold. An id no catalog
holds is counted *unmatched*, named in the run's log, and gets no row. The Body console's *Bathy*
switch, the Bodies library, the ranking's `hasContours` term and the merge and prune guards all read
a body's own (catalog, id) pair.

**It refreshes by difference, adds first:** it reads the rows the table holds, adds the ones it
lacks, then clears the ones the tiles no longer draw. Nothing reads the table empty mid-run; a run
that dies leaves the old coverage standing (plus whatever it added), its run row says how far it got,
and running it again finishes the job. A run that would leave no row at all — an empty build, or one
the target's corpus holds none of — refuses without `--allow-empty`.

**`--searched`** records each contour dataset the tiles were built from, for the Water tab's
*Searched* line, with **the day the dataset was captured**: the `fetchedAt` of the `.raw` manifests
of the sources for its states (`sources.ts`), or `@YYYY-MM-DD` on the flag, which wins. With
neither — no manifest on this machine, sources captured on different days, a state no source covers
— the run refuses rather than stamping today. A search already on record is not written twice.

### The refresh runbook

On dev, with the founder's go, after the deploy that carries `contourCoverage`, and with no other
load running. Every block is safe to paste into zsh as it stands. From the repo root of a checkout
whose `packages/convex/.env.local` points at dev, and whose `scripts/bathymetry` holds the build and
the `.raw` archive:

**1. Back up both tables first.**

```bash
mkdir -p ~/coverage-backups
pnpm --filter @skating/convex exec convex data bathymetryCoverage --limit 10000 --format jsonl > ~/coverage-backups/bathymetryCoverage-$(date +%Y%m%d-%H%M).jsonl
pnpm --filter @skating/convex exec convex data bathymetrySearches --limit 10000 --format jsonl > ~/coverage-backups/bathymetrySearches-$(date +%Y%m%d-%H%M).jsonl
wc -l ~/coverage-backups/*.jsonl
```

The coverage backup's line count is the table's row count (2,287 on dev before the first D371 run).

**2. Dry run** — reads the deployment, writes only its run row, labeled a dry run:

```bash
pnpm --filter @skating/bathymetry coverage --dry-run --campaign=coverage-$(date +%Y%m%d) '--searched=NH GRANIT lake contours:NH' '--searched=MassGIS lake contours:MA' '--searched=VT ANR and VCGI lake soundings:VT' '--searched=Maine DEP lake soundings:ME'
```

Read its report before going on: the rows by catalog, the unmatched ids, what it would add and
clear, and each search with its day. Against dev's first D371 run, expect 2,287 ids, 2,251 matched
under `osm` and 36 under `nhd`, none in two catalogs, none unmatched; 2,251 rows stay, 36 to add
(all `nhd`), 36 to clear (their old `osm` rows); each search *captured 2026-08-01*. Anything else
means the corpus or the build moved: stop and look.

**3. The run** — the same command without `--dry-run`:

```bash
pnpm --filter @skating/bathymetry coverage --campaign=coverage-$(date +%Y%m%d) '--searched=NH GRANIT lake contours:NH' '--searched=MassGIS lake contours:MA' '--searched=VT ANR and VCGI lake soundings:VT' '--searched=Maine DEP lake soundings:ME'
```

**4. Read it back.** The dry run again must find nothing to do — *0 to add, 0 to clear* — and the
table must hold what step 2 said:

```bash
pnpm --filter @skating/bathymetry coverage --dry-run --campaign=coverage-$(date +%Y%m%d)-check
pnpm --filter @skating/convex exec convex data bathymetryCoverage --limit 10000 --format jsonl | wc -l
pnpm --filter @skating/convex exec convex data bathymetryCoverage --limit 10000 --format jsonl | grep -c '"nhd"'
pnpm --filter @skating/convex exec convex data bathymetrySearches --limit 100 --format jsonl
```

On dev's first run: 2,287 rows, 36 of them `nhd`, and one search row per (dataset, state). Then open
one of the 36 in the console (Chain of Ponds, ME): its *Bathy* switch is on offer and draws its
lines, and the Water tab reads its search as *1 Aug 2026*.

**If it fails,** its run row says where: stopped while adding means the old coverage is intact;
stopped while clearing means every row is added and some stale ones remain. Either way, run step 3
again — it finishes from where it stopped. To put the table back as it was instead, import the
backup over it: `pnpm --filter @skating/convex exec convex import --table bathymetryCoverage --replace -y <the backup file>`.

**Don't run the corpus-wide re-score (`waterBodies:backfillCells`) afterwards** unless the coverage
actually changed for a meaningful number of bodies: it re-reads and re-cells every body in the
corpus. No function re-scores a list of bodies, so a body whose coverage moved — the 36 NHD lakes,
on the first D371 run — gets its ranking's `hasContours` term on its next re-score (the next
corpus-wide `backfillCells` run for any reason, or a change of its own standing). The Bathy switch and
the Bodies library read the rows directly and move at once.

---

## 10. Bay depths — a max depth per named bay, out of the same archive (A09)

```bash
pnpm --filter @skating/bathymetry export-bay-depths --dry            # derive, report, write nothing
pnpm --filter @skating/bathymetry export-bay-depths --campaign=<id>  # derive and load
```

Reads the cached join, exports the live bays from Convex (`subAreas:exportForDepths`), clips each
parent's soundings or isobaths to each bay's outline (`bayDepths.ts`), writes
`.scratch/bay-depths.ndjson`, and loads it through `subAreas:setDerivedDepth` — matched on our own
`subAreaKey`, refused for any bay whose outline moved after the run's snapshot. A sounding lane
gives a measurement; a contour lane gives the deepest isobath with a vertex inside the bay, which
is a **floor** and is flagged `understatesMax` so the bay header reads *"max at least"*.

**Run it again after any bay is redrawn.** The inputs live here and nowhere else, so a redraw
*clears* the bay's depth rather than recomputing it, and the lake editor's per-bay line says the
re-run is owed. First run on dev 2026-09-16: 63 of 128 bays (21 measured, 42 floors); 24 sit on a
parent the archive does not cover and 41 had no sounding or isobath vertex inside their outline —
both correctly nothing.

---

## Not built yet

**The rung-1 depth write** for the D68 ladder, which is gated behind A06a's ordering gate — hold the
corpus pass until A06c can ride it. That is the only outstanding piece; the clients render the layer
(A06b's render half, 2026-08-01) and the NOAA notice is settled — Champlain's credit reads *"Soundings
digitised from NOAA nautical charts by University of Vermont and VCGI"* with the notice *"Not for
navigation."*, carried to the drawer by `CONTOUR_SOURCE_TERMS` in `@skating/core` and pinned against
`sources.ts` by a test here.
