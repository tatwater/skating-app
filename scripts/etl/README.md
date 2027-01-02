# @skating/etl — OSM water-body ETL (Phase 01)

A manual, run-on-demand pipeline that turns a regional **OpenStreetMap** extract into the
canonical water bodies stored in Convex (`waterBodies`, `source: 'osm'`). This is **not**
built or deployed with the apps — you run it by hand when seeding or refreshing a region
(D5 / D14 / D48; see [`plans/phases/01-water-bodies.md`](../../plans/phases/01-water-bodies.md)).

Pipeline stages:

1. **Fetch** — download a [Geofabrik](https://download.geofabrik.de/) regional extract.
2. **Filter + convert** — `osmium` + `GDAL`: keep water features, export clean GeoJSON.
3. **Transform** — TypeScript: classify OSM tags → our `type`, drop what's under the
   surface-area floor (D91: ≥ 5 acres, or ≥ 1 acre with a name), simplify to ~5 m, compute
   `bbox` / on-water `centroid` / `surfaceAreaSqM`, emit **NDJSON**.
4. **Load** — chunk the NDJSON into the internal `importCanonical` Convex mutation.

The **transform** is first-class, tested TypeScript built on `@skating/core`. The **fetch /
convert / load** stages are thin glue around external CLIs and the Convex CLI.

---

## Prerequisites

Two non-npm command-line tools do the heavy OSM parsing. They are **local developer
prerequisites** — installed on your machine, *not* workspace (`node_modules`) dependencies:

| Tool                        | Binary(ies)          | Role                                                        |
| --------------------------- | -------------------- | ---------------------------------------------------------- |
| [osmium-tool](https://osmcode.org/osmium-tool/) | `osmium`  | Filter an OSM extract + export GeoJSON with flat, clean tags. |
| [GDAL](https://gdal.org/)   | `ogr2ogr`, `ogrinfo` | Geometry/format wrangling + validation.                    |

### macOS (Homebrew)

```bash
brew install osmium-tool gdal
```

> `gdal` is a large formula (many geospatial dependencies) — the first install can take
> several minutes. `osmium-tool` installs the `osmium` binary; `gdal` installs `ogr2ogr`.

### Linux (Debian / Ubuntu)

```bash
sudo apt-get update && sudo apt-get install -y osmium-tool gdal-bin
```

### Verify the install

```bash
osmium --version     # expect osmium-tool >= 1.16 (libosmium >= 2.20)
ogr2ogr --version    # expect GDAL >= 3.6
```

Then install the workspace's Node dependencies the usual way (from the repo root):

```bash
pnpm install
```

---

## Data source

The Phase 01 pilot region is **Vermont**, from a single Geofabrik extract (rebuilt daily):

- **Extract:** `https://download.geofabrik.de/north-america/us/vermont-latest.osm.pbf`
- **Checksum:** `https://download.geofabrik.de/north-america/us/vermont-latest.osm.pbf.md5`
  — verify the download against it before processing.
- **License:** the data is **© OpenStreetMap contributors**, licensed **ODbL**. Attribution
  is a launch-gate acceptance criterion wherever the data appears
  (see [`plans/04-integrations.md`](../../plans/04-integrations.md)).

The `.pbf` is large (tens of MB) and changes daily, so **it is not committed** — it's
gitignored. When you run a real import, record the **download date** and the **md5** in your
run notes / the PR description so the import is reproducible. A small committed fixture
(`fixtures/`) exercises the transform + load path without needing the full extract.

---

## Pinning the OSM snapshot

> **This ETL's provenance discipline failed once already, and the failure is recorded below in its
> own run table: five states, all reading `_(not captured)_`.** Geofabrik rebuilds `-latest` daily,
> so the exact snapshot behind our 116,070 bodies is gone and cannot be recovered. The instruction to
> capture it existed since Phase 01; it just wasn't a command anybody ran.

```bash
pnpm --filter @skating/etl archive              # all five states
pnpm --filter @skating/etl archive VT           # one
pnpm --filter @skating/etl archive --refresh    # re-pull, overwriting
```

Extracts land in a gitignored **`.raw/<state>/`** that is **never deleted** — the same split
[`scripts/bathymetry`](../bathymetry/README.md) uses, and for the same reason: `.scratch/` holds
things that rebuild locally, `.raw/` holds the things that cannot be rebuilt at all.

**The pin is the *resolved* URL, not the requested one.** `vermont-latest.osm.pbf` is a redirect;
following it lands on `vermont-260731.osm.pbf`, a dated build that stays retrievable for months.
Recording what we asked for pins nothing; recording what we got pins everything — and that is exactly
the distinction a hand-written run note loses.

Each `manifest.json` records the requested URL, the resolved dated URL, the build date, our sha256,
Geofabrik's published md5, and **whether the two matched**. "Unverified" and "mismatched" stay
distinct on purpose: collapsing them is how a truncated download gets loaded on a technicality.

**Two things this does not do.** It does not recover the current corpus's provenance — nothing can.
And it does not re-import anything: archiving is a fetch, and the corpus on dev is untouched until
someone runs the transform and loader against a new extract.

---

## Pinning the NHD snapshot (A07a)

The second canonical-water catalog. Same discipline, opposite provenance problem.

```bash
pnpm --filter @skating/etl archive-nhd              # all five states, smallest first
pnpm --filter @skating/etl archive-nhd NH           # one
pnpm --filter @skating/etl archive-nhd --refresh    # re-pull, overwriting
scripts/etl/mirror-nhd-r2.sh push                   # the durable second copy
```

Geodatabases land in a gitignored **`.raw-nhd/<state>/`** — separate from `.raw/`, with its own
`.env.nhd.local` and its own bucket (`skating-raw-nhd`), because the shared mirror body honors an
inherited `RAW_BUCKET` and one config file for two archives would push a geodatabase into the OSM
bucket and report success.

**The pin is the freeze date.** Geofabrik rebuilds daily, so the OSM lane chases a moving target.
**USGS retired NHD on 2023-10-01**; every state geodatabase carries `Last-Modified: 2023-12-27` and
will never be rebuilt. So the question is not *which build did we get* but *is this still the same
bytes* — and there is no published checksum to ask with. No `.md5`, no `.sha256` (both 404), and S3's
`ETag` is a multipart digest rather than a usable md5. So:

- **before** download, the integrity check is the **expected byte count**, pinned in `nhdArchive.ts`
  from the bucket listing. A truncated geodatabase opens fine in `ogr2ogr` and simply holds fewer
  lakes — indistinguishable from a real coverage gap once it is in the corpus, so a short read
  **fails the state** rather than warning.
- **after** download, our own sha256 is recorded so the next fetch has something to compare against.
- the publisher's `Last-Modified` is checked against the freeze date. If it ever moves, something
  republished a retired dataset under us.

The ~29 KB FGDC `.xml` beside each payload is archived too — process lineage and the license
statement in USGS's own words. It costs nothing and nobody can reconstruct it once a retired dataset
comes down.

**License:** public domain (US Government work, 17 U.S.C. §105). Attribution — *"U.S. Geological
Survey, National Hydrography Dataset"* — is courtesy rather than obligation, and is recorded in every
manifest so it is not an oversight.

### Reading a geodatabase

`ogr2ogr` opens the zip directly; no unpacking needed.

```bash
Z=/vsizip/$PWD/.raw-nhd/nh/NHD_H_New_Hampshire_State_GDB.zip
ogrinfo -so "$Z"                 # layer list
ogrinfo -so "$Z" NHDWaterbody    # the layer we want
```

**Three things that will catch you out:**

1. **Field names are lower-case in the geodatabase** (`permanent_identifier`, `gnis_name`,
   `areasqkm`, `reachcode`, `ftype`) and **upper-case from the ArcGIS REST service**
   (`PERMANENT_IDENTIFIER`). Every measurement taken before this archive existed used the REST
   spelling.
2. **The CRS is `NAD83 + NAVD88 height`, a compound 3D CRS** (EPSG:4269 + 5703), and the geometry is
   3D multipolygon. Reproject explicitly to EPSG:4326 and drop Z; do not assume.
3. **The state geodatabase is not clipped to the state.** Its `CLIPPOLY` layer is *empty*, and New
   Hampshire's extract reaches 46.09°N — well into Maine and Québec. The five extracts overlap
   heavily, so a five-state import **must** dedupe on `permanent_identifier`, and any per-state count
   taken from a bounding box is measuring the bleed as well as the state.

### Run table

| State | Geodatabase | Bytes | Frozen 2023-12-27 | sha256 | Captured |
| --- | --- | --- | --- | --- | --- |
| NH | `NHD_H_New_Hampshire_State_GDB.zip` | ✓ | ✓ | `68c90ef7b0241624…` | 2026-08-03 |
| MA | `NHD_H_Massachusetts_State_GDB.zip` | ✓ | ✓ | `b529e30886cc475f…` | 2026-08-03 |
| VT | `NHD_H_Vermont_State_GDB.zip` | ✓ | ✓ | `d35026b193ecf18c…` | 2026-08-03 |
| ME | `NHD_H_Maine_State_GDB.zip` | ✓ | ✓ | `75b193ccf345fdf6…` | 2026-08-03 |
| NY | `NHD_H_New_York_State_GDB.zip` | ✓ | ✓ | `dd1bbe1b9b7f63c3…` | 2026-08-03 |

924 MiB across five states, mirrored to `skating-raw-nhd` (15 objects — a zip, an `.xml` and a
manifest each). Every state verified on both checks: exact byte count, and the freeze date unmoved.

---

## Pinning the 3DHP snapshot (A07a)

The third canonical-water catalog, and **the only one of the three with a future**. NHD was retired;
3DHP is its successor — elevation-derived hydrography where LiDAR exists, NHD elsewhere — published as
an annual staged release with quarterly service updates.

```bash
pnpm --filter @skating/etl archive-3dhp                # download CONUS, clip, archive, delete source
pnpm --filter @skating/etl archive-3dhp --keep-source  # keep the 11.9 GB (rarely wanted)
pnpm --filter @skating/etl archive-3dhp --clip-only    # source already on disk; just re-clip
pnpm --filter @skating/etl measure-3dhp                # file the EDH-coverage snapshot
pnpm --filter @skating/etl measure-3dhp --dry-run      # print it, write nothing
scripts/etl/mirror-3dhp-r2.sh push
```

The source ZIP is staged and checked against the release's expected byte count before replacing a
saved download (D281). Ctrl-C during transfer stops it without overwriting a previous archive.

### Why this one archives a derivative

**It is the single break from the byte-faithful rule in this repo, and the reason is scale.** 3DHP has
**no per-state and no per-HU4 staging** — it ships CONUS-wide as one **11.9 GB** geodatabase (FY26),
holding flowlines, catchments and hydrolocations for the entire country, from which we want the
`waterbody` feature class for five states: on the order of 300 MB.

Mirroring the whole thing would grow R2 by **~12 GB per annual release** in data nothing reads. For a
yearly cadence that is not a storage question, it is a design error — so:

| | kept | mirrored |
| --- | --- | --- |
| `.raw-3dhp/source/` — the 11.9 GB download | **deleted after a successful clip** | never |
| `.raw-3dhp/source/manifest.json` | yes | never |
| `.raw-3dhp/waterbody/` — the Northeast clip | yes | **yes** (`skating-raw-3dhp`) |

**What stands in for byte-faithfulness:** the source manifest records the URL, the byte count, the
publisher's `Last-Modified` and **our sha256 of the full 11.9 GB**, and the clip manifest records that
sha256 plus **the literal `ogr2ogr` command**. Re-deriving the clip needs the download again;
re-deriving anything *downstream* of the clip does not — and that is the property the archive
discipline exists to protect.

A source manifest sitting next to no payload is therefore the **normal** post-run state, not a broken
archive. The manifest says so in its own `retention` field, because whoever finds it next shouldn't
have to infer that.

### What 3DHP can and cannot be

**It cannot be the identity spine.** Its waterbody layer carries `id3dhp`, `mainstemid` and `gnisid` —
and **no `Permanent_Identifier`, no `ReachCode`**. Every reconciliation measurement in the A07a plan
keys on `Permanent_Identifier`, including the five OSM duplicate pairs and the Maine MIDAS linkage. If
3DHP wins D92 on geometry, it wins as a `geometrySource` value on a record whose identity is still
OSM ↔ NHD.

**And a 3DHP polygon identical to its NHD counterpart is expected, not a bug** — 3DHP falls back to
NHD wherever elevation-derived hydrography does not yet exist. The bake-off must report how often that
happens, or it claims a three-way comparison it did not make.

The clip envelope (`NORTHEAST_CLIP`) is deliberately **wider** than the OSM lane's New York clip. That
one keeps the downstate metro out of a *corpus*; this is an *acquisition* boundary, and clipping a
border lake in half here is unrecoverable without re-downloading 11.9 GB. The floor and the classifier
narrow later, where redoing it is cheap.

**Measured against NHD over 7,878 lakes in ME/VT/NY (2026-08-03): zero disagreements at or above
0.1%.** In our five states 3DHP *is* NHD, republished. That is why D92's bake-off is two-way and why
this lane's real job is the coverage watch below.

### Watching the base map get re-surveyed

`workunitid` is 3DHP's **own provenance label**: the literal string `NHD` where a feature was
inherited from the retired dataset, an EDH work-unit id where it was traced from LiDAR. So the
measurement is USGS's claim, not our inference — which matters, because the alternative was diffing
3DHP's areas against NHD's and calling a divergence a new survey, a proxy that needs both archives and
cannot tell a re-trace from a typo fix.

`measure-3dhp` tallies it and files a `catalog_edh_coverage` snapshot, plotted on `/admin/dashboard`.

As of **2026-08-03** the FY26 archive reads **0 of 274,994** — nothing in our five states has been
re-surveyed yet. The live service already reads **1,590 of 356,980 (0.445%)**, all of it in western
Massachusetts (Pontoosuc, Onota, Stockbridge Bowl, Goose Pond, Cobble Mountain Reservoir). **That gap
is what the annual cadence costs**, measured rather than assumed, and both numbers land in one row so
the chart can draw the lag as its own line.

---

## The annual refresh runbook

**Two of the three catalogs refresh; one cannot.**

| catalog | cadence | why |
| --- | --- | --- |
| **OSM** (`archive`) | any time — Geofabrik rebuilds daily | live, continuously edited |
| **3DHP** (`archive-3dhp`) | **annually**, early in the federal fiscal year | new staged release, more EDH each year |
| **NHD** (`archive-nhd`) | **never** | retired 2023-10-01; the 2023-12-27 snapshot is terminal |

**That asymmetry compounds, and D92's bake-off has to weigh it:** every year that passes, NHD's
outlines age by a year and 3DHP's do not. A conclusion that "NHD draws the better lake" is a statement
about 2023 with a shelf life; one about OSM or 3DHP is not.

### Yearly, when USGS publishes the new staged release

1. **Check for it.** `https://prd-tnm.s3.amazonaws.com/?list-type=2&prefix=StagedProducts/Hydrography/3DHP/Annual/GDB/&delimiter=/`
   lists the release directories. A new `FY<nn>_CONUS_<date>` is the signal.
2. **Add it to `THREE_DHP_RELEASES` in `src/threeDhpArchive.ts`, at the head.** Take
   `expectedBytes` and `publishedAt` from the bucket listing. **Add, never replace** — the point of
   the yearly cadence is being able to say what changed, which needs last year's entry to still be
   there. There is a test asserting exactly this.
3. `pnpm --filter @skating/etl archive-3dhp` — downloads (~50 min at 6 MB/s), clips, archives, and
   deletes the 11.9 GB.
4. `pnpm --filter @skating/etl measure-3dhp` — files a `catalog_edh_coverage` snapshot. **Run it
   every year even while it reads zero**: `/admin` plots the series, and a series that starts at zero
   is only legible if somebody recorded the zeroes.
4. `pnpm --filter @skating/etl archive --refresh` — a fresh OSM extract for the same run.
5. `scripts/etl/mirror-3dhp-r2.sh push` and `scripts/etl/mirror-r2.sh push`.
6. Re-run the campaign from step 2 of the A07a order (reconcile → bake-off → import → prune → the
   downstream passes). **Nothing metered runs before the prune** — D100.
7. Append to the run tables below, and re-record the D92 bake-off result. If the geometry winner
   changed, that is a `geometrySource` update per lake, not a re-key: D93 exists so this is a field
   and not a migration.

**Budget it.** Each year's 3DHP clip is ~300 MB in `skating-raw-3dhp` and each OSM refresh replaces
~960 MB in `skating-raw-lake-osm`. Five years of 3DHP clips still fits the 10 GB free tier; if that
ever tightens, drop the oldest clips rather than the manifests — the manifests are what make a clip
re-derivable, and they are kilobytes.

---

## Running the pipeline

> **The short version.** Two paths, and which one you want depends on whether you are rebuilding
> the *corpus* or re-importing one *state's OSM extract*.
>
> ```bash
> ./run-corpus.sh n7-20260807            # A07a: three catalogs → the master list → the corpus → its landmarks
> ./run-canonical.sh …                   # retired (D266): an OSM-only load carries no states; it refuses
> ```
> `run-corpus.sh` ends with the landmark stage (D202): it re-exports the loaded bodies, matches OSM +
> GNIS to them, loads the landmarks and the corpus's unplaced names — all applied, all idempotent.
> It needs the corpus inventory (`--mentions=`, defaulting to the path the inventory tool writes),
> or `--without-corpus`, or `--skip-landmarks`; it refuses at the start rather than after the merge.
> Each is the manual steps below, in order, with the arguments that carry provenance already
> wired — the campaign id, and for the OSM path the extract manifest, transform summary and filter
> command. Both write `importRuns` rows visible on **Machinery › Corpus** (`/admin/machinery/corpus`).
> Read on if you are doing something the scripts do not cover; the steps are still what they run.

### Provenance is the default, not a flag

A run row that cannot say which files produced it is the failure this whole workstream exists to
prevent — and it happened anyway, on the pass that matters most. The 2026-08-07 corpus campaign was
typed by hand as four commands, so the `corpus_merge` run landed with an **empty Path** and the load
of all 25,050 bodies was labeled *"unscoped canonical water"*. Nothing was missing from disk; the
loaders were simply never handed it.

So the sidecars are now discovered rather than passed:

| what | where it comes from |
| --- | --- |
| `merge` | reads all 17 archive manifests itself and records one stage per file (`osm · vt`, `nhd · VT`, `3dhp · clip`, `gnis · ME`, `mask · five-state`) |
| `load` | reads `merge-manifest.json` **beside its input NDJSON**, replays the merge's stages, and inherits the campaign id and label |
| `load-sub-areas` | the same |

`--merge-manifest=<path>` overrides the location if the NDJSON was copied away from the manifest
that produced it. A missing or unreadable manifest costs provenance, never the import: the pass
warns and carries on with a hole in the path. A **missing source archive** is different — it becomes
a stage saying `MISSING`, because a corpus built without one of its four catalogs is a different
corpus and the run row is the only place that can ever surface.

Work in a scratch dir (gitignored); nothing here is committed except the final DB rows.

```bash
cd scripts/etl
mkdir -p .scratch && cd .scratch
```

### 1. Fetch

```bash
# NOTE: the `-latest` URLs now 302-redirect to a dated build, so `curl -L` (follow redirects) is
# required — a plain `curl -O` saves the redirect HTML, not the extract.
curl -L -o vermont-latest.osm.pbf     https://download.geofabrik.de/north-america/us/vermont-latest.osm.pbf
curl -L -o vermont-latest.osm.pbf.md5 https://download.geofabrik.de/north-america/us/vermont-latest.osm.pbf.md5
md5sum -c vermont-latest.osm.pbf.md5   # macOS: `md5 vermont-latest.osm.pbf` and eyeball
```

> **Last verified run (record yours in the PR):** downloaded 2026-07-12; Geofabrik
> replication `2026-07-11T20:21:30Z` (seq 4846); md5 `2c4113aeec6e732d0233d6cf62437fc0`;
> 431k ways / 8,186 relations.

### 2. Filter + convert (osmium)

Keep the water features (referenced member nodes/ways come along automatically so areas can be
assembled; `-t` strips tags off those members to shrink the file), then export **polygon**
geometries as newline-delimited GeoJSON with the OSM `@type`/`@id` attributes:

```bash
osmium tags-filter -t vermont-latest.osm.pbf \
  natural=water landuse=reservoir natural=bay natural=wetland water \
  -o water.osm.pbf --overwrite

osmium export water.osm.pbf \
  --geometry-types=polygon \
  -a type,id \
  -f geojsonseq -x print_record_separator=false \
  -o water.geojsonseq --overwrite
```

- The filter is a **superset** of what we import — the transform's classifier
  (`@skating/core` `waterBodyTypeFromOsmTags`) makes the final call and drops the rest
  (rivers, streams, generic/non-marsh wetland, …).
- `-a type,id` writes `@type` (`way`/`relation`) + `@id` (the OSM object id). The transform
  keys `externalId` on these as **`way/<id>`** / **`relation/<id>`** — the standard OSM
  identifier. (Do **not** use the top-level GeoJSON `id`: that's osmium's internal *area* id,
  `osm_id * 2 (+1)`, not the OSM object id.)
- osmium normalizes every area to a `MultiPolygon`.

### 3. Transform (tested TS)

```bash
cd ..                                   # back to scripts/etl
pnpm --filter @skating/etl transform .scratch/water.geojsonseq .scratch/bodies.ndjson \
  --depths=.scratch/depths.ndjson       # optional second stream, see step 5
  --summary=.scratch/transform.json     # optional run summary, see below
```

Classifies each feature, applies the **surface-area floor** (below), simplifies to ~5 m (D48),
computes `bbox` / on-water `centroid` / `surfaceAreaSqM`, and writes one canonical body per line.
A degenerate/bad feature is logged and skipped (never aborts the batch); the run summary prints
imported / dropped / skipped counts and the **densest ring** (so any adaptive coarsening is
visible). *(Reference: the 2026-07-12 Vermont extract yields ~9,970 bodies from ~12,700 polygon
features before the floor — the remainder are deferred rivers/wetland. Total NDJSON ≈ 6 MB.)*

**The surface-area floor (D91).** A feature is imported only if it is at least **5 acres**, or
**named and at least 1 acre**. Nothing under an acre survives either way. The rest are dropped and
counted as `droppedByAreaFloor`, separately from the classification drop. Expect it to be the largest
number in the summary — **~4 of every 5 features** — because 64% of a raw extract is under one acre
(median long axis 50 m: farm dugouts, retention basins, widenings in a brook).

The name tier is a cheap hedge, not a rescue of known lakes: no water body discussed in the
Google-Group corpus is under five acres, so everything we can name as a destination clears the floor
on size. It stops at an acre because 98% of sub-acre bodies are unnamed and a name down there asserts
nothing. There is **no bathymetry clause** — see D91 for why one was built and removed, and which 5
bodies that knowingly drops.

See [D91](../../plans/01-decisions.md) for why five and not the 25/30/50 that were also on the table,
why three was rejected, and why a *higher* floor would need a `longAxisM` clause to be safe. Bodies a
skater creates from a recorded track (Phase 08) never pass through here and are exempt.

The rule itself lives in `@skating/core` (`meetsAreaFloor`), not here, because the ETL is not the
only thing that applies it — see **[Pruning an already-loaded corpus](#pruning-an-already-loaded-corpus)**.

**`--summary` — the durable copy of what you just watched scroll past (A06c §6.2).** The same counts,
plus **every** skipped feature itemized rather than only tallied, as JSON. The loader folds it into
the `importRuns` row as the `transform` stage, which is what lets the run's page answer *which
features did it decline, and why* without re-running the pass. `"3 skipped"` is a number an operator
can do nothing with.

**`--depths` — OSM depth tags (A06a rung 7).** A second, much smaller NDJSON: the bodies carrying a
`depth` / `maxdepth` / `depth:mean` tag we can read. The parse is deliberately strict — a bare value is
meters, an explicit `m`/`ft`/`'` converts, and a range (`2-3`), an approximation (`~5`) or anything else
is refused rather than guessed at, because this is the bottom rung of the D68 ladder and a wrong number
here feeds a safety signal. **A bare `depth` becomes a `max`, never a mean**: OSM documents the tag
loosely enough that mappers use it for all three, and the mean is the field that *wins* the shallow
classification, so reading it as a max routes it through the generous 7 m fallback instead. Expect very
few — inland coverage is near-nil and the real ones are usually nautical. The count is printed either
way, because "no lake in five states tags its depth" is a finding and a silent absence isn't.

**Adaptive coarsening (D48 hard-limit escape hatch).** Every body gets the uniform ~5 m pass.
Convex additionally rejects any **array over 8,192 elements**, which includes a polygon ring's
coordinates — Lake Champlain's outer ring is ~8,900 at 5 m. So the transform nudges the
tolerance up ~1 m at a time *for that body only* until every ring fits under a safety cap
(8,000); Champlain settles at ~7 m / ~7,600 verts. Realistically it's the sole Vermont body
affected; everything else keeps full 5 m fidelity.

### 4. Load into Convex (dev first)

```bash
pnpm --filter @skating/etl load .scratch/bodies.ndjson
```

Chunks the NDJSON and calls the internal `waterBodies.importCanonical` mutation through `convex
run` (which invokes internal functions with the deployment's admin creds from
`packages/convex/.env.local`). **Before the first batch it asks the deployment what it is**
(`openTarget`, `scripts/run-log/README.md`'s *The target*, D473): without `--prod` it must answer
dev, with `--prod` production, and anything else, or a deployment that states no tier, is refused
with nothing written. It prints the answer (`[etl] the deployment that answered says it is dev
(…)`), and every batch after goes to that same deployment, whatever `.env.local` says by then.
Confirm the data renders on the read-only web map before touching prod. The import is **idempotent** (upsert on `source + externalId`) and **preserves removed
state**, so re-running (or resuming after a failed batch, which the loader reports) is safe.

**One bad batch no longer ends the run.** A five-state pass is ~830 `convex run` calls and ~40
minutes; dying at batch 700 over one malformed body threw away the wall clock for nothing, since the
upsert is idempotent and the work itself was never at risk. An isolated batch failure is now
recorded — named by its first body's `externalId` — and the load continues. **Five consecutive**
failures abort, because a streak is a schema mismatch or a dead deployment rather than bad data, and
600 more doomed batches would turn a clear error into a slow one. A load that skipped any batch
closes its run row as `failed` and exits non-zero: reaching the end is not the same as succeeding.

**Run history flags (A06c §6.2).** Pass these and the load writes one `importRuns` row carrying the
whole path, readable on Machinery › Corpus (`/admin/machinery/corpus`):

| flag | what it adds to the row |
| --- | --- |
| `--campaign=<id>` | groups the five state loads as one canonical update |
| `--label=<text>` | the run's display name (defaults to `<STATE> canonical water`) |
| `--manifest=.raw/<state>/manifest.json` | the `extract` stage — resolved Geofabrik URL, build date, size, sha256, whether the published md5 verified |
| `--transform-summary=<transform.json>` | the `filter` + `transform` stages, including every itemized skip |
| `--filter-command=<text>` | the exact `osmium` invocation, so the path is reproducible rather than merely described |
| `--merge-manifest=<path>` | the A07a path's whole upstream — **discovered automatically** when a `merge-manifest.json` sits beside the input, so this flag is only for a relocated artifact |
| `--no-run-log` | opt out; nothing else about the load changes |

`run-canonical.sh` passes the OSM ones; `run-corpus.sh` needs none of them, because the merge writes
its path and the loader finds it. Bookkeeping is best-effort throughout — a run-history write that
fails warns and is ignored, never taking the import down with it.

`importCanonical` also **cell-indexes each body** (A01) — one `waterBodyCells` row per grid cell its
bbox covers, at a rung no finer than the zoom it first draws at — which is what the skater map's tiles
(`mapTiles.mapTile`) read. Cells are reconciled, not appended, so a re-import of a redrawn lake moves its rows rather
than leaving stale ones behind, and re-running the loader is a safe way to repair a body's index.
To repair the *whole* corpus without re-running the ETL, use the paginated
`waterBodies:backfillCells` migration instead (see below).

Batches are bounded by two limits (see `src/load.ts`):

- **Reads/mutation:** Convex caps a mutation at 4,096 document reads. This *used* to be the binding
  constraint — each body's geospatial index insert read ~15–20 S2-cell docs, a cost that grew with
  the index size, so a batch fine against an empty index blew the cap once tens of thousands of
  bodies were loaded. **Since A01 a body costs one `by_body` lookup plus ≤ 4 cell writes, flat
  regardless of corpus size**, so the ~150-body count cap now has enormous headroom here.
- **ARG_MAX (now the binding one):** `convex run` takes args only as an inline JSON string, so each
  batch's serialized args are kept under a byte budget (Champlain, ~0.3 MiB, is the only near-solo
  batch).

### 5. Load the OSM depth tags (optional, A06a)

```bash
pnpm --filter @skating/etl load-depths .scratch/depths.ndjson
```

Sends them to `waterBodies.importDepths`, which keys on `source` + `externalId` — no spatial join needed,
since these depths came off the very features the bodies were built from. (The *global* depth sources
need a geometric join and live in [`scripts/lake-depth`](../lake-depth/README.md).) The D68 ladder runs
inside the mutation and `osm_tag` is its bottom rung, so a re-run can only fill a measurement nothing
better has claimed, and it can never overwrite a moderator's reading or rejection.

### Pruning an already-loaded corpus

The floor above governs what a **future** import writes. It cannot reach rows already stored, because
`importCanonical` upserts and never deletes. `prune-floor` walks the table and finds exactly the rows
the rule refuses, applying the same `belongsInCorpus` from `@skating/core` that the transform does
(which is why the rule lives there and not in `transform.ts` — two copies would drift into a prune
that shelves rows the next import puts straight back).

> ⚠ **Since A07b every prune *demotes* rather than deletes** (founder call, 2026-09-16: a body the
> rules refuse *"shouldn't leave our database entirely"*). A refused body becomes **dormant** with
> reason `not_in_campaign`: on no push surface, drawn only when zoomed right in, still reachable — and
> back on the active map, flagged `includedByRequest`, the moment somebody reports on it. The 2026-08-02
> campaign that *deleted* 102,000 rows ran before this; those live in the archives and come back one at
> a time through the request path. The CLI's `deleted` tally is kept as the field name and now counts
> demotions. See `docs/corpus-lifecycle.md`.

```bash
pnpm --filter @skating/etl prune-floor            # DRY RUN — counts, writes nothing
pnpm --filter @skating/etl prune-floor --apply    # actually demote
```

**Dry by default, and dev only without `--prod`** (production only with it) — the same two guards
the loader has. A page is one
transaction, so killing it mid-run leaves the corpus consistent and the next run resumes from the
start of the table.

It **refuses to shelve a sub-floor body that anything speaks for**, and reports each kind separately
so the summary shows why:

| kept as | because |
| --- | --- |
| `clearsFloor` | ≥ 5 ac, or named ≥ 1 ac — the rule itself |
| `areaUnknown` | `surfaceAreaSqM` is absent; "we can't measure it" is not "it's small" |
| `userCreated` | `source: 'user'` — a skater drew it from a track they recorded (Phase 08) |
| `curated` | an admin set a `curatedBoost` by hand (D49) |
| `dedupOrMerged` | a merge pointer or non-`clean` dedup status; reads follow the survivor (D36) |
| `delisted` | `removedAt` is set — a soft-delist carries a reason, sometimes a takedown (D48) |
| `attached` | a report, hazard, bounty, favorite, put-in, track, sub-area or gate event names it |
| `alreadyDormant` | not active on some other account (a removal, a `none` ruling, an earlier pass) — counted, not re-shelved |

Expect the run to take roughly **20 ms per body** (it reads whole rows, polygons included), so a
five-state corpus is ~40 minutes per pass.

### Repairing the spatial index without a re-import

`waterBodies:backfillCells` re-derives a body's D49 prominence and rebuilds its cell rows, paginated
so it's safe at any corpus size (dev's 116,070 bodies took 233 batches). `backfill-cells` walks it
to the end, keeps a run row, and proves its target first as the loader does:

```bash
pnpm --filter @skating/etl backfill-cells
```

(`--prod` on production.) `adminAreas:backfillCells` is the same shape for boundaries, with no
walker of its own: `scripts/admin-areas/README.md` says how to page it. You need these only after a schema or
scoring change that invalidates existing rows — a normal import maintains them itself.

### Fixture (no extract needed)

`fixtures/vermont-sample.geojsonseq` is a committed handful of **real** Vermont features
(Lake Morey, Occom Pond, Sugar Hill Reservoir, Walker Swamp, …) plus the deferral cases
(a river, a subtag-less wetland). It's what the transform tests run against, and it exercises
the transform → load path without downloading the full extract:

```bash
pnpm --filter @skating/etl transform fixtures/vermont-sample.geojsonseq .scratch/sample.ndjson
```

---

## The access pass (A06d) — parking, put-ins, and the walk between them

A **second `osmium tags-filter` pass over the same archived extracts** the water pass already pinned.
No new source, no new download, no new account — and because `.raw/<state>/` is never deleted, its
provenance is the manifest that is already there.

The full pass, in order (a put-in references its lot by OSM id, so parking must land first):

```bash
pnpm --filter @skating/etl access-transform                      # all five states
pnpm --filter @skating/etl access-transform VT                   # one, for the eyeballing pass
pnpm --filter @skating/etl access-transform --parking-radius=400 # try a different inference radius
pnpm --filter @skating/etl access-transform --no-route           # skip ORS entirely

# ⚠ Order matters — see below. Use ABSOLUTE paths: `pnpm --filter` runs with cwd = scripts/etl,
# so a repo-relative path resolves under scripts/etl/ and vanishes.
pnpm --filter @skating/etl load-access parking "$PWD/scripts/etl/.scratch/access/parking.ndjson"
pnpm --filter @skating/etl load-access put-ins "$PWD/scripts/etl/.scratch/access/put-ins.ndjson"
```

**The transform needs the states' outlines**, the same `boundaries.ndjson` the merge reads, to say which
launches are on an island no road leads to (D788). It looks in `scripts/basemap/.scratch/`, then in
`.scratch/merge/`, and stops if it's in neither. The launches it couldn't be sure of are printed as `unsure`,
and stay.

**The put-in stage also takes launches off** (D509): one the transform marks `refused` (private, closed,
the lake itself, or on such an island), and one out on the water that reaches no shore. Each is printed by its OSM key as it
goes. One that a person has made something of stays, and is named on the run's row. A file from before
launches carried their outlines is refused: run the transform again.

**Split into chunks and run ~4 in parallel.** The bottleneck is `convex run` subprocess startup, not
Convex: measured **164 lots/min serial vs ~311 at `-P 4`**. A full parking lane is ~12,000 subprocess
spawns, so chunking with `.done` markers also means a failure costs one chunk rather than the run.
Batch size stays at **8** — 24 blows the 16 MB transaction read cap, measured.

### Three things that are not obvious

**1. The two stages have a hard order.** A put-in references its lot by OSM id, so every lot must be a
row before the put-in stage runs. Backwards, every paired put-in reports `parkingMissing` and silently
loses its parking association. They are separate `importRuns` kinds (`access_parking`,
`access_put_ins`) precisely so that mistake reads as a sequencing error on Machinery › Enrichment
(`/admin/machinery/enrichment`) rather than as a data-quality finding.

**2. Half the join is local and half is not, and the split is load-bearing.** Parking↔put-in and
toilets↔parking are OSM-to-OSM, so they run in the transform where the features are — which is also
what lets the ORS `foot-hiking` leg be computed there. *Which body* a launch belongs to cannot: the
transform has no polygons, and post-A07a the merge output is not the loaded corpus. That runs
server-side in `accessPoints:matchAndImportPutIns` against the A01 cell index, the same shape A06a's
depth join settled on.

**3. ORS is optional but the flag it sets is not.** Set `ORS_API_KEY` in `scripts/etl/.env.local`
(the same key Phase 04's isochrones use — D87). Without it every approach falls back to straight-line
and is stored `approachRouted: false`, which the drawer renders as *"at least 900 m on foot"* rather
than *"about"*. Responses are cached in `.scratch/access/ors-cache.json` and written after **every**
request, so a crash 3,000 requests into a pass does not re-spend the first 2,999.

### The water-relevance gate (added after the first run measured the problem)

`amenity=parking` is one of the most common tags in OSM: **95,294 lots across five states, 92,384 of
them unpaired** with any launch — supermarkets, schools, fire departments, ski clubs. The loader
therefore stores a lot only when **a put-in claimed it** (`paired`, emitted by the transform) **or** a
corpus body sits within `PARKING_INFER_RADIUS_M`. Neither ⇒ counted as `notNearWater` and dropped.

The real load refused **83%** on that rule. It also kept **840 lots that paired with a launch while
sitting beyond every body's radius** — the mile-in trailhead case, which survives precisely because
pairing bypasses the distance test (D72 amendment). A pure proximity gate would have lost all of them.

### ⚠ Two quota lessons, both learned the expensive way

**1. ORS's daily quota is a `403`, not a `429`, and it carries no headers.** Directions is ~2,000/day
and 40/minute; `429` means slow down, `403 {"error":"Quota exceeded"}` means come back tomorrow. Three
consecutive 403s now trip a circuit breaker — before it existed, one run sent **2,978 requests to an
endpoint that had already said no**. Fallbacks from a 403/429 are deliberately **not cached**, so a
later run resumes; only real routes and genuine `404`s ("no path", a stable answer) are archived.
Quotas are **per-endpoint**, so this cannot starve Phase 04's isochrones. Dashboard:
<https://account.heigit.org>.

The Effect request boundary (D280) keeps the serial pace and the three 20-second retries for
`429`. The per-run `403` breaker and the on-disk cache stay separate from the retry schedule.

**2. Pass `marginMeters` to `listedBodiesNearCoord`, always.** The first parking load spent
**104.95 GB of Convex database I/O — 1.1 MB per lot — and disabled the deployment.** The candidate box
defaulted to ~1,113 m for every caller; the parking gate tests 250 m (**20×** the area) and the put-in
gate 30 m (**1,377×**). Convex has no projection, so each candidate read is a whole document with its
polygon: Champlain's ~300 KB outline was re-read for every lot within a kilometer, 95,294 times.

> The same lesson is in `git log 53a952f` from five days earlier — the A07a-3 sounding re-key deleted a
> per-point server lookup for exactly this reason and went from 4+ hours to seconds. **If a pass does a
> spatial lookup per record, check its box before running it at scale.**

### Before the full run: eyeball one state

`PARKING_INFER_RADIUS_M` (250 m) is the one constant here that is a guess about geometry rather than a
product line, and it will be falsified by a dense state. Run `access-transform MA` first and read
`summary.json` — `putInsWithParking` against `putInsWithoutParking`, and `parkingWithoutPutIn`. Getting
it wrong costs some missed or spurious **inferences** and never a rejected human assertion, which is
the bounded blast radius the D72 amendment bought.

### What the pass will not find

OSM's coverage of parking and slipways in the rural Northeast is real and patchy. Expect good results
on well-known bodies and nothing on most of the corpus — that is fine, it is strictly more than the
zero we had, and the gaps are exactly where the community layer and operator edits fill in. **Do not**
let the patchiness argue for hand-entering the rest; that is the trap D70 exists to prevent.

---

## The landmark pass (D202) — the names a body is steered by

Islands, points, reference bays, narrows, river mouths, bridges, marinas, lighthouses, dams, shore
towns, and the camps, resorts and lone restaurants on the shore — from the archived OSM extracts and
GNIS, named by the community corpus. Labels and a `where`, never places (D202 in
[`plans/01-decisions.md`](../../plans/01-decisions.md)).

**A corpus campaign runs this stage itself** (`run-corpus.sh`, last); the commands are for running
it on its own — after a moderator session, a new OSM extract, or a fresh corpus inventory:

```sh
pnpm --filter @skating/etl landmarks --mentions=<training_data/google_group/mentions/mentions.csv>
pnpm --filter @skating/etl load-landmarks --campaign=landmarks-<yyyymmdd>            # dry
pnpm --filter @skating/etl load-landmarks --campaign=landmarks-<yyyymmdd> --apply
```

- **Matching is offline.** The first run exports every listed body's outline once
  (`landmarks:listBodyGeometry`, ~500 pages, ~8 minutes) to `.scratch/landmarks/bodies.ndjson`.
  A run of every state always re-exports it: its lines retire what it does not place, so an outline
  redrawn since a cached export would retire that lake's landmarks. A run of some states reuses the
  cache — `--refresh-bodies` after a campaign moves or admits bodies. Never match per point in a
  mutation — that reads a giant's polygon once per landmark.
- **One rule per kind** (`landmarkMatch.ts`): islands inside the outer shore, bays and narrows on
  the water, points / beaches / marinas / businesses on the nearest shore, towns on every body within
  750 m, bridges on each body they cross (segments cut against the shore, so a two-vertex span over a
  pond counts) or stop within 25 m of, rivers at each mouth. Restaurants only when standalone.
- **The names nothing matched go to a moderator.** `corpus-names.ndjson` (beside the CSV) loads
  with `pnpm --filter @skating/etl load-landmark-names --campaign=<id> [--apply]` into the queue on
  `/admin/water/place-names`; a re-load refreshes open names and never reopens a decided one.
- **`--mentions` is required** (gitignored input), or `--without-corpus` to mean it: the load
  replaces a catalog row's corpus count and spellings with the run's, so a run without the corpus
  would erase them — and `load-landmarks --apply` refuses one unless told `--without-corpus` too.
  The names it cannot attach land in `.scratch/landmarks/corpus-unmatched.csv` — a moderator's
  worklist.
- **The load is idempotent and safe to repeat**: a removed landmark stays removed, a moderator's
  edit keeps its name, kind and point (and a spelling they deleted stays deleted), and a landmark a
  live bay names — any name of either, within 1 km of the bay — is skipped.
- **It also forgets — on a run of every state only.** That run writes a line for every exported
  body, marked `complete` (an empty one if nothing landed), and a catalog row a complete line no
  longer has is retired (`dropped`), back if a later run places it (`returned`). A run of some
  states drops nothing: a Vermont pond can hold a label only New Hampshire's catalogs place.
- **Retiring needs the sources to vouch, and the deployment keeps the bar.** The loader sends each
  state's OSM and GNIS candidate counts (`summary.bySource`); the importer retires nothing unless
  every one is within 3% of the last complete load *this deployment accepted*
  (`landmarkSourceBaselines`), and the loader moves that bar only after an applied complete load
  with no failed batch — a transform nobody loaded, or a dry run, never does — and only ever *up*:
  a source's bar is its highest accepted count unless the operator says a shrink is real, so it
  cannot be walked down in steps under the margin. The **first** complete load on a deployment
  retires nothing and sets the bar; the next one retires. No flag excuses a missing bar, missing
  counts or a source that read nothing. On top, a
  lake about to lose more than half its catalog labels (and more than 10) holds them (`dropsHeld`).
  Both print on the dry run. `--refresh` if an extract is broken; on the loader,
  `--accept-source-drop` if a source really shrank and `--accept-mass-drop` if a lake really lost
  most of its labels — separate words, so excusing one never lifts the other. Every osmium output
  and the body export are written under a `.partial` name and renamed on success, so a run cut short
  never leaves a truncated cache. A row a merge moved after the body export *began* reading is never
  dropped (`bodies.meta.json` records the start; the loader sends it, less five minutes of clock
  slack). Still read `dropped` on the dry run before `--apply` by hand, and
  a batch whose drops pass a mutation's write limit fails whole.
- **A mouth's id is where it meets the shore** (`osm:way/1#in@44.0213,-73.1002`), never its place in
  the list, so a crossing found or lost upstream cannot hand one mouth's id to another.

## Regional expansion (Phase 02b)

To widen the corpus beyond Vermont, run the same pipeline **once per state** — no code change; the
transform/load already handle multiple states. Full runbook + rationale:
[`plans/phases/02b-regional-expansion.md`](../../plans/phases/02b-regional-expansion.md).

- **States (per-state Geofabrik extracts, not `us/northeast`):** `new-york`, `vermont`,
  `new-hampshire`, `maine`, `massachusetts`.
- **NY only — clip the NYC/Long Island metro** *before* the tags-filter, so downstate never imports:
  ```bash
  osmium extract --bbox=-79.9,41.3,-71.8,45.1 new-york-latest.osm.pbf \
    -o new-york-upstate.osm.pbf --overwrite --strategy=complete_ways
  ```
  Then run the normal filter → export → transform → load on `new-york-upstate.osm.pbf`. The 41.3°N
  cut was chosen to sit well south of every skated NY lake (Lake George ~43.4, Saranac/Placid ~44.3).
- **States come from the merge, never a tag** (D266): the loader's old `--state=XX` flag, which
  unioned an extract's state into every body it loaded, is retired and refused. A body's `states`
  are the states of the loaded towns holding at least 25 m of its shoreline, computed by the merge
  (`statesFor`) against the town layer `scripts/admin-areas` loads; a record without them refuses
  the load, and an empty list is out of region (not inserted). Border-spanning bodies carry every
  state whose towns hold their shore (Lake Champlain: `["NY","VT"]`).
- **Record each extract's md5 (per state)** — now automatic, see §*Pinning the OSM snapshot* below.
  `pnpm --filter @skating/etl archive` captures the resolved dated URL, Geofabrik's md5, our sha256
  and the byte count, and prints the run-table rows already filled in. The manual version of this
  instruction was followed zero times out of five (below), which is why it is now code.
- **Executed 2026-07-15 (dev):** NH 15,458 · ME 25,541 · MA 30,219 · NY 34,885 inserted (+ VT ~9,970)
  ≈ 116k bodies, zero read-cap errors. *(Exact count confirmed 2026-07-26 by A01's cell backfill:
  **116,070** bodies.)* Extract builds dated 2026-07-14. **md5s not captured this run**
  — record them per state on the next re-run (dated build no longer retrievable to hash retroactively):

  | State | Extract | md5 | Geofabrik replication |
  | ----- | ------- | --- | --------------------- |
  | NY (clipped) | `new-york-latest.osm.pbf` | _(not captured)_ | _(not captured)_ |
  | VT | `vermont-latest.osm.pbf` | _(not captured)_ | _(not captured)_ |
  | NH | `new-hampshire-latest.osm.pbf` | _(not captured)_ | _(not captured)_ |
  | ME | `maine-latest.osm.pbf` | _(not captured)_ | _(not captured)_ |
  | MA | `massachusetts-latest.osm.pbf` | _(not captured)_ | _(not captured)_ |

  **The row above is kept as the record of the failure, not tidied away.** The five `_(not
  captured)_` cells are why `pnpm --filter @skating/etl archive` exists — the instruction was there
  from Phase 01 and the capture was manual, so it didn't happen. The corpus currently on dev came from
  these extracts and its exact snapshot is unrecoverable.

**Archived extracts (2026-08-01)** — captured mechanically, all five md5-verified against Geofabrik's
own published checksums. **These are not yet loaded**; the dev corpus is still the 2026-07-14 import
above. This is the pin for the *next* re-import.

| State | Extract | Geofabrik build | sha256 | md5 | Captured |
| --- | --- | --- | --- | --- | --- |
| VT | `vermont-260731.osm.pbf` | 260731 | `66f53cacb79470b2…` | ✓ | 2026-08-01 |
| NH | `new-hampshire-260731.osm.pbf` | 260731 | `c33c9bb30fc52a55…` | ✓ | 2026-08-01 |
| ME | `maine-260731.osm.pbf` | 260731 | `f41005da3a37a289…` | ✓ | 2026-08-01 |
| MA | `massachusetts-260731.osm.pbf` | 260731 | `6d14690559f4761a…` | ✓ | 2026-08-01 |
| NY | `new-york-260731.osm.pbf` | 260731 | `d167cb4b9a4035a0…` | ✓ | 2026-08-01 |

Mirrored to the private R2 bucket `skating-raw-lake-osm` (`scripts/etl/mirror-r2.sh push`).

**How much does OSM actually move? ~0.33% in 2.5 weeks.** Measured 2026-08-01 rather than guessed:
the 2026-07-31 Vermont extract transforms to **9,981** bodies against the ~9,970 loaded on
2026-07-15, and a 600-id random sample checked against the corpus by indexed lookup found **2**
externalIds we don't have. Extrapolated, that is ~33 new VT bodies and roughly **390 across all five
states**.

Two caveats on that number. It counts **additions only** — a name correction or a redrawn shoreline
on an existing body is invisible to an id diff, and those are plausibly more common than new ponds.
And it is one state; VT is not obviously representative of NY.

**The practical conclusion is to wait**, for the same reason A06a's depth ETL waits: a canonical
re-import is the pass that A06c's geometry stats ride (shoreline length, long axis, wind fetch — all
of which must be measured on the *pre-simplification* geometry that only this ETL holds). Re-importing
now for 0.33% would mean a second full pass later for the fields that actually needed one.
