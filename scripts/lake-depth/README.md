# @skating/lake-depth — lake-depth ETL (A06a)

A manual, run-on-demand pipeline that stamps `meanDepthM` / `maxDepthM` and their **provenance** onto our
water bodies (D68). Like the other two ETLs, this is **not** built or deployed with the apps — you run it
by hand. See [`plans/phases/A06a-body-depth.md`](../../plans/phases/A06a-body-depth.md) for the why.

Depth has two consumers: the D69 shallow signal in the hazard-decay model, and the lake drawer, which
shows both numbers to skaters **framed by where they came from**. That framing is the reason provenance is
a stored field rather than a footnote — see *Sources*, below, and note that two of the three sources are
**modeled, not measured**.

> ### What A07a-2 added (2026-08-08)
>
> Two commands and two archives that are not in the pipeline description below, because they are
> **fetch-and-archive lanes** rather than stages of the depth transform:
>
> ```bash
> pnpm --filter @skating/lake-depth snapshot-elevation --from=<bodies.ndjson>   # USGS 3DEP → .raw-elevation/
> pnpm --filter @skating/lake-depth snapshot-alsc                               # ALSC 1984–87 → .raw/alsc/
> pnpm --filter @skating/lake-depth snapshot-cslap                              # NY CSLAP → .raw/cslap/
>
> ./mirror-elevation-r2.sh push|pull|status    # skating-raw-elevation
> ./mirror-r2.sh push|pull|status              # skating-raw-lake-depth (now includes .raw/alsc/)
> ```
>
> **`snapshot-elevation`** replaces the Open-Meteo elevation lane (**D127**). 3DEP via
> `epqs.nationalmap.gov`: no key, no documented cap, **98.2% of readings at 1 m LiDAR**, ~1.5 h for
> the corpus at concurrency 12. The archive is keyed on the **rounded coordinate**, never a body id,
> which is what survives a corpus rebuild and what lets the *merge* read it before a body exists as
> a row.
>
> ⚠ **That key is also why this has to run again after every merge, and why a new region needs it
> before `load-elevation` rather than after.** A coordinate key survives a rebuild; it does not
> survive the body *moving*. A merge that re-draws a lake gives it a new interior point, which is a
> key the archive has never been asked for — so `load-elevation` alone reports *"N not in the
> archive"* and stamps nothing, which is a silent no-op rather than a failure. `--from-convex`
> is the form to use after a load and it is incremental: on an unchanged corpus it makes zero
> requests, so there is no reason to skip it. The A07a runbook was missing this line until 2026-08-26.
>
> **Effect trial (D278):** This command alone uses Effect for its fetch batch. Each point still has
> a 45-second deadline per attempt and at most three retries (1.5, 3, and 6 seconds apart); a
> no-data answer isn't retried. The archive is checkpointed every 250 settled points. Ctrl-C or
> SIGTERM cancels requests and saves completed readings; rerun without `--refresh` to pick up
> missing points. A hard kill can only rely on the last checkpoint.
>
> **Scratch runs and Sentry:** use `--archive-dir=/absolute/path` to write outside `.raw-elevation/`.
> Export `SCRIPT_SENTRY_DSN` in the shell to opt in to one span per fetch batch in the
> `manual-scripts` Sentry environment. Search Traces for `3dep.snapshot.fetch`: the span has the
> batch duration, point and concurrency counts, fetched/refused/retry counts, and outcome. It
> doesn't send coordinates, URLs, archive paths, or error events. Without a DSN the SDK isn't
> loaded. The Convex run log is unchanged and still records the checkpoint and final status.
>
> **`load-elevation` now reads that archive and the Open-Meteo module is deleted** (A07a-3). Run
> `load-elevation --compare` **first**: D101 asks for the datum comparison against the 5,692 rows
> already stamped `dem_glo90` *before* re-stamping, because a swap that silently moves a datum moves
> every `regionStats` decile and looks like a data-quality improvement. A delta distribution centered
> on zero is GLO-90 being coarse; one displaced off zero is a datum shift.
>
> **`snapshot-cslap`** is NYSDEC's Citizens Statewide Lake Assessment Program (founder, 2026-08-09) —
> **278 lakes with a published mean depth**, sampled through 2024, at its own `cslap` ladder rung
> between `state_agency` and `lagos_us`. Mean only; the program publishes no maximum. Like ALSC it
> has **no published license** (the hosting item's `licenseInfo` and `accessInformation` are both
> empty), so it is credited rather than assumed permissive.
>
> **`snapshot-alsc`** is the Adirondack Lakes Survey (**D130**) — 1,345 ponds, every one with a max
> *and* a mean depth, and New York's first measured-depth source. It is a **scraper**, deliberately
> serial at 1 req/s with an identifying User-Agent, run **once**, and archived so it never repeats.
> Read `src/alsc.ts` before touching it: the certificate does not validate, `robots.txt` is a blanket
> disallow, and there is no published license — all three are recorded in the archive manifest along
> with the reasoning, and the payload is corroborated against GNIS and our own polygons rather than
> trusted.
>
> ⚠ **ALSC contributes depth only.** Its coordinates are pre-GPS and measure out at sd ~340 m
> against our outlines, so it is matched by the **shared** join — containment, then proximity within
> 500 m corroborated by the name or the area — rather than a looser rule of its own. Point-in-polygon
> alone reaches 326 of the 1,345; a 2 km name join would reach 866 and is the upgrade this source
> wants (see `src/alsc.ts`). The load names every pond it declines, so the shortfall is a number on
> the run row and not an assumption.
>
> The archive is **read back by `transform --alsc=`** — see step 3 of the runbook. Without that flag
> the scrape is a directory nothing reads, which is what it was for one release.
>
> ⚠ **`state_agency` is still a rung with no producer** — 0 rows carry it, while 298 MB of state
> survey data sits in `scripts/bathymetry/.raw/`. That is the largest depth win available.

Pipeline stages, mirroring the water and admin-areas ETLs:

1. **Fetch** — three third-party datasets (below). All one-time downloads; none are committed.
2. **Convert** — `ogr2ogr` clips HydroLAKES to our region and writes GeoJSONSeq. The two CSVs need no
   conversion.
3. **Transform** — TypeScript: parse, join GLOBathy to HydroLAKES by `Hylak_id`, resolve each lake's
   provenance rung, emit **NDJSON**.
4. **Load** — chunk the NDJSON into `waterBodies:matchAndImportDepths`, which does the **geometric join**
   against our corpus and applies the D68 ladder.

**The match runs server-side, and that's the one structural difference from the other two ETLs.** Every
source here is keyed to its own lake ids (`Hylak_id`, `lagoslakeid`) and knows nothing about OSM, so
there's no join key — the join has to be geometric. Doing it locally would mean exporting all 116,070
bodies *with their polygons* first; doing it in Convex costs ~8k small indexed lookups against the A01 cell
index. It also means the depth join and the app's own "you're at Lake X" resolution agree by construction,
since both go through `listedBodiesNearCoord`.

---

## Prerequisites

Only **GDAL** (`ogr2ogr`), already required by the water ETL — see
[`scripts/etl/README.md`](../etl/README.md#prerequisites). No `osmium` here (no OSM input), and no new
workspace dependencies.

---

## Sources

| Rung | Source | Basis | Floor | Gives | License |
| --- | --- | --- | --- | --- | --- |
| 1 | operator override (`/admin/water/:id`) | **measured** | — | mean + max | — |
| 2 | [LAGOS-US DEPTH v1.0](https://portal.edirepository.org/nis/mapbrowse?packageid=edi.1043.1) | **measured**, ~65 compiled sources | > 1 ha | 17,675 max · 6,137 mean | ⚠ confirm at download |
| 3 | [Adirondack Lakes Survey](https://www.adirondacklakessurvey.org) 1984–87 (`--alsc`) | **measured**, one survey, pre-GPS coordinates | ~0.5–700 acres | 1,345 max · 1,345 mean | **no published terms** — attribution only |
| 4 | [HydroLAKES v1.0](https://www.hydrosheds.org/products/hydrolakes) `Depth_avg` | `Vol_total / Lake_area`; `Vol_src` splits reported from modeled | ≥ 10 ha | mean | CC-BY 4.0 |
| 5 | [GLOBathy](https://springernature.figshare.com/collections/GLOBathy_the_Global_Lakes_Bathymetry_Dataset/5243309) `Dmax` | random forest over shoreline / area / volume / elevation / watershed | ≥ 10 ha (HydroLAKES-keyed) | max | CC0 1.0 |

> **⚠ Before the first real run:** confirm LAGOS-US DEPTH's Intellectual Rights statement on its EDI
> package page, and confirm the column names the transform looks for. The candidate lists in
> `transform.ts` are best guesses from the module's documentation; a header that matches nothing raises a
> **named error listing the headers it did find**, rather than reading zero depths and reporting success.
> Update the candidate list, don't work around it.

**Coverage, honestly.** A 4,000-body sample of the dev corpus puts **7%** of bodies above HydroLAKES'
10 ha floor, and 73% under 1 ha — below every source here. But every sampled body that draws at **z ≤ 10**
clears the floor (234 of 234), as do all 16 curated-boosted bodies. So expect **near-total coverage of the
prominent lakes and near-none of the ponds**, and expect the manual `shallow_early_thaw`
`bodyFeature` to stay the path for small water permanently. That is not a gap to close; it is what the
data is.

**Do not use GLOBathy's bathymetry rasters.** They are generated by converting each cell's Euclidean
distance-to-shoreline into a depth with a linear equation, so contours drawn from them carry no
information about basin shape beyond `Dmax` and an outline we already store. `Dmax` is fine; the rasters
are permanently out of scope. See [`plans/phases/A06b-bathymetry-layer.md`](../../plans/phases/A06b-bathymetry-layer.md).

---

## Running the pipeline

```bash
cd scripts/lake-depth
mkdir -p .scratch && cd .scratch
```

### 1. Fetch

> ✅ **The `.raw/` archive the note below asked for now exists** (built 2026-08-02). Downloads land in
> `.raw/<key>/` with a machine-written `manifest.json` — source URL, fetch time, byte count, our
> sha256, the publisher's checksum where one exists, and **the license** — and `./mirror-r2.sh push`
> puts a second copy in the private `skating-raw-lake-depth` bucket. Nothing here needs a run note.

```bash
pnpm --filter @skating/lake-depth archive          # fetches everything fetchable
pnpm --filter @skating/lake-depth archive --status # what is archived, and what is not runnable yet
./mirror-r2.sh push                                # second copy, private bucket
```

Two of the three fetch themselves. **LAGOS-US DEPTH does not** — see below.

| source | how | license |
| --- | --- | --- |
| HydroLAKES | direct HTTPS, 762.5 MB | CC-BY 4.0 (publishes no checksum → archived as `unverified`) |
| GLOBathy | figshare API, 115.6 MB | **CC0**, confirmed by the API; md5 verified against the publisher's |
| LAGOS-US DEPTH | **manual — a human with a browser** | **unread. You read it and record it.** |

#### LAGOS-US DEPTH — the manual one

**Why it is manual, so nobody wastes an afternoon automating it:** the EDI portal redirects
`edi.1043.1` to a login page behind a Cloudflare Turnstile CAPTCHA, and PASTA's public API refuses
both `listDataEntities` and the metadata endpoint for this package (all three checked 2026-08-02).
There is no unauthenticated path to the bytes. This is also the only **measured** source of the three
— ~65 compiled agency and university surveys, 17,675 maxima and 6,137 means — so it is worth the
manual step.

1. Open the package page and sign in / clear the CAPTCHA:
   **<https://portal.edirepository.org/nis/mapbrowse?packageid=edi.1043.1>**

2. **Read the *Intellectual Rights* statement and copy it.** This is the
   [open question this phase has never resolved](../../plans/phases/A06a-body-depth.md#open-questions),
   and it closes here — by reading it, not by importing and hoping. If it requires attribution, that
   joins the Open-Meteo / OSM attribution set, which is a solved pattern.

3. Download **four of the package's entities** — not just the data. Under 2.5 MB in total, and three
   of the four earn their place:

   | entity | why |
   | --- | --- |
   | **`lake_depth`** (1.5 MiB) | The data. The only one the ETL parses. **One row per lake** — see the correction below. |
   | **`data_dictionary_depth`** (8.4 KiB) | The authoritative column names **and units**, which is half of [this phase's open question](../../plans/phases/A06a-body-depth.md#open-questions). Reading it beats inferring units from a header. |
   | **`Metadata for LAGOS-US DEPTH v1.0`** (23.1 KiB) | The EML record, carrying the **recommended citation** CC BY obliges us to render, and the rights statement in machine-readable form so a future version's change is diffable rather than remembered. |
   | **`Guide to LAGOS-US DEPTH v1.0`** (940 KiB) | The methods. The rights statement warns that *"misinterpretation of data may occur if used out of context of the original study"* — this is that context, and 940 KiB is a cheap insurance policy against a depth being read as something it isn't. |

   Skip the **Full Data Package (Zip)** unless you'd rather: it holds the same four, but the archive
   is byte-faithful by design and a zip means unpacking before anything can read the CSV.

   *(The one thing genuinely not needed is nothing — all four are worth the disk.)*

4. **Check the header row before archiving it.** The parser matches column names
   case-insensitively against candidate lists and raises a named error listing the headers it *did*
   find, so a wrong file fails loudly rather than importing zero depths — but checking now saves a
   round trip:

   | needs | accepted names |
   | --- | --- |
   | lake id — **required** | `lagoslakeid`, `lagos_lake_id` |
   | latitude — **required** | `lake_lat_decdeg`, `lake_latitude`, `latitude`, `lat` |
   | longitude — **required** | `lake_lon_decdeg`, `lake_longitude`, `longitude`, `lon`, `lng` |
   | max depth — **at least one of these two** | `lake_maxdepth_m`, `lake_maxdepth`, `maxdepth_m`, `max_depth_m` |
   | mean depth — *(the other of the two)* | `lake_meandepth_m`, `lake_meandepth`, `meandepth_m`, `mean_depth_m` |
   | area — optional | `lake_waterarea_ha`, `lake_area_ha`, `lake_totalarea_ha` |

   Depths must be in **meters** and area in **hectares**; the transform converts hectares to m² and
   assumes meters for depth. If the file you have is in feet, say so rather than converting it by
   hand — the conversion belongs in the transform where it can be tested.

   If a column is named something not on these lists, **add it to the candidate list** in
   `src/transform.ts` rather than renaming the third party's file. The file in `.raw/` must stay
   byte-identical to what they served.

5. Archive it, with the license:

   ```bash
   pnpm --filter @skating/lake-depth archive \
     --adopt=lagos-us-depth \
     --file=~/Downloads/lake_depth.csv \
     --file=~/Downloads/data_dictionary_depth.csv \
     --file=~/Downloads/<metadata-file> \
     --file=~/Downloads/<guide>.pdf \
     --license="<paste the Intellectual Rights statement>" \
     --url="https://portal.edirepository.org/nis/mapbrowse?packageid=edi.1043.1"
   ```

   `--file` repeats. Every file is hashed and listed in the manifest; the ETL reads only
   `lake_depth`, and the companions ride along because they are what make it legible.

   `--license` is **enforced, not decorative**: `isRunnable()` refuses an archive with no license
   recorded, so the ETL cannot quietly run from LAGOS-US while nobody has read its terms. That would
   close the open question by forgetting it.

6. `./mirror-r2.sh push` — and for this source that matters more than for the other two. It cannot be
   re-fetched by a script, so the private-bucket copy is the only automatable copy that will ever
   exist. Losing the laptop copy means a human repeats step 1 by hand.

Every archive step writes an `importRuns` row, so Machinery › Enrichment (`/admin/machinery/enrichment`)
shows what was fetched, from where, how big, whether the checksum verified, and what license it came under.

#### What the archived file turned out to be — read before the first run

*Measured against `.raw/lagos-us-depth/lake_depth.csv`, 2026-08-02. Two of this runbook's own claims
were wrong and one open question is now answered.*

**1. It is one row per LAKE, not per observation.** 17,675 rows, 17,675 distinct `lagoslakeid` —
**zero to merge**. This doc and [§5b](#5b-check-what-lagos-us-actually-gave-you--one-row-per-lake-or-many)
both said to expect many rows per lake because the module is *compiled* from ~65 sources, and
`mergeLagosRows` was built for that. The merge is now a **no-op that still earns its place**: it is
the check that this stays true across versions, and it prints what it merged either way. If a future
revision ships per-observation rows, nothing breaks and the count stops being zero.

**2. Every column matched the transform's first candidate.** No guesswork survived contact:

```
lagoslakeid, lake_namegnis, lake_states, lake_depth_state, lake_lat_decdeg, lake_lon_decdeg,
lake_maxdepth_m, lake_meandepth_m, lake_waterarea_ha, lake_depth_sourcename,
lake_depth_sourceurl, lake_maxdepth_effort, lake_meandepth_effort
```

Units are in the names and match what the transform assumes: `_m` for depths, `_ha` for area. Missing
values are `NA` (numbers) and `NULL` (strings); `parseNumber` already treats both as absent rather
than zero, which was the one thing that could have silently imported a corpus of 0 m lakes.

**3. Coverage in our five states — the other half of the open question, now a number.**

| state | lakes | max depth | mean depth |
| --- | ---: | ---: | ---: |
| VT | 282 | 282 | 146 |
| NH | 780 | 780 | 643 |
| ME | 1,717 | 1,717 | 993 |
| MA | 319 | 319 | 61 |
| NY | 1,649 | 1,649 | 1,296 |
| **total** | **4,747** | **4,747** | **3,139** |

**4,747 of 17,675 rows — 27% of a national dataset in five states**, which confirms the plan's guess
that New England is LAGOS' home region. Every row carries a max; mean is the sparse one, as expected.
Nationwide totals are 17,675 max and 6,137 mean, matching the phase doc exactly.

Two columns worth knowing about that nothing reads yet: `lake_depth_sourcename` gives **per-lake
provenance** (e.g. `MA_DFW_bathymetry_maps`), which is a better `depthSourceNote` than the generic
rung label, and `lake_maxdepth_effort` / `lake_meandepth_effort` record how the number was obtained.

### 1b. Unpack — what the archives actually contain

`.raw/` is byte-faithful, so both bulk sources are still zipped. Unpack into `.scratch/`, which is
disposable by design:

```bash
cd scripts/lake-depth && mkdir -p .scratch && cd .scratch
unzip -o -q ../.raw/hydrolakes/HydroLAKES_polys_v10.gdb.zip   # → HydroLAKES_polys_v10.gdb + TechDoc
unzip -o -q ../.raw/globathy/GLOBathy_basic_parameters.zip    # → GLOBathy_basic_parameters/
```

> ⚠️ **GLOBathy is not one CSV.** The zip holds **17 files**: fifteen 100K-lake splits, a README, and
> `GLOBathy_basic_parameters(ALL_LAKES).csv` — the whole 1,427,688 rows in one 294 MB file. **Use
> `(ALL_LAKES)`**; the splits are the same data cut up, and globbing `*.csv` double-counts every lake.
> Earlier text here said "GLOBathy's basic-parameters CSV", singular, which is why this warning exists.
>
> The transform reads the file in one go, so give it room: `NODE_OPTIONS=--max-old-space-size=10240`.

### 2. Convert + clip (GDAL)

Clip HydroLAKES to our five-state region and keep only the attributes the transform reads. The bbox is
the same region the water ETL covers (NY upstate through Maine):

```bash
ogr2ogr -f GeoJSONSeq hydrolakes.geojsonseq \
  HydroLAKES_polys_v10.gdb \
  -clipsrc -80.0 40.5 -66.8 47.6 \
  -select Hylak_id,Lake_name,Lake_area,Depth_avg,Vol_src,Shore_len \
  HydroLAKES_polys_v10
```

> ⚠️ **`Shore_len` was missing from this `-select` until 2026-08-02, and that silently disabled D85's
> shoreline cross-check.** The transform reads `feature.properties.Shore_len`; the clip never selected
> it, so the value was always `undefined` and the comparison never ran — the first real run reported
> `0 comparable, 0 disagreed`, which reads exactly like "we agreed everywhere". The check is free and
> its whole point is catching a broken join, so it is worth the extra column.

> `-clipsrc` cuts geometry at the box edge, which is fine here: the transform only needs a point inside
> the lake and the **reported** `Lake_area` (which it prefers over recomputing from the clipped polygon,
> precisely so a clipped shoreline can't shrink the area the join gates on).

Check what came through before spending a load on it:

```bash
wc -l hydrolakes.geojsonseq       # expect a few thousand for the region
```

### 3. Transform (tested TS)

```bash
cd ..
pnpm --filter @skating/lake-depth transform --out=.scratch/depths.ndjson \
  --hydrolakes=.scratch/hydrolakes.geojsonseq \
  --globathy='.scratch/GLOBathy_basic_parameters/GLOBathy_basic_parameters(ALL_LAKES).csv' \
  --lagos=.raw/lagos-us-depth/lake_depth.csv \
  --alsc=.raw/alsc/ponds.ndjson \
  --states=VT,NH,ME,MA,NY
```

> **`--alsc` is the flag that makes the scrape a source.** It reads the archive `snapshot-alsc`
> wrote — 1,345 ponds, each emitted at the `alsc_1987` rung with both depths, its name and its area
> (the last two for the join's corroboration; neither is ever stored on a body). It needs no
> `--states`: the survey is the Adirondack Park by construction.
>
> **Depth only, on purpose.** The archive also carries elevation, watershed area, shoreline and
> volume, all 1984–87 readings of a different outline than ours. Elevation comes from 3DEP at 1 m
> (D127) and shoreline is ours; only the depth travels.

> **Always pass `--states`.** LAGOS-US is nationwide and we cover five states, so **12,928 of its
> 17,675 rows can never match anything** — and every one still costs a spatial query in the load.
> Dropping them here does two things:
>
> 1. **Makes the coverage rate a rate.** The first run reported "21.2% matched" against a denominator
>    three quarters of which was never eligible. A rate measured against lakes that could never match
>    is not a rate, it is arithmetic.
> 2. **Cuts about a third off the load's wall clock** — roughly 3.5 h → 2 h.
>
> The filter reads LAGOS' own `lake_states` column (e.g. `"NH-VT"`), so a border lake is kept if it
> names *any* supported state. Dropped rows are reported as `outOfRegion`, named separately from
> `skipped`, because being somewhere we don't cover is a scope boundary rather than a failure.
> HydroLAKES needs no equivalent: its extract is already clipped geographically by `ogr2ogr`.

Any subset of the three flags is valid — they're independent, and the ladder is enforced server-side, so
load order never changes the result. (One exception, and it's refused rather than silently empty:
`--globathy` needs `--hydrolakes`, because GLOBathy is an attribute table with no geometry of its own.)

The run summary prints per-source read counts, how many records carry a mean vs a max, and every skip with
its reason (capped at 20, with the withheld count stated).

> **What the first real run printed (2026-08-02), so the next one has something to compare against:**
>
> ```
> read 22585 HydroLAKES · 1427688 GLOBathy · 17675 LAGOS-US
> emitted 40260 records (28722 with a mean · 40260 with a max) · 1405103 skipped
> ```
>
> **The 1.4M skips are the expected shape, not a failure.** GLOBathy is global and `--hydrolakes` is
> clipped to our bbox, so every GLOBathy row without a polygon in the clip is skipped by design — the
> reason line says exactly that. If that number ever comes out *small*, the clip is wrong.
>
> Source mix of the 40,260: max from GLOBathy 22,585 + LAGOS-US 17,675; mean from HydroLAKES 22,585
> (of which only **279 are `hydrolakes_reported`** — the rest modeled) + LAGOS-US 6,137. That 279 is
> worth knowing: splitting the reported rung out of HydroLAKES is nearly free, and it is nearly empty.
>
> Spot-check that survived: Lake Ontario (`hylak/7`) came through at 84.8 m mean / 244 m max against
> published ~86 m / 244 m.

### 4. Load into Convex (dev first)

```bash
pnpm --filter @skating/lake-depth load .scratch/depths.ndjson
```

Batches of **8** lakes, tunable with `--batch=N`. **Before the first batch it asks the deployment
what it is** (`openTarget`, `scripts/run-log/README.md`'s *The target*, D473): without `--prod` it
must answer dev, with `--prod` production, and anything else is refused with nothing written. It
prints the answer, and every batch after goes to that same deployment.

> ⚠️ **The batch size is bounded by BYTES, not by reads — this cost the first run.**
>
> The original 25 was reasoned against Convex's 4,096-**read** cap, on the grounds that the input
> records are tiny (a point and two numbers). They are, and it doesn't matter: **what the mutation
> reads is the corpus.** Each lake pulls every listed body whose bbox covers its neighborhood, and
> Convex also caps a transaction at **16 MB of reads**. A body averages 1.8 KB — but the A01 cell index
> files large bodies at coarse rungs, so a lookup anywhere near Champlain or Ontario drags a ~300 KB
> polygon along with it. Twenty-five such lookups in one transaction blew the cap at batch 8 of 1,611
> on 2026-08-02.
>
> **8 is marginal, not safe — measured on the real run.** It completed with zero failures, but Convex
> warned on five batches, peaking at **16.2 MB against the 16.8 MB ceiling**. Within 4%. Use
> **`--batch=4` for a first run against prod**: it roughly doubles a ~3-hour job, and there a
> half-loaded pass costs more than the wall clock does.
>
> If you see `Too many bytes read in a single function execution`, lower `--batch`. The failing lakes
> are named individually on the run's page on Machinery › Enrichment, so they can be retried at `--batch=1`
> without redoing the rest.
>
> **A failed batch no longer ends the run** (it did on 2026-08-02, taking 1,603 loadable batches with
> it). Isolated failures are recorded and skipped; five consecutive aborts, on the theory that a
> streak is systemic rather than a dense neighborhood.

**Re-running is safe and converges.** The D68 ladder lives inside the mutation: an `operator` value is
never overwritten, a worse rung never displaces a better one per measurement, and an equal rung *does*
update so a republished correction lands. So a run interrupted halfway can simply be re-run, and adding a
source later can't downgrade what's already there.

The final line is a **match rate**, not a count, on purpose — a join that stamped 60% of its input looks
exactly like one that stamped all of it if you only print totals. Rejections are itemized by reason:

- `matched no body` — the source lake's representative point isn't inside any listed body of ours. Expect
  some: a reservoir OSM doesn't map as water, a lake outside our region that survived the clip, a
  shoreline that has moved.
- `rejected on area` — a body was found but its area disagrees with the source's by more than **4×**. This
  is the guard against the one failure mode that produces a *wrong* answer rather than no answer: a big
  lake's representative point landing inside the small pond next door, stamping 40 m of depth onto it and
  quietly telling the decay model that pond is deep.
- `a moderator owns this depth` — rung 1 held: someone typed a reading in, or **rejected** an imported
  one (a rejection keeps the `operator` rung as a tombstone precisely so a re-run can't undo it). Counted
  separately from the line below because it is the one rejection a human decided on purpose — release it
  from the lake editor if the import should win after all.
- `implausible depth (…)` — an offered number that wasn't a plausible depth (non-positive, or past the
  400 m ceiling). Expect zero; a non-zero count means a source column changed its fill value.
- `contradictory pair on "<lake>"` — a mean that exceeded a max, which is impossible in one basin and
  therefore proof that one of the two numbers describes something else (a different lake the join landed
  on, or two models whose shorelines disagree). The **better-ranked measurement wins** and the other is
  dropped, so the row can never display `mean 98 ft · max 20 ft` or classify a lake from the contradicted
  half. A cluster of these in one area is worth reading as a *join* problem, not a depth problem.
- `already had a better source` — the ladder held. Normal on a re-run.

The summary's second line reports **`matched with no area gate`** — matches where one side reported no
area, so the 4× guard never ran. Those are un-checked matches rather than bad ones, and a run should say
how many of its stamps went un-gated instead of leaving that to be inferred. It also reports the
**contradictory pairs resolved**, which is the same kind of number: expected to be non-zero, wrong if it
is *large*, and invisible from the match rate alone.

### 5. Spot-check

Set `WATER_BODY_ID` on the block's first line to the body's id (left empty, it stops before it
runs):

```bash
WATER_BODY_ID=
pnpm --silent --filter @skating/run-log call waterBodies:get "{\"waterBodyId\": \"${WATER_BODY_ID:?set WATER_BODY_ID first}\"}"
```

Worth checking a lake you know: Shelburne Pond should come back **shallow** despite being large (~1.5 m
mean over 194 ha), and Willoughby should not. That pair is the whole reason depth beats surface area as a
proxy.

### 5b. Check what LAGOS-US actually gave you — one row per lake, or many?

The transform **merges rows sharing a `lagoslakeid`** and prints how many it merged. LAGOS-US DEPTH is
compiled from ~65 sources, so several records per lake is plausible; before this merge existed the stored
value was whichever row the file happened to list last, which is arbitrary and looks identical to a clean
run. The merge rules, and why they differ per measurement:

- **max → the deepest reading.** A max is an extremum: two surveys reporting 5 m and 9 m together say the
  lake reaches ≥ 9 m, and the shallower one simply missed the hole.
- **mean → the median.** A mean has no principled combining rule, so take a number somebody actually
  reported, robust to one bad record. Never the average, which publishes a depth no source measured.

If the file turns out to carry **per-record source attribution or quality flags**, those are the better
tiebreak and the numeric rule should become the fallback — that is a real finding for this step, not a
todo. Either way, the merge count and any **contested** lakes (records that disagree across the shallow
threshold — some saying shallow, some not) are printed by the transform and worth reading: those are the
lakes where the merge decided a safety classification rather than a display detail.

### 6. Calibrate `SHALLOW_MAX_DEPTH_M` — do this on the first real run

**This step is the point of the first load, not an optional extra.** `SHALLOW_MAX_DEPTH_M = 7` is the
middle of a defensible 5–9 m band, not a derived number — it exists because most bodies have a max and no
mean, and it leans generous on purpose (a false positive makes a hazard warning linger; a false negative
loses the signal). It was always meant to be settled with data, and **the data arrives with this ETL**.

LAGOS-US DEPTH carries roughly **6,137 lakes with both a mean and a max**. That is a labeled validation
set: for each one, `mean ≤ 3 m` is the ground-truth answer and `max ≤ X` is the prediction. So after the
load, over the *matched* bodies in our five states:

1. Compute the mean:max ratio distribution. If our lakes cluster well above 0.4, the 7 m cutoff is
   over-classifying and should come down; well below, it should go up.
2. Sweep `X` from 4 to 10 m and report false-positive / false-negative counts against `mean ≤ 3 m`. Pick
   the `X` that minimizes **false negatives** first — the asymmetry above is the tie-break, not accuracy.
3. Test **relative depth** (max as a fraction of basin width, from the area every source already carries)
   on the same set. It should separate "broad shallow sheet" from "small deep hole" — the exact case a
   bare max threshold gets wrong. Adopt it only if it beats the flat cutoff by enough to justify a
   two-input rule that's harder to explain.

Write the numbers into [`plans/phases/A06a-body-depth.md`](../../plans/phases/A06a-body-depth.md) whichever way
they come out — including "7 m was fine", which is a result and not a non-event.

> **Why this is a runbook step and not a note in a plan doc.** Phase 07-2 built the `photo_orphans` metric
> *and* an index expressly to decide whether a cron was worth writing, and nobody pointed at either for
> months (see the A03 phase doc). An evidence gate nobody points at is not a gate. This one sits in the
> procedure that produces the evidence.

---

## What this ETL deliberately does not do

- **No contours.** Bathymetric isobaths are [A06b](../../plans/phases/A06b-bathymetry-layer.md) — a different
  dataset per state, a tile pipeline, and a map layer.
- **No state-agency bulk depths.** Rung 2 (`state_agency`) exists in the enum and has no loader yet: NH
  GRANIT / VT ANR / MassGIS / NYSDEC are being fetched in A06b anyway for their contours, and parsing them
  twice would be the mistake. Until then a moderator types individual lakes in at rung 1.
- **No OSM depth tags.** `osm_tag` is carried by the **water** ETL (`scripts/etl`, `--depths` →
  `load-depths`) — it's the only pass that sees an OSM feature, so it can't ride this one. Built in the
  A06a review after the register spent a phase claiming it was already folded in. Inland coverage is
  near-zero, and it sits at the bottom of the ladder, so it only ever fills a measurement nothing better
  has claimed.
