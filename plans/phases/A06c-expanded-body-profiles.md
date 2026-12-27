# Phase A06c — Expanded water body profiles: derived stats, captions, reference links, and map summary cards

> ### ✅ A06c-2 IS BUILT (2026-08-09) — and four things in this document are wrong
>
> Branch `phase-n6c-2-links-cards`, off `phase-n7-3-unified-corpus` — **merged as PR #42
> (2026-08-10) and on dev** (the §4.2 re-score ran under A06d's `backfillCells`, 2026-08-14). *At build
> time it was held unpushed and undeployed on purpose:* a second session was mid-campaign against the
> dev deployment, and the campaign's standing rule — *"do not run `convex dev --once` while any loader
> or prune is running"*, since a redeploy swaps functions out from under a resumable pass — was the
> reason nothing was deployed then. See
> [*§What the A06c-2 build found*](#what-the-a06c-2-build-found).
>
> Shipped: **§2** (reference links), **§2.5** (NWS alerts), **§2.5b** (the forward forecast), **§2.7** (the
> stored link + its editor), **§2.3a/§4** (`scripts/seed-destinations`), **§5** (map summary cards),
> **§6.1** (the per-body timeline), and mobile parity for all three drawer strips.
>
> **Deferred by founder call: everything satellite** (**D138**) — §2.3's Copernicus deep link, the
> `satelliteImagery` per-row override and `SATELLITE_MIN_AREA_SQM` all move to
> [A06e](./A06e-satellite-imagery.md) so the imagery story lands in one piece.
>
> | this doc says | actually |
> | --- | --- |
> | **"We have 116,070"** — in P1, P2, §4.2 and a dozen other places | **24,953 listed** (24,961 rows incl. 8 tombstones). Off by 4.65×. The rules survive; the cost arguments were measured on a corpus that no longer exists |
> | Workstream 2 derives links from **`centroid`** | `centroid` is a **shoreline** point — this doc proves it in finding 2 and then B uses it anyway. Links read `interiorPoint` |
> | D86's dots derive from **the Phase 06 thumbs** | `reports.skateQuality`, per the roadmap's own D86 amendment. The thumbs measure whether a *report* was helpful |
> | Sequencing: elevation must precede an **unrun** A06a loader | Both ran, in the A07a-2/A07a-3 campaign. The whole section is history |
> | *(this branch previously said `regionStats` was empty)* | ✅ **Populated** — 5 states × 5 metrics over 24,953 bodies, recomputed as A07a-3's last pass (PR #41, merged after this branch was cut). §1.5's decile clauses are **live** |
>
> **Workstream 6 is split, not whole:** §6.2 was pulled forward into the data campaign and shipped
> months of runs ago; only §6.1 was A06c-2's.


> ### ⚠ The elevation source changed (A07a-2, 2026-08-08)
>
> §1.1 is described throughout this document against **Open-Meteo / Copernicus GLO-90**.
> That lane is retired. Elevation now comes from USGS **3DEP** via `epqs.nationalmap.gov` — see
> **D127** — at **98.2% 1 m LiDAR** across the corpus, with no key and no quota shared with the
> product's own weather crons.
>
> What that changes in here: the per-coordinate quota arithmetic, the `~1,161 requests` figure, and
> the resumability story are all history. What holds: **sample `interiorPoint`, never the
> shoreline**, and the framing rule that the copy must never imply two water bodies' elevations are
> comparable at tens of feet — which matters *less* at 1 m than at 90 m, but is still the rule.
>
> The wind pass was blocked on the archive rebuild when this was written. That rebuild shipped as
> **D134**, and the lane finished on 2026-08-15 — see the banner below.

> ### ✅ EVERY DATA GATE IN THIS DOCUMENT IS CLEARED (2026-08-09, A07a-3)
>
> Read this before believing any *"not yet run"* in what follows. All of it predates the data
> campaign. Measured against the loaded corpus today:
>
> | this doc says | actually |
> | --- | --- |
> | elevation blocked on an unrun ETL / a metered quota | ✅ **99.5%** — 24,834 of 24,958, 3DEP, 98.2% at 1 m LiDAR (**D127**) |
> | wind blocked on the archive rebuild | ✅ **built, run, and finished** — **47,765 cell-years** archived + mirrored, **11,114 bodies** derived offline (**D134**/**D135**) |
> | depth ETL not yet run | ✅ run — 24.2% of the corpus, **83–90% above 50 acres**, 81.2% measured |
> | contour coverage feeding the `+2` prominence term | ✅ **2,057 bodies** in `bathymetryCoverage` |
> | `regionStats` deciles | ⬜ **the one thing still outstanding** — it is the campaign's last pass |
>
> **So A06c-1's numbers exist and A06c-2 is buildable now.** The only copy still gated is §1.5's decile
> phrasing, which needs `regionStats:recompute`.
>
> ⚠ **Two things this document says about wind are now wrong.** The fetch gate is **`WIND_ARCHIVE_MIN_FETCH_M`
> (250 m)**, not `MIN_FETCH_CLAUSE_M` (1 km) — they are separate questions and D135 explains why. And
> bodies now carry **sustained-wind hours** (`strongWindHours` / `sampledWindHours` /
> `strongWindMinMps`) beside the rose, read through `windHoleSectors`. Whether a wind-hole clause
> belongs in the caption is **settled as of 2026-08-15 — nowhere** (**D145**): not the caption, not
> the profile. Nothing writes that sentence, and `windHoleSectors` has no production caller by design.

> **⚠️ SPLIT INTO TWO PHASES, 2026-08-02 (founder call at kickoff).** As scoped this was ~15
> workstreams across schema, ETL, two clients, a new external API, an admin surface and a
> corpus-wide re-score — comfortably the largest phase on the roadmap and one review surface for all
> of it.
>
> - **A06c-1 — derived numbers.** Workstreams **§1** (geometry stats, elevation), **§1.5**
>   (`regionStats`), **§3** (the caption) and **§4.2** (profile richness → prominence), plus **§1.4b**,
>   the winter wind rose that came out of the build. ✅ **BUILT 2026-08-02** on branch
>   `phase-A06c-1-lake-profiles`, merged as PR #38; the ETL passes ran in the A07a-2/A07a-3 campaign
>   (the table at the top). See
>   [*§What the A06c-1 build found*](#what-the-a06c-1-build-found).
> - **A06c-2 — links, cards and observability.** Workstreams **§2** (reference links, NWS alerts, the
>   short forecast), **§2.3a/§4** (the seed script), **§5** (per-body summary cards) and **§6.1** (the
>   per-body activity timeline). **Built 2026-08-09, PR #42** (the banner at the top). Everything
>   below those headings stands as written
>   except where *§What the A06c-1 build found* corrects it.
>   — **except §6.2, which was pulled forward into the data campaign** (founder ask, 2026-08-02) and
>   is built: see [*§6.2 as built*](#the-run-history--62-as-built). Its own sequencing note asked for
>   this and was nearly missed: *"§6.2 wants to exist **before** the A06a depth run, not after — the
>   first real run is the one whose numbers matter most."*
>
> **Status:** ✅ complete — A06c-1 2026-08-02 (#38), A06c-2 2026-08-09 (#42); scoped 2026-07-30,
> founder ask the same day. **Workstream 5 (per-body map
> summary cards) was folded in on 2026-07-30**, out of the roadmap's deferred design sketches.
> **Depends on:** A06a (`meanDepthM`/`maxDepthM` + the depth ladder) — built and on dev; its ETL was
> superseded by the A07a-3 campaign (2026-08-09), which retired this phase's one scheduling constraint; see [Sequencing](#sequencing--and-the-one-time-sensitive-item).
> **Sibling of:** [A06d — water body access points](./A06d-body-access-points.md) (split out of this doc
> at scoping, 2026-07-30: it was roughly the size of everything else here combined) and
> [A06b — bathymetry contours](./A06b-bathymetry-layer.md) (complete 2026-08-01 — its coverage is
> what feeds this doc's `+2 has bathymetric contours` prominence term).
> **A06 is now a five-way split:** A06a depth → A06b contours → **A06c profiles** → A06d access points →
> [A06e satellite imagery](./A06e-satellite-imagery.md) (specced 2026-07-31 out of §2.3).
> **Decisions:** D70, D71, D74, D75, D76, and **D85/D86** added 2026-07-31, plus **D90** (the wind
> rose) and the **D85/D86 amendments** and **D184** (§4.2's weights) added 2026-08-02 (see [`01-decisions.md`](../01-decisions.md)).
> D72/D73 are A06d's; D81–D84 are A06b's and A06e's, plus **D89** (A06b's fixed contour ladder).
> **All five open questions were answered 2026-07-31**, plus §1.3, §2.3, §2.3a, §2.5 and §5.3 — see the marked
> sections. Two answers changed the build: **shoreline is measured on the source geometry** (D85, and it
> moves §1.2–§1.4 onto the *canonical water re-import* rather than the depth run), and **the summary card
> carries a consensus quality mark after all** (D86, reversing this doc's own recommendation).

---

## A06c-1 deliverables — audited against this doc, 2026-08-02

*Checked line by line against the workstream sections below rather than against the build's own
memory of them. **Two specified items had been missed** and are now done; both are marked.*

| Item | State | Where |
| --- | --- | --- |
| **§1.1** elevation + `elevationSource`, operator precedence, batched resumable loader | ✅ | `core/elevation.ts`, `scripts/lake-depth/{elevation,loadElevation}.ts` |
| **§1.2** long/short axis + undirected bearing | ✅ *(method corrected — see finding 1)* | `core/lakeGeometry.ts` |
| **§1.3** shoreline measured pre-`simplify()` (D85) | ✅ | `core/lakeGeometry.ts`, `scripts/etl/transform.ts` |
| **§1.3** HydroLAKES `Shore_len` cross-check — *"log the comparison; store ours"* | ✅ **was missed, now done** | `waterBodies.matchAndImportDepths` |
| **§1.4** 16-bearing fetch profile, contiguous-run rule, stated limitations | ✅ *(origin corrected — see finding 2)* | `core/lakeGeometry.ts` |
| **§1.4b** winter wind rose — **not in the original plan**, added by founder call | ✅ | `core/windRose.ts`, `scripts/wind-climate/` |
| **§1.5** `regionStats` per-state deciles | ✅ *(one deviation — see below)* | `convex/regionStats.ts` |
| **§3** derived caption, all four rules, rendered on both clients | ✅ | `core/lakeCaption.ts`, `core/lakeProfile.ts` |
| **§4.2** richness → prominence, boost-never-penalty, retirement signal | ✅ *(weights rescaled — see finding 4)* | `core/display.ts`, `waterBodies.backfillCells` |
| **§4.2** `hasContours` term | ✅ **was dark, now live** | `bathymetryCoverage` table, `scripts/bathymetry coverage` |
| **§4.2 / §1.4** constants surfaced read-only on the Phase 07-2 tuning page | ✅ **was missed, now done** | `apps/web/src/routes/admin.tuning.tsx` |
| `centroid` → `representativePoint` rename | ◐ **stage 1 of 2** | blocked on the backfill running |
| **§6.2** run history + full-path import observability — *pulled forward from A06c-2* | ✅ | `importRuns` table, `convex/importRuns.ts`, `scripts/run-log`, `/admin/imports` |

**One deliberate deviation from the text.** §1.5 says the deciles are *"recomputed at the end of each
state's import"*. `regionStats:recompute` instead recomputes **every state in one pass**, because it
is an action that pages the whole corpus and splitting it per state would mean five passes over
116,070 rows to produce five small rows. The output is identical; only the trigger differs.

**Out of scope here by the split, not by omission:** Workstreams **§2** (reference links, NWS alerts,
the short forecast), **§2.3a/§4** (the seed script), **§5** (summary cards) and **§6** (record history and
import observability) are A06c-2. That matches this doc's own sequencing, where items 1–3 are the
derived numbers and 4–7 are everything else.

---

## What the A06c-1 build found

*Written 2026-08-02, against the code. **Six of this plan's own claims were false or misleading**,
four of them caught by running the functions against real water bodies rather than against fixtures — which
is the finding underneath the findings: every one of these passed its unit tests.*

### 1. The dimension-line method reported 2× the true width

§1.2 specified *"the hull diameter (longest chord between hull vertices), giving `longAxisM`… The
perpendicular hull width gives `shortAxisM`."* **That pair does not produce a dimension line.** For a
rectangle `w × h` with `h ≫ w`, the hull diameter is the *diagonal*, and the hull's extent measured
perpendicular to that diagonal is `2wh/L ≈ 2w` — because the two extreme corners sit on opposite sides
of the diagonal. A 5 × 1 mile water body would have rendered as **"5 × 2 miles"**, plausibly.

Replaced with the **minimum-area bounding rectangle** — the same rotating-calipers sweep, exact for a
rectangle and major × minor for an ellipse. Lake Champlain now measures **106.3 × 14.8 mi** against a
published ~107 × 14.

*(The dimension line was then dropped from the caption entirely at the founder's ask — but the axis
still feeds the wind clause, the §4.2 prominence terms and §1.5's deciles, so the fix stands.)*

### 2. `waterBodies.centroid` is not a centroid, and the fetch profile was cast from the shore

§1.4 says *"cast a ray through the centroid"*. **That cannot be taken literally.** `centroid` comes from
`representativePoint` → Turf's `pointOnFeature`, which returns the bbox center only when it lands
inside the polygon and a point on the **boundary** when it does not — true of any curved or narrow
water body. Measured: **Lake Willoughby's stored centroid is ring vertex 199**, and Lake Champlain's sits
**30.7 km** from mid-lake.

Nothing upstream catches this because `pointInPolygon` counts a boundary point as inside, and it was
harmless for every prior consumer. Here it was fatal: **7 of Willoughby's 16 bearings and 8 of
Champlain's came back 0.0**, because a ray cast north from a west-shore vertex correctly finds no
water.

The fetch profile now derives its own origin (`fetchOrigin`), and a supplied origin is honored only
if it is *strictly* interior, so passing the stored centroid can never silently reproduce the bug.

**Founder call on the wider fix:** `centroid` itself is **left alone** — drive-time bands
(`notifications.ts`, `reports.ts`) and the pin-less report's town stamp all want a shoreline-ish
point, and put-ins are *not* used for drive-time today (checked). A new optional **`interiorPoint`**
is stored instead, and only `lib/sampling.ts` reads it, because weather sampling was the one consumer
the offset genuinely hurt: Open-Meteo's grid is 2–25 km and Champlain's 30.7 km error is one to
several cells wrong on an input the D56 decay math must be reproducible from.

### 3. Fetch alone names the wrong wind direction — **D90**

The caption first said Willoughby is *"most open to wind out of the south-southeast"* on fetch alone.
**Founder:** *"I am almost certain Lake Willoughby never gets wind out of the south… the terrain
(mountains) around water bodies drastically impact the chance that wind could come from particular
directions."*

Measured against NREL's WIND Toolkit (2 km WRF, Dec–Mar): a strongly **bimodal rose along the
NNW–SSE trough**, with the E/NE quadrant blocked by Pisgah and Hor. So the specific prediction was
wrong and the *reasoning* was exactly right: terrain dominates, and it funnels wind **along** the
valley rather than excluding half of it.

⚠ **The per-sector percentages moved between the two runs, and the conclusion did not.** This section
originally recorded **19.4% SE, 16.1% SSE, 18.6% NW** from the 2026-08-02 pass. The 2026-08-15
full-corpus derive reads:

| | 2026-08-02 | 2026-08-15 | strong-wind hours |
| --- | --- | --- | --- |
| NW | 18.6% | **19.2%** | 52 |
| SSE | 16.1% | **15.3%** | 393 |
| SE | **19.4%** | 14.5% | 227 |
| NE | 0.8% | 1.3% | 5 |

Same trough, same 15× NW-over-NE terrain block, same energy — redistributed across adjacent sectors,
and the *leading* sector is now NW rather than SE. **The likely cause is that Willoughby's sampling
point moved**: the rose is folded onto WTK's 2 km grid from `interiorPoint`, and A07a re-merged the
outline from four catalogs between the two runs, so the body may now resolve to a different cell.
That is a hypothesis from the sequence, **not something confirmed** — worth pinning down before any
copy quotes a leading sector, since *"most exposed to the southeast"* would now be wrong.

The strong-wind hours are the newer half (D134) and say something the frequencies do not: **SSE
carries 393 of Willoughby's 1,010 strong hours against NW's 52.** The commonest direction and the
hardest-blowing one are different shores.

Exposure is therefore the **product**, `winterFrequency[k] × fetchM[k]` (**D90**), and the caption
says nothing about wind without a rose — there is deliberately no fallback to fetch-alone, because
that fallback *is* the claim the rose exists to stop making.

**Source: NREL WIND Toolkit, not the Global Wind Atlas.** GWA resolves 250 m and would see more
terrain, but publishes **no documented public API**. WTK also gives what GWA cannot: hourly data, so
the rose is **winter only** rather than annual. Its host moved from `developer.nrel.gov` (now dead)
to `developer.nlr.gov` — hence `WIND_TOOLKIT_API_KEY`, named for the dataset rather than the provider.

### 4. §4.2's weights were off by an order of magnitude

The §4.2 table proposes +1 for a name, +2 for contours, +4 for an official put-in — summing to **+13**.
But `displayScore` is `normalize(log area) ∈ [0,1] + curatedBoost`, and `minVisibleZoom` clamps the
total to `[0,1]`. **Every curated boost on dev is exactly 0.3**, and boosted bodies score 0.75–1.30.
A `+1` for a name would have pushed all ~9,000 named bodies to the widest zoom bucket — and the map
would have read as broken with every test still green.

Rescaled to the real range, with the plan's relative ordering intact and **activity dominant**
(founder call: curation should be *"only a seed, and a check on our automated system"*), so a used
water body out-ranks a hand-seeded one. Plus `curatedBoostIsRedundant`, the retirement signal — advisory,
never automatic, because a check that removes itself is not a check.

### 5. The caption's units contradicted D25

This doc's illustrative caption reads *"1,688 acres, about 5 × 1 miles… a measured 91 m maximum
depth… Its 8 km axis"*, and §1.3 says *"Metric per D25: nearest kilometer"*. **D25 says store metric,
*display imperial*, and there is no metric display mode in this product.** The caption is imperial
throughout.

### 6. `hasContours` had no data behind it — **now fixed** (founder call, 2026-08-02)

§4.2's `+2 has bathymetric contours` assumed contour coverage was queryable. It was not:
`waterBodies.matchBathymetryLakes` is a read-only `internalQuery` that stores nothing, and no field on
the row recorded it.

Now persisted, as a **`bathymetryCoverage` side table rather than a column**, because coverage is a
property of the **tileset** rather than of the body: re-tiling replaces ~2,000 rows instead of
migrating 116,070, and a water body dropped by a re-tile cannot leave a stale `true` behind claiming a
state survey we no longer draw. Keyed on `externalId` for the same reason the tiles are, so it
survives a canonical re-import.

**And it records 2,022 bodies, not 2,437.** The join *matched* 2,437 source water bodies; only **2,022**
produced a contour line anyone can see. A water body whose survey was matched and then gated out is not a
water body with contours, so `pnpm --filter @skating/bathymetry coverage` reads the built
`contours.geojsonl` rather than the join cache — streaming it, since it is ~800 MB.

The loader replaces the set in one pass: the opening batch clears, and that batch goes out even when
there is nothing to stamp, or a dropped-everything re-tile would leave the whole old set standing. A
build naming **no** body refuses instead, behind `--allow-empty` — from the loader, a truncated build
and an empty tileset look the same, and only one of them should cost 2,022 rows.

### The run order, which is not optional

`richnessFor` costs two index reads per body, so it runs in `backfillCells` and **not** in
`importCanonical`, which already does the heaviest work in the app. A canonical re-import therefore
*resets* the score to area + boost until the re-score runs. The order is:

1. **canonical water re-import** — geometry + the §1.2/§1.3/§1.4 stats + `interiorPoint`
2. **depth + elevation run** — the A06a loader, now carrying `elevationM`
3. **`regionStats:recompute`** — deciles derived *from* what the first two loaded
4. **`wind-climate load`** — needs `fetchProfileM` from step 1 to know which bodies qualify
5. **`bathymetry coverage`** — the 2,022 contoured bodies, for §4.2's `hasContours` term
6. **`backfillRepresentativePoint`** for `waterBodySubAreas` and `adminAreas` — the water re-import
   already writes the field for `waterBodies`, but nothing rewrites those two
7. …then everything **A06c-2** gathers (A06d put-ins if they land in the same window, the §2.3a seed
   boosts)
8. **`backfillCells` — ONE re-score pass, at the very end of A06c as a whole** (founder call,
   2026-08-02: *"once we've gathered as much data as we can on every body during this phase A06c
   (either part 1 or 2, whichever makes sense), let's do a single re-score pass"*)

A test fails if step 1 stops clobbering richness, so the constraint cannot drift silently.

> **The data passes and the re-score decouple, and only the re-score has an ordering constraint**
> (founder call, 2026-08-02). *"One single pass"* means **one re-score**, not one session:
>
> - **Steps 1–5 run as soon as A06c-1 merges.** Nothing later depends on them being late, and
>   everything the caption reads — shoreline, dimensions, elevation, depth, wind — becomes visible
>   immediately, because those read the row rather than the score. It also surfaces any ETL surprise
>   while A06c-1 is fresh rather than tangled with A06c-2's changes; none of these loaders has ever run
>   against the corpus.
> - **A06c-2 adds essentially no corpus-wide pass.** Checked rather than assumed: §2's links are
>   generated at render time and stored nowhere (D71), §2.7 is operator-entered on tens of bodies,
>   `satelliteImagery` defaults to `auto` resolved from surface area so absent *is* the default,
>   §2.3a/§4 touches ~40 bodies, §2.5 polls per state on a cron by design, §5's counters are
>   write-maintained, and §6 writes one row per run. **No A06c-2 field wants to ride the water
>   transform** — the specific check A06a's ordering gate got incomplete.
> - **A06d reuses the archived extract.** Its Workstream §2.1 is a second `osmium tags-filter` pass over
>   *the same* Geofabrik file, and `scripts/etl`'s `fetchExtract` keeps each state's `.pbf` in a
>   permanent `.raw/<state>/` with a manifest pinning the resolved dated URL and md5. So A06d is not a
>   reason to delay the re-import — and it is *better* built after one, since put-in→body association
>   and the compass-side labels are derived from shorelines that the re-import will move.
>
> **Only `backfillCells` waits**, until after A06d, because §4.2's put-in terms (+0.06 derived, +0.12
> official) are the strongest static signals in the richness model and are dark until then.
>
> **The re-score is deliberately NOT run at the end of A06c-1.** It walks all 116,070 bodies,
> recomputes `displayScore` and rebuilds every cell row in the A01 index, and running it twice would
> be the mistake §4.2 was folded into this phase to avoid in the first place. The cost of waiting is
> that **profile richness does not affect the map until A06c-2's data has landed** — prominence stays
> exactly as it is today until then, which is the safe direction, since richness is a boost and its
> absence is simply the status quo.
>
### 7. `centroid` was never a centroid, and now says so

Renamed to **`representativePoint`** across all three tables that carried it (founder call,
2026-08-02). It is Turf's `pointOnFeature` and it lands on the **shoreline** whenever the bbox center
falls outside the polygon.

**It must not be "fixed" into a true centroid**, which is the tempting reading of the mismatch. The
area centroid of a crescent water body is on the headland in the middle — on land — and that breaks the
on-water guarantee display, drive-time and the town stamp all depend on. A06b already paid for this:
*"a hand-rolled centroid join miss[ed] 4 of 6 real Maine water bodies"*
(`scripts/bathymetry/src/join.ts`). The name was the bug, not the maths.

**Two stages, because Convex validates the schema against existing data on push** and dev holds
116,070 rows predating the field:

- **Stage 1 (done).** `representativePoint` optional, `centroid` deprecated, every writer sets both,
  `backfillRepresentativePoint` fills the backlog.
- **Stage 2 (blocked on the run).** Once the backfill has run, one clean sweep renames the ~100 read
  sites, makes the field required, drops `centroid`, and removes the double-write. Readers were
  deliberately **left alone** in stage 1: migrating them to `representativePoint ?? centroid` now
  would be a hundred edits immediately undone by stage 2, where no fallback is needed at all.

---

> The trap this creates, worth naming: after steps 1–4 the corpus will *have* depth, elevation and
> stats while `displayScore` still reflects only area + boost. That looks like the §4.2 term is broken.
> It isn't — it is waiting.

---

---

## What the A06c-2 build found

*Written 2026-08-09, against the code. The pattern from A06c-1 repeated: **the plan's own earlier
findings had not been propagated into its later workstreams.***

### 1. Workstream 2 was still built on the shoreline

B says every link is *"a pure function of `(centroid, name, states[])`"*. Finding 2 of this same
document measured what `centroid` actually is — Turf `pointOnFeature`, which returns a point on the
**boundary** whenever the bbox center falls outside the polygon, so Willoughby's is ring vertex 199
and Champlain's sits **30.7 km** from mid-lake.

B predates that measurement and was never re-checked against it. A Windy link for Champlain would
have opened 30 km from the water body — silently, because a shoreline coordinate is a perfectly valid
coordinate and nothing downstream can tell. Same class as the fetch profile, and the second time this
exact field has produced it.

`linkCoordinate()` reads `interiorPoint ?? representativePoint ?? centroid`, and a test pins it. The
same fix applies to the E card's placement, which would otherwise have hung the card off the edge of
the water it describes.

### 2. §2.5b is cheap, and the cheap way to build it is wrong — **D140**

The plan's argument is exactly right: `weather.ts:112` sent `forecast_days: '1'` and the window
filter threw the forward hours away, so a forecast costs one changed parameter.

What it does not say is that **the filter discarding those hours is the same filter that feeds
`summarizeWeatherSince`** — the input to the D56 decay multiplier, the bounty gate and the
contradiction settle. Widening it, which is the one-line version of this feature, puts a prediction
into all three. A hazard whose confidence decayed on snow that never fell could not be re-derived
afterwards and nothing would say so.

So the fetch returns `{ past, forecast, utcOffsetMs }` and the D74 wall is a return type rather than
a rule each call site remembers. A convex test puts all the snow in the forward half and asserts the
weather-since summary still reports zero.

*(The `utcOffsetMs` is the second half of that: hours carry local-shifted timestamps, and applying a
12-hour horizon against a UTC `now` slides the whole strip by 4–5 hours in this region — most of its
own length.)*

### 3. §5's counter is the wrong shape, and the neighboring file is why — **D141**

§5.2 specifies `summary` as a counter *"generalizing the Phase 04 contribution-counter pattern"*, and
`lib/contributionCounts.ts` makes ±1 look obvious. But a profile's `reportCount` is a lifetime total
where a card's counts are **window- and season-scoped**: a report aging out has no event to hang a
decrement on, and the D86 mean cannot be maintained incrementally at all — you cannot remove a value
from a mean without knowing which value left.

Recomputed from a bounded index range instead, with a cron for the decay no write can catch. Exact by
construction rather than exact-until-a-path-is-missed.

**The cron read the whole corpus to find the cards (fixed 2026-10-17).** The six-hourly sweep paged
all ~24,953 bodies, polygons included, to recompute the ~212 with a card — ~84 MB a tick, ~10 GB a
month of Convex bandwidth. Each recompute now also records when time next changes its card (the
oldest report it read leaving the window, or the season's end — `summaryRefreshAt` in
`@skating/core`) in `bodySummaryRefreshes`, and the cron, now hourly, recomputes only the rows that
are due. A card with no report in the window has no row and is never swept. The full walk
(`sweepAllBodySummaries`) stays as the backfill and the repair, and the cron runs it once by itself
on a deployment with no `succeeded` walk on record.

### 4. §5 cannot be validated on this deployment, and that is fine

Dev holds **1 report and 2 hazards**. §5.3's rule is that no activity means no card, and D86's quorum
is three rated reports — so the feature ships correct and renders nothing anywhere. Founder call:
build it, defer validation to A06d or device testing. Worth stating plainly rather than discovering it
at a demo.

### 5. Every profile surface is invisible on this corpus — so there is a flag now (**D142**)

Founder ask, after the build: *"I'd rather not forget to test something in the wild before the season
starts just because I couldn't see it."*

The "render nothing when there is nothing to say" rule runs through the caption, the links, both
strips, the credit, §5.3's cards and D86's mark — and on a corpus with one report it makes almost the
whole phase invisible, where a missing surface and a broken one look identical.

`PROFILE_REVEAL_ALL` states each absence instead. It **never invents a value**: the revealed card
mark is empty (`○○○○`), not computed, because the stored summary is quorum-respecting by construction
and the raw qualities never reach the map. It is **forced off against production** whatever the
constant says, matched on the Convex URL rather than a build mode — the EAS device build is a release
build pointing at dev, and `!__DEV__` would hide exactly what that test is for. Everything revealed
carries `·dev`. Flip to `false` before the season.

### 6. Two bugs the tests caught that review would not have

- `replaceStateAlerts` spread an `NwsAlert` into `ctx.db.insert`, carrying its `id` field into a table
  whose column is `alertId`. Convex rejected it outright; on a schema that tolerated extra fields it
  would have been a silent stray column.
- The seed shortlist shipped with a corrupted latitude (`43.8materials`) that made
  `destinations.json` invalid JSON. Caught by parsing it, which is the cheapest possible test and was
  not otherwise in the plan.

### 7. Four property tests flaked under coverage — ✅ **fixed on main, and this branch nearly re-opened it**

`dedup`, `geometry`, `samplePoints` and `subArea` each intermittently exceeded vitest's 5 s default
under `--coverage` on a loaded machine. Noted here and deliberately left alone as pre-existing.

**Main fixed it while this branch was open** (`fd7156a`): `testTimeout: 20_000` in all eleven vitest
configs, because the flaking set is *load-dependent* — turbo runs the packages at once and CI is ~8×
slower than local, so whichever test loses the race times out while being fast in isolation.

The merge is where this got interesting. `scripts/seed-destinations/vitest.config.ts` was copied from
`scripts/lake-depth` **before** that fix landed, so this branch added a twelfth config and it was the
only one without the bound — a fix silently un-applied by a new package, which is the exact shape the
fix's own commit message warns about (*"there is no shared base config to put it in"*). Added by hand
at merge. **A shared base vitest config is now worth having**; the next new package will miss it too.


---

## The campaign's leftovers — folded in from `HANDOFF-n6c-data-campaign.md` (deleted 2026-08-10)

*That handoff was a temporary working doc for campaign `n6c-20260802`, and its own header said to
delete it once the findings landed here. Audited line by line against the deployment before deleting;
**most of it was already true somewhere else**, and what wasn't is below.*

**What needed no carrying.** Passes 1–3 (canonical re-import, depth join, bathymetry coverage) were
superseded wholesale by A07a's re-merge and are recorded in
[`phases/A07a-unified-corpus.md`](./A07a-unified-corpus.md). Pass 4's Open-Meteo elevation lane is
dead (**D127** → USGS 3DEP, 99.5%). Pass 5's wind roses ran (1,193 bodies then; **11,114 after the
250 m widening finished 2026-08-15**). Pass 6's
`regionStats:recompute` ran. And **all six of its "gotchas worth not re-learning" are already written
down** — the 16 MB read cap in the roadmap, A06a, A06b and A07a; *"denominators lie by default"* in the
roadmap and A07a; measured-sample wall-clock estimates, the abort-on-a-streak rule, the
`biome --write --unsafe` trap and the scripted-string-replace trap all in A07a. Nothing was lost by
deleting it.

### ✅ `backfillRepresentativePoint` — **run 2026-08-10**, all three tables clean

The one genuinely live item in that handoff. Run before this phase's PR, against dev:

| table | scanned | filled | note |
| --- | --- | --- | --- |
| `waterBodies` | **24,961** | 0 | already complete — the canonical re-import writes it |
| `adminAreas` | 2,546 | 0 | already complete |
| **`waterBodySubAreas`** | 126 | **9** | the A02-era Champlain bays, which predate the double-write |

The nine were Malletts Bay, Outer Malletts Bay, Burlington Bay, Shelburne Bay, Appletree Bay, Broad
Water body, Arnold Bay, Little Eagle Bay and Inland Sea — every one of them hand-drawn in A02, before the
stage-1 double-write existed. All 126 sub-areas now carry the field and **all 126 match `centroid`
exactly**, which is the point: this was never a bad *assignment*, it was rows written before the
writer.

*(24,961 = 24,953 listed + 8 retired-duplicate tombstones, which is the same arithmetic
[`phases/A07a-unified-corpus.md`](./A07a-unified-corpus.md) reports — an independent cross-check
that the pass walked the whole table.)*

> ### The three point fields, since two of them are the same thing
>
> This is the confusion the rename created and the reason it is still only half done:
>
> | field | what it is | on how many |
> | --- | --- | --- |
> | `centroid` | Turf `pointOnFeature`. Lands **on the shoreline** whenever the bbox center falls outside the polygon | all rows, all three tables |
> | `representativePoint` | **A rename of `centroid`, not a different point.** Byte-identical wherever both exist — measured: 126 of 126 sub-areas match exactly, zero differ | all rows, all three tables |
> | `interiorPoint` | **The genuinely different one** — strictly interior, added by A06c-1 for weather sampling. Measured: differs from `centroid` on **1,200 of 1,200** sampled bodies | `waterBodies` only |
>
> So a reader asking *"don't we already have a point that isn't the centroid?"* is right — it is
> `interiorPoint`, and it is on every body. `representativePoint` answers a different question: it is
> the new **name**, mid-migration.

### ⬜ Still outstanding: the rename's second stage

A code change rather than a data pass, and now unblocked by the backfill above: ~100 read sites
migrate to `representativePoint`, the field becomes required, `centroid` is dropped and the
double-write removed. Readers were deliberately **left alone** in stage 1 — migrating them to
`representativePoint ?? centroid` then would have been a hundred edits immediately undone by stage 2,
where no fallback is needed at all.

> ⚠️ **Never make it a true centroid.** The tempting reading of the name mismatch is to "fix" the
> maths; it is the *name* that was wrong. `centroid` lands on the shoreline for any curved water body —
> Willoughby's is ring vertex 199, Champlain's sits 30.7 km off. Drive-time bands and the pin-less
> report's town stamp deliberately want a shoreline-ish point, and the area centroid of a crescent
> water body is on land. `interiorPoint` exists separately for the one consumer the offset genuinely hurt.

**A06c-2 note:** the reference links, the summary cards and the forecast's sample point all read
`interiorPoint` first and fall back through `representativePoint` to `centroid`. That fallback chain
is exactly what stage 2 exists to delete.

### The `meetsAreaFloor` rule, which is durable and worth restating

`listNeedingElevation` and `listNeedingWindRose` **import `meetsAreaFloor` from `@skating/core`
rather than restating the rule, and take a boolean `--import-floor` rather than a threshold.**

The reason is a bug that already happened: the floor was hand-copied as `named OR ≥ 5 acres`, then
settled the next day as `≥ 5 acres OR (named AND ≥ 1 acre)` — *stricter* — so the copy silently became
**more permissive than the import it mirrored**, and would have spent third-party quota on
sub-one-acre bodies that `pruneBelowAreaFloor` deletes.

> **Do not reintroduce a threshold argument here.** A parameter invites a caller to invent a floor; a
> predicate cannot drift. This is the same shape as A06c-2's own finding that §5.3's card rule was
> implemented twice — two definitions that agree are the ones that drift silently.

### `/admin/imports` has no delete path for an orphaned `running` row

A run row is opened *before* the work, so a killed process leaves a record rather than nothing — the
design working as intended. The UI says *"no finish recorded"* rather than *"in progress"* because it
genuinely cannot tell a live loader from a dead one.

The campaign's three orphaned rows are long gone, but **there is still no way to delete one**. If they
become noise that is a small feature to add, not a bug to chase.

### ⛔ `backfillCells` is still held until after A06d — *ran 2026-08-14 under A06d, 24,961 bodies in 84 batches*

Unchanged since the 2026-08-02 founder call, and the reason is unchanged too: §4.2's put-in terms
(+0.06 derived, +0.12 official) are the strongest static signals in the richness model and stay dark
until A06d lands. So **A06d is what finally unblocks the single re-score pass** — worth knowing as that
phase's actual finish line rather than a detail of this one.


## Why this phase exists

A06a gave every water body a mean and max depth with honest per-measurement provenance. What it did not do is
tell a skater what those numbers *mean*. Today the drawer shows two figures and a source caption, and a
skater deciding where to drive on the first cold weekend in December gets no help from them.

This phase closes that gap, and picks up a cluster of related body-page gaps that have gone unaddressed
since Phase 02a: we know where a water body *is*, but almost nothing about its shape, its exposure to wind, its
elevation, or where else a skater could go to learn about it.

One governing rule shapes every scoping call below:

> **P1 (D70) — Derived or third-party, never hand-maintained.**
> Every field in this phase must come from geometry we already store, an ETL source, a user report, or
> a URL template. Hand-written per-body prose and hand-maintained per-body notes are **out of scope**:
> they go stale silently, nobody notices, and they do not scale past the handful of bodies someone
> cares enough to write about. We have **116,070**.

A hand-curated regional atlas is a genuinely useful artifact — and it is also the kind of artifact that
stops being updated after one winter, because the maintenance cost lands on one person every season.
Ours has to survive nobody feeling like writing anything.

A corollary that shapes Workstream 2 in particular:

> **P2 (D71) — A link is not an integration.**
> A URL template computed from `(centroid, name, states)` costs no storage, no quota, no license and
> no legal review, and it covers all 116,070 bodies the day it ships. Reach for the link first and the
> integration only when the link demonstrably isn't enough.

---

## §1 — Derived geometry stats

Everything here is computed from data we already have or a single free lookup. Nothing here needs a
human.

### §1.1 — Elevation *(the time-sensitive one)*

**Why it matters.** Elevation is a real freeze-*order* signal in the Northeast, and an underrated one.
A 1,700 ft pond in the Greens is skateable weeks before a valley water body twenty minutes away, and skaters
already reason this way informally. It is also the cheapest signal in this whole phase.

**Source.** The **Open-Meteo Elevation API** (`api.open-meteo.com/v1/elevation`) — same vendor as our
Phase 10 weather integration, no API key, batched coordinates per call. It serves the Copernicus GLO-90
DEM (90 m), far finer than we need for a water body centroid.

At ~100 coordinates per request, 116,070 centroids is on the order of **~1,200 requests** — minutes of
wall clock, no cost. *(Confirm the current batch limit and rate policy against the live docs at build
time; the pass should chunk defensively and be resumable regardless.)*

**Schema.** `waterBodies.elevationM: v.optional(v.number())` plus
`elevationSource: v.optional(literals(ELEVATION_SOURCES))` — `operator` | `dem_glo90`, following A06a's
precedence discipline exactly: an operator value wins, and the loader refuses to overwrite it. All
optional ⇒ migration-free, and `importCanonical` patches an explicit field list so elevation survives a
canonical re-import untouched, same as depth.

**Why one source and not a ladder.** Depth needed a five-rung ladder because measured bathymetry is
scarce and wildly uneven in quality. Elevation is not scarce — a 90 m global DEM is accurate to a few
meters at a water body surface, far inside the precision this signal needs. A ladder here would be ceremony.

### §1.2 — Long axis: length, bearing, and a dimension line

**Compute:** rotating calipers over the convex hull of the stored polygon → the hull diameter (longest
chord between hull vertices), giving `longAxisM` and `longAxisBearingDeg` (0–180°, undirected — an axis
has no head). The perpendicular hull width gives `shortAxisM`, which yields a familiar
"5 × 1 miles"-style dimension line.

**Where:** `@skating/core` (new `lakeGeometry.ts`). Pure, framework-free, unit-testable, no external
call. Runs in the ETL transform alongside `surfaceAreaSqM`, already computed there from the *simplified*
geometry (`scripts/etl/src/transform.ts`).

**Value on its own is modest** — we already show surface area, and this is the least important item in
Workstream 1. It earns its place because **§1.4 needs the axis anyway**, so the dimension line is a free
by-product.

### §1.3 — Shoreline length: measure the source geometry, not our copy of it (D85)

> **Founder, 2026-07-31:** *"Is there another source we could use to get the perimeter length? I'm open to
> rounding to the nearest mile, or even up to the next whole mile, to be easy. But maybe we're looking at
> the wrong source for this."*

**The instinct is right, and the better source turns out to be one we already have.** We were not looking
at the wrong *provider* — we were measuring the wrong *copy of our own data*.

**The original problem.** Perimeter is resolution-dependent (the coastline paradox), and the polygon we
store is Douglas–Peucker-simplified to ~5 m (`SIMPLIFY_TOLERANCE_DEG` in `scripts/etl/src/transform.ts`),
with Lake Champlain coarsened further to fit Convex's 8,192-element array cap. Measuring the stored
polygon yields *"shoreline at ~5 m fidelity"* — systematically short, and worst on exactly the big
crenellated water bodies where the number is most interesting.

**The fix: measure before we simplify.** The ETL transform holds the full-resolution OSM geometry
immediately before `simplify()` runs. Perimeter computed *there* and stored as a scalar has none of the
simplification error, costs no storage beyond one number, and needs no new download, no new license and
no new join. The Champlain array cap is irrelevant to a scalar — that cap constrains what we can *store
as geometry*, not what we can *measure in flight*.

> **D85 — Derived geometry stats are computed from the source geometry at ETL time, not from the
> simplified copy we store.**
> Applies to `shorelineM` and to §1.2's long/short axis. The stored polygon exists for *drawing*; the
> stats exist for *describing*, and the tolerance that makes the first cheap corrupts the second.

**This changes the sequencing.** §1.2–§1.4 now ride the **canonical water re-import** (`scripts/etl`), not the
A06a depth run — two different passes with different cargo. Recorded in
[A06a's ordering gate](./A06a-body-depth.md#before-the-etl-runs--the-ordering-gate) so nobody expects
one run to deliver both.

**A cross-check that rides the depth join for free.** [HydroLAKES](https://www.hydrosheds.org/products/hydrolakes)
carries **`Shore_len`** — shoreline length in km, computed from its own polygon — and we are already
downloading and joining HydroLAKES for A06a's depth rung 3. So the depth loader can carry a second opinion
at zero marginal cost. Two caveats keep it a *check* rather than a *source*:
- **HydroLAKES' floor is 10 ha**, which A06a measured as ~**7%** of our corpus. It cannot cover the long
  tail, and a stat that exists only on big water bodies is worse than one that exists everywhere.
- **Its polygon is a different water mask at a different date and its own resolution**, so a disagreement
  doesn't tell us which is right. What it *does* tell us is whether our number is in the right
  neighborhood — a 2× gap on a well-known water body means the join or the ring handling is wrong, and that is
  worth finding at load time rather than in a screenshot. **Log the comparison; store ours.**

*(LAGOS-US also publishes a water body perimeter and would be a third opinion on the same terms. Not worth a
separate download for a cross-check we already get from a file we're fetching anyway — noted only so the
option isn't rediscovered.)*

**Rounding: nearest whole mile** (founder call — *"even up to the next whole mile, to be easy"*). Taking
the softer of the two offers, because rounding *up* systematically overstates and a shoreline figure is
one a skater might use to judge how long a lap takes. Nearest-mile with an *about* is honest in both
directions:

- Under 1 mile: *"under a mile of shoreline"* — no decimal, no false precision on a farm pond.
- Otherwise: *"about 11 miles of shoreline"*.
- Metric per D25: nearest kilometer, same framing.

**Even measured at source, never present it as authoritative.** Source-resolution perimeter is a real
improvement over simplified-copy perimeter, but OSM's shoreline is still a tracing, drawn by different
mappers at different zooms from different imagery, and it still won't equal a published survey figure.
Same honesty problem A06a solved for modeled depth, same treatment: the framing carries the uncertainty.
This is D3-adjacent and worth stating plainly, because a shoreline number *looks* like a hard fact in a
way a modeled depth does not — which makes it more dangerous, not less.

### §1.4 — Directional fetch profile *(the interesting one)*

**Wind fetch** is the distance wind travels over open water before reaching a point. It is one of the
main determinants of whether a water body sets smooth black ice or gets chopped and wind-slabbed, and of where
pressure ridges tend to form. Skaters already reason about it — *"the north end will be rough today"* —
and we currently have nothing to say about it, despite holding every polygon needed to compute it.

**Design — precompute, don't compute at read time.** At ETL, for each body: cast a ray through the
centroid at 16 compass bearings (22.5° steps), take the **contiguous over-water run containing the
centroid**, and store its length. Result: `fetchProfileM: v.optional(v.array(v.number()))` — 16 numbers
per body, trivially small.

At read time the drawer already has today's wind bearing from the Phase 10 weather fetch. It picks the
nearest bucket and can say: *"Wind out of the northwest today, across about 6.4 km of open water."* Zero
geometry at read time, zero extra reads.

**Deliberate limitations, to be stated in the code comment so nobody "fixes" them later:**
- It is a **centroid** profile, not per-point. Fetch genuinely varies across a large water body; a centroid
  figure characterizes the whole body, and the copy must not imply otherwise.
- The **contiguous run** rule handles islands and concave shorelines honestly: if an island interrupts
  the ray 800 m out, the fetch is 800 m, not the full chord. Summing water segments across an island
  would overstate exposure, which is the wrong direction to be wrong in.
- MultiPolygon bodies use the sub-polygon containing the centroid.
- **Sub-areas (A02) should eventually get their own profiles** — a named bay is exactly the scale at
  which per-point fetch starts to matter. Deferred within this phase; the field shape already supports
  it, since sub-areas carry their own geometry.
- **Rivers would produce nonsense.** Still deferred (D4), and one more reason the still-water assumption
  belongs in the function contract.

### §1.5 — `regionStats`: the comparison basis

Workstream 3 wants to say things like *"among the deepest in Vermont."* That needs a corpus-relative
basis, and per-body percentiles are the wrong shape — they shift with every import and would need
116,070 rewrites to stay true.

Instead: **one row per state**, holding deciles for depth, elevation, surface area and long axis,
recomputed at the end of each state's import. Tiny, cheap, honest, re-derivable. Captions read the
deciles; bodies store nothing extra.

---

## §2 — Reference links

### The design call that makes this cover 116k bodies

The founder asked whether these links can be configured through the ETL for the whole corpus rather than
a curated few. **They can — by not storing them at all** (D71).

Every one of these links is a pure function of `(centroid, name, states[])`, all already on the row.
Generating them in a `referenceLinks.ts` module in `@skating/core` means:

- **Full coverage on day one**, including bodies imported later, with zero ETL work.
- **No stale URLs** — when a provider changes its query-param format we fix one function, not 116,070
  stored strings.
- **No storage, no migration.**

Storing 116,070 copies of a derivable string would be the expensive way to get a worse result. The
*only* thing that needs storage is the one link that genuinely isn't derivable (§2.7).

### §2.1 — Every external link opens **in-app** on mobile (D76)

Founder call: linking out is fine on desktop, but on mobile a skater should not be ejected into Safari
and left to find their way back.

**Mechanism: `expo-web-browser`'s `openBrowserAsync`** — SFSafariViewController on iOS, Chrome Custom
Tabs on Android. The page opens *over* our app with a Done button, shares the system cookie jar, and
returns the skater exactly where they were. One line at the call site, one dependency, and it covers
**every** link in this workstream uniformly — satellite, weather, community, water body association.

**Why not a `WebView`.** A `react-native-webview` would let us render a third-party page inside our own
chrome, which sounds better and is worse:
- **It frames someone else's site inside our UI**, which many providers' terms prohibit outright. An
  in-app browser is unambiguously *a browser* — the provider gets its own URL bar, its own branding, its
  own terms. There is no framing question to lose.
- It inherits their auth walls, cookie banners and consent flows with none of the system browser's
  handling for them.
- It is more code, more surface, and more to break.

**Rule to record:** a `WebView` is only for content we're licensed to embed (a provider's own documented
embed widget). Everything else goes through the in-app browser. Web stays a plain `target="_blank"`.

### §2.2 — Directions ✅ already built

`directionsUrl` (`packages/core/src/putIn.ts:144`) already emits Apple Maps on iOS and Google Maps
elsewhere, wired into `apps/web/src/components/DirectionsButton.tsx` and
`apps/mobile/src/components/FavoriteButton.tsx`. **No work here** — A06d re-targets it at parking areas.

*(Directions are the one deliberate exception to §2.1: a maps deep link should hand off to the real maps
app, which is where navigation belongs.)*

### §2.3 — Copernicus Browser — and the satellite blocker it retires

**The roadmap entry this closes.** [`07-roadmap.md`](../07-roadmap.md) has parked the satellite-imagery
layer as *"needs design — and it needs an imagery source whose terms permit the use."* That second half
is now answered: **Copernicus Sentinel data is under the free, full and open Copernicus license** —
reproduce, distribute and adapt, with attribution. The terms question was the blocker; it is no longer
one.

**Ship in this phase: the deep link.** To `https://browser.dataspace.copernicus.eu/` with lat/lng/zoom
from the centroid, Sentinel-2 L2A true color, and the time window pre-set to roughly the last 14 days.
Zero cost, zero quota, no license question, works today.

> ⚠️ **Verify the exact query-param shape against the live browser at build time.** This is the one link
> whose URL format we don't control, and it has changed before. Put it behind a single function with a
> test asserting the shape, and treat a 404 as a signal to re-check rather than a bug.

**Why Sentinel-2 is genuinely useful here, not just a neat toggle:** 10 m resolution, ~5-day revisit, and
at that scale the difference between open water, black ice and snow-covered ice is *visually obvious*.
Cloud cover is the real limiter — which is exactly why the link defaults to a two-week window rather
than a date.

**Sizing gate — 10 m pixels can't resolve a small pond.** A 2-hectare pond is a handful of pixels; the
link would open on a smear. So the availability of the imagery link is **derived from surface area**, not
hand-curated:

```
satelliteImagery: 'auto' | 'on' | 'off'   // default 'auto'
```

`auto` resolves against a `SATELLITE_MIN_AREA_SQM` threshold in `@skating/core`; `on`/`off` are operator
overrides. This is P1 applied to a feature flag: the default is derived for all 116,070 bodies, and the
manual control exists only for the exceptions.

**The admin control needs no redeploy** — worth being precise about, because Phase 07 established that
*constants stay in code and editing them means redeploying*. That posture is about **constants**.
`satelliteImagery` is **per-row data**, so it edits like any other field through the A02 water body editor /
Phase 07 admin surface and takes effect immediately. Both halves of the founder's question resolve the
same way: the dashboard toggle works, *and* the threshold driving `auto` is a code constant that would
need a deploy to change.

**The proving run (§2.3a).** Founder ask: prove the pipeline now against the water bodies that already surfaced in
research, rather than waiting for general traffic.

- Assemble a seed list of the regional Nordic-skating destinations already identified — the
  most-discussed bodies from the scraped community corpus, plus the well-known regional destinations
  from the atlas survey (~35–40 across VT/NH to start).
- A script (**`scripts/seed-satellite/`** — renamed from `seed-destinations` at the founder's ask,
  2026-07-31: *"then in the future we can expand this beyond just the water body shortlist"*) matches each to a
  `waterBodies` row by name + state + centroid proximity, **reports ambiguous matches for a human rather
  than guessing**, sets `curatedBoost` (Workstream 4), and **verifies the generated Copernicus URL
  resolves for each**.

  *The rename is worth the thirty seconds it costs.* `seed-destinations` names the **input** — a list of
  water bodies — which is the thing most likely to change. `seed-satellite` names the **job**: prove and
  provision the imagery path. When the shortlist grows into a region, or a second cohort, or the tile
  pre-warm list [A06e](./A06e-satellite-imagery.md) will want, the script keeps its name and only its
  input file changes. A script named after its first dataset is a script somebody forks instead of
  extends.
- Ship with a README documenting how to re-run it — same posture as the other `scripts/` tools.
- **What this proves:** that the URL shape is right, that name-matching against a 116k corpus works, and
  that the imagery is actually legible at these bodies' sizes. All three are cheaper to learn now than
  after we've built the in-app tier on top of them.

**Imagery *in* the app → [A06e](./A06e-satellite-imagery.md), specced 2026-07-31 at the founder's
ask** (*"I don't want to lose track of this, because I want to do it ASAP"*).

**Does it fit inside §2.3?** No — and the reason is worth one paragraph, because "it's just a raster layer"
is a very reasonable thing to think. In-app imagery is a **basemap swap**: a second style branch on both
clients, a toggle whose state has to persist, an offline story, a tile-caching service, an attribution
change, and an interaction with every layer already on the map. §2.3's deep link is a URL. Bundling them
would put a map-engine change inside a phase whose other four workstreams are strings and numbers.

**What A06e found that changes the shape of the ask:** the quota problem below applies to *one* of two
imagery tiers, and the tier that answers *"is this the right dirt road, where's the point, where's the
island"* is **public-domain USDA/USGS aerial imagery** with no quota at all. Sentinel-2's quota only
binds the *recent-ice* tier. So the toggle the founder asked for is buildable now and the constrained
half stays scoped to where it's actually needed. Full treatment in A06e; **D84**.

**The Sentinel-2 quota, recorded here because §2.3's link lives in this phase.** The Copernicus Data Space
exposes Sentinel Hub–compatible OGC/Process APIs on a free tier of **10,000 requests + 10,000 processing
units per month, 300/min**. A full-screen tile view is roughly 10–20 requests, so raw that's only
~500–1,000 water body views per month — not enough for general use.

It becomes viable with **server-side tile caching**, which the open license permits: popular bodies get
viewed many times but only need fetching once per satellite revisit (~5 days). That turns the quota from
a per-view cost into a per-body-per-week cost, which comfortably fits. **The gate is knowing which
handful of bodies get real traffic** — caching only wins if reads concentrate, and right now we're
guessing that they do. §2.3a's proving run is what starts producing that evidence, which is why
`seed-satellite` is now named after the job rather than the list.

Full cost/benefit for Copernicus and Planet lives in
[`05-accounts-and-credentials.md`](../05-accounts-and-credentials.md).

### §2.4 — Weather links: Windy

**Windy is a link, not an integration — but on mobile it's an in-app link (§2.1).** Confirmed against their
docs: the Map Forecast API is *"a simple-to-use library based on Leaflet 1.4.x"* and tightly coupled to
it. We render **MapLibre**. There is no way to add Windy's animated layers to our map — using their
product means embedding *their map* wholesale, not extending ours.

So: `windy.com/?<lat>,<lng>,<zoom>` opened through `openBrowserAsync`. On mobile that already achieves
what the founder asked for — Windy's animation, over our app, with a Done button. It costs one line and
€0/year, versus €990/year and a second map engine for the API route.

Cost, tiers and the future-integration case are documented in
[`05-accounts-and-credentials.md`](../05-accounts-and-credentials.md).

### §2.5 — Weather data: NWS alerts ✅ **in scope** (D74)

Founder call, 2026-07-30: build it.

**`api.weather.gov` is free, needs no API key, and is US-only.** It does **not** replace Open-Meteo:
Open-Meteo's `past_days` history is the input to the D56 decay math, and NWS has no comparable history
endpoint. What NWS uniquely has is **official alerts** — winter storm warnings, ice storm warnings, wind
chill advisories — issued by the local forecast office.

> **D74 — one weather physics source, plus a separate advisory layer.**
> Open-Meteo stays the single source for anything that feeds a calculation. **Do not blend.** Two
> providers disagreeing produces a *worse* number, not a better one, and it would silently break the
> reproducibility of the decay math, which depends on one deterministic input.
> NWS alerts render as a clearly-labeled advisory strip that **never feeds a calculation**.

**Shape:**
- Poll `/alerts/active?area={state}` per state we cover (5 states — a handful of calls), on a cron,
  cached. **Not** per-body-per-view: alerts are issued over counties/zones, so one state-level fetch
  serves every body in it, and the read cost stays independent of corpus size (the `listInViewport`
  lesson, applied before it can bite).
- Map alerts → bodies via the `states[]` field for v1. Zone-level (county) precision is a refinement, not
  a v1 requirement — a winter storm warning is rarely so local that state-level misleads, and
  over-showing a weather warning is the safe direction to err.
- Render on the water body drawer above the weather-since strip, visually distinct from our own content and
  attributed to the NWS.
- **A `User-Agent` header identifying the app is required** by their terms; rate limits are unpublished
  and a 429 should be retried after ~5s. Their documentation warns an API key may be required in future —
  worth a comment at the call site so it isn't a surprise.

**Coverage gap to record:** US-only. A future Québec expansion needs Environment Canada, a different API
with different terms.

### §2.5b — A short forward forecast, for the drive decision ✅ **in scope, and cheaper than expected**

> **Founder, 2026-07-31:** *"It would be cool to show a few hours' forecast in-app for a given water body, not
> just official alerts. That way if someone's going to drive 90 minutes they could see in-app if it's
> going to be snowing by the time they get there so they shouldn't bother."*

**It fits here, and the reason it fits is that we are already fetching this data and throwing it away.**

`packages/convex/convex/weather.ts:112` sends `forecast_days: '1'` to the Open-Meteo forecast endpoint —
present so the series includes today's already-elapsed hours — and then the window filter trims
everything after `nowMs`. **The forward hours arrive in the response and are discarded.** So a few hours
of forecast costs:

- **No new provider.** Same endpoint, same call, same `HOURLY_VARS`, same attribution. **D74 holds
  untouched**: this is still Open-Meteo, still the one physics source, and there is no second opinion to
  blend.
- **No new quota.** One parameter changes (`forecast_days: '2'`, so the window survives a day boundary
  and an evening skater still sees tomorrow morning) and the trim keeps a forward slice instead of
  dropping it.
- **No new cache.** It rides the existing conditions/weather fetch on drawer-open.

**Why it's genuinely the right feature and not just a cheap one.** The 90-minute drive *is* the product's
core decision — it's why Phase 04 built drive-time bands at all — and a report is necessarily about the
past. A skater reading *"great ice, 2 hours ago"* and a forecast of snow starting at 3pm has everything
they need; either half alone leaves them guessing. This is the same insight as the weather-since strip
(*what has happened to this ice since the report*), pointed the other way in time: **what will happen to
it before I arrive**.

**The D3 line, and it is a real one.** A forecast of *weather* is not a forecast of *ice*. Open-Meteo
saying 2 cm of snow at 3pm is a third-party meteorological forecast, attributed to them, and we may
render it. *"The ice will be unskateable by the time you arrive"* is a prediction about conditions, which
D3 says is not ours to make — and the temptation to write that sentence will be strongest here, because
it is exactly the sentence the founder's scenario describes a skater *thinking*. **Let them think it.**
We show snow starting at 3pm and their drive time; the inference is theirs, and it is a good one.

**Shape:**
- **Where:** the water body drawer, immediately after the weather-since strip, so the two read as one timeline —
  *what happened* then *what's coming*. Same component family, mirrored.
- **Horizon:** ~12 hours, which covers a decision made in the morning about an afternoon session and a
  decision made in the evening about tomorrow morning. Beyond that the forecast degrades and the strip
  gets long.
- **Variables:** the ones that change whether you go — temperature, snowfall, precipitation, wind. Not the
  full `HOURLY_VARS` set; the decay math's inputs and the skater's inputs are different lists that happen
  to overlap.
- **Ordering:** it renders *below* the NWS alert strip (§2.5), because an official warning outranks an
  hourly forecast, and *below* the weather-since strip, because observed beats predicted.
- **It never feeds a calculation.** Same rule as NWS alerts under D74, for a different reason: decay math
  runs on what happened, and a hazard whose confidence decayed on a forecast that didn't come true would
  be unreproducible after the fact.

### §2.6 — Regional community search link

Founder ✅, framed as *a bridge to future ingestion* — something to tide skaters over until they switch.

Derive from `states[]`: a small state → community map in code, plus a search-URL template carrying the
body name. Full list in [Appendix B](#appendix-b--regional-communities).

**This sits entirely outside the Q8/L5 legal gate.** That gate is about *ingestion and republication* —
consent, ToS, copyright. A link is none of those: we store nothing, republish nothing, and the skater
arrives at the community's own site under the community's own terms. It is the 5% of the ingestion
feature that carries 0% of the risk.

Store nothing per body; the state is already on the row.

### §2.7 — Local water body associations — the one thing that gets stored

Founder ✅. Genuinely non-derivable: there is no algorithm from a water body's name to its association's URL.

So it gets the phase's only new link storage: `referenceLinks: v.optional(v.array(...))` on
`waterBodies` — `{ label, url }` pairs, operator-editable through the A02 water body editor, preserved across
re-import like `curatedBoost`.

Expect this populated for **tens** of bodies, not thousands. That's correct, not a failure: it is the
exception that proves P2's rule, which is why it's the only field of its kind here.

---

## §3 — The derived caption

Workstream 1's payoff: one or two sentences per water body, generated from our own numbers, telling a skater
what the stats *mean*.

**Rules, all load-bearing:**

1. **Generated, never written.** Assembled in `@skating/core` from stored stats + `regionStats` deciles,
   so web and mobile render identically and the whole thing is unit-testable. No per-body text exists
   anywhere in the system to go stale, and nothing is adapted from anyone else's write-ups — the prose is
   ours because the template is ours.
2. **Physics and history only. Never prediction (D3).** *"Deep water bodies lose heat slowly and typically
   freeze weeks after nearby shallow ponds"* is ours to say. *"This will be frozen by mid-January"* is
   not. The line between them is the one hazard decay had to walk, and it needs the same care here — a
   caption feels casual in a way that invites over-claiming.
3. **Every clause traces to a stored number, and every clause is optional.** No depth ⇒ no depth clause.
   Most of the 116k will render a one-clause caption or none. That is the correct outcome, not a coverage
   failure to paper over.
4. **Provenance discipline carries through from A06a.** A modeled depth's clause must read as an
   estimate. If the number is a 90 m-DEM guess, the sentence built on it cannot sound like a
   depth-sounder transect.

**Shape:** `[size] [depth → freeze-timing tendency] [elevation → relative freeze order] [fetch → wind
exposure tendency]`, each independently omittable.

**Illustrative output** (generated, not written):

> 1,688 acres, about 5 × 1 miles. At a measured 91 m maximum depth it is among the deepest in Vermont —
> deep water holds heat, and water bodies like this typically freeze well after nearby shallow ponds. Its 8 km
> axis runs NNE–SSW, leaving it exposed to northerly wind.

Every clause there is a lookup plus a threshold. None of it needs a person.

---

## §4 — Curated boost for known destinations

**Founder call: no new flag.** Use `curatedBoost`. The reasoning is worth recording: a separate
`isDestination` boolean *and* a `curatedBoost` number would be two knobs expressing one idea, and within
a season nobody would remember which governs what. One concept, one maintenance surface.

**Task:** the seed list and matching script from §2.3a set the boosts through the existing Phase 07 admin
path. Same script, two outputs — which is why they're specified together.

**Cross-check the two source lists against each other.** Where the scraped community corpus's
most-discussed bodies and the surveyed regional destinations *agree*, we have high confidence. Where they
**disagree** is the interesting part: a spot the community talks about constantly that no atlas lists is
a discovery signal; a listed spot nobody discusses may be listed for scenery rather than ice.

**Long-term:** D49 already plans for popularity to feed `displayScore` once we have our own report
volume. These manual boosts are a **cold-start seed with a retirement path**, not a permanent registry —
another argument against giving them their own flag.

---

### §4.2 — Profile richness feeds prominence (founder call, 2026-08-01)

> *"Maybe we just really deprioritize any water bodies for which we don't have bathymetry, put-ins,
> etc? Like having more **kinds** of body profile data should maybe automatically boost prominence on
> the map, in a similar way to how we boosted the visibility of water bodies that appear in our training
> corpus."*

Filed here rather than in its own phase for the reason the founder gave: **this rides the ETL pass
A06c is already making.** A `displayScore` change means recomputing `minVisibleZoom` across all
116,070 bodies and rebuilding the A01 cell index, and doing that twice would be the mistake.

### The question it answers, and the one it doesn't

The founder's starting instinct was to consider **dropping unnamed bodies** — the map feels crowded,
and a lot of what's stored will never be skated. Measured against the corpus (8,000-body sample,
2026-08-01), that turns out to be the wrong lever:

| Prominence | Named | Unnamed |
| --- | --- | --- |
| **z ≤ 10** (regional browse) | 201 | 122 |
| z 11–12 | 305 | 2,746 |
| z 13+ | 33 | 4,593 |

**92% of the corpus is unnamed**, so "drop unnamed bodies" is very nearly "drop the corpus." And D49
is *already* doing the filtering: at regional zoom the split is 62% named, and named bodies average
**529,301 m²** against unnamed **13,986 m²** — 38× larger. The crowding at z13+ is unnamed ponds you
only see zoomed right in, which is arguably correct behavior rather than a bug.

So the answer is not subtraction. It is that **prominence should reward how much we know about a
body**, which is additive, reversible, and self-correcting: a pond nobody has documented stays quiet
until someone documents it, and then it surfaces. It also makes the map reward contribution, which is
the behavior this product wants most.

### The shape

Additional `displayScore` terms, weighted by how much each signal says about whether a body is worth
a skater's attention:

| Signal | Weight | Why this weight |
| --- | --- | --- |
| Has a real name | **+1** | Weak but real: someone cared enough to name it. Near-free, since it's already on the row. |
| Has bathymetric contours (A06b) | **+2** | A state surveyed it, which is itself a statement that the water matters. |
| Has a depth (A06a, any rung) | **+1** | Weaker than contours — most of it is modeled. |
| Has **derived** put-ins (A06d) | **+2** | Access exists and we found it. |
| Has **official/moderated** put-ins (A06d) | **+4** | A human confirmed you can get on the ice here. The strongest static signal we have. |
| Has hazards or reports on record | **+3** | Someone has actually been there — the only signal that is evidence of *use* rather than of data. |

Weights are illustrative and belong in the `@skating/core` "signs locked, numbers tunable" family
alongside the existing D49 constants, surfaced read-only on the Phase 07-2 tuning page.

### Three things to get right at build

**Reports and hazards are a different kind of signal from the rest**, and probably want to stay
separate rather than being one more term. Every other row is *static metadata we imported*; report
volume is *evidence of use*, and D49 already plans for popularity to feed `displayScore` once there's
enough of our own. Folding them together now risks a cold-start problem where the seeded corpus
permanently outranks anything a community actually discovers.

**This must not silently bury bodies.** Prominence is a *boost*, never a penalty: a body with no
profile data keeps exactly the `minVisibleZoom` it has today, and richer bodies rise past it. Framing
it as "deprioritize the empty ones" and implementing it as a subtraction would push already-obscure
ponds below the discoverability floor — and the founder's own stated worry, *"I'd hate to not have a
body someone cares about"*, is precisely the thing that would break.

**It interacts with `curatedBoost` (Workstream 4 above) and should not duplicate it.** The curated
seed is a cold-start hack with a retirement path; this is the durable mechanism meant to replace it.
Best read as: curated boosts are what we assert before we know anything, and profile richness is what
takes over once we do.

---

## §5 — Per-body summary cards on the map

**Moved into this phase by founder call, 2026-07-30**, from the roadmap's *Design sketches for deferred
items*, where it had sat since 2026-07-21 — *"it's about time we took care of that."* It belongs here
rather than anywhere else because this is the phase about **what we can say about a water body without opening
it**: §1–§3 answer that from geometry and third-party data, and this answers it from our own reports.

**The ask.** At suitable zoom levels, surface a compact card or label over *unselected* bodies with the
at-a-glance basics, so the map stops being a field of anonymous polygons you must click one at a time.

### §5.1 — What goes on the card (founder call, 2026-07-30)

**Active report counts and types only.**

| On the card | |
|---|---|
| Water body name | already available |
| Recent report count | within a "recent" window (§5.4) |
| Active hazard types | the top few, as icons or short labels |

**Explicitly *not* on the card:** recurring / "potential hazard" advisories from
[A05c](./A05c-hazard-memory.md). That was asked and answered at A05c's scoping: this surface sits
closest to the map, where D3 pressure is highest, and a history line rendered over an unselected polygon
is one step from reading as a live condition. Recorded there as worth revisiting — *"likely open water"*
or *"frequently pressure ridges off the eastern shore"* would genuinely help someone judge a water body with no
recent reports — but deliberately, later, and not inherited by default.

**A consensus quality signal ✅ is in — as a mark, not a word (D86, founder call 2026-07-31).** See
[open question 5](#5--the-consensus-quality-signal-ships-as-a-graded-mark-d86), which reverses this
doc's own recommendation to defer it.

### §5.2 — Denormalized on write, not aggregated on read

The shape from the original sketch stands, and **A01 changed the argument for it rather than against it**:
a viewport read is now bounded (the ladder grid replaced the geospatial component), so aggregating per
read is no longer a crash risk — just a cost proportional to bodies × reports on every map pan. The
denormalized shape still wins, and now it wins on cost rather than on survival.

**`waterBodies.summary`** — `{ recentReportCount, topHazardTypes[], latestReportAt, updatedAt }` —
maintained on write, generalizing the Phase 04 contribution-counter pattern
(`lib/contributionCounts.ts`). Bumped by `reports.create`, moderation transitions, and hazard
create/confirm/archive. Swept by a cron for time decay, because the counts are inherently time-windowed
and go stale without a tick.

### §5.3 — It renders nothing when there is nothing to say

The old deferral trigger was *"do this when there's enough report density that a summary is non-empty for
most bodies"* — otherwise it's a field of blank cards. **That trigger is retired by a design rule rather
than by waiting:** a body with no recent reports and no active hazards gets **no card at all**, not an
empty one. So the feature is harmless to ship into a sparse corpus — it simply shows up on the water bodies
people are actually using, which is precisely the signal a browsing skater wants.

**Founder check, 2026-07-31:** *"The card would still show the body's name, right? If it has one. If it's
just 'Pond' and has no reports we probably shouldn't bother."*

**Yes — and that second sentence is the rule, stated more precisely than this section had it.** The name
is always on the card when there is a card. What the founder's phrasing adds is that **the name is not by
itself a reason to draw one**:

| Body | Card? |
|---|---|
| Named, has recent reports/hazards | **Yes** — name + counts + types |
| Unnamed *or* generically named, has recent reports/hazards | **Yes** — activity is the trigger, and a skater still needs to know *something is happening there*. Falls back to the map's existing label behavior for the title. |
| Named, no recent activity | **No card.** A name alone is not news, and the basemap already labels prominent bodies. |
| Unnamed, no recent activity | **No card**, emphatically. |

So the trigger stays **activity**, not name — but the generic-name case the founder raises is worth a
build note, because "Pond" is not hypothetical: OSM's Northeast water layer is full of bodies named
literally `Pond`, `Mill Pond` and `Beaver Pond`, several within a few miles of each other. A card reading
just **Pond** is worse than no title at all — it looks like a bug and it's ambiguous even to a local.

**Two things follow:**
- **Disambiguate the way the Phase 05 feed card already does** — name plus town, which was chosen for
  exactly this reason. *"Beaver Pond · Marshfield"* is useful; *"Beaver Pond"* is not. Reuse that
  formatter rather than writing a second one, so the two surfaces can't drift.
- **A body with no name at all still gets its counts**, because the card's job on an unnamed body is to
  say *someone skated here* — which is arguably more valuable there than on a water body everyone knows.

### §5.4 — The sub-questions to settle at build ✅ *all four answered at the A06c-2 build, 2026-08-09*

> - **What "recent" means:** `SUMMARY_RECENT_DAYS = 14`, the same window the feed and report list use.
> - **Rendering:** a MapLibre **`symbol` layer** (founder call), which buys collision detection for
>   free — a card that would overlap a hazard pin simply does not draw. The cost is that D86's mark is
>   dot characters rather than styled elements; the agreed escape hatch if that proves too little is
>   HTML overlays for the *selected* body only.
> - **Interaction with `minVisibleZoom`:** the card layer re-states the filter `listInViewport`
>   already applies server-side. Belt and braces on purpose — a quiet water body acquiring prominence by
>   having been skated once would be reported as "the map is broken" rather than diagnosed.
> - **Season scoping:** applied in `lib/bodySummary.ts` alongside the window. This *is* the one line
>   §5.4 predicted would be forgotten, and a convex test pins it.


- **What "recent" means.** Probably the same freshness window the feed and the report list already use,
  rather than a fourth number.
- **Rendering:** a MapLibre `symbol` layer with data-driven zoom filters, or HTML overlays? Symbol layers
  keep it inside the style and scale better; overlays are easier to make accessible and to style richly.
- **Interaction with `minVisibleZoom` / `displayScore` (D49).** Cards must not fight the existing
  prominence scoring — a water body suppressed at this zoom should not acquire a card that reintroduces it.
- **Season scoping (A05a).** The count is a current-season count; a card must never carry last winter's
  numbers into November. This is one line, and it is exactly the line that gets forgotten.

---

## §6 — Record history and import observability

*Added 2026-07-31 from the A06a review (founder call: fold it in here rather than into its own phase).
Both halves answer the same question — **what happened to this water body, and who or what did it** — and both
are cheap because the data already exists and is simply never read.*

### §6.1 — A per-body activity timeline on `/admin/water/$id`

Linear-style: a tight, blame-attributed
list at the bottom of the editor. **This is a UI component and no backend at all** —
`moderation.listActions` already takes `targetType: 'waterbody'` + `targetId`, reads `by_target` newest
first, and resolves the actor. Every human write to a body already lands there: depth, curated boost,
sample points, sub-area create/redraw/rename, put-ins, features. Nobody has ever been able to look at it,
which is why five mis-matched bodies from the Phase-02b seed stayed invisible until A02 built a screen.

Two gaps to close as part of §6.1, neither large:

- **Before *and* after.** An audit row records what a field *became*, so the log can answer "who changed
  this" and never "changed it from what". `setDepth` / `clearDepthOverride` already write a `prev` object
  into their metadata (A06a review); extending that convention to the other body mutations is a few lines
  each and is what makes an undo affordance possible later. Undo itself is **not** in scope — read the
  old value and re-enter it, which is one click short and zero new invariants.
- **ETL writes are unaudited**, so the timeline is human-only until F2.

### §6.2 — Store an ETL run summary instead of printing it

Every loader we have (`etl`, `admin-areas`,
`lake-depth`) computes a genuinely useful summary — match rate, rejects by reason, un-gated matches,
overrides held, contested merges — and writes it to a terminal that scrolls. There is no way to answer
"how did the last import go", "is coverage better or worse than last time", or "which water bodies did it
decline" without re-running it.

One row per run — source, target deployment, started/finished, the counts, and a bounded sample of
itemized rejects — written by the loader through an internal mutation. **Not one row per body**: an 8k-row
audit trail per run is a different feature with a different cost, and the per-body question is answered by
the depth provenance already stored on the row. An `/admin/imports` page then lists runs and drills into
one, which also gives §6.1's timeline its ETL half ("HydroLAKES filled this mean on 2026-08-12").

Sequencing note: §6.2 wants to exist **before** the A06a depth run, not after — the first real run is the
one whose numbers matter most, and it is also the run whose LAGOS-US findings (§5b of that runbook) want
a durable home.

---

## The run history — §6.2 as built

*Built 2026-08-02, immediately before the A06c data campaign's first pass, on the founder's ask to
document failures and show the campaign's stats on the admin dashboard. Three deltas from the text
above, one of them a genuine addition to the spec.*

**The addition: `stages`, the full path.** The spec asked for *"source, target deployment,
started/finished, the counts, and a bounded sample of itemized rejects"* — all of which describe the
**load**. The founder asked instead for the whole path to be visible, which turned out to be the more
useful shape by some distance, because the interesting questions cross stage boundaries. "The body
count dropped 4% — did OSM change, or did our classifier?" is answerable only when the polygon count
going *into* the transform sits beside the body count coming out, under the extract's build date and
checksum. A run row now carries one entry per step — archived extract (resolved Geofabrik URL, build
date, size, our sha256, whether the published md5 verified), `osmium` filter (the exact command),
transform (features in / imported / dropped-by-type / skipped / depth-tagged / densest ring), load
(batches applied and failed, inserted, updated) — and `/admin/imports` renders them as an ordered
chain. Nothing downstream had ever read `fetchExtract`'s manifest before; provenance stopped at "an
OSM extract".

**`campaignId`.** Five state extracts are five loader invocations and five rows, but one canonical
update, and *"how did the last import go"* is a question about the update. The page totals the most
recent campaign and — deliberately — never shows it as clean while any member is `failed` or still
`running`.

**Coverage as a rate with a ledger, added on the founder's second ask.** Every loader already
computed a coverage percentage and printed it; none of them stored it, and the first cut of §6.2 kept
only free-form counts. `coverage` is now structured — `{ unit, eligible, covered, omissions[] }` —
because **a count cannot be wrong**: "9,981 stamped" reads as complete whether the corpus is 10,000
or 116,070. The load-bearing part is the ledger: `eligible − covered` minus the stated omissions is
rendered as **unexplained**, which is the line between *"107,970 water bodies are below HydroLAKES' 10 ha
floor"* (a documented limit) and *"107,970 water bodies went missing"* (a bug). A totals-only summary
renders those identically. The denominator is chosen to keep declines visible — the water ETL counts
polygon features the filter emitted, not bodies the transform kept, so "dropped as a river" stays in
the ledger instead of vanishing from it.

**All eight loaders are wired**, not just the water ETL: `canonical_water`, `osm_depths`,
`admin_areas`, `lake_depth`, `elevation`, `wind_climate`, `bathymetry_coverage`, `region_stats`.
Each invocation inserts a new row, so re-running one loader leaves the previous run beside it to
compare against.

**The acquisition steps are logged too**, added on the founder's third ask — and they are the half
that matters most, because a loader can only ever report on what it was handed. Five more kinds:
`raw_archive` (a `.raw/` archive populated from a third party, one row per source),
`r2_mirror` (the push that makes an archive durable), `bathymetry_join`, `bathymetry_build`,
`bathymetry_tiles`.

Three things this needed that the loader path did not:
- **A `record` CLI.** `scripts/lib/mirror-r2.sh` is bash shared by both archive mirrors; giving it a
  Convex client would have meant rewriting it in TypeScript for no other reason. It now pipes one
  JSON payload to `pnpm --filter @skating/run-log record`. The `rclone copy` outcome is captured with
  `|| rc=$?` rather than letting `set -e` kill the script, so a **failed** push is recorded as failed
  instead of vanishing — the outcome most worth knowing is the one that used to leave no trace. Object
  and byte counts are read back out of the bucket *after* the push, so they describe what is actually
  there.
- **`importRuns:restamp`.** `start`/`finish` stamp the server clock, which is right for a live loader
  and wrong for a historical run. Deliberately a separate mutation, so the ordinary path cannot set
  its own clock.
- **`backfill-archives`.** The raw archives were populated 2026-07-31, before this table existed, and
  the question *"when did we last populate these buckets"* would otherwise have been answered with
  silence — the same answer it gave before. Ten rows reconstructed from the manifests the fetchers
  wrote at the time; nothing invented, and what it cannot know it does not claim (a manifest records
  when a fetch *finished*, so there is no duration and the page shows none). It also re-checks each
  archived file still exists at its recorded size, and says so in a note when it doesn't — otherwise
  the reconstruction would cheerfully record a clean historical fetch for files that are gone.

**The gap the join/build wiring closed.** `bathymetry_build`'s drop ledger was the largest blind spot
in the pipeline: the join matches far more water bodies than the build can draw (2,437 matched → 2,022
drawn), every drop already had a reason attached, and all of it went to a terminal. Both stages now
itemize every rejection and state coverage with the reasons as omissions.

**Still not covered: `scripts/basemap`.** Bash + rclone pushing tiles to R2; it never writes to
Convex and populates no part of the data model. The `record` CLI makes it technically possible now —
the mirrors take exactly that route — so this is a scope decision rather than a limitation.

**A latent bug the wiring surfaced.** `load-depths` guarded on a bare `process.env.CONVEX_DEPLOYMENT`,
which is unset in normal use (the deployment lives in `packages/convex/.env.local`) — so `isDev` was
false, the third clause of the guard was false, and **the non-dev refusal never fired**. Replaced
with the shared `resolveDeployment`, which fails closed.

**A `running` row is a finding, not a transient.** The row is opened *before* the first batch, so a
loader killed halfway leaves a record naming what it was doing. The UI says *"no finish recorded"*
rather than *"in progress"*, because the row genuinely cannot tell a live loader from a dead one and
should not assert either.

**The loader stopped dying on one bad batch.** A five-state run is ~830 `convex run` calls and ~40
minutes; aborting at batch 700 over one malformed body threw away the wall clock for nothing (the
upsert is idempotent, so the *work* was never lost). Isolated batch failures are now itemized on the
run row — named by their first body's `externalId`, so "which water bodies did it decline" survives the
scratch files — and the load continues; **five consecutive** failures still abort, because that is a
schema mismatch or a dead deployment rather than bad data, and grinding through 600 doomed batches
would turn a clear error into a slow one. A run that skipped any batch closes as `failed` and exits
non-zero: getting to the end is not the same as succeeding.

Where it lives: `importRuns` table + `convex/importRuns.ts` (internal writes, admin-only reads);
`scripts/run-log` (`@skating/run-log` — the shared `RunLogger`, deployment resolution and manifest
reader every loader wraps its work in); `scripts/etl/run-canonical.sh` (the whole pass as one
command, so the flags that carry provenance can't be the ones that get dropped);
`/admin/imports`.

**The one rule the implementation bends to.** Bookkeeping never breaks the thing it books — every
call the `RunLogger` makes into Convex is swallowed and warned about. An import that died because
its history row could not be written would be strictly worse than the printed summaries this
replaces.

## Out of scope / explicitly not doing

- **Hand-maintained per-body prose** (D70) — replaced by Workstream 3.
- **Per-body archival photos** (founder call) — the photos that matter come from reports and hazards.
  Access-point photos are A06d's business: infrastructure, not conditions.
- **Blending weather providers** (D74) — one physics source, deliberately.
- **In-app satellite imagery** — deferred with a stated trigger (§2.3), no longer *blocked*.
- **MerrySky** — a frontend over data we already have.
- **Rivers** — still deferred (D4). §1.2/§1.4 assume a still-water polygon and would produce meaningless
  output on a reach; the function contracts must say so.

---

## Sequencing — and the one time-sensitive item

> **§1.1 (elevation) should land before the A06a depth ETL is run.**

That loader is written and tested but **has not been run yet** — it's waiting on three third-party
downloads plus a license/column confirmation. Elevation is a per-centroid lookup against a free
endpoint. Folding it into that same run costs one column; doing it afterwards costs a **second full pass
over 116,070 bodies**. This is the only hard ordering constraint in the phase, and it expires the moment
someone runs that loader.

Everything after is preference:

1. **§1.1** — before the depth run. ⏰
2. **§1.2–§1.4** — pure geometry, no external dependency, testable in isolation. **These ride a different
   pass** (D85): they're computed in `scripts/etl`'s transform from the pre-simplification geometry, so
   they need a **canonical water re-import**, not the depth run. Two passes, different cargo — the
   inventory is in [A06a's ordering gate](./A06a-body-depth.md#before-the-etl-runs--the-ordering-gate).
3. **§1.5 + §3** — captions need the deciles; both are small once §1 is in.
4. **§2** — link generation. Only §2.7 touches the schema. Fast, visible, high value-to-effort.
5. **§2.3a + §4** — the proving run and the boosts, one script.
6. **§2.5 + §2.5b** — NWS alerts (the one genuinely new external integration here, separable from everything
   above) and the short forward forecast. **Do §2.5b first**: it is a parameter change and a slice on a
   call we already make, so it ships in an afternoon and it is the half a skater notices. The zone-stamp
   import (open question 2) is the long pole in §2.5 and shouldn't hold either back — the state rung
   covers v1 while it lands.
7. **§5** — the summary cards. Independent of §1–§4 (it reads our own reports, not derived geometry or
   third-party data), so it can run first, last or in parallel. The only ordering note is that its
   write-path counters touch `reports.create`, so it wants a quiet moment rather than the middle of
   another phase's changes there.

**A06d (access points) is independent of all of this** and can run in parallel or after.

---

## Open questions — all answered 2026-07-31

### 1 — Fetch profile at **16** bearings

> *"I agree with 16, but I'm open to 18 since that divides evenly into 360° if that is helpful in any
> way?"*

**16, and the divisibility intuition is right about the wrong number.** 18 does divide 360 evenly — into
20° steps — but so does 16, into **22.5°**. Every integer divisor of 360 divides it evenly; 16 just lands
on a fraction, and a fraction is not a problem for a float. There is no arithmetic anywhere in this
computation that prefers whole degrees.

**What 16 buys that 18 doesn't** is the reason to keep it: 16 bearings are the **compass points** —
N, NNE, NE, ENE, E … — which is both how weather APIs report wind direction and how skaters describe it.
Bucket *k* has a name, and the caption writes itself: *"exposed to northerly wind"* is a table lookup
rather than a rounding decision. At 18 the buckets are 20° apart and land on 20°, 40°, 60° — none of which
is a compass point, so every caption needs a second mapping from our buckets back to the names people
actually use, and that mapping is lossy in both directions.

The precision difference is negligible either way (11.25° vs 10° of worst-case angular error, against a
centroid-based figure whose real uncertainty is far larger — see §1.4's stated limitations). **Take the one
that speaks the same language as the wind data.**

### 2 — NWS alerts at **zone precision**, with state as the fallback rung

> *"I'd love to do zone precision for v1 if we can."*

**In for v1**, and the "if we can" is the right hedge, so here is what it actually takes.

The obstacle this doc named was *"a zone→body mapping we don't have."* That mapping is obtainable: NWS
publishes its forecast and county zones as **public geometry** (`/zones` on `api.weather.gov`, plus
downloadable shapefiles), so it is the same shape of work as the Phase 05 `adminAreas` import — polygons
in, point-in-polygon at ETL, a stamped id per body. We have built this exact thing once already.

**So the plan is a ladder, not a choice** — the same discipline as A06a's depth sources:

| Rung | Basis | When it applies |
|---|---|---|
| 1 | **Zone** — body stamped with its NWS forecast zone at ETL | Whenever the stamp exists |
| 2 | **State** — via the existing `states[]` field | Any body the zone import missed, and any state before its zone pass has run |

Rung 2 is the v1 fallback and it is **already specified and cheap**, so a slipping zone import cannot
block the feature — it just means some bodies over-show for a while, which was the acceptable v1
behavior anyway. Build the state path first, then stamp zones; the alert-matching code reads whichever
rung is present.

**Two things that don't change:**
- **Polling is still per-state** (`/alerts/active?area={state}` — a handful of calls on a cron). Zone
  precision is about *matching* alerts to bodies, not about fetching more. The read cost stays independent
  of corpus size, which was the whole point.
- **Over-showing stays the safe direction.** When zone data is ambiguous or an alert covers a partial
  zone, show it. A skater seeing a warning that turns out to be for the next valley loses nothing.

**Confirm at build:** NWS alerts carry affected zones in `properties.affectedZones` as zone URIs, and
some alert types are issued by county (SAME/FIPS) rather than forecast zone. Handle both id spaces or the
match silently misses a class of alerts — the failure mode is invisible, since a missing warning looks
exactly like no warning.

**As built (2026-12-27, D510): by area at the page, with no stamp.** The zone rung was never stamped. What
the build found, against live alerts for the five states on 23 and 27 December:

- **A zone-coded alert's SAME numbers undo its precision.** An alert for *Coastal Rockingham* (a Wind
  Advisory in the feed read; the strip's event filter drops that product, and a High Wind Warning is coded
  the same way) lists the zone (`NHZ014`) and the county it lies in (`033015`); matching a body on either id
  would show it to all of Rockingham County. Only the UGC ids are read (`NYZ034`, `MAC005`).
- **River Flood Warnings carry their own outline**, five to nine vertices around a gauge's reach, and are coded
  to whole counties. The outline places them; all 66 live on 27 December had one.
- **A state's poll brings its neighbors' zones.** New York's 28 alerts on 27 December named Connecticut, New
  Jersey and Vermont zones. A body reads only its own states' zones.
- **Zone shapes are small until the coast.** Southern Grafton is 171 positions; Coastal Hancock is 439
  islands and 17,928 positions (2 MB as sent). Stored shapes are simplified to about 110 m and trimmed to five
  decimal places; one still too large is held without a shape, and its alerts are shown.
- **`/zones?include_geometry=true` returns no geometry** on the collection; each zone is fetched by id.
- **Rules that changed from this section:** rung 1 no longer "wins outright" over the state, since there is
  no rung: every alert is first one of the body's states' (the poll's key), then kept or left off by its own
  area, and anything unplaced is kept. The job's run counts gain `zonesFetched` and `zonesFailed`, named
  only on a poll that fetched or failed one.

### 3 — Elevation **blocks** the A06a ETL run ✅

> *"Definitely block A06a ETL run until we're ready for elevation."*

Recorded in A06a itself as a hard gate — see
[*§Before the ETL runs*](./A06a-body-depth.md#before-the-etl-runs--the-ordering-gate) — with the
escape hatch stated (run alone, accept a second pass) so the decision stays reversible under season
pressure rather than becoming a rule nobody can override. The founder's phrasing was *"until A06c is
complete,"* deliberately more conservative than *"until §1.1 is built,"* and A06a's gate carries the
inventory of what else wants to ride a pass.

### 4 — The seed list gets founder review before boosts are applied ✅

> *"Sure, I'm happy to look over the seed list first."*

So `scripts/seed-satellite` is **two commands, not one**: a `--dry-run` that emits the proposed matches
(and the ambiguous ones) as a reviewable file, and an apply step. This is the same shape as the other
`scripts/` tools' `--prod` guard — a human between the computation and the write — and it means the
ambiguous-match report has somewhere to be read rather than being a console warning that scrolls past.

**What review is actually for**, worth stating so the pass isn't perfunctory: not verifying that
"Lake Willoughby" matched a row called Lake Willoughby, but catching the two cases the script can't judge
— a destination that matched the *wrong* body of a similar name in the wrong town, and a destination
with **no** match, which is the interesting one. A well-known skating water body absent from a 116,070-body
corpus means either a naming mismatch or a genuine gap, and both are worth knowing before the boosts go
in. Log every unmatched entry by name; that list is short and it is a to-do.

### 5 — The consensus quality signal ships, as a **graded mark** (D86)

> *"I'm open to showing consensus quality signal on the cards! If everyone who writes a report says 'It's
> awesome' then I'd love to surface that. But maybe instead of writing the word 'Awesome' or 'Great' or
> whatever, we could show some kind of symbol or fill-bar or dots or something."*

**This reverses the recommendation above, and the founder's instinct closes the exact gap that made me
recommend deferring.** My objection was that *"a single word summarizing how good the ice is here is a
safety claim wearing a summary's clothes."* That objection is about **words**, and the founder's answer
removes the words:

> **D86 — Aggregate quality renders as a graded mark, never as a word.**
> Three or four filled dots is legible at a glance and is unmistakably *a summary of what people said*.
> "Great" is a sentence the app appears to be asserting, on a surface where a skater is deciding whether
> to drive.

**Why the mark is safer than the word, precisely.** A word has a referent — "Great" is a claim *about the
ice*. A mark's referent is whatever the legend says it is, and we control the legend: **"how recent
reporters rated it."** The dots are a rendering of our own users' ratings, which is a fact about the
reports, and facts about reports are what §5.1 already established the card may carry. Same class of
content as the count next to it.

**The shape to build (first stab — finesse expected):**

- **Four dots, filled left-to-right** — enough resolution to distinguish "people liked it" from "people
  didn't," not enough to imply a measurement. A continuous fill bar reads as a gauge, and a gauge reads
  as an instrument reading; discrete dots read as a tally, which is what this is.
- **Derived from the existing thumbs**, not a new rating field. Phase 06 already built polymorphic thumbs
  on reports and hazards, and Phase 04's contribution counters are the pattern for maintaining the
  denominator. **No new user-facing input**, which is most of why this is small.
- **A quorum floor, and it is the load-bearing rule.** Below ~3 rating reports in the window: **no dots at
  all**, not a low score. One person's opinion rendered as a consensus mark is the single worst failure
  mode here, and it fails silently — the mark looks identical whether it summarizes 1 report or 40. This
  is the same denominator discipline **D78** applied to recurrence claims, and it applies for the same
  reason.
- **Season-scoped and window-scoped** like the counts beside it (§5.4) — a mark that carries last winter's
  consensus into November is worse than no mark.
- **Never a fifth-dot ceiling effect.** If everyone loves everything, the mark stops discriminating.
  Watch this once there's real data; it may want to be relative to the corpus (the §1.5 `regionStats`
  pattern) rather than absolute.
- **Accessibility is not optional here.** Dots must carry a text alternative — *"rated 3 of 4 by 12
  recent reports"* — which is also, usefully, the honest long form: it names the denominator that the
  glanceable version omits.

**Still deferred, and now clearly separable:** the [A05c](./A05c-hazard-memory.md) recurrence line
(*"frequently pressure ridges off the eastern shore"*). That one is deferred because it is **history
presented as a tendency**, which is a different and harder problem than aggregating explicit ratings. The
two were bundled as "the D3-sensitive half of this card"; the founder's mark-not-word answer separates
them, because a recurrence claim has no equivalent word-free rendering — its whole content is the claim.

---

## Where the tuning constants live

> **Founder, 2026-07-31:** *"If we can store these tuning constants somewhere in the admin dashboard that
> would be cool, but I'm also okay with requiring a redeploy."*

**Redeploy, and the Phase 07 posture holds unchanged** — but the answer splits cleanly in two, and the
split is what makes it easy to live with:

| | Where it lives | Changing it |
|---|---|---|
| **Constants** — `SATELLITE_MIN_AREA_SQM`, the fetch bearing count, the quality-mark quorum, the recency window, A06d's association radii | `@skating/core`, in code, with tests | **Redeploy.** Visible in the Phase 07-2 tuning control-room as read-only. |
| **Per-row data** — `satelliteImagery: 'auto'/'on'/'off'`, `curatedBoost`, operator depth, `referenceLinks` | The row | **Edit in the admin UI**, effective immediately |

**Why not move the constants.** Phase 07-2 built the control-room read-only on purpose: a constant in code
is version-controlled, reviewable, and **covered by tests that fail when it's wrong**. A constant in a
database row is a value someone changed at 11pm with no diff, no test and no record — on a product where
several of these constants feed safety math. The redeploy isn't friction to be removed; it's the review.

**What's already true and worth knowing:** the constants are *visible* in the tuning control-room today,
so the dashboard answers *"what is this set to?"* — which is the question you actually have most of the
time. Only *"change it right now"* requires a deploy, and none of these constants is one you'd want to
change in a hurry.

**The one class that could reasonably move later** is A06d's OSM association radii (the ~250 m parking
rule), because those want *iteration against real output* rather than judgment — the loop is
change-and-look, not change-and-reason. If that turns into a real annoyance during the ETL tuning pass,
the honest fix is a script flag, not a database row: the tuning happens at ETL time, where a CLI argument
is already the natural knob and the chosen value ends up in the runbook.

---

## Appendix A — Ice-science reading list

Recorded as a research asset for a future pass (founder ask: read these and see whether anything should
change our hazard taxonomy, decay signs, or freeze-timing copy). **In-app guides remain deferred** —
this is source material, not a feature.

| Work | Relevance to us |
|---|---|
| Michel, B. & Ramseier, R.O. (1971), *Classification of River and Lake Ice*, Canadian Geotechnical Journal | The academic taxonomy behind our **16 canonical hazard type keys**. Worth citing in [`docs/hazard-decay-and-lifecycle.md`](../../docs/hazard-decay-and-lifecycle.md). |
| Ashton, G.D. (1989), *Thin Ice Growth*, Water Resources Research | Early-season growth rates — directly relevant to Workstream 3's freeze-timing clauses and to D56 decay. |
| Gow, A.J., Ueda, H.T. & Ricard, J.A. (1978), *Flexural Strength of Ice on Temperate Lakes*, CRREL Report 78-9 | Load-bearing physics — the basis for any thickness guidance, and therefore for our decision **not** to give any. |
| Fransson, L. (2009), *Ice Handbook for Engineers* v1.2, Luleå University of Technology | General engineering reference. |
| Tsai, V.C. & Wettlaufer, J.S. (2007), *The Formation of Lake Stars*, Physical Review E | Radial melt patterns — a surface feature skaters see and may report. |
| Taberlet, N. & Plihon, N. (2021), *Sublimation-driven Morphogenesis of Zen Stones on Ice Surfaces*, PNAS | Sublimation and surface morphology. |

Plus the standing practical reference already cited throughout `plans/` — Bob Dill's lakeice site, still
the most useful single source for skater-facing ice behavior.

> **Link, don't rehost.** The CRREL report is US-government work and freely distributable; the 2007 and
> 2021 journal papers are **not** ours to mirror.

---

## Appendix B — Regional communities

Recorded for three purposes with different timelines and different legal footing:

**(a) Outreach** — where the people we're building for already are; the list to work through when it's
time to pitch the app publicly.
**(b) Corpus candidates** — for vocabulary and training work. The Q8/L5 gate applies to **ingestion and
republication**, not to reading; the VT group already seeded our existing corpus.
**(c) Distribution via Strava** — the cheapest channel we have, and **already built**. Phase 08 pushes
activities to Strava; regional wild-ice Strava clubs are exactly where those land in front of exactly our
users. A skater who pushes a session into a regional club is doing our marketing.

| Region | Community | Platform | Notes |
|---|---|---|---|
| General | Nordic Ice Skating | Facebook | Moderately active |
| New England | New England Nordic Skaters | Facebook | Regional |
| New England | Wild Ice Vermont and New Hampshire | **Strava club** | Very active — the (c) target |
| Maine | Maine and NH Skating and Ice Report | Facebook | Reports + photos; also serves NH |
| Maine | Maine Wild Ice Skaters | **Strava club** | Active |
| New Hampshire | NHNordicSkating | Google Groups | Email archive, frequent |
| New York | ADKNordicSkating | Google Groups | Adirondacks |
| Vermont | VTNordicskating | Google Groups | Very active — **our existing scraped corpus** |
| Vermont | Vermont Nordic Skating | Facebook | Companion to the above |
| Québec | Patinage sur Glace Sauvage / Nordic Skating Québec | Facebook | Montréal; relevant only if we cross the border (note the NWS gap, §2.5) |

**§2.6's mapping uses this table:** VT → VTNordicskating, NH → NHNordicSkating, NY → ADKNordicSkating,
ME → the Maine/NH Facebook group. The Google Groups have searchable public archives, so they get a
*search* URL carrying the body name; Facebook groups get a plain group link, since their search is
neither stable nor reliably public.


---

## Relocated from the roadmap (2026-09-16)

*The roadmap entry for A06c / A06c-1 / A06c-2 as it stood before the 2026-09-16 rewrite, kept verbatim so nothing it said is lost. The roadmap now carries a one-paragraph summary; this is the long form.*

**A06c — Expanded water body profiles.** *(Split at kickoff 2026-08-02 into **A06c-1** — derived numbers —
and **A06c-2** — links, cards and observability. As scoped it was ~15 workstreams across schema, ETL,
two clients, a new external API, an admin surface and a corpus-wide re-score, i.e. one review surface
for all of it.)*

> **⏰ Its data gate is CLEARED as of 2026-08-09 (A07a-3).** Everything below that reads *"ETL passes
> not yet run"* was written before the data campaign. Against the loaded corpus today: **elevation
> 99.5%** (24,834 of 24,958, 3DEP, 98.2% at 1 m LiDAR), **wind roses 11,114 bodies** stamped from the
> archive (1,193 at the time this was written; widened to the 250 m gate and completed 2026-08-15),
> **depth 24.2% overall but 83–90% above 50 acres**, and **bathymetry coverage 2,057
> bodies**. The one number still outstanding is `regionStats:recompute`, which is the last pass of the
> campaign and gates only the **decile** copy (§1.5), not the rest of A06c-1.
>
> See [`phases/A07a-unified-corpus.md`](./A07a-unified-corpus.md) for the campaign's final state.

**A06c-1 — geometry stats, elevation, the caption, and profile-richness prominence.** ✅ **BUILT
2026-08-02** (branch `phase-A06c-1-lake-profiles`, merged as PR #38; the ETL passes ran in A07a-3)
— see [`phases/A06c-expanded-body-profiles.md`](./A06c-expanded-body-profiles.md) *§What the
A06c-1 build found*. New decision **D90** (wind exposure) plus **D85** and **D86** amendments, and **D184** (the §4.2 weights, re-derived).

**Six of the plan's own claims were false**, four of them caught by running the code against real
water bodies rather than fixtures — which is the finding underneath the findings, since every one of them
passed its unit tests:

- **The dimension-line method reported 2× the true width.** Hull diameter + perpendicular extent
  gives `2w` on an elongated rectangle, so a 5 × 1 mile water body would have rendered "5 × 2 miles".
  Replaced with the minimum-area bounding rectangle; Champlain now measures 106.3 × 14.8 mi against
  a published ~107 × 14.
- **`waterBodies.centroid` is not a centroid** — it is `pointOnFeature`, which falls back to a point
  on the *shoreline* whenever the bbox center lands outside the polygon. Willoughby's is ring vertex
  199; Champlain's sits 30.7 km from mid-lake. The fetch profile was casting rays from the shore, so
  7 of Willoughby's 16 bearings came back 0.0. `centroid` is deliberately left alone (drive-time and
  town stamps want it); a new `interiorPoint` serves weather sampling, the one consumer it hurt.
- **Fetch alone names the wrong wind direction (D90).** Founder catch. Measured at Willoughby: the
  winter rose is bimodal along the trough (19.4% SE, 16.1% SSE, 18.6% NW) with the E/NE quadrant
  blocked by the ridges — so exposure is `frequency × fetch`, and a water body with no rose says nothing
  about wind. New `scripts/wind-climate` against NREL's WIND Toolkit; GWA was rejected for having no
  documented API.
- **§4.2's prominence weights were ~13× the score's whole dynamic range.** A "+1 for a name" would
  have pushed every named body to the widest zoom bucket with all tests still green.
- **The plan's illustrative caption contradicted D25**, mixing acres and miles with meters and km.
- **`hasContours` had no data source** — A06b's join is a read-only query that stores nothing. Fixed
  at the founder's ask: a `bathymetryCoverage` side table records the **2,022** bodies that actually
  produced a contour line (not the 2,437 the join matched), keyed on `externalId` so it survives a
  re-import.

*The run order is now load-bearing and asserted:* canonical re-import → depth + elevation →
`regionStats:recompute` → wind rose → `backfillCells` **last**, because the §4.2 re-score reads
everything above it.

**A06c-2 — reference links, NWS alerts, the short forecast, the seed script, per-body summary cards,
and the per-body timeline.** ✅ **BUILT 2026-08-09** on branch `phase-n6c-2-links-cards` (off
`phase-n7-3-unified-corpus`; merged as PR #42 on 2026-08-10 — held unpushed at the time on purpose,
because a second session was mid-campaign against dev and a redeploy mid-pass is the one way to break
an otherwise resumable run). Tests green:
core 1,738+ · convex 1,141 · web 291+ · mobile 95 · seed-destinations 15. New decisions **D138–D142**.

Shipped: **§2** (Windy + the regional community archive, derived and stored nowhere), **§2.5** (NWS
alerts on a 15-minute cron, state rung of the zone ladder), **§2.5b** (the forward forecast), **§2.7**
(the one stored link, with its editor), **§2.3a/§4** (`scripts/seed-destinations`), **§5** (map summary
cards with D86's dots), **§6.1** (the per-body activity timeline), and mobile parity for all three
drawer strips through `openBrowserAsync` (D76).

**Everything satellite deferred to [A06e](./A06e-satellite-imagery.md) at the founder's ask
(D138)** — the Copernicus deep link, the `satelliteImagery` override and `SATELLITE_MIN_AREA_SQM` —
so the imagery story lands in one piece rather than a link one phase and a layer the next. That split
renamed the seed script to `seed-destinations` (**D139**), since the job it does today is Workstream
§4's boosts.

Carries the **D86 amendment**: the consensus dots read `reports.skateQuality`, not the Phase 06
thumbs, which measure whether a *report* was helpful rather than what the ice was like.

**What the build found — the plan's own findings had not reached its later workstreams:**

- **Workstream 2 was still built on `centroid`**, which this same plan proves in its finding 2 is a
  *shoreline* point (Willoughby = ring vertex 199; Champlain 30.7 km off mid-lake). A Windy link for
  Champlain would have opened 30 km away, silently, because a shoreline coordinate is a valid
  coordinate. Links and summary cards read `interiorPoint`; a test pins it.
- **§2.5b's cheap build is the wrong build (D140).** The forward hours were being discarded by the same
  filter that feeds `summarizeWeatherSince`, so widening it — the one-line version — would have put
  predictions into the decay multiplier, the bounty gate and the contradiction settle. The fetch now
  returns `{ past, forecast }` and D74 is a return type rather than a rule each call site remembers.
- **§5's counter is the wrong shape (D141).** Card counts are window- and season-scoped, so a report
  aging out has no event to decrement on, and the D86 mean cannot be maintained incrementally at all.
  Recomputed from a bounded index range, with a cron for the decay no write can catch.
- **§5 cannot be validated on dev**, which holds 1 report and 2 hazards. It ships correct and renders
  nothing anywhere. Founder call: build it, validate at A06d or device testing.
- **The corpus is 24,953 listed, not the 116,070 the plan says throughout** — including in P1 and P2, its two
  governing rules. The rules survive; every cost argument in the doc was measured on a corpus that no
  longer exists.

**A reveal flag, so nothing goes untested for being invisible (D142).** Founder ask after the build:
almost every surface here renders nothing on a corpus with one report, and a missing surface looks
exactly like a broken one. `PROFILE_REVEAL_ALL` states each absence instead — it never invents a
value, the revealed card mark is empty rather than computed, and it is **forced off against
production** whatever the constant says. Flip it to `false` before the season.

✅ **`regionStats` is populated** — 5 states × 5 metrics, recomputed over 24,953 bodies as the A07a-3
campaign's last pass (PR #41, merged after this branch was cut). So §1.5's decile clauses are **live**,
not dark: a caption can now say a water body is among the deepest in Vermont. This branch asserted the
opposite until it merged main; corrected here rather than left standing.


---

## Relocated from the roadmap (2026-09-16)

*The roadmap entry for A06c (the earlier 'scoped, unbuilt' entry that was never removed) as it stood before the 2026-09-16 rewrite, kept verbatim so nothing it said is lost. The roadmap now carries a one-paragraph summary; this is the long form.*

**A06c — Expanded water body profiles: derived stats, captions, and reference links.** 📋 Scoped 2026-07-30,
unbuilt — see [`phases/A06c-expanded-body-profiles.md`](./A06c-expanded-body-profiles.md); decisions
**D70** (derived-not-hand-maintained), **D71** (links generated, not stored), **D74** (one physics source
+ NWS alerts), **D75** (satellite ships as a link), **D76** (in-app browser, never a WebView).

A06a gave every water body two depth numbers and a provenance caption, and **told a skater nothing about what
they mean**. This phase is that payoff plus the body-page gaps open since Phase 02a — shape, exposure,
elevation, and where else to look.

> **All five open questions answered 2026-07-31**, adding **D85** (geometry stats measured on the source
> geometry) and **D86** (the summary card's quality consensus renders as a graded mark, never a word —
> reversing the doc's own recommendation to defer). Also in scope now: a **short forward forecast** on the
> water body drawer, which turned out to be free — `weather.ts:112` already requests `forecast_days: '1'` and
> the window filter discards the forward hours. NWS alerts move to **zone precision with a state
> fallback rung**, so a slipping zone import can't block the feature.

- **⛔ Elevation now *gates* the A06a depth ETL run** (founder call, 2026-07-31 — *"definitely block A06a
  ETL run until we're ready for elevation"*). `elevationM` is a per-centroid lookup against Open-Meteo's
  free elevation endpoint (~1,200 batched requests for all 116,070). Folding it into that unrun loader
  costs **one column**; doing it afterwards costs **a second full pass over the corpus**. Recorded as a
  hard gate in [A06a](./A06a-body-depth.md#before-the-etl-runs--the-ordering-gate), with the escape
  hatch stated so it stays reversible under season pressure.
- **There are two ETL passes in flight, not one (D85).** The depth run carries elevation; the **canonical
  water re-import** carries the geometry stats, because shoreline and axis must be measured on the
  pre-simplification geometry rather than the ~5 m-simplified polygon we store. Conflating them is how a
  field gets missed.
- **Wind fetch is the genuinely new signal** — a 16-bearing over-water-distance profile precomputed at
  ETL (16 numbers/body), so the drawer can pair today's wind direction with the distance it crossed. It
  is one of the main determinants of whether a water body sets smooth black ice or gets wind-slabbed, and
  nothing in `plans/` had mentioned it before this pass. Long axis + shoreline length come along with it.
- **The links cover 116k *because* they aren't stored (D71).** They're pure functions of
  `(centroid, name, states)`, so full-corpus coverage costs a `@skating/core` module and no migration.
  The founder asked for ETL coverage; not storing them is what delivers it.
- **This retires the satellite-imagery blocker below.** Copernicus Sentinel data is under the free, full
  and open license, so *"needs an imagery source whose terms permit the use"* is answered — the deep link
  ships here (D75), and **in-app imagery is now its own phase, [A06e](./A06e-satellite-imagery.md)**
  (scoped 2026-07-31 at the founder's ask). The cost trigger turned out to bind only *half* of it: see
  **D84**.
- **NWS alerts are the one new integration** (free, no key, `User-Agent` only). Open-Meteo still computes;
  NWS only informs (D74).
- **A proving run, not a general rollout:** `scripts/seed-satellite` (renamed from `seed-destinations`
  2026-07-31 — named after the job, not its first dataset) matches the ~35–40 destinations already
  surfaced in research to `waterBodies` rows, sets `curatedBoost`, and verifies each generated Copernicus
  URL — proving URL shape, name-matching at 116k, and imagery legibility before anything is built on top.
  **Two commands, not one:** a `--dry-run` emitting reviewable matches, then an apply step, because the
  founder reviews the list before boosts land. The unmatched entries are the interesting output.
