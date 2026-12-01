# Phase B05 — The summer aerial: our own NAIP archive of the region

*One photograph of the whole region, summer-flown and dated, cut once into our own tiles, so the
console's aerial opens in about a second wherever an operator looks, and seamlessly across state
lines.*

> **Status:** 🟡 **In progress 2026-11-25** — the design is ruled and the build starts now, alongside
> B01-7b. Decisions **D314** (we own the summer aerial: one region-wide archive, rebuilt on demand and
> offered each July), **D315** (the per-quarter-quad selection rule), **D316** (console staff only:
> not offered to skaters, for now and until the founder says otherwise; amends **D84** and **D146** for
> the summer tier), **D317** (z18 everywhere) and **D318** (the aerial always shows the date it was
> flown). Amends **D312**'s source and credit, not its behavior. **D147** is unchanged. The founder
> answered all eight forks on 2026-11-25 (§1.2), and two follow-ups the same day (no interim surface
> for the July offer; no clipped reveal for skaters either), having been told the size (12,000–20,000
> lines, two PRs) without objecting. The one question the rulings opened (§8, F-9) he answered the
> same day: (c), the pilot grows to ~63 cells. The builder briefs are §10. **B05-1 is built and
> integrated** (2026-11-26: S, T and P merged, their seams closed, the stages run end to end locally
> with the cloud stood in for); the pilot (§10.7, gated) is next. What the build found is at the end.
> **2026-11-27:** the pilot built and looked at, the founder ruled on its autumn frames (**D319**,
> amends D315: turned flights struck by his review of flight days, §2.1.4); the first proposal awaits
> his review before the full run. **B05-1 merged as PR #188** (the pipeline; built, integrated,
> piloted and independently reviewed), shipping the foliage strike list empty. **2026-11-28:** the
> founder adopted a wider green measure and approved a strike rule rather than individual frames
> (**D354**, amends D319: frame by frame, a turned pick kept when its replacement costs sharpness or
> two years); the rule's list is committed as `NAIP_FOLIAGE_STRIKES`, so **the foliage review is
> done**. No full region run has happened. What remains, in order: (1) merge the foliage rule's
> follow-up; (2) rebuild the worker image from main; (3) the run-kind widen's deploy to dev, when no
> corpus campaign is running; (4) the full region run, which is his explicit go/no-go (§7.4), on
> the walk the foliage list was made from (copied into the new campaign; §2.1.4);
> (5) B05-2, the app's swap (§10.8).
> **2026-11-29:** **B05-3 scoped** (§11): Machinery draws a region build whole — its four stages from
> their rows, grouped by campaign id, on Enrichment; a quiet gap per stage so a dead stage reads late,
> then stalled; the Fly Machines as the laptop counts them; the first hours' checks and the commands to
> carry on. The full run waits for it, merged and deployed (one founder question, F-12; D365–D366
> proposed). It also found that the winter pump doesn't count the build's Machines (§11.1).
> **B05-3 merged as #210** (D365, D366). **B05-2 built and integrated** (§10.8–§10.20; **D367**, the
> console reads our own archive and the USGS path is deleted; **D368**, the old lake editor loses the
> aerial): opened as a PR, merged only once the full archive is live and `VITE_NAIP_PMTILES_URL` is
> set on Vercel Production.
>
> **The token.** `B05`: the work is launch-era console infrastructure, and the `A` era (enrichment,
> `A01`–`A10`) is closed in the README's table, so it is not `A06j` even though its family is A06e's
> imagery. `B02` is spoken for (the store launch, scoped in its own tree, D228–D231), `B03` and
> `B04` are taken, and `B01-6` / `B01-7` are B01's PR sequences. It is a phase rather than a B01 PR
> because it has its own workstreams, its own decisions and its own infrastructure (Governor fork
> G-1 records the alternatives).

---

## §1 — What and why

### §1.1 — What it is

The console map's summer aerial (D312) today asks USGS's `USGSNAIPPlus` `exportImage` to render
each grid cell on demand. A cold view takes **3–45 s** (the register's Co15), its flight date often
never arrives because the identify call answers without CORS headers (Co18), and which frame we see
is USGS's choice, not ours. This phase replaces it with **one raster PMTiles archive of the whole
region**, built by us from NAIP's own cloud-optimized GeoTIFFs, with **the frames picked by the
founder's rule**, cell by cell, and **a date index that dates every cell** (D318). The console reads
it as one `pmtiles://` raster source, the way it already reads the bathymetry and the winter passes.

Behind the archive is a pipeline that can be run whole, by stage, or for one area, and a July check
that looks for newer summer flights and **offers** a rebuild without spending anything.

**It is for console staff only** (D316): admins and moderators placing and checking marks against the
shore. No skater surface draws it, on the web or the phone, clipped to a lake or not — not for now,
revisited only on the founder's word. Checked 2026-11-25: no skater can see one today (§4.3).

### §1.2 — The founder's rulings (2026-11-25)

Quoted where they bear; these are the inputs, not this doc's reading of them.

- **Own it.** *"I'm convinced – I want to own the imagery. Let's build it"* — said after seeing the
  cost.
- **Region, not per lake.** *"What if we got the whole 5-state region (go ahead and get CT/RI while
  you're at it, just to complete the region) in one go, and then render from our own tiles whatever
  each lake needs? Rather than storing separate satellite layers for each of the 25,000 lakes?"* —
  *"I don't care about per-state; I want to cover the region. And I want the user to be able to
  render the layer seamlessly across state lines as they pan, or if they zoom in on a lake that
  straddles a line."* NY, VT, NH, ME and MA are the supported five (*"Yes, NY is in it"*), plus CT
  and RI: *"Yep, better to grab all the data now and we can crop it later."* **Seven states, each
  covered whole.**
- **What a good frame is.** *"I value recency, but not if it shows dead trees and snow/ice. I value
  high resolution/quality, but only in combination with recency."* *"I'd definitely rather this NAIP
  layer be in summer months if possible"*. *"Also prioritize minimal cloud cover, if that's even an
  issue."*
- **The rule** (*"These are great rules, thanks!"*), per quarter-quad, in order: (1) leaf-on frames
  only — 1 June–30 September, plus 20 May onward south of 43.5°N; (2) among those, the newest; (3) a
  0.3 m frame wins over a newer 0.6 m frame when it is at most two years older; (4) minimal cloud
  cover. NH, MA, CT and RI: 2023 at 0.3 m over 2025 at 0.6 m (*"Agreed"*). Cells whose newer flights
  are all October or later take older summer frames (ME 2018, NY 2019), not foliage frames: *"Sure,
  let's see how it looks and re-address in the future"* — to be revisited once he has seen it.
- **Resolution.** *"The higher the resolution the better, assuming it's not just upscaled for no real
  reason. But I don't necessarily see a reason to go higher-res than 1px = 1sqft"*.
- **Upkeep.** *"could we run an every-July cron to reassess the available imagery and offer to
  re-build this layer if it notices a newer suitable pass for any of our region?"* and *"This should
  also become part of a standard machinery pipeline that can be called on demand or via a cron!"* The
  check only offers: it never starts a rebuild and never spends. The pipeline is a standard one,
  callable on demand — all of it, one stage, or one area — with run records carrying scope and
  heartbeat; a partial rebuild re-tiles only the cells that changed.
- **Cost, accepted.** The USGS service is free; owning costs about $70 a year and buys speed (about
  1 s for a first view, against 3–45 s), control of which frames, and independence from a service we
  don't run.

**The eight forks, ruled (2026-11-25).** The design's §8 asked; he answered every one:

1. **Maximum zoom: z18 everywhere** (F-1 b, D317). One archive, one layer, ~387 GB, ~$5.80 a month
   (the design's figure; the pilot measured ~260 GB and ~$3.90 a month, §6.1; the full run's
   archive is 223.8 GB, and with its build prefix kept until a later campaign's cleanup about 449 GB
   is stored, ~$6.70 a month — *What the full run found*).
   No two-band stacking.
2. **Where the July offer appears** (F-2): not an Overview card and not the Inbox. *"I think this
   belongs in the Machinery pages eventually, where we manage the rest of the imagery runs."* And no
   interim surface: *"Don't worry about the interim, I'll have the Machinery built long before
   July."* So the check only stores its finding — its run row and a durable *newer suitable flight
   available* record (the cells, their flight dates, what the live layer was built from, the command
   to run), shaped so Machinery's imagery page can draw it (§3.3). No email. Machinery's console mode
   doesn't exist yet (§3.4), so the page is a register row owed to it.
3. **The pilot area** (F-3 a): Lake Champlain's north end (Vermont 2025 at 0.3 m against New York
   2024 at 0.6 m, the state line, Québec's edge, big water) plus a strip on the New Hampshire–
   Massachusetts line across 72°W, ~40 cells. Widened by F-9 (c) to ~63 (§7.4): plus the Maine strip
   north of Rumford and a New York 2024/2019 join.
4. **Dev only, now** (F-4 a): built to dev's key; at the prod cutover prod points at the same dated
   object. No prod copy.
5. **No summer aerial for skaters** (F-5, D316). *"I don't want summer for skaters at all. This is
   purely to help admins place landmarks on the map properly."* Console staff only — admins and
   moderators — not the skater web app or the phone; and not the older clipped reveal of one lake
   either, *"at least not for now (I'm not sure if they currently can or not)"*. They can't (checked,
   §4.3); it is revisited only on his word. Nothing goes on B04's running list.
6. **The rack's two rows** (F-6 a): *Winter satellite* (the Imagery tab's winter pass, today
   *Aerial*) and *Summer aerial* (this layer).
7. **The six Maine cells north of Rumford** with no summer frame at 0.6 m or better (F-7 a): the
   **2 October 2023 frame at 0.3 m**. And a new standing requirement: *"we should always show the
   date of the imagery, regardless of which tile/region."* (D318; the design is §2.7 and §4.2.)
8. **Cloud and glare review** (F-8 a): the builder pre-screens with a contact sheet; the founder
   confirms only the frames that would change a pick.

The build proceeds now, alongside B01-7b.

**The foliage rulings (2026-11-27, D319)**, on the pilot's finding that September flights can be in
full autumn color (§2.1.4): (1) keep the calendar, score every candidate flown from 1 September for
greenness, and have the founder confirm strikes by flight day on a review sheet — a screen for review,
never an automatic rule; (2) the threshold is 0.6; (3) the ~80 western Maine cells with no green frame
at 0.6 m or better keep their 27 September 2023 frames at 0.3 m, not the 2015 1 m ones, by a rule
that generalizes the six-cell exception and names the cells for the July check; (4) the six October
cells keep 2 October 2023, not 5 October 2018. His order of preference stands: no dead trees, snow or
ice first, then recency, then sharpness only with recency.

**The foliage rulings of 2026-11-28 (D354, amends D319)**, on the analyst's recalibration: (1) the
wider green measure — a pixel counts against a frame only when it is positively autumn-colored —
with the threshold still 0.6; (2) frame by frame on every flight day, no whole-day strikes;
(3) a turned pick is struck only under 0.4, or when its cell's replacement is as sharp and under two
years older; (4) the turned picks kept are recorded in the review file and on the sheet only, and
the ~80 western Maine cells and the six October cells stay named as known off-season cells; (5) he
approved the rule, so its list is the reviewed list.

### §1.3 — Out of scope

- **Any summer aerial for skaters** (D316): no region view, no body-clipped reveal, on any client,
  until the founder says otherwise.
- **Color normalization in v1.** Flights from different years, states and sensors differ in tone;
  the mosaic shows that as a quilt, most visibly at low zoom (§5.4). Matching them is later work with
  its own trigger.
- **z19.** At 44°N a z19 pixel is 0.21 m, finer than any source; it would be upscaling with no
  detail behind it. The head maps' zoom ceiling of 19 overzooms the archive's deepest level instead.
- **Canada.** NAIP is US-only and ends 0–7 km past the border; Québec, New Brunswick and Ontario
  show the basemap.
- **A hosted runner.** The heavy stages run on Fly, started from the operator's laptop; a console
  *Rebuild* button that launches them is B01's deferred *hosted ETL runner* decision (§3.2).
- **Machinery's imagery page.** The July check's record is shaped for it (§3.3); the page is B01's
  Machinery mode (§3.4).

---

## §2 — The pipeline

Four stages, each its own run row (§2.6), one entry point (§3.1). The shape is A06e's (D148):
*what to cut* lives in TypeScript and `packages/core`; *how to cut it* in a container that takes one
unit of work; *where it runs* in one Fly-specific script.

### §2.1 — Select: the catalog, the rule, the manifest

**The catalog.** Microsoft Planetary Computer's STAC (`planetarycomputer.microsoft.com/api/stac/v1`,
collection `naip`) lists every NAIP quarter-quad as an item with `datetime`, `gsd`, `naip:year`,
`naip:state`, its bbox and a lossless 4-band COG. Reads are anonymous; asset URLs need a short-lived
SAS token from the anonymous token endpoint. Enumerating the seven states is about 70 POST pages
(1,000 items each); the scouts' snapshot holds **69,207 items** for **9,168 quarter-quads**.

**The rule lives in `packages/core`** (`naipSelection.ts`), so the select stage and the July check
(§3.3) run the same code — the A06i pattern, where granule selection moved into core for the same
reason. Per quarter-quad, with candidates from every state that lists it (319 border cells are
listed by two states, and their frames compete):

1. **Drop what isn't a candidate.** Frames coarser than 0.6 m (NY 2017's and the older 1 m flights);
   an item whose quarter-quad lies outside its labeled state's envelope (§2.1.1); an item on the
   reviewed exclusion list (§2.1.2).
2. **Leaf-on only.** Acquired 1 June–30 September, or from 20 May south of 43.5°N (the
   quarter-quad's middle) — **and not struck by the founder's foliage rule** (§2.1.4, D319, D354): a
   frame flown leaf-on by the calendar but already in autumn color. A struck frame is demoted, not
   dropped: never the pick while a green leaf-on frame is left, and below every green one in the
   stack.
3. **The newest**, by acquisition date. In the snapshot `naip:year` equals the acquisition year for
   every leaf-on frame (the four mismatches — NH and VT 2018 flown in January 2019, NY 2021 flown in
   April and May 2022 — are all leaf-off), so the two-year window is measured in program years and
   ties break by date.
4. **A 0.3 m frame within two years of the newest beats it.**
5. **The off-season step: no green leaf-on candidate left.** Two reasons, both the rule's and both
   named in every run's log and manifest (`offSeasonCells`, with why), so the July check can revisit
   them (D319 generalized the six-cell list this step once held):
   - **`allTurned`** — every leaf-on frame struck by the foliage rule: steps 3 and 4 over those
     leaf-on frames, turned or not, so the cell **keeps its newest sharpest one** in autumn color
     (the founder's ruling 3, 2026-11-27: about 80 cells in western Maine keep 27 September 2023 at
     0.3 m, never the 2015 1 m frames; under D354's wider measure 37 of them still reach this step,
     and the review file names all 80, §2.1.4).
   - **`noLeafOn`** — nothing flown leaf-on at 0.6 m or better: steps 3 and 4 over every candidate,
     whatever its season. Six quarter-quads in one north–south strip in Maine's western mountains, at
     70.53°W from 44.6°N to 45.0°N (running north from Rumford: `4407028ne`, `4407020se`,
     `4407020ne`, `4407012ne`, `4407004se`, `4407004ne`), flown only in October (2018, 2021, 2023)
     with summer frames only at 1 m (July 2015): each takes **the 2 October 2023 frame at 0.3 m**
     (F-7 a, confirmed 2026-11-27 over the 5 October 2018 frames).

**The fallback stack.** The pick's alternates, in the order the rule would choose them if the pick
were struck — every other leaf-on candidate, those struck as turned last (every other candidate,
for a cell never flown leaf-on). A frame
that doesn't cover its whole cell (a state's flight ending at a state line or the border, 134 of the
Maine picks per the scouts' thumbnails) lets the next one show through (§2.2). Stack depth in the
snapshot: 718 cells have one leaf-on frame and no fallback; the median cell has three.

**What the rule picks today** (S's select stage over the first walk, `naip-20261125`, 69,207 items,
after the founder's cloud review; the design's re-run matched the scouts' `picks_T2.json` — S's rule
matches it on 9,123 of 9,168 cells, the other 45 being one frame published under two states' labels
on the same day, which the rule now breaks by item id):

| State (by the pick's label) | Pick | Cells |
| --- | --- | --- |
| VT | 2025, 0.3 m | 812 |
| NH | 2023, 0.3 m · 2025, 0.6 m | 656 · 2 |
| MA | 2023, 0.3 m | 711 |
| CT | 2023, 0.3 m · 2025, 0.6 m | 398 · 1 |
| RI | 2023, 0.3 m | 85 |
| ME | 2023, 0.3 m · 2021, 0.6 m · 2018, 0.6 m · Oct 2023, 0.3 m | 1,648 · 809 · 258 · 6 |
| NY | 2024 · 2022 · 2021 · 2019, all 0.6 m | 2,474 · 385 · 132 · 791 |

After the cloud step (§2.1.2), which moved two Maine cells from 2023 to 2021 (the founder's review).
The three 2025 0.6 m picks are the rule working, not a gap in it: at `4407155ne` and `4407155se`
(NH) New Hampshire's 2023 0.3 m frame was flown on 3 October — leaf-off, so no candidate — and the
newest leaf-on frame is 20 September 2025; at `4107202se` (CT) the catalog holds no 2023 frame at
all (Connecticut's flights there are 2012, 2014, 2016, 2018, November 2021 and August 2025).

#### §2.1.1 — The mislabeled Maine 2025 items

The catalog's 744 *"Maine 2025"* items (`me_m_4207239_sw_18_060_20250920`, …) sit at 42.x°N —
Massachusetts quarter-quads, with Massachusetts 2025's own dates — under a `me_` prefix. They are
excluded by **a geometric rule, not by name**: an item whose quarter-quad (decoded from its id, §2.2)
falls outside its `naip:state`'s envelope plus a margin is dropped and reported in the run's counts.
A rule by name (`state = me and year = 2025`) would also drop a genuine future Maine 2025 item,
silently.

#### §2.1.2 — Cloud and glare: a reviewed exclusion list

The catalog has **no cloud property**: NAIP's "≤10% per tile" is an acceptance allowance, not a
measurement. Step (4) of the rule is therefore its own step, applied as **exclusions before the
season step**, so a struck frame falls back to the next leaf-on one:

- **Scoring.** The select stage scores each pick and each fallback that would show (§2.2) from its
  200-px catalog thumbnail (neutral-white pixels as a share of valid ones), as the scouts did: of the
  9,168 picks, 9,070 score under 2%, 44 between 2% and 3%, 54 over 3%. A pick with no score is cut
  as partial (its fallbacks warped too, §2.2), so the score decides pixels: **a thumbnail whose read
  failed this time** (a network error, a 5xx, a 429, a 403 — never cached, so a re-run reads it
  again) refuses anything but a dry run, which reports it and goes on (*added at the independent
  review of the PR's last rounds, 2026-11-27*). No thumbnail listed, a blob that is gone (404, 410)
  and an image GDAL can't decode stay unscored for good. The region's dry run had none unscored.
- **Review, not a threshold** (the founder's ruling, F-8 a). Anything over ~3% is a **candidate**,
  written to a contact sheet. **The builder pre-screens**: most are false positives (cities, dunes,
  beaches), set aside and listed. **The founder confirms only the frames that would change a pick** —
  a likely cloud or glare on a cell's pick, shown beside the frame that would replace it. A likely
  cloud on a frame that is only a fallback changes no pick; the builder decides it and lists it.
  Only confirmed frames join `naipExclusions.ts` in core — committed, each with its item id, the
  reason (`cloud` / `glare`), and who reviewed it when (`founder` or `builder`).
- **The first review (the founder, 2026-11-25)**, of the first walk's sheet (`naip-20261125`: 60
  picks over 3%, 25 the pre-screen thought real, 35 false positives). **Two frames struck:** the
  Aroostook picks of 2023-09-22 at `4606741se` and `4606741ne` (cumulus and shadow), which fall back
  to their clear 2021-08-31 0.6 m frames; nothing else moves. **Kept, on purpose:** the 23 Long
  Island and New York City picks with real glare or small cumulus (19 of 2024-07-02 and 2 of
  2024-09-13 with glare on the bays, 2 with cumulus over Queens and the East River) — *glare and
  cloud there don't matter, because nobody skates that water* — plus the borderline sea glint off
  `4106917sw` and the 35 false positives. The kept ones are recorded beside the list and in the
  sheet's review file as `kept`, so a later review doesn't raise them again. **Open:** `4606741sw`,
  the third Aroostook cell of that day, scored 2.3% (under the threshold), is a question for the
  founder. *(This replaces the design's expectation that the scouts' ~17 Long Island cells would be
  struck and fall to NY 2022; had they been, 5 of the 22 New York strikes would have fallen to 2019,
  not 2022.)*
- **New frames** (the July check, §3.3) are scored at the next select stage; until a person has
  reviewed a new pick's score, the offer says it is unscored.

#### §2.1.3 — The manifest

The select stage writes the build's record, **`…-manifest.json`**, immutable under the build's dated
key (§2.4): the rule's version, the catalog snapshot it read (archived to the private bucket,
`naip/inventory/<date>/<state>.jsonl.gz`, about 5 MB), the exclusion list's hash, the off-season
list it ran with, the build it diffs against (`basedOn`, `--from-current`), and **one table of
frames** by item id (acquisition date, gsd, `naip:year`, labeled state) holding every pick and every
fallback, so the date index can date a fallback that shows without parsing its id. Per quarter-quad:
its key, the states that list it, the pick (an item id in that table), the step that picked it
(`leafOn` or `offSeason`; the cells the off-season step reached are listed once more, each with why,
in `offSeasonCells`, beside the foliage list's hash, `foliageStrikesHash`), the fallback stack (ids in order), whether the pick covers its cell
(`partial`), its cloud score, and the work tiles it touches. Per work tile (§2.2): its input hash,
its cells, and whether this build cuts it (`retile`; `false` only for a `--from-current` work tile
whose hash is unchanged, which the assembler copies). About 1.5–3 MB raw. The assembler adds, before
publishing it, the archive's and the date index's name, size and SHA-256 (§2.7) — the archive's over
its bytes as uploaded, the index's over its **decoded JSON**, since the index is stored gzip-encoded
and a CDN may re-encode it — and each work tile's per-cell counts (`cellCounts`, §2.2 step 4), so a
later `--from-current` build that copies a work tile can still date it once the shards are deleted.
The types are `NaipManifest` in core's `naipManifest.ts`.

**What a build is built from is one value** (*added at the PR's sixth review, 2026-11-27*): core's
`naipBuildInputsHash`, over everything the select stage decides — the format, campaign, rule, the
catalog it read, both review lists' hashes, the off-season cells, `basedOn`, every frame, cell and
work tile — and never `createdAt` (a re-run that decides the same build is the same build) or what
the assembler adds, so the select stage's manifest and the published one hash alike exactly when they
name the same build; `naipBuildInputsDiff` says what differs. The assembly record carries it
(`inputs`), and once a campaign is published its inputs are fixed (§2.4).

**The assembly record** (`<build prefix>assembly.json`, `AssemblyRecord` in `assemble/assemble.ts`)
is the assembler's last write: what it published (each object's key, size and SHA-256), `inputs`,
the header's counts, every overview tile's hash, and — **version 3** (*PR #188's tenth review,
2026-11-28, the founder's ruling*) — `copied`: the key, size and SHA-256 of
`<build prefix>assembly-copied.json`, which holds, per work tile copied from the base archive, its
tile count, the summed length, `index` (SHA-256 over each tile's id and length, in tile-id order) and
`content` (SHA-256 over each tile's id, length and the SHA-256 of its bytes), taken from the bytes
the assembler streamed (`assemble/copiedDigests.ts`); `null` when nothing was copied. ~200 bytes a
work tile, ~350 KB for a region whose 1,764 work tiles are all copied (measured, 338 KB) — its own
object, so the record every re-run reads stays small. These are assembler outputs, like `archive`,
`cellIndex` and `cellCounts`: outside `naipBuildInputsHash`, whose meaning is unchanged. **Every
reader takes version 3 only**: a re-run refuses another (`assemble.recordVersion`; version 1, the
pilot's, is still `assemble.recordNoInputs`), and verify fails it. Only tests ever wrote a version 2
record; the pilot's in R2 is version 1.

The run's counts say how many cells picked by each step, how many fell back to October, how many
items each exclusion dropped, and assert the rule's invariants on the whole catalog (every cell has
a pick; no candidate beats its pick under the rule; no struck frame sits above a green one; the
off-season list is exactly the cells the step picked, each with the right why) — the full-inventory
proof that CI's fixture can't carry (§7.3).

#### §2.1.4 — Foliage: turned frames struck by the founder's rule (D319, D354)

The pilot showed that step 2's calendar lets autumn through: Maine's 27 September 2023, New York's
16 September 2024 and Vermont's 20 September 2025 are in full color or brown, while New York's
18 September 2019 is green — the year matters more than the date, so a stricter cutoff is the wrong
tool. **The founder's rulings (2026-11-27, D319):** keep the calendar and score every candidate flown
from 1 September for how green its vegetation is; 0.6 is the threshold; where striking leaves a cell
nothing green at 0.6 m or better it keeps its newest sharpest frame (step 5's `allTurned`), never the
2015 1 m frames; the six October cells keep 2 October 2023. **And on 2026-11-28 (D354)**, on the
analyst's recalibration (frames he would call green enough scored 0.2–0.4): a wider green measure at
the same 0.6, decided frame by frame by a strike rule he approved as a rule.

- **The score** (`scripts/aerial/src/foliage.ts`, measure version 2), from the 200-px catalog
  thumbnail: each pixel is nodata, water, neutral (roads, roofs, rock, cloud) or vegetation; a
  vegetation pixel is *turned* when it is positively autumn-colored — red brighter than green, and a
  hue from pink round to 50° (orange, red, brown, the pinkish gray of bare canopy) or a strong
  yellow-gold (chroma at least 25): `r > g && (6·(g − b) < 5·(r − b) || r − min(g, b) ≥ 25)`. The score
  is `1 − turned / vegetation`; olive, khaki, yellow-green and dull yellow count as green. No verdict
  under 200 vegetation pixels or a quarter of the valid ones (open water, a city). Exact integer
  tests, so it is the same on every machine for the same decoded pixels. **No frame scores lower than
  under the first measure** (green only when `(G − R) / (G + R) > 0.02`): a turned pixel has `r > g`,
  which that measure never called green. **Under 0.6 reads as turned; 0.6–0.7 is borderline and kept.**
  It reproduces the analyst's scores exactly (below, *What the build found*).
- **The strike rule** (`foliageReview.ts`' `applyFoliageRule`). A frame reading turned that is a
  cell's pick is struck only if its score is **under 0.4**, or the cell's **replacement** — what the
  selection picks with every turned frame of the cell struck — is **no lower in resolution and less
  than two calendar years older**. Otherwise it is kept. Never struck: a frame the cloud review kept
  (`NAIP_CLOUD_KEPT`: the 23 Long Island and New York City picks, three of them September frames), a
  frame not leaf-on by the calendar, a frame a person's whole-day ruling decides.
- **The evaluation order: a walk per cell, against a fixed replacement.** The pick is weighed; struck,
  the cell's next pick is weighed against the same replacement, until a pick is kept or the pick is
  the replacement. A frame is a candidate only in its own quarter-quad, so cells never interact, and
  the walk follows the selection's own order, so the answer doesn't depend on the order of the
  catalog (fast-check holds both). The replacement is fixed rather than "the next frame down"
  because a chain of cheap one-year steps would otherwise end five years back, a cost the rule was
  written to refuse; a single pass against the unstruck pick would strike a second turned frame
  without weighing it, though the rule speaks of whatever frame is the cell's pick. A cell that keeps
  its pick strikes only the frames walked past, so the pick is exactly the frame kept; in every other
  cell every turned frame is struck — a pick nowhere is demoted below its cell's green frames, so it
  shows only where nothing green has pixels. Where a cell has nothing green left at 0.6 m or better,
  its turned frames are struck and it keeps its newest sharpest through the off-season step.
- **Frame by frame, and reviewed by rule.** The screen makes frame entries only, every one
  `reviewedBy: 'founder'`, `reviewedOn: 2026-11-28`, the day he approved the rule; committed, they are
  `NAIP_FOLIAGE_STRIKES` in core. A whole-day entry (a `keep` list, and any frame the catalog adds to
  that day later) stays in the format for a ruling a person writes. The select stage still refuses to
  build — anything but a dry run — with an entry still `proposed`.
- **Confirmed for one catalog walk and one cloud review.** The rule weighs each turned pick against
  what its cell offers, so the list is its answer for the walk it was made from, less the frames the
  cloud review struck — `NAIP_FOLIAGE_STRIKES_WALK` in core (campaign, walk day, item count, a hash
  of the walk's frames and one of the exclusions; the review file records the same five). On any other walk a frame added or
  reprocessed was never weighed, and under another exclusion list a decision's replacement may be
  gone, so the select stage refuses to build (`select.foliageWalk`; a dry run says so and goes on);
  core's test fails on an edit to `NAIP_EXCLUSIONS` until the review is re-run on the same walk. A
  review run at another `--threshold` than 0.6 writes only proposed entries. So a new campaign either builds on the reviewed walk, copied into
  it — the full region run does (§7.4, the README's step) — or runs the review on its own walk and
  commits what it writes: the rule's list for that walk is confirmed by the same ruling, once
  committed (a later rebuild, which should see the catalog's newer frames, does this).
- **Kept though turned, and the known off-season cells: in the review file and on the sheet only**
  (D354 ruling 4) — core's off-season reasons and the manifest are unchanged. The committed review
  file (`scripts/aerial/review/naip-20261127-foliage.json`) lists every kept turned pick with its
  cell, score, the replacement it would have had, and why (`coarser`, `older`, `coarserAndOlder`),
  and every known off-season cell: the off-season step's (`allTurned`, `noLeafOn`) and the ~80 western
  Maine cells D319 ruling 3 named (`FOLIAGE_RULED_OFF_SEASON`). **The measure change would have
  dropped 43 of those 80 silently**: their frames now read summer, so no strike reaches them and the
  off-season step no longer names them — their pick is the same frame either way. The smallest
  correct fix: the review carries the ruling's 80 by name, and lists each once with why (`ruled` for
  the 43).
- **The review** (`pnpm --filter @skating/aerial foliage <campaign>`, before a full build): scores the
  campaign's candidates from 1 September (cached in `.scratch/foliage-scores-v2.json`: the measure's
  version is in the name, so a score taken under another measure is never read; the first measure's
  `foliage-scores.json` is left, unread), applies the rule, and writes the review file and the sheet
  — the struck frames by flight day with what each cell falls back to and the 0.3 m → 0.6 m and age
  cost; the kept turned picks grouped by why, each beside its replacement; the known off-season cells;
  the closest calls (within 0.05 of the floor, within three months of two years, and the borderline
  picks with what striking them too would do). It says whether core's committed list matches. Then
  it runs the select stage as a dry run with the rule's strikes applied.
- **Known misses**, on the sheet: cities read as not green; red-maple speckle in an olive canopy can
  pass; yellow-gold autumn and warm olive summer share a hue and are told apart only by chroma; tan
  senesced fields count as turned; dull July frames aren't judged at all (only frames from
  1 September are scored).
- **A known limit, not chased:** the USDA stitches some quarter-quads from more than one flight under
  one date (about 130 picks probably hold such a strip, the analyst's count from the thumbnails'
  edge strips — `4407012se`'s orange west edge in the pilot is one). The date shown for that strip is
  the frame's stated date and can be wrong for the strip; the score reads the whole thumbnail.
  Fixing it would need the USDA's seamline files.

**The reviewed list (2026-11-28, `naip-20261127`, the pilot's walk of 2026-11-26 — the same 69,207
items).** 18,939 frames scored (none without a thumbnail): 6,109 turned, 930 borderline, 11,009 green, 891 without enough vegetation (the first measure: 8,947 turned). **436 frames struck** (205
picks under 0.4, 6 picks with a cheap replacement, 37 picks with nothing green left, 188 frames a pick
nowhere); **163 turned picks kept** (113 whose replacement is two or more years older, 45 coarser and
older, 5 coarser). Applied, the list changes **211 cells**, every one of the 9,168 still covered, and
leaves the two Aroostook cloud strikes and the 23 kept Long Island and New York City picks as they
are:

| State (unstruck pick) | Cells change | 0.3 m → 0.6 m | Years older, changed cells | Picks with the list |
| --- | --- | --- | --- | --- |
| ME | 100 of 2,721 | 52 | 2.8 | 2023 0.3 m 1,602 · 2021 0.6 m 806 · 2018 0.6 m 313 |
| NY | 75 of 3,782 | 0 | 4.4 | 2024 2,405 · 2022 388 · 2021 138 · 2019 851, all 0.6 m |
| VT | 36 of 812 | 0 | 2.2 | 2025 0.3 m 776 · 2023 0.3 m 36 |
| NH, MA, CT, RI | 0 | 0 | — | unchanged |
| **All** | **211** | **52** | **3.3** (0.08 over every cell) | 0.3 m picks 4,316 → 4,264 |

*Picks after* is by the new pick's labeled state. **207 picks still read turned**, every one
accounted for: the 163 the rule kept, the 37 cells with no green frame at 0.6 m or better (western
Maine, all among D319's 80), five of the six October cells (one reads borderline now) and the two
New York City glare frames the cloud review kept. 18 of them score under 0.4: 13 of the 37, three
October cells and the two city frames — none has a green replacement. The off-season step names 43
cells (37 + 6); the review file names 86 (the 43 and the ruling's other 43). **Against the first
proposal** (D319's 524 entries, by flight day): 1,074 → 211 cells change and 264 → 52 go from 0.3 m to
0.6 m, because the wider measure passes the olive frames and the rule keeps a mildly turned pick
rather than pay years or sharpness for it; no flight day is struck whole.

**The first proposal (2026-11-27, superseded).** Under the first measure (green only when the
green–red index is over 0.02) the screen proposed 524 entries (16 whole flight days, 508 frames):
1,074 cells changed, 264 from 0.3 m to 0.6 m, 3.2 years older on average, 88 picks still turned. The
founder did not review it frame by frame; D354 replaced it.

### §2.2 — Tile: the work tiles, the warp stack, the shard

**The unit of work is a z11 Web Mercator tile** — 1,769 of them touch a quarter-quad by the design's
count (z10 would be 488, z9 135; measured from the quarter-quad outlines), **1,764 by core's grid**
(`workTilesOf`, which doesn't count an outline that only touches a tile's edge; the select stage's
full dry run, 2026-11-25). A fully covered one is 176–202 MB of output on land and, by the pilot
(§6.1), about four minutes on a `performance-4x` Machine (256 s; a `shared-cpu-4x` throttles) — the
design said ~220 MB and ~7 minutes:
small enough that a failure costs minutes, large enough that boot time (seconds) is noise.

**The quarter-quad grid is computed, not read.** A key like `4407236se` is a 3.75′ cell: 1° block
(44°N, 72°W), 7.5′ quad 36 of 64, quadrant SE. Its nominal outline in NAD83 is exact from the key
(core, `quarterQuadCell(key)`, with a test against the catalog's footprints). Real images carry about
300 m of overlap past it.

**The warp stack, per work tile.** Inputs mix UTM zones 18 and 19 (the line is 72°W), so a VRT of
the raw COGs can't mosaic them. Instead:

1. For each quarter-quad touching the work tile, for each frame in its stack that supplies a pixel
   (step 4 is taken first), a **warped VRT** (`gdalwarp -of VRT`): to EPSG:3857 on the archive's
   pixel grid at z18's resolution (D317), written on **exactly its own cell's pixels** — `-te` the
   unit's `extent`, the pixels whose centers lie in the cell (`tiles.ts`' `pixelExtent`), so two
   neighbors split their shared edge with none left over and none claimed twice — alpha from NAIP's
   fill (`-srcnodata "0 0 0"`, §9), RGB only (NAIP's fourth band is near-infrared), `-r cubic`.
   *Changed from the design's `-cutline` (T, measured 2026-11-25):* a cutline is applied on each
   source's own pixel grid, and two frames on different grids disagreed about the edge pixel — a
   one-pixel gap or overlap at a join. A quarter-quad is a parallel-and-meridian rectangle, which is a
   rectangle in Web Mercator, so exact pixel extents cut it with no geometry at all.
2. One **mosaic VRT** of those, ordered bottom to top: each cell's oldest fallback first, its pick
   last. Since every input is cut to its own cell, neighbors abut exactly and the 300 m overlaps are
   discarded — no frame from one cell paints its neighbor, and within a cell the pick wins wherever it
   has pixels, its fallbacks wherever it doesn't. A state's flight that ends at a state line falls
   through to the other state's frame of the same cell.
3. `gdal raster tile` over the mosaic, clipped to the work tile: WebP quality 80 (A06e's setting; the
   scouts measured ~8–21 KB a 256-px land tile, under 1 KB water; T measured 43–80 KB a 512-px tile at
   the deepest zoom, §6.1), `--skip-blank`, pixel zooms z12 to z18 — **a z13 chunk at a time**
   (sixteen to a work tile, each its own run), because Planetary Computer's anonymous SAS tokens live
   15 minutes and a run must outlive its token (below); a chunk none of whose cells has a frame that
   shows is skipped, since the tiler refuses a range outside its mosaic rather than writing nothing
   (found by the integration's run of a whole work tile, 2026-11-26). The zooms above the chunks are
   built from the chunks' own top tiles, with no source read, **each a 2×2 average** of the one below
   (not cubic: a kernel wider than its block read past the window's edge and left a translucent rim
   and a one-pixel spill at every work tile's edge, T measured), and bounded to the work tile (a
   source ending exactly on its edge touches the neighbor's tiles). *Zooms in this doc are pixel zooms* (a 256-px tile's number at that resolution, D317's
   terms). At G-2's 512-px tiles a tile's number is one less (core's `naipTileZoom`): a shard holds
   tile zooms 11–17 (the work tile's own 512-px tile down to the deepest level), the archive's header
   reads 7–17, and the work tile is the same z11 slippy cell either way.
4. **What each frame supplied** (for the date index, D318): per cell the work tile touches, the
   number of pixels each frame of its stack supplies to the mosaic, counted on the z16 grid (about
   2.4 m a pixel at 44°N) from the frames' alphas in the stack's order — the pick's alpha first, each
   fallback only where everything above it is empty. Any pixel counts; a frame that supplies none is
   not in the cell's dates. **And the strip the z16 grid can't see** (*added at the PR's review,
   2026-11-27*): a z16 alpha is a sample at the pixel's center, so an upper frame whose data stops
   between two centers — short of its cell's edge, or of another frame's — reads as covering while
   z18 pixels there are empty, and the fallback that would fill them counts zero and was never
   warped: a transparent strip up to four z18 pixels wide. The counts now read a ring of one more z16
   pixel past each cell (never counted), and for a frame that counts zero, wherever its data lies
   within one z16 pixel of the band where no shown frame above it is set for two pixels around, the
   worker warps it and the frames above it at z18 over just that band; if it fills anything, it is
   counted (at least one, so the index dates it) and mosaicked on those windows only. Tiling 2.
5. **Packed into a shard**: the tiles ordered by zoom and then by PMTiles tile id, with a small index
   (tile id, length, hash), uploaded to the private build prefix
   `naip/build/<campaign>/shards/11/<x>/<y>.{pack,idx.json}` (a pilot's under
   `naip/build/pilot/<name>/<campaign>/`) with a done record, `….done.json`, naming the work
   tile's input hash, the image digest, per-stage timings and step 4's per-cell counts — the
   manifest-per-frame record the cutter keeps (A06e's lesson: a run records the code that produced
   it).

**Fallbacks are read only where needed.** A cell whose pick covers it (`partial: false`) contributes
the pick alone; its fallbacks enter the stack only when the pick is partial or the cell sits on a
state line or the border. That holds source reads near the picks' own size rather than the stack's
(the scouts' 9–10 TB counted whole stacks; the pilot measures the real figure).

**Where.** The COGs are in Azure West Europe, so the Machines run in **`ams`** (or `fra`), not the
cutter's `sjc`. Each Machine fetches its own SAS token. **The 15-minute rule** (T, measured
2026-11-25): an anonymous token lives 15 minutes and the endpoint hands out the *current* one however
little of it is left (minted 03:23:19, expiring 03:38:20, served at 03:26 with 12 minutes left), so a
token fetched once per work tile dies mid-tile. The worker checks before every read
(`AERIAL_SAS_MARGIN`, 180 s), waits out a dying token for the next, and runs the tiler a z13 chunk at
a time so each run finishes inside its token; GDAL reads the blobs through `/vsiaz/` with the token
in the environment, never on a command line, and the worker's stderr loses every `sig=` before it
reaches `fly logs`.

**Idempotent and resumable.** A shard's keys are a function of the campaign and the work tile; a
re-run overwrites them. "Landed" means a done record whose input hash matches the manifest's for
that work tile — **never presence alone** (A06e's `--recut` lesson: a reconcile by presence reports
4,485 of 4,485 landed for a recut that spawned nothing).

**Retries.** `backfill.sh`'s shape: spawn the outstanding work tiles, drain, ask the bucket what
landed, re-spawn the difference, three rounds; whatever is left is reported as failed by work tile,
with its Machine's last log lines. A failing work tile never blocks assembly of the rest — but an
incomplete set is never published (§2.5). *Added at the PR's review (2026-11-27):* a work tile whose
Machine is still up is waited for, never spawned a second time (a re-run after the laptop lost a
round, a drain that gave up), and a worker still running after an hour (`AERIAL_TILE_DEADLINE`) is
killed and re-cut by the next round, since nothing in GDAL bounds a stalled read.

**The container** is **its own image**, `scripts/aerial/Dockerfile`, built from the same pinned GDAL
base the winter cutter uses (`ghcr.io/osgeo/gdal:ubuntu-small-3.13.2`, rclone, `pmtiles`) plus Node
for the assembler (§2.4), with two entrypoints, `cut-aerial` and `assemble-aerial`. *Changed from the
design's "a second entrypoint beside `cut-granule`" (the briefs' call):* the winter season is live
and Convex dev's pump spawns the pinned cutter image (`FLY_IMAGE`), so the aerial work never rebuilds
or re-pins that image, and the winter cutter's files stay outside the aerial builders' territory. It
is pushed to the same Fly app (`skating-imagery`) under its own label, and every Machine is spawned
with A06e's non-optional flags (`--rm --restart no --detach`, explicit `--vm-size` and
`--vm-memory`, the image pinned by digest, the live-Machine cap counted on every live state). The
app's staged secrets already carry R2 credentials, and they reach the archive's bucket (G-6,
answered: `skating-imagery`).

**The image's TypeScript is bundled on the laptop** (`scripts/aerial/bundle.sh`, T and P): the
worker's packer (`src/tilesPackMain.ts`) and the assembler (`src/cli/assemble.ts`), each one
self-contained ES module built with the package's own `esbuild` devDependency into
`.scratch/image/`, which the Dockerfile copies. *Changed from P's brief's in-image build:* `pnpm
install` inside `docker build` fails the workspace's supply-chain check (it fetches metadata for every
lockfile entry, one from a registry that needs a token the build doesn't have — a 401, T measured),
and the image then needs Node alone, no `node_modules`. Node's binary needs `libatomic1`, which the
GDAL base lacks. Both bundles start under Node 26 (checked at integration, and the integration's
local run used them for the pack and the assembly).

### §2.3 — Overviews

Zooms below the work tiles (pixel zooms z8–z11, tile zooms 7–10 at 512 px, §2.2 step 3) are built
from the shards' tile-zoom-11 tiles by the assembler (each
level a quarter of the one above — a few hundred tiles in all). The floor is z8: the console
is fenced to one body, and the widest body (Champlain) frames at about z9. Below z8 the aerial draws
nothing and the basemap shows.

### §2.4 — Assemble and upload

**The archive can't be patched.** A PMTiles v3 file is a header and root directory in its first
16 KB, leaf directories, then tile data; R2 objects are written whole. Any change is a new archive.
What can be avoided is re-tiling.

**The old archive is the shard cache.** A rebuild re-tiles only the work tiles whose input hash
changed; the assembler copies every other work tile's tiles **out of the current archive** by range
reads (in a clustered archive each work tile's tiles at a zoom are one contiguous run, because the
Hilbert order keeps an aligned block's descendants together), and their per-cell counts out of the
current manifest's work tiles (`cellCounts`, which the assembler writes there for this reason). Keeping a separate shard cache would double storage (~$47 a year more at the pilot's ~260 GB, §6.1)
to save work the old archive already holds (Governor fork G-4).

**A streaming writer, not `pmtiles convert`.** `pmtiles convert` wants the whole input as an MBTiles
on local disk and spools its output too — over a terabyte for an archive this size, past what one
Fly volume is understood to hold (unverified, §9). The assembler instead:

1. reads every shard's index (and, for unchanged work tiles, the old archive's directory entries) —
   tens of millions of small entries, a few hundred megabytes;
2. lays the archive out **clustered** (zoom by zoom, work tiles in Hilbert order, tiles by id),
   deduplicating identical tiles by hash, and builds the root and leaf directories;
3. streams header, root, metadata, leaf directories and then the tile data, in that order, into
   `rclone rcat` — a multipart upload with 128 MiB parts (64 MiB × the 10,000-part cap is ~625 GiB,
   too close to the high estimate), so no step needs the archive on disk;
4. hashes the bytes as they pass (SHA-256 into the manifest; a multipart ETag is not a checksum),
   and, for each work tile copied from the old archive, its tiles one by one into that work tile's
   digest (*added at the PR's tenth review, the founder's ruling*) — so verify never needs the old
   archive again (§2.5, §2.1.3's record). In the stream, not a second read: each kept tile's bytes as
   the writer puts them (`writer.ts`' `onTileBytes`), and a repeat (a blob written once, never read
   again) takes its blob's hash, kept from when it streamed. At region scale that is one more SHA-256
   over the copied bytes — the archive's own already hashes every byte, ~1.4 GB/s here, ~3 minutes
   over a ~90-minute stream bound by the network at ~47.5 MB/s — plus ~2.4 µs a tile (~20 s over
   8.7 M), and ~1 MB held (measured, 2026-11-28); nothing it does awaits, so the five-minute beat and
   the watchdog are untouched;
5. writes the **date index** (§2.7) from the manifest and every work tile's per-cell counts.

**It is TypeScript on Node**, in `scripts/aerial`, writing the PMTiles v3 header and varint-encoded
directories against the spec itself and read back in its tests by the `pmtiles` JS library the web
uses. *Changed from the design's Python assembler on the protomaps package's helpers (the briefs'
call):* CI has no Python, the helpers' names were never verified, and D40 wants the round trip in
CI. It runs on one Fly Machine in **`iad`** (`FLY_ASSEMBLE_REGION`; T's call): it reads nothing from
Azure, only range-reads the shards from R2 and streams the archive back, so it belongs nearest the
bucket — R2 places a bucket near where it was created, and the team works from the US east, but the
bucket's location hasn't been read (Cloudflare's dashboard shows it; `ams` if it says Western
Europe). It ships in the image as a bundled ES module (`bundle.sh`, below). R2 has no egress charge, but Fly bills
outbound transfer (§6.1).

**Keys** (the bathymetry archive's convention, `dev/<name>-YYYYMMDD.pmtiles`, immutable — the public
URL is CDN-cached, so a key is never overwritten):

- `dev/naip/naip-summer-<YYYYMMDD>.pmtiles` — the archive
- `dev/naip/naip-summer-<YYYYMMDD>-cells.json` — the date index (§2.7)
- `dev/naip/naip-summer-<YYYYMMDD>-manifest.json` — §2.1.3
- `dev/naip/pilot/<name>/naip-summer-<YYYYMMDD>{.pmtiles,-cells.json,-manifest.json}` — a pilot's
  three, never at the production names (§3.1)

**A campaign is published once** (*added at the PR's sixth review, 2026-11-27*). Its keys are named
for it, so once its manifest is published, what its archive was built from is fixed: the published
manifest's `naipBuildInputsHash` (§2.1.3). Every stage that would act on a campaign holds the
manifest it has to that value first. **The same inputs are already done**: the select stage goes
ahead (the same decision, written again), the tiles stage has nothing to cut and uploads nothing,
the assembler and a re-run of the stage take the record (`finishedAssembly`). **Other inputs are
refused**, saying what differs (`cells: 1 changed (…)`, `foliage strikes: changed`, …) and what to do
— the change is a new campaign, `run-aerial.sh naip-<YYYYMMDD> --from-current` with
`NAIP_MANIFEST_URL` at the published campaign's manifest, which copies its unchanged work tiles (for
a pilot, a new pilot from nothing: a pilot is never a base, PR #188's ninth review) —
never an overwrite, and never a success over the earlier selection: the select stage (not a dry
run) before it writes its manifest, the tiles stage before it uploads that manifest over the
bucket's, the assembler before it reads a shard, the laptop's re-run against the record's `inputs`
(and again on the record that lands after it follows a Machine), and verify (§2.5). A dry run of
the select stage reads nothing from the bucket and checks nothing: its manifest reaches the bucket
only through the tiles stage, which refuses it.

**Dev only** (the founder's ruling, F-4 a). Prod has never been initialized; at the cutover prod
points at the same dated object. No prod copy is made.

### §2.5 — Verify, publish, clean up

**Verify** (the operator's laptop, after assembly; refuses to call a build good on any miss):

- **What it was built from** (*added at the PR's sixth review, 2026-11-27*). The assembly record's
  `inputs`, the published manifest's and the build's manifest's as it is now are one value (§2.1.3):
  a build manifest re-selected after the assembly — even one whose change re-cuts nothing, a strike
  on a frame that never shows — refuses the build, saying what differs.
- **Counts.** The header's addressed tiles against the shards' indexes plus what was copied; every
  work tile in the manifest present; every zoom present. A copied work tile's tiles are the published
  archive's own in its ranges, held to the tile set the assembler copied (its count and `index`
  digest, §2.1.3's record): a missing, extra or resized tile fails here.
- **Copies** (*added at the PR's tenth review, the founder's ruling*). Every copied work tile's
  tiles read back out of the published archive — by range, a span at a time, each blob once — and
  digested as the assembler digested what it read and wrote: a flipped byte in any copied tile
  fails. **Verify never reads the archive the tiles were copied from** — the recorded digest is the
  check, whether that archive is still there or cleanup has deleted it (it read the base's
  directories and byte-compared copied spot reads to it before, so a re-verify after cleanup failed:
  Greptile's tenth review). Its cost is the copied bytes' read: at region scale, most of the archive
  for a `--from-current` build after one state's new flight (§8, F-11).
- **Spot reads.** A few hundred tiles fetched from the **public URL** by HTTP range, byte-compared to
  their shard source (a copied tile to the hash the copies check read back); the header and directories read by the same `pmtiles` JS library the web uses,
  and, where the CLI is installed, a second reader: `pmtiles show` over the URL. *Not `pmtiles
  verify`*, which takes a local file only — handed the URL, it failed every build on a machine with
  the CLI (found by the integration's local run, 2026-11-26); the structural verify is the
  assembler's round trip on a local archive (§7.3).
- **Coverage.** Per quarter-quad **the archive holds** (a pilot's manifest records the whole region),
  the pixels its frames supplied (the cut's counts, on the z16 grid) over its nominal outline's;
  anything under 99% listed. Expected: only cells cut by the coast or the Canadian border — and, in
  a pilot, cells whose other work tiles it didn't build.
- **Dates (D318).** Every cell any tile touches has an entry in the date index; every entry names at
  least one flight; every flight's date is a real day that matches its item id's; the index names
  this archive, and the SHA-256 of its decoded JSON is the manifest's. Any miss refuses the build: **an undated cell is
  never published.**
- **Seams.** For every quarter-quad edge whose two sides differ in flight (year or gsd), a sampled
  tile pair rendered into a contact sheet; and a low-zoom (z9–z11) overview of the region, so the
  quilt is looked at before anyone else sees it.
- **A viewer page** in the report: MapLibre over the archive's public URL, with the credit drawn by
  core's own date-range function (§4.2), so a pilot can be looked at before the console's swap exists.
- **The report** lands in `scripts/aerial/.scratch/<campaign>/report/` (gitignored; `keys.ts`'
  `scratchPaths`) and its counts in the run row.

**Publish** is by hand, the bathymetry way: set `VITE_NAIP_PMTILES_URL` in both local web checkouts
and on Vercel (Preview and Production), redeploy; set `NAIP_MANIFEST_URL` on Convex dev (§3.3). The
founder or the governor's named executor sets them; no brief displays a value.

**Clean up.** The campaign's build prefix (shards, indexes, its build manifest, assembly record and
copied tiles' digests) **stays** after verify passes — a re-run of assemble takes the record from it, verify reads the
record, the build manifest and the shards it spot-compares from it — and goes only with the
campaign's archive, when a later campaign's cleanup deletes both as the old build's (*corrected at
the PR's ninth review*: this said the prefix went once verify passed, which would have left a
finished campaign failing its later checks and without its record). The previous archive (and its
index and manifest) is deleted no sooner than a week after the new one is live on Vercel — never by the build itself, and never the newest key
(`run-aerial.sh <campaign> --stage cleanup --old <key> --live-since <day>` refuses both). **The week
counts from publication, which nothing records** (*changed at the PR's review, 2026-11-27*: it
counted from the replacement's upload, and an archive uploaded a month before it was published
could be deleted the day its replacement went live, under clients still holding its URL). So the
operator states the day the web began serving the replacement, `--live-since`; cleanup refuses
without it, with one in the future or before the replacement's upload, and while the web's env files
don't point at the replacement — an archive no env file names has never been live (true of every
archive until B05-2's swap). A bare day counts from its end. A pilot is never published (its viewer
reads it from the upload), so its week counts from the upload and it takes no `--live-since`.
**A base may be cleaned up once every build based on it is assembled** (*the PR's tenth review*): a
build with its record never reads its base again (verify holds its copies to its digests), but one
whose build manifest is in the bucket with no record yet — its assembler running, or still to run —
copies out of it, so cleanup refuses `cleanup.baseInUse` (one listing of the build prefixes' parent,
and a read of each unrecorded build's manifest), naming the build: assemble it, or delete its build
prefix by hand if it is abandoned.

**An assembly that dies before its manifest** — after its archive (or index) went up, before the
manifest, the last write — leaves objects at published keys that nothing names and nothing has
served. **Ruled (the governor, 2026-11-27): they are deleted by hand**, as built. The keys are never
overwritten, so a re-run refuses, naming what was left; the operator deletes those objects
(`rclone deletefile`, `scripts/aerial/README.md`) and assembles again.

### §2.6 — The run record (D218, D310)

Every stage writes an `importRuns` row through `RunLogger`, with a scope stated at start and a
heartbeat as it reports progress, so Machinery can draw a build whole by its campaign id
(`naip-<YYYYMMDD>`). Widen-only additions to `IMPORT_RUN_KINDS` (and `@skating/run-log`'s
`ImportRunKind`, kept in step by `importRunVocabulary.test.ts`):

| Kind | Stage | Scope (`pass`, `states`, `complete`) | Progress (the heartbeat) | Lands in |
| --- | --- | --- | --- | --- |
| `aerial_select` | §2.1 | `archive`, the seven, `true` (a `--states` run: those, `false`) | none until its close, which carries the per-state counts (§2.8: a refused select's row is its open and its failed close) | B05-1 |
| `aerial_tiles` | §2.2 | `archive`, the states its work tiles touch, `true` only for a full build | every 25 work tiles landed (the done records read every ten minutes during a round) | B05-1 |
| `aerial_assemble` | §2.3–§2.5 (assembly, upload, the index, verify) | `archive`, the seven, `true` | from when the assembler has decided (its index reads, overviews and layout are behind it: §2.8), per zoom written and at least every five minutes within one; then per verify check, and every 25 copied work tiles its copies check reads back | B05-1 |
| `aerial_reassess` | §3.3 | `survey` (new), the seven, `true` | at start and finish | B05-4 (split from B05-2, §10.21) |

**`survey`** is a ninth scope (widen-only): *reads a third-party catalog to learn what changed and
writes nothing but the finding*. None of the eight fit — `derived` is computed from data already
held, `archive` acquires data. `states` carries `CT` and `RI`, which `KNOWN_STATE_CODES` doesn't hold;
the validator takes any string, but anything that renders a run's states by that list must not drop
them (the build checks).

The widen deploys before the first run that writes those kinds (widen → deploy → use): B05-1's three
with its merge, before the full region run; B05-4's with its own. The pilot writes to a throwaway
local backend, never dev (G-8 a).

### §2.7 — The date index (D318)

*"we should always show the date of the imagery, regardless of which tile/region."* The pipeline
ships, beside every archive, an index that dates every cell by the flights that actually supply its
pixels.

**Format** (`NaipCellIndex` in core, `naipManifest.ts`; JSON, `version: 1`):

```json
{
  "version": 1,
  "archive": "naip-summer-20261212.pmtiles",
  "flights": [
    { "date": "2023-06-21", "gsd": 0.3, "state": "VT" },
    { "date": "2022-07-07", "gsd": 0.6, "state": "NY" }
  ],
  "cells": {
    "4407339ne": [0],
    "4407336nw": [0, 1]
  }
}
```

- **`flights`** — one entry per distinct (acquisition day, gsd, labeled state): a few hundred for
  the region. `date` is the item's acquisition day (`YYYY-MM-DD`, from its `datetime`), never a
  program year.
- **`cells`** — quarter-quad key → indices into `flights`: the pick's flight first, then any other
  flight that supplies at least one pixel to that cell (§2.2 step 4), most pixels first. A cell
  appears only if the archive has tiles in it; a cell with tiles always appears.
- **Size:** 9,168 cells at ~15 bytes each is ~140 KB raw, ~30–40 KB gzipped (an estimate; the pilot
  measures it). Uploaded gzip-encoded (`Content-Encoding: gzip`), immutable, so the browser fetches
  it once and caches it.
- **Where it lives:** beside the archive, `…/naip-summer-<YYYYMMDD>-cells.json`, its URL derived from
  `VITE_NAIP_PMTILES_URL` (`.pmtiles` → `-cells.json`, core's `naipIndexUrl`). It names its archive,
  and the client refuses an index that names another (a mismatched pair never draws). Its SHA-256 —
  of the decoded JSON, not the gzip body (the encoding is transport) — is in the manifest.
- **Built by** the assembler from the manifest and the shards' per-cell counts (copied from the
  current manifest's `cellCounts` for unchanged work tiles); **checked** by verify (§2.5), which refuses to
  publish an archive with any tile whose cell the index can't date.

**How the map uses it** is §4.2: the cells under the view, their flights, and the credit's month
range. **"Date unknown" is never a shipped state**: the build won't publish one, and the map never
draws the layer until its index has loaded.

### §2.8 — Decide before you write (the eighth review)

**The rule.** Every stage decides before it writes. On any refusal path a stage has written
nothing — not to R2, not to the campaign's scratch files a later stage reads, not a Fly Machine, and
nothing to its run row beyond opening it and closing it failed. Four review rounds in a row found a
stage that wrote first and refused after (a manifest, a done record, a shard, a row's terminal
state); the seventh ("What the build found", the PR's seventh review) was the tiles stage
uploading a changed selection over the build manifest and only then reaching `spawn.sh`'s
live-assembler check.

**The shape.** Each stage is a **preflight** (`src/preflight.ts`) and a **body** (`src/stage/`). The
preflight reads every fact a refusal depends on — the arguments, the campaign's lock, where its
rows may go, which variables are set, whether the campaign is published and from which inputs, what
the bucket's build manifest and record say, whether its assembler or any of its work tiles' Machines
is up (`spawn.sh status`, the one file that knows how Machines are named), which work tiles have
landed — through a `ReadView`, a
world with no way to write, each fact read at most once (`CampaignFacts`); it returns a plan or
throws a `StageRefusal`. The body carries the plan out. Every refusal has an id (`src/refusals.ts`,
105 of them since the tenth review's independent pass); `refusals.test.ts` scans the source so that every refusal constructed names an id from
the catalog and every id is thrown somewhere, holds `CASES` (typed `Record<RefusalId, …>`, so an id
without a case fails `check-types`) and runs each case against a world that records every write
(`stageHarness.ts`), asserting the named refusal, no write beyond the row's open and failed close,
and the bucket and scratch byte-identical; a property test does the same over random combinations
of the facts for the tiles and assemble stages, and holds that under a live assembler the build
manifest never moves. The shell's exits are classified line by line in `tilesScripts.test.ts`: each
refusal runs against its stand-ins and starts no Machine and writes nothing; `cut-aerial.sh`'s order
is held structurally (no R2 write before `unput "$DONE_KEY"`).

**Two allowances, named.** The kept walk and the score caches are memos of reads — written once,
never replaced, read back so a re-run decides the same build (§2.1) — and may be written before a
select refuses on what it computed from them. A failed check in **verify** is its verdict, not a
refusal: the report is written (no later stage reads it) and the row closes failed.

**What can't be decided before a write** — races that exist only once something is started:

- **What only the assembler can decide** (a shard's index against its record, the date index's own
  check, an empty zoom, a copied work tile's counts): the Machine has to be started to read every
  index. It decides before its first write — no progress object is written until it has (the
  latest event is held and handed over then) — and on a refusal leaves only its error object, which
  the laptop relays as `assemble.machine`. Everything a handful of reads can decide is decided on the
  laptop first (published, orphans, landed, the base), so a Machine is started only for these. And
  one the laptop can't see at all, the image (*the tenth review's independent pass*): `spawn.sh
  assemble` hands the Machine the record version the laptop's checkout reads, and the Machine refuses
  another before its first read (`assemble.imageVersion`) — an image built before that flag refuses
  the flag itself — so an image from another build never streams for an hour and a half to a record
  the laptop then refuses, at keys never overwritten.
- **The record that lands** is held to the build manifest again (`finishedAssembly`): an assembler
  attached to, or one that started from a manifest replaced between the laptop's preflight and its
  own read, may have built other inputs. Reachable only from a second machine (the lock covers
  every checkout on this one); never exposed — verify refuses it and nothing points the web at an archive verify
  hasn't passed.
- **`spawn.sh tiles`' own assembler check** stays, for an assembler started between the preflight's
  listing and the spawn (from another machine); it refuses before any `fly machine run`, but after
  the manifest upload — and the next tiles run, with the published selection, puts a drifted build
  manifest back (below).
- **A round's capacity wait past its first batch** fails after some spawns, by design: those Machines
  land their own shards, and the next round or a re-run (which waits for live work tiles) carries on.
- **A worker the laptop can't see, under a live assembler** (*the PR's ninth review*). The laptop
  starts no assembler while any of the campaign's work-tile Machines is up
  (`assemble.workTilesRunning`), and the tiles stage reconciles only once none is (`spawn.sh drain`
  before every reconcile; a wait that gives up fails the stage). Neither reaches a worker started
  from a second machine, or one Fly's listing missed. The assembler, which can't see Fly, checks its
  own reads instead: it keeps a hash of each cut work tile's done record as step 1 read it, and once
  its last pack byte is read — before the archive's upload completes — reads every one again. A
  worker drops its done record before it overwrites the pack and uploads its new record last
  (`cut-aerial.sh`, held structurally by `tilesScripts.test.ts`), so a pack replaced at any moment
  after step 1 read its record leaves that record gone or different: the assembler abandons the
  upload (rclone rcat killed before its stdin ends: no object, at most an unfinished multipart
  upload — H5) and refuses `assemble.shardReplaced`, relayed by the laptop as `assemble.machine`.
  **The residual window is none for the archive's bytes**: every read of a pack (the overviews' and
  the stream's) happens between the two reads of its record, and the index and the date index come
  from step 1's reads of the same records. What it rests on: R2's strong read-after-write
  consistency, and every worker keeping `cut-aerial.sh`'s order (a worker image older than the
  drop-first fix would not — the done records name their image). A pack replaced after the second
  read can't reach this archive; it is the next tiles run's to reconcile.

**Writes in order, and what an interruption between two leaves** (each stage takes the campaign's
lock first — `${XDG_CACHE_HOME:-$HOME/.cache}/skating-aerial/locks/<campaign>.lock`, one directory for
every checkout on the machine — and releases it last, however the process ends short of `kill -9` or
a power loss; one left so is refused `lock.stale` by every later stage, naming the file to remove and
the holder's log):

| Stage | Facts read before any write | Writes, in order | Interrupted between … | Leaves | A re-run |
| --- | --- | --- | --- | --- | --- |
| select | args, lock, row target, `R2_BUCKET`, `NAIP_MANIFEST_URL`; then (row open) strikes confirmed, `--cells`, the current manifest checked, the published manifest | lock → row open → [kept walk: state files, `walk.json` last] → [thumbs, score caches] → `manifest.json` → cloud sheet → row close | walk files and `walk.json` | a walk with no record | walks again (a snapshot without its record is none) |
| | | | manifest and sheet | a manifest with no sheet | decides the same build (kept walk, cached scores) and writes both |
| | | | sheet and row close | a row left running (no aerial kind is ever called stalled) | opens a new row; the old one stays running — cosmetic |
| tiles | args, lock, scratch manifest (a pilot's never built on a build), units (pure), row target, `R2_BUCKET`, published and build manifests, `AERIAL_IMAGE`, Fly (assembler up?), under a live assembler the done records, the snapshot's keys | lock → units → build manifest → snapshot → row open → per reconcile: wait until no work-tile Machine of the campaign is up (`spawn.sh drain`), then read the done records → per round: list file, Machines (each: drop done, pack, index, done) → row close | units and the upload | units for a manifest not yet uploaded | rewrites the units, uploads |
| | | | the build manifest and the rounds | the bucket naming the new selection, its shards not yet cut | an assemble refuses `assemble.notLanded` before any Machine; tiles cuts what is outstanding |
| | | | inside a round (the laptop asleep, a lost stage) | Machines still running — perhaps an earlier selection's, their old done records still standing | waits until none of the campaign's work-tile Machines is up, then reconciles by done record against the manifest it has; never doubles one, and never succeeds over a live one (assemble refuses meanwhile) |
| | | | a Machine's drop and its done record | the work tile outstanding | re-cut by the next round |
| assemble | args, lock, `R2_BUCKET`, row target, build manifest, record (its version), Fly (assembler up? work tiles up?), the error object's time, published manifest, the publish prefix's listing, the base manifest, the done records; on the Machine, first, the record version the laptop hands it (`assemble.imageVersion`) | lock → row open → Machine → [Machine, once decided: progress → archive (one multipart upload) → index → manifest → copied tiles' digests (a `--from-current` build) → record] → row close | the Machine's start and its archive (or a shard replaced under it, a failed read, a stop, a crash: the upload abandoned, `rcat` killed before its input ends) | at most an unfinished multipart upload (no object) | starts it again (or attaches to it) |
| | | | archive and index; index and manifest | an archive (and index) no manifest names | refuses `assemble.orphans` before any Machine: delete them by hand (ruling, §2.5), assemble again |
| | | | manifest and record (the copied digests between them) | a published campaign with no record | refuses `assemble.publishedNoRecord` before any Machine (new: it started a Machine that refused "already assembled"): only while nothing has served them, delete exactly the three published keys it names by hand, assemble again (README; the build prefix stays) |
| | | | the record and the row close | a row left failed or running | takes the record, closes a new row succeeded |
| verify | args, lock, `R2_PUBLIC_BASE_URL`, row target, `R2_BUCKET` | lock → row open → report → viewer → row close | report files | part of a report | writes it afresh (read-only on R2) |
| cleanup | args, lock, `R2_BUCKET`, the publish prefix's listing, the build prefixes' listing and each unrecorded build's manifest (`cleanup.baseInUse`), the web's env files, the plan (every refusal) | lock → old build prefix → old index → old manifest → **old archive last** | any two deletes | the archive and some of the rest | plans again (the archive its refusals read is still there) and deletes the rest — **fixed**: the archive went first, and a re-run then refused `cleanup.absent` with the index, manifest and build prefix left behind |
| foliage | args, lock; the review and the applied dry run decided | lock → [walk, caches] → applied manifest → its cloud sheet → review file (the proposal, until D354) → review sheet | any two | part of the review | rewrites all four — **fixed**: the proposal and sheet were written before the applied select, whose refusal then left them beside no applied manifest |

**The operator's sequences**, each a test (`operatorSequences.test.ts`):

- **select → tiles → interrupted → select with changed picks → tiles**: the new selection is uploaded
  and its changed work tiles re-cut; assemble then builds it, and every identity agrees.
- **The same during assembly** (the seventh review): tiles refuses `tiles.assembling`, the build
  manifest byte-identical; restoring the selection, tiles has nothing to cut and uploads nothing
  while the assembler is up; it finishes from what it read, and the record, the published and the
  build manifests name one build.
- **The same after publication**: select and tiles refuse `published.otherInputs`, nothing moves.
- **A build manifest that drifted under a published campaign** (this finding's leftovers, or the race
  above): the next tiles run with the published selection puts it back — never while the assembler
  is up — and verify passes again.
- **Two terminals, one campaign** (from one checkout or two): the second stage refuses `lock.held`,
  naming the first and its checkout; the first finishes and frees the lock.
- **`--from-current` while its base campaign assembles**: refused `select.fromCurrentUnpublished`
  (the base's manifest names no archive until it is published), or `select.fromCurrentRead` when
  the URL doesn't answer yet.
- **An interrupted cleanup**: the re-run finishes it.
- **Cleanup under a build based on the old archive** (the tenth review): refused `cleanup.baseInUse`
  while that build has no record, nothing deleted; once its record lands, cleanup goes ahead — and
  the build verifies with its base gone (`verify.test.ts`, with a copy of a copy).
- **Select A → tiles → select B → tiles, interrupted with B's Machines up → select A → tiles** (the
  ninth review): tiles waits for B's workers, then re-cuts what they replaced with A's; nothing
  succeeds while they run, and assemble refuses `assemble.workTilesRunning` until they have gone.

---

## §3 — On demand and by cron

### §3.1 — One entry point

`scripts/aerial/run-aerial.sh` — a new package, `@skating/aerial`, beside `scripts/imagery` (whose
Fly app it reuses, with its own image), shaped like `scripts/etl/run-corpus.sh`: it logs itself with
timestamps to `scripts/aerial/.scratch/run-<campaign>.log`, refuses to be piped, and carries one
campaign id across every stage. Every stage CLI (`src/cli/<stage>.ts`) reads the same arguments
through `stages.ts`' `parseStageArgs`, which takes `--flag value` and `--flag=value` alike.

```text
run-aerial.sh <campaign> [--stage select|tiles|assemble|verify|cleanup|all]
              [--states NH,VT] [--cells <file>] [--from-current] [--pilot <name>] [--dry-run]
              [--old <key>]
```

- **`all`** runs select → tiles → assemble → verify, stopping at the first refusal.
- **One stage** re-runs that stage against the campaign's stored manifest — under a campaign already
  published, only with the inputs it was published from (§2.4: the same are already done, others
  refused).
- **`--states` / `--cells`** narrow what is *considered changed*, not what is selected: the rule is
  always applied to the whole catalog (a cell's pick can come from a neighboring state's flight), and
  then only cells in those states (or listed) whose stack differs from the current archive's are
  re-tiled. **`--from-current`** is the partial rebuild: diff against the current manifest, re-tile
  the changed work tiles, copy the rest from the current archive (§2.4). `--states` and `--cells`
  together are refused (one narrowing at a time); `--cells` lists one key a line, `#` comments
  allowed.
- **`--pilot <name>`** writes under `dev/naip/pilot/<name>/…`, never touches the production key
  names, and writes its run rows only to a local deployment (it refuses dev and prod). The flag and
  the campaign go together: `--pilot` needs a `naip-pilot-<YYYYMMDD>` campaign and a pilot campaign
  needs `--pilot`, so no key can put a pilot at the production names.
- **`--old <key>`** belongs to `--stage cleanup` alone, which requires it and takes nothing else but
  `--pilot` and `--dry-run`.

### §3.2 — What "on demand" honestly means

- **The heavy stages run on Fly**, spawned from the operator's laptop with `flyctl`, as A06e's
  backfills are. The laptop runs the orchestration for the build's wall time (about 7–9 h for the
  region on 25 `performance-4x` Machines by the pilot's figures, §6.1; a pilot minutes), so it must stay awake (`caffeinate`) — but every stage is
  resumable, so a laptop that sleeps costs a re-run of the reconcile, not the work done.
- **Convex can launch Fly Machines** — the live imagery pump does (`imageryLive.ts`, `lib/fly.ts`,
  `FLY_API_TOKEN` and `FLY_IMAGE` on Convex dev since 2026-10-09). So a console *Rebuild* is
  technically reachable. It is not built here: an overnight campaign with its run rows written through
  `RunLogger` (the `convex run` CLI with a deploy key) and a long-lived assembler is B01's deferred
  *hosted ETL runner* decision, not a button. Governor fork G-5 weighs a Fly "conductor" Machine as
  the step between.
- **So in this phase**, "on demand" is the command (D218): the July check's record carries the exact
  command, with the campaign id and flags filled in.

### §3.3 — The July reassessment

*Amended at B05-2's scoping (2026-11-29): the check is its own PR, **B05-4**, not B05-2's (G-26,
§10.21); it runs as a Convex **Node** action, since the manifest is 5.4 MB for the pilot and ~6–7 MB
for the region, not ~1.5 MB; and its offer is drawn on B05-3's *Summer aerial* Machinery entry
(F-12 (b), §11), not an imagery page. The design below otherwise stands.*

A Convex job, `aerialReassess`, on the recurrence rollover's shape: **a daily tick with a month
gate** (a no-op outside July, and a no-op again once the year's check succeeded — read from
`importRuns`' `by_kind_started`), so a failed 1 July is retried on 2 July rather than next year. An
admin can also run it at any time with `convex run` (a Machinery *Trigger* once that page exists,
D218, with nothing to dry-run because it writes only its finding).

What one check does, in one action:

1. **Reads the current manifest** from `NAIP_MANIFEST_URL` (public, immutable; 5.4 MB for the pilot).
2. **Enumerates the catalog** — the same ~70 STAC pages the select stage reads, against a deadline
   inside the action limit; items held as compact candidates per quarter-quad (a few MB), not raw
   STAC JSON.
3. **Applies the core rule** with the committed exclusion list and the committed foliage strikes
   (D319), and compares the cells the off-season step reaches with the manifest's `offSeasonCells`:
   a cell new to it (or one that left it, a newer green flight) is reported in the finding by name.
   New September frames are not foliage-scored here; the offer says they are unreviewed.
4. **Diffs** picks and stacks against the manifest: per state, the changed cells, the newest
   leaf-on flight among their new picks and the oldest date it would replace; the count of new picks
   with no reviewed cloud score.
5. **Writes its run row** (`aerial_reassess`, scope `survey`), whose notes and counts carry the
   finding in words, and — when something changed — **the durable record** (below).
6. **Offers, never spends**: the offer is the stored record and nothing else — no email, no
   notification (the founder: no interim surface). Nothing starts a Machine. Until Machinery's page
   exists, the run row is readable on the old Imports page (`/admin/imports?run=<id>`), which needs
   nothing from this phase.

**The record: `aerialOffers`** (one table, B05-4's schema; the *Summer aerial* Machinery entry's future read):

- `status`: `open` · `built` (a build whose manifest postdates the offer was published; the next
  check closes it) · `superseded` (a later check found a different diff and opened a new offer).
- `openedAt`, `checkRunId` (its `importRuns` row), `closedAt?`, `closedByRunId?`.
- `builtFrom`: what the live layer was built from — the archive key, the manifest's build date, its
  rule version and catalog snapshot date.
- `states`: per state, the changed cells' count, the newest flight among the new picks, the oldest
  date it replaces.
- `cells`: at most 500 changed cells (key, the current flight date and gsd, the new one's), and
  `totalCells`; the full diff is recomputed by `--from-current`, so the row never approaches Convex's
  8,192-item array cap.
- `unscored`, `offSeasonChanged` (counts: new picks with no reviewed cloud score; cells joining or
  leaving the off-season list), `command` (the exact `run-aerial.sh` line, formatted by
  core's `aerialRebuildCommand` so the script and the offer agree).
- Index `by_status_opened`. One open offer at most: an unchanged diff on a later check leaves it
  open and sends nothing.

**Where it is drawn**: nowhere in the console yet. Machinery's imagery page (B01's Machinery mode,
§3.4) draws the open offer with its cells, dates, source and command, and *Run now* for the check —
a register row owed to that mode. The founder expects Machinery built long before the first July
check; the record waits for it either way.

**Bounded.** No document read scales with the corpus: the manifest and catalog are fetched, not
stored; the mutations read and write one or two rows. Convex's 1 s limit binds queries and
mutations, not the action; the action's own limit binds the catalog walk, which is why it has a
deadline and a page count.

**Failure-reporting.** A new `FAILING_JOBS` member, `summerAerial`: the tick is all-or-nothing, so
like `seasonWatch` it is counted, never parked; a failed check leaves a failed run row and
Machinery's health read shows it; the July gate retries daily. A catalog answering short (fewer
items for a state than the manifest's snapshot held) is a failure, not "unchanged".

**Copy holds to D3**: the record and the run row speak of a *summer photograph* and its flight dates,
never of ice or conditions.

### §3.4 — Machinery, today

Checked against the code at `11290f1f9`: **the console has no Machinery mode.** `CONSOLE_MODES`
(`apps/web/src/components/admin/shell/consoleNav.ts`) holds Overview, Inbox, Corpus and People;
there is no `/admin/machinery` route and no `components/admin/machinery*`.
`packages/convex/convex/machinery.ts` is the Overview's *Machinery* card's read (`overviewJobs`: the
imagery poll, pump and index, the metric rollups, the last import), not a page. Imagery runs are
managed on the old `/admin/seasons` page's *Satellite imagery* section and import runs on the old
`/admin/imports`. The mocks draw a Machinery imagery page (`machinery-imagery-v5.html`: a band of
crons with *Run now*, the granule ledger) that a *Check for newer summer flights* cron card and an
offer band would slot into — but building it means building the mode, which is B01's §5.5, not a
small slot. So the page is a register row owed to Machinery, and B05 stores the record it will read.

*Since #189 (B01-8a, D340–D346), merged into this branch 2026-11-27:* the mode exists —
`/admin/machinery`, with one page, Corpus — and watches a corpus campaign through the run logger's
lines, beats and one stall rule (core's `runLiveness`). The aerial's runs are in none of it yet: no
aerial kind is a corpus kind, so none is listed in a lane, and none has a gap in `RUN_QUIET_MS`, so a
quiet one is never called late (its stages report per round, per 25 work tiles, per zoom and per
check — irregular, and hours long). A run page opened from the Overview card reads one plainly.
Giving the aerial its own lane, a gap per stage and the logger's `beat()` is that page's work.

*Since B01-8d-2 (#197):* the stages list on Enrichment under *derived*, one row each, ungrouped. The
build's page, its gaps and its beats are B05-3's (§11).

---

## §4 — The app

### §4.1 — The console's aerial becomes one raster source

*Amended at B05-2's scoping (2026-11-29, §10.8–§10.11), against the code as it is now: the swap is
one hook (`useBodyMapCanvas`, which every live map passes), the states are read from MapLibre's
events as §10.11 point 3 says, the head maps overzoom by two levels, and the old lake editor loses
its aerial rather than moving to this one (G-25).*

`consoleAerial.ts` keeps its contract with the map and the rack and changes its source:

- **One `pmtiles://` raster source** on the shared protocol handler (`apps/web/src/lib/mapCanvas.ts`,
  refcounted), `url: pmtiles://<VITE_NAIP_PMTILES_URL>`, so MapLibre reads the zoom range and bounds
  from the archive's header. Tile size per Governor fork G-2.
- **Added only once its date index has loaded** (D318, §4.2), and only to the live map (`liveMap()`,
  the theme-switch lesson); re-added with the new mode's paint after a switch.
- **D312's behavior kept**, staff only (D316): the *Summer aerial* rack row on every Body console
  tab, for any console staffer, remembered per viewer, never reset by a tab; on, without a switch,
  under Class conflicts' head map; dimmed by mode (`AERIAL_PAINT`); placed by `consoleAerialAnchor`
  (under any winter pass, else the console's raster band — over the body's fill, under hazard fields
  and every line).
- **The rack's names** (the founder, F-6 a): the winter pass's row, today *Aerial*
  (`BodyMapPane.tsx`), becomes **Winter satellite**; this layer's stays **Summer aerial**.
- **Every map that draws it** reads the same source and the same credit, because every live map
  goes through `useBodyMapCanvas`: the Body console (`BodyMap.tsx`, `BodyMapPane.tsx`) and every
  embed through `InboxMap` — `CorpusHeadMap`, `CorpusPairMap`, `RefitMap`, `PassShapeMap`,
  `FeatureHeadMap`, Class conflicts' band — with the stills in stories and boards drawing
  `AerialStandIn`. (*Corrected 2026-11-29:* the Inbox's own rack-less `aerial` switch is the **winter**
  pass's, `LAYER_LABELS.aerial`, renamed with the rack; and the old lake editor loses its aerial,
  G-25.)
- **Overzoom.** MapLibre's zoom is in 512-px terms, so the console's ceiling of 17 is the archive's
  deepest level exactly and the head maps' 19 is two levels past it; MapLibre overzooms a raster past
  its source's `maxzoom` natively, so no code is needed. Below tile zoom 7 nothing is drawn (G-23).

**Loading and failed** keep their words and the credit's dock:

- `loading` from the switch on until the source reports its view's tiles loaded (`sourcedata` for
  this source id with `isSourceLoaded` — never `idle`, which doesn't fire after a late `addSource`).
- `failed` when the archive's header **or its date index** can't be read (a 404, a CORS refusal, no
  network, an index naming another archive): nothing draws; *Try again* drops and re-adds both —
  with a new `PMTiles` instance on the shared protocol, since `pmtiles` keeps a rejected header
  (§10.9).
- `partial` when a tile under the view errored (MapLibre's `error` events for this source, with a
  `tile`); an errored tile settles for `isSourceLoaded` and is never retried by MapLibre itself, so
  *Try again* re-adds the source.
- *Loading…* only until the first view after a switch-on or *Try again* settles, not on every pan.
- The *"no timeout, because an abandoned cold render isn't cached"* rule goes: tiles are static.

**Blank URL ⇒ the layer never mounts** (the bathymetry rule): no rack row, and the head map draws
without it. D312's "never disabled" holds for a row that exists.

### §4.2 — The credit: the dates under the view (D318)

The credit dates **the whole view**, not its center:

1. **Which cells.** Core's `quarterQuadsIn(bounds)` enumerates the 3.75′ grid keys over the map's
   visible bounds, on load and on every `moveend`. At the console's widest (Champlain, about tile
   zoom 7.5 in a 1440 × 900 pane) that is ~3,600 keys, a cheap loop; zoomed in to a body it is a
   handful.
2. **Which flights.** Each key in the index contributes its flights (§2.7); a key absent from the
   index has no tiles, so nothing of the layer is drawn there.
3. **What the credit reads** — core's `naipCreditRange(index, keys)`, the earliest and latest
   flight, as month and year:
   - one month: *NAIP Jun 2023* (the console's credit has had no *Aerial ·* before it since the
     founder's 2026-11-27 call, #199; the pilot's viewer keeps it);
   - several: *NAIP Jun 2021 – Aug 2023* — every photograph on screen was flown between the two, so
     none is misdated by a single cell's date; how it sits under the switch is F-13 (ruled (a) by the
     founder, for now: it wraps at the dash, §10.10);
   - no cell in view (past the coverage, into Canada, out to sea): the layer draws nothing there, and
     the credit says so (*None in view* under the switch, *NAIP · none in view* in a dock), never a
     dateless *NAIP*;
   - below the archive's floor (tile zoom 7): *Zoom in* (G-23; the founder's words, 2026-11-29);
   - while loading, the existing suffix (*· Loading…*).

   The words are drafts for the founder's copy pass. The October cells read their month (*Oct 2023*)
   like any other.
4. **No service call.** The index is fetched once a session, before the source is added; Co18 (the
   identify call refused for CORS) closes with the call deleted.

**Never undated.** The build refuses an archive with an undated cell (§2.5); the map adds the source
only after the index has loaded and named this archive; an index that fails to load fails the layer
(nothing draws). So no frame of the summer aerial is ever on screen without its date.

### §4.3 — The USGS path is deleted

Once tiles ship, nothing draws from `imagery.nationalmap.gov`, and its code goes in the same PR
(D305's rule for a replaced path):

- **Web:** `useImageryReveal.ts` and its test; `lib/imageryCache.ts` and `lib/imageryCanvas.ts` and
  their tests; the exportImage and identify halves of `consoleAerial.ts` (`aerialDate`,
  `creditPoint`, `forgetAerialDates`, the reveal call, `aerialMasks`); `useImageryReveal.test.ts`'s
  entry in `src/test/domTests.json`. **The old lake editor** (`LakeEditorMap.tsx`, `/admin/water/$id`)
  is the hook's only other caller (it draws NAIP unmasked under the editor, A06e §5, with no date);
  *amended 2026-11-29 (G-25):* it **loses** its *Aerial* checkbox rather than moving to the archive —
  a dated credit there would be new work on a page being retired — so the hook has no caller left.
- **Core:** `aerialImagery.ts` (`aerialExportUrl`, `aerialIdentifyUrl`, `parseAerialScene`, the
  scene-name parsers and formatters) and `imageryTiles.ts` (the grid-snap), with their tests, once a
  search shows no other reader (the design's search found none outside the reveal; B05-2's, name by
  name, agrees, §10.9) — and `webMercator.ts`, whose only readers are those two and the web's cache
  and canvas.
- **What stays:** the constants and helpers the winter passes import from `useImageryReveal.ts` —
  `FREEZE_UP_LAYER_PREFIX` and `insertBeforeLayerId` (`useFreezeUpFrame`, `useFreezeUpSeam`) — move
  to a small module of their own; whatever of `imageryLayers.test.ts` tests a survivor moves with it.
  **`IMAGERY_LOADING_LAYER_ID` does not survive**: its one reader is the skater map's `imagery-loading`
  wash layer (`skater/map/mapLayers.ts`, about eight lines and an import), filtered to match nothing
  and written by nothing since the hook lost its skater caller; it is deleted with the hook (D316). `imageryMask.ts` in core stays (the winter
  passes' mask bake and `landmarks.ts` use it; `AERIAL_MASK_METERS` goes if nothing else reads it).
- **What a skater sees: nothing changes** (D316). Checked 2026-11-25 at `11290f1f9`, for the founder's
  *"I'm not sure if they currently can or not"*: **no skater can see a summer aerial today**, on the
  web or the phone. On the web, `useImageryReveal`'s only callers are `consoleAerial.ts` and
  `LakeEditorMap.tsx` (both admin); its skater caller, the old `MapView`, went in B03-4 (#98); no
  `_skater` route, skater component or toggle reaches NAIP, and the skater web's imagery is the winter
  passes alone (`ImageryPane` → `useFreezeUpFrame`). What is left is dormant: the wash layer above,
  and comments that still speak of a skater reveal (`skater/map/useMapSpec.ts:78`,
  `lib/mapAttribution.ts:10`, `lib/env.ts:53–54`, `skater/map/mapLayers.ts:4`), which D corrects in
  passing (§10.17), with `mapLayers.test.ts`' two lines that expect the wash. On the phone there was
  never a summer tier (`apps/mobile/src/components/MapView.tsx:417`, `FreezeUpFrames.tsx:6`,
  `ImageryDock.tsx:60` say so, naming `useImageryReveal`, which those comments stop naming; nothing
  fetches NAIP).
- **A guard** (`packages/guards`, since it reads the apps' sources): no `imagery.nationalmap.gov` or
  `USGSNAIPPlus` in `apps/` or `packages/`, and the summer aerial's modules imported by no file under
  `apps/web/src/components/skater/`, a `_skater` route or `apps/mobile/` (D316 held by the build, not
  by habit). *Corrected 2026-11-29 (G-28):* not every `nationalmap.gov` — `hydro.`, `epqs.` and
  `elevation.nationalmap.gov` are live integrations (3DHP, 3DEP).

### §4.4 — The env var

`VITE_NAIP_PMTILES_URL` — the archive's public URL. Named for the source, not the rack's label.
The date index's URL is derived from it (`.pmtiles` → `-cells.json`). Set, as the bathymetry archive
is: both local web checkouts (`apps/web/.env.local`, where the checkouts keep their URLs; cleanup
reads every env file Vite does), Vercel Preview and Production,
`apps/web/.env.example` (blank), the web README's table, and `05-accounts-and-credentials.md` § 2c.
Not EAS: mobile has no console and never draws it (D316). Convex dev gets `NAIP_MANIFEST_URL`
(§3.3), registered in § 2a — with the July check, B05-4. *Checked 2026-11-29:* the bucket's CORS
answers the production alias and `localhost:3000` only, so a Vercel preview and Storybook can't read
the archive (§10.9); the cutover is verified on the dev server and then on production (G-27).

---

## §5 — Risks and rules

### §5.1 — D3: a summer photograph, with its date

The layer is a photograph flown in summer, two to three years apart per state (D147) — and in the
cells the off-season step reaches (§2.1 step 5), in autumn or October. It is never evidence about
ice, and no word may say it can or can't show any: the rule keeps a cell's newest sharpest frame
whatever its season when nothing better is flown, so an absolute claim would be one the catalog can
break. The credit names the program and the flight months under the
view (D318); the July record speaks of flights and cells. No word anywhere calls it current,
live, or satellite "of today".

### §5.2 — D48 takedowns: the lever is display

D48's takedown is a soft-delist of **a water body** (`listed: false`), so the body leaves the map;
it says nothing about imagery and needs nothing from it. The archive is a public-domain mosaic of the
region, not tied to any body, so a landowner's request has nothing in it to remove — and the
console, the only surface drawing it, is staff-only (D312, D316). Confirmed against D48's text.

### §5.3 — The public URL

The archive is public on R2 like the basemap and bathymetry, and its URL is in the web bundle (the
console is a route of the same app), so anyone can read it — NAIP is public domain, so the exposure
is cost, not license, and it is not a skater surface (D316). Cloudflare's edge won't cache an object
this large, so every tile is an R2 Class B read: 10 million free a month, $0.36 per million after.
Staff use is far below that. **The trigger**: the cost ledger (D219) showing R2 reads past the free
tier, or Class B reads not explained by staff sessions; the answer then is a Worker in front of the
archive caching per tile (the protomaps serverless pattern), or a token on the read. *Checked
2026-11-29 (B05-2's scoping, §10.9):* the public host is the bucket's `r2.dev` subdomain (no CDN at
all), the archive and index carry `Cache-Control: public, max-age=31536000, immutable`, and the
bucket's CORS answers only the production alias and `http://localhost:3000` — which keeps other
sites' pages from reading it in a browser, though not a script.

### §5.4 — Seams and the quilt

Adjacent cells from different flights differ in color and in leaf-out. The cutlines make the seams
straight and exact (§2.2), but at low zoom the region reads as a patchwork of state flights and
years. In the console, fenced to one body and usually zoomed in, it is mostly invisible; the verify
report shows it before anyone else does, and the credit's range says when a view mixes flights.
Color matching is out of scope (§1.3).

### §5.5 — The Maine North Woods and other old cells

Maine 2023 didn't fly 565 quarter-quads in the North Woods; they fall back to ME 2021 (807 cells) or
ME 2018 (258) at 0.6 m. That is a recency gap, not a hole. The six October-only cells north of
Rumford take their 2 October 2023 0.3 m frame, in autumn color (§2.1, the founder's ruling, confirmed
2026-11-27). The credit's dates say how old and which month each is. **Revisited 2026-11-27 (D319)**,
once the pilot showed the September flights in color too: turned flights are struck by the founder's
review of flight days (§2.1.4), which moves about 450 Maine cells to ME 2021 or 2018 at 0.6 m, and
the ~80 cells around Rangeley, Rumford and Kingfield with no green frame at 0.6 m or better keep
27 September 2023 at 0.3 m in autumn color, named for the July check.

### §5.6 — Coast and border nodata

Past the last quarter-quad there are no tiles (`--skip-blank`): with the aerial on, the map shows
the dark ground the photograph lies on (`useAerialGround`; *corrected 2026-11-29*: not the basemap's
ground and water, which that layer covers so the light-on-dark inks keep their ground, G-24), which
is honest — no photograph there. Inside a cell, pixels no frame covers (a border
flight's edge with no fallback) are transparent the same way. The photograph stops 0–7 km into
Canada with a hard edge.

### §5.7 — Convex's limits

The July action fetches and diffs in memory; its mutations read and write one or two rows; its
offer holds at most 500 cells. No `.paginate()`, no corpus-wide read.

### §5.8 — Credentials

What exists (the register, 05 § 1): the Fly app `skating-imagery` with R2 credentials staged;
`flyctl` logged in on this machine (and the app's scoped deploy token, `FLY_API_TOKEN`, where a
non-interactive spawn needs one); `FLY_API_TOKEN` and `FLY_IMAGE` on Convex dev for the live pump; R2
tokens scoped per bucket; Planetary Computer needs no account (anonymous STAC and SAS). **What may be
new, a founder task:** if the archive lives in a bucket the app's staged R2 token can't write (G-6),
a token scoped to that bucket, staged on the app; and `NAIP_MANIFEST_URL` on Convex. The founder sets
both; no brief displays a value. Every brief that touches them carries CLAUDE.md's rule verbatim
(§10.2).

---

## §6 — Sizes

### §6.1 — The archive

The design's figures were the scouts' (6.59 M z17 tiles over ~324,000 km², WebP q80 at 8–21 KB a
256-px land tile), ±30%. T's warp proof measured real 512-px tiles on three windows (§9, *What the
build found*), and the integration checked T's arithmetic (2026-11-26). **z18 everywhere** (D317):

| | Design | T, measured | Integration's figure | **The pilot, measured, re-extrapolated** (2026-11-26) |
| --- | --- | --- | --- | --- |
| Archive | ~387 GB | 375–700 GB, ~525 GB central | 380–700 GB, ~550 GB central | **~260 GB (220–300)** — 28 work tiles, 4.08 GB, 26.6 KB a tile over every zoom |
| R2 storage | ~$5.80 / month | ~$8 / month | ~$8.30 / month ($5.70–$10.50) | **~$3.90 / month** ($3.30–$4.50), ~$47 a year |
| Fly compute, a full build | ~220 machine-hours, ~$4 | ~410 machine-hours, ~$7.60 | ~400 machine-hours (320–540), ~$7–10 — unless shared CPUs throttle (below) | **They throttle.** On `performance-4x`: 256 s a work tile (178–356), ~125 machine-hours (87–175), **~$23** ($16–32) at Fly's published performance rate |
| Wall time on 25 Machines | ~9 h | ~16 h | ~16 h (13–22) | **~5 h of tiles** (3.5–7.5) + ~1.5 h assembly + verify: **~7–9 h** |
| Fly outbound transfer | ~2× the archive, ~$15 | ~1 TB, ~$21 | ~1.1 TB, ~$22 (0.75–1.4 TB) | **~520 GB, ~$10** (440–600 GB) |
| A fully covered work tile's shard | ~220 MB | 235–440 MB | 235–440 MB | **176–202 MB on land**, 62–75 MB on Champlain's open water |
| Source read from Azure | 9–10 TB (whole stacks) | 2–9 GB a work tile | | **0.86 GB a work tile** (0.35–2.5; the border tiles read most): **~1.5 TB** (1–2.5), inbound, free |
| Pixel at 44°N | 0.43 m (1.4 ft) | | | |
| The date index | ~140 KB raw, ~30–40 KB gzipped | | not re-measured (the integration's one-tile run: 169 B for 3 cells) | 4,297 B raw, **808 B gzipped** for 209 cells and 17 flights (P's region proof: 26 KB gzipped) |
| The manifest | 1.5–3 MB raw | | ~6–7 MB raw for the region: the integration's pilot manifest, which records every cell and frame, was 5.4 MB before any work tile's counts | **5.41 MB** published with its 28 work tiles' counts |
| A full run, all told | ~$20 | | ~$30–40 | **~$37** ($28–48): ~$23 compute, ~$10 transfer, ~$4 the first month |

**The full run, measured (2026-11-30; *What the full run found*).** The archive is **223.8 GB**
(223,798,036,199 bytes), inside the pilot's 220–300, and the run took **7 h 24 min**. But the
storage row above counts the archive alone, and the build is stored about twice over until a later
campaign's cleanup removes its build prefix (`naip/build/<campaign>/`: the shards, kept for
re-assembly and verify, §2.5): **224.9 GB of build prefix beside the archive, ~449 GB, about $6.70 a
month** at R2's $0.015 a GB-month (~$3.40 of it the archive), until then.

**What the pilot changed (2026-11-26).** The tiles are about half the size T's windows suggested at the
deepest zoom — a tile-zoom-17 512-px tile averaged **21 KB** (land 25–27 KB, Champlain's water 10 KB),
the shallower ones 36–87 KB; per tile zoom over all 28 shards: z11 49.7, z12 57.8, z13 67.7, z14 72.2,
z15 61.7, z16 36.4, z17 21.0 KB — so the region is ~260 GB, not ~550. The extrapolation: 1,764 work tiles at the design's 91% fill is ~1,605
fully covered ones × 140–185 MB a shard (the pilot's mixed mean 146 MB; its land 176–202 MB). And a
`shared-cpu-4x` **does** throttle: its burst balance (19,342) drained in about three minutes, after
which the Machine ran at ~0.44 of a core with 28% steal; on `performance-4x` no tile throttled at all
(throttle counter 0), used 318 CPU-seconds a tile on average (227–400: ~1.2 cores of 4 busy), and peaked
under 0.6 GB of its 8 GB. So **`spawn.sh` spawns work tiles on `performance-4x` with 8192 MB by
default** (the governor, 2026-11-27; performance sizes need 2 GB a CPU), the size every figure above
assumes. The assembler ran on `shared-cpu-4x` in the pilot (97 s, inside the burst balance); for the
region's ~1.5 h it runs on **`performance-2x` with 4096 MB** (G-10, ruled 2026-11-28): never
throttled, a few cents more for the run, inside the table's figures. Read with §6.1's older columns
as history.

**What the foliage review changes (2026-11-27, D319; the rule's list 2026-11-28, D354): nothing
material.** The archive is z18 everywhere, so the tile count is the same whatever the picks; the
committed list changes 211 of 9,168 picks, 52 of them from 0.3 m to 0.6 m sources (0.3 m picks
4,316 → 4,264) — the first proposal, whose figures follow, changed 1,074 and 264 (4,316 → 4,052). The frames
the worker cuts fall from 11,481 to 11,457, the 0.3 m ones among them from 4,676 to 4,419, and the
source pixels decoded — the warp's work, in 0.3 m-equivalents — by about 3%; a 0.6 m source upscaled
to z18 may pack a little smaller, which the pilot didn't separate out (2.9% of cells, so under 1% of
the archive at most). The figures above stand: ~260 GB, ~$3.90 a month, ~7–9 h and ~$37 a full run
(the full run then measured 223.8 GB and 7 h 24 min, and ~$6.70 a month while its build prefix is
kept: above).
Applying it **after** a full build instead would be a `--from-current` rebuild of ~615 work tiles
(35%: 429 touched by a changed pick, the rest by a reordered stack), ~$13 — hence the review first.

**Why the archive moved.** The design's 387 GB is the deepest level alone: 6.59 M 512-px tiles at
tile zoom 17 (the same footprint as a 256-px z17 tile) × ~59 KB, which is 14.7 KB a 256-px quarter —
inside the scouts' 8–21 KB, and no allowance above it. But the archive is a pyramid. Each level above
holds a quarter of the tiles below it, so tile zooms 7–16 hold 1/4 + 1/16 + … = **1/3 of the deepest
level's tile count**, and T's measurements show a shallower tile costs about what a deep one does
(Champlain 41.9 / 42.0 / 42.7 KB at tile zooms 15 / 16 / 17; the 72°W window 67.7 → 80.0 KB from 14
to 17; Maine 94.7 → 75.5 KB) — a downsampled tile packs more detail into the same 512 px. So T's
"overviews add about a third" is right, and the archive is 4/3 × the deepest level. The deepest level
itself: T's real tiles averaged 42.7 KB (a window half lake), 80.0 and 75.5 KB (land). The region is
mostly land, so a mean of ~62 KB (between the design's 59 and the land windows' 78, weighted for the
lakes and coastal quarter-quads) gives 6.59 M × 62 KB × 4/3 ≈ **545 GB**; the range is the measured
extremes, 6.59 M × 43–80 KB × 4/3 ≈ 375–705 GB. (The 6.59 M tile count checks: 9,168 quarter-quads of
~34.5 km² is ~316,000 km², over 0.048 km² a tile at 44°N, ~6.5 M.)

**Why the compute moved.** The design's ~7 minutes a work tile was the scouts' guess. The proof's
z14 windows took 71–130 s on the laptop, network-bound from the US, and a work tile is 64 of them at
full coverage (91% on average); the integration's run of a whole work tile against local sources
spent ~31 ms a tile on the laptop's cores, CPU alone, from 2.4 m sources (a real 0.3–0.6 m frame
decodes 16–64× more source pixels). On a `shared-cpu-4x` in `ams`, where the reads are ~10× faster
than the laptop's (T's estimate, not measured), that is roughly 12–20 minutes a work tile × 1,764 ×
91% ≈ 320–540 machine-hours; T's ~14 minutes, ~410 hours, sits inside it. **The risk the pilot
measures:** Fly's shared vCPUs carry a sustained-use quota (a baseline share of a core with a burst
balance), and a 15-minute CPU-bound tile may drain the burst and run throttled — if the pilot's
seconds per work tile are several times the estimate, the answer is a `performance` size, at several
times the hourly price, for the same total work.

**Transfer.** Fly bills outbound: the shards leave the work Machines for R2 (about the archive's size:
they hold tile zooms 11–17, all but a sliver of it) and the assembled archive leaves the assembler
for R2 (the archive again); reads into Fly — Azure's COGs, R2's shards — are inbound and free. So
~2 × ~550 GB ≈ 1.1 TB at about $0.02/GB (unverified): ~$22. R2 operations are pennies; R2 has no
egress charge. **A full region run is ~$30–40 all told** (compute, transfer, the first month's
storage), against the design's ~$20 — and ~$8 a month to keep (~$100 a year, against the founder's
"about $70 a year"). A partial rebuild costs its share.

### §6.2 — The code

Estimated per piece against the nearest measured analogue in this repo, then multiplied. **These are
design estimates**, re-estimated 2026-11-25 for the rulings — the date index and the per-cell counts
in, the Overview card, its *Dismiss* and the email out; the Corpus wave's design estimates ran ~4× low and its
briefs ~1.0×, and A06e's cutter grew from 154 lines at its first commit to 1,569 hardened.

| Piece | Analogue (measured) | Estimate, lines with tests |
| --- | --- | --- |
| Core: the rule (candidates, leaf-on, newest, 0.3 m window, off-season step, envelope, exclusions, stacks), the grid (`quarterQuadCell`, `quarterQuadAt`, `quarterQuadsIn`, work tiles), input hashes, the diff, the manifest and date-index types, the credit range, and their properties | `granuleSelection.ts` 309, `stacSearch.ts` 139, with tests | 1,500–1,950 |
| Select stage (catalog walk, thumbnail scoring, contact sheet, manifest, run row) | `selectGranules.ts` 346, `publishSearchPlan.ts` 81, `bakeMasks.ts` 304 | 900–1,300 |
| Worker (`cut-aerial.sh`, the stack, tiling, the per-cell counts, the pack) | `cut-granule.sh` 154 → 1,569; `tiles-to-mbtiles.py` 163 | 850–1,350 |
| Orchestrator (`run-aerial.sh`, spawn, reconcile, retries) | `fan-out.sh` 307, `backfill.sh` 238, `status.sh` 107, `run-corpus.sh` 243 | 700–1,000 |
| Assembler (TypeScript streaming PMTiles writer, the date index) and its round-trip tests | `tiles-to-mbtiles.py` 163 (simpler) | 800–1,200 |
| Verify (counts, spot reads, coverage, dates, seams, the viewer page) and cleanup | `buildIndex.ts` 129 | 500–750 |
| Container, Fly, README, the run kinds' widen | `Dockerfile` 114, imagery README 741 | 500–800 |
| **B05-1 sum** | | **~5,750–8,350** |
| Convex: the July check (action, `aerialOffers`, cron, `FAILING_JOBS`, the widen) and tests | `clerkReconcile.ts` 588 + 1,016; `seasonWatchEmails.ts` 267 + 256 | 1,300–2,000 |
| Web: the source swap on every map that draws it, the dated credit, the lake editor, the rack's names, the guard, stories and tests | B01-7a's aerial slice: `consoleAerial.ts` 286 + 212, `AerialCredit` 78 + 88 + 85, `aerialSwitch` 42 + 86 | 1,200–1,900 added; ~3,600 deleted |
| **B05-2 sum** | | **~2,500–3,900** |
| **Sum** | | **~8,250–12,250 new** (was 8,300–12,000) |
| **Honest range** (×1.5 at the low end, ×1.6 at the high, as the first estimate's 12,000–20,000 did) | | **~12,500–19,500 new; ~3,600 deleted** — B05-1 ~8,600–13,400; B05-2 ~3,800–6,200 added |

The size the founder was told stood at design. **Measured at B05-1's PR (#188):** ~23,000 lines
outside `plans/`, the fixtures, the proposal file and the lockfile — about 10,000 of them tests —
so B05-1 alone is past the 12,000–20,000 he was told for both PRs (§6.3). **Re-estimated at B05-2's
scoping (2026-11-29, §10.19):** B05-2 is the web row alone, ~1,700–2,500 added and ~4,000 deleted
(~3,640 measured with `wc -l` in whole files and cases, the rest estimated; the old ~3,600 left out
`webMercator.ts`), anchored on #187 (+937 / −90) and #199 (+1,369 / −302); the Convex row moves to
B05-4 (G-26).

### §6.3 — The PR plan

**Two PRs**, because the web swap can't merge before an archive exists on dev:

1. **B05-1 — the pipeline** (core rule, grid and date-index helpers, `scripts/aerial`, its image,
   the three run kinds' widen in `enums.ts` and `@skating/run-log`): ~8,600–13,400 lines estimated;
   **measured at the PR (#188), ~23,000 lines** outside `plans/`, the fixtures, the proposal file
   and the lockfile, about 44% of them tests (§6.2's estimate ran ~1.7–2.7× low). Over
   CLAUDE.md's ~5,000, for a reason: the rule, the worker, the assembler, the date index and the run
   record are one review boundary — a reviewer can't judge the warp stack without the manifest, the
   assembler without the shards' layout, or the index without the counts the worker takes. It merges
   after the pilot (§7.4) and before the full run, so the full run is from main.
2. **B05-2 — the app side** (the console's swap and the USGS path's deletion, the dated credit on
   every map, the rack's names): *re-scoped 2026-11-29 (§10.8, §10.19)* to the web alone, ~1,700–2,500
   added and ~4,000 deleted; built and proven on the pilot before the full archive exists, opened and
   merged once it is verified and `VITE_NAIP_PMTILES_URL` points at it. The old lake editor loses its
   aerial (G-25). *(Written at design: "the lake editor", "the July check and its record" and
   ~3,800–6,200 added.)*
3. **B05-3 — Machinery watches a region build** (§11), scoped later and merging first.
4. **B05-4 — the July check** (§10.21, G-26): split from B05-2 at its scoping — Convex, needed by July
   2027, its notice on B05-3's *Summer aerial* entry.

Governor fork G-7 records the alternative (one PR, or three).

---

## §7 — Build model

### §7.1 — Builders and territories

The briefs are §10; this is the roster.

| PR | Builder | Territory (in short; §10 names every file) | Waits on |
| --- | --- | --- | --- |
| B05-1 | **X** — the seams | the `@skating/aerial` skeleton, core's typed stubs, the three run kinds, the shard and stage contracts | nothing: lands first, alone |
| B05-1 | **S** — selection | core's `naip*.ts` bodies and the inventory fixture; `scripts/aerial/src/{select,catalog,score}*` | X |
| B05-1 | **T** — tiles | `scripts/aerial/{cut-aerial.sh,run-aerial.sh,spawn.sh,Dockerfile,fly.toml?,README.md}`, `scripts/aerial/src/tiles*`, the warp proof | X |
| B05-1 | **P** — pack | `scripts/aerial/src/assemble/`, `verify*`, `cleanup*`, `viewer/` | X |
| B05-2 | **X** — the seams | the env line, the shared `pmtiles` protocol, the survivors' module (§10.15) | nothing: lands first, alone |
| B05-2 | **N** — the new layer | `consoleAerial.ts`, `AerialCredit`, `useBodyMapCanvas`, the rack's names, the stills and stories (§10.16) | X |
| B05-2 | **D** — the deletion | the USGS path, the lake editor's checkbox, the skater wash, the comments, the guard (§10.17) | X; N merged before its deletions' gates |
| B05-4 | the July check | `aerialOffers`, `aerial_reassess`, `survey`, `summerAerial`, the Node action and cron, the notice on the *Summer aerial* entry (§10.21) | B05-3 merged; scoped later |

### §7.2 — Seams and order

- **X lands first** (§10.3): the types every builder compiles against, the stage and key contracts
  `run-aerial.sh` and the stage CLIs share, and the shard's done record that T writes and P reads.
- **S ↔ T, P:** the manifest (`NaipManifest`) and the work-tile list. T and P build against
  hand-written manifests for the pilot cells until S's select stage lands.
- **T ↔ P:** the shard (`pack`, `idx.json`, the done record with its per-cell counts).
- **S ↔ K:** `selectNaipPicks(candidates, exclusions, offSeason)`, `diffNaipPicks(current, next)` and
  `aerialRebuildCommand` in core; K never re-implements the rule. *(K is B05-4's now, §10.21.)*
- **S ↔ N** (B05-2's web builder, §10.16): `quarterQuadsIn`, `naipIndexUrl`, `parseNaipCellIndex`,
  `naipCreditRange`, `formatNaipCreditRange` in core; N never computes a date itself.
- **Order:** X → S, T and P in parallel → integration → the local proofs (§7.3) → the pilot (§7.4,
  gated) → `/code-review xhigh --fix` → B05-1 opens (#188, the strike list empty, the proposal beside
  it) → merge → the foliage rule (§2.1.4, D354: the founder approved the rule, its list committed) →
  the worker image rebuilt from main → the widen deployed to dev → the full run (the founder's go) →
  B05-2's X → N and D (§10.13), built and proven on the pilot meanwhile → B05-2 opens once the full
  archive verifies → merge. B05-3 merges before the full run (its G-18); B05-4 after B05-2.

### §7.3 — What is proven how

- **The rule: properties on the real inventory.** `fast-check` over generated candidate sets (a pick
  is leaf-on whenever any candidate is; no leaf-on candidate is newer than the pick unless the pick is
  0.3 m within two years; the off-season step runs exactly where no green leaf-on candidate is left,
  with the right why; a foliage strike demotes, never drops; an excluded item is never picked or
  stacked; the stack is
  every other candidate in rule order; the answer doesn't depend on input order) **and** on a
  committed slice of the real inventory (~2,000–3,000 rows chosen to hold every edge class: the six
  October cells, the Long Island glare cells, Aroostook, the 319 two-state cells' kind, NY's April and
  October 2021–2024 frames, VT's and NH's January 2019 frames, the mislabeled Maine items, the 72°W
  line). The full 69,207-item catalog is checked by the select stage itself, each run (§2.1.3).
- **The grid.** `quarterQuadCell(key)` against every catalog footprint in the slice: the nominal cell
  sits inside the footprint with ~300 m to spare on each side. `quarterQuadsIn(bounds)`: any point in
  the bounds has its key in the set (a property).
- **The credit range** (`naipCreditRange`, a property): for any index and any set of keys, the range
  is `null` exactly when no key is indexed, and otherwise every flight of every indexed key lies
  within it, with both ends attained.
- **The warp stack on real COG windows, locally** (GDAL 3.13.2 on the Mac over `/vsiaz/` with a SAS
  token): a z14 window across the VT/NY line on Champlain and one across 72°W; asserted: alpha 100%
  inside the union of cells, no pixel painted by a neighbor's frame, a straight feature (a road)
  continuous across the cutline to a pixel, a partial frame falling through to its fallback, and the
  per-cell counts naming exactly the frames that show.
- **The worker, whole, start to upload** (`cutAerialServed.test.ts`, where GDAL's Python bindings
  are, so not on CI): `cut-aerial.sh` itself with real bash, curl, jq, GDAL, the counts helper and
  the packer, only the network's edges stood in — a local server answering as Planetary Computer's
  SAS and STAC endpoints and as the blob store (byte ranges, through GDAL's own `/vsiaz/`), serving
  synthetic frames, and `--local` for R2. Three shapes, each to the upload and exit 0, the bytes the
  worker reports equal to the bytes the server sent: three single-frame cells, a pick over a fallback
  that shows, a strip the counts' grid can't see. On CI the same script runs on stand-ins
  (`tilesScripts.test.ts`), across cell counts and stack depths that put an empty stats file last.
- **The assembler:** round trip from synthetic shards plus an old archive: every tile read back by the
  `pmtiles` JS reader byte-equal, clustered order checked, the date index naming every tiled cell,
  `pmtiles verify` clean on the output.
- **The Convex job** (B05-4's, §10.21): `convex-test` under the suite's harness, with the catalog and
  manifest fetches faked: unchanged, changed, short catalog (failed), the July gate, the offer opening once, a later
  identical diff leaving it untouched, a different one superseding, a newer manifest closing it as
  `built`, no email or notification sent on any path, `FAILING_JOBS` counted.
- **The web:** the source added only to the live map and only after its index, re-added on a theme
  switch, the states' transitions from MapLibre's events, the credit's range as the view moves (one
  flight, several, none in view), an index for another archive failing the layer, the rack's two
  names, and the guard (§4.3) — in full, §10.16–§10.18 (the lake editor loses its aerial, G-25).

### §7.4 — The pilot, then the region

**The pilot** (the founder's area, F-3 a, widened by F-9 c): Lake Champlain's north end — the VT/NY
line, Vermont 2025 at 0.3 m against New York 2024 at 0.6 m, Québec's edge, big water (~24
quarter-quads) — plus a strip straddling 72°W on the New Hampshire–Massachusetts line near Jaffrey and
Winchendon (~16: the UTM zone seam and another state line); plus a strip north of Rumford (~15: the six
October cells of §2.1's off-season step, their 2023 summer neighbors, and a few cells where ME 2023
meets the ME 2018 fallback); plus a New York join where 2024 meets the 2019 fallback (~8). **~63
cells** in all, the pilot named `champlain-nhma-me-ny`. Built end to end to dev's bucket under
`dev/naip/pilot/champlain-nhma-me-ny/…`, its run rows on a throwaway local backend (never dev), and
looked at in the verify report's viewer page, its credit drawn by core's range. What it must show: a
state line, the
72°W zone seam, a 0.3 m / 0.6 m join, a partial frame falling through, the Canadian border's edge, the
six October cells in autumn color beside their summer neighbors, the ME 2023/2018 and NY 2024/2019
year joins (the two Maine rulings the founder wanted to see before they are final, §5.5), the
credit's range across a join, and the archive loading in about a second. What it measures: seconds
per work tile, bytes per tile at each zoom (to firm §6.1), the date index's size, source bytes read,
outbound transfer, the assembler's throughput. Pennies of spend, started only on the governor's go.

**The full region run** (by the pilot's figures, §6.1: ~7–9 h on 25 `performance-4x` Machines, ~1.5
TB read, ~$37 all told, $28–48; the Machine size is part of his call) is **the
founder's go/no-go**, given the pilot's numbers — never a builder's. **Its foliage review is done**
(§2.1.4, D354, 2026-11-28): the rule's list is committed to `NAIP_FOLIAGE_STRIKES`, so the build is
cut once with the picks he chose rather than re-cut by a `--from-current` rebuild afterwards. It
builds on that list's walk (`naip-20261127`'s, walked 2026-11-26), copied into the run's campaign
before it starts — the select stage refuses another walk (§2.1.4). Read the applied run's cloud
sheet before it: the new picks the strikes make are not cloud-reviewed.

### §7.5 — Definitions of done

- **B05-1:** every gate green (`pnpm check-types`, lint, the suites, `packages/guards`);
  `/code-review xhigh --fix` over the PR's range; the pilot built, verified and looked at by the
  founder; its numbers in *What the build found (B05)* below; CI green including Convex's
  codegen-verify step.
- **The full run:** verify clean (counts, spot reads, coverage limited to coast and border, every cell
  dated, the seams sheet looked at); the archive, index and manifest at their dated keys; the run rows
  read back on dev.
- **B05-2** (*amended 2026-11-29*, §10.18–§10.19): the same gates; the console drawing the full
  archive in both themes on a Body console tab and Class conflicts' head map, each with its dated
  credit, on the dev server before the merge and on production after; Co7's rack names, Co15, Co18
  and Co19 closed in B01's register; no `imagery.nationalmap.gov` request in the web app. (The lake
  editor loses its aerial; the July job is B05-4's.)

### §7.6 — The full run's first hours: what to watch

*Written at the PR's fifth review (2026-11-27)*: what the code can't settle short of a real region
run on Fly and R2. Each is read in the first hour of its stage (tiles from the start, the assembly
when it begins, ~5 h in), with what trips it and what to do.

- **H1 — Planetary Computer under 25 Machines for hours.** The pilot ran 28 work tiles at the same
  concurrency, so a burst was tested; the region sustains it ~5 h: up to 22,886 STAC lookups (the
  units' cell frames, ≤ 68 for one work tile) ≈ 76 a minute, and a SAS token or two a work tile.
  Watch `fly logs --app skating-imagery` for `STAC lookup failed`, `no usable SAS token` and `429`.
  Trips at any work tile dying of them: lower `MAX_PARALLEL` (15) and re-run the stage — it resumes
  by done record, and running Machines are waited for, not doubled.
- **H2 — Fly's API at a five-second poll for hours.** ~3,600 `fly machine list` calls and 1,764
  `fly machine run` in batches of six. Watch `spawn.sh`'s `FAILED to spawn` lines and its
  capacity waits. A failed list reads as the cap (it waits) and a failed spawn is re-spawned next
  round; trips at more than a few percent of spawns failing: raise `POLL_SECONDS` to 15.
- **H3 — The slowest work tile against the deadline.** Each done record's timings. Trips at any tile
  over 30 minutes (half of `AERIAL_TILE_DEADLINE`'s hour) or any worker exit 124 in `fly logs`: raise
  the deadline before the next round, after reading why it was slow.
- **H4 — The assembler's rate on `performance-2x`** (G-10, ruled 2026-11-28; the pilot's 97 s ran on
  `shared-cpu-4x` inside its burst balance, which the region's ~1.5 h would run far past). The row's
  `bytesWritten` every five minutes gives MB/s (the pilot: 47.5). A slower one is still followed (the
  beat is per five minutes, never per zoom); trips below ~25 MB/s (~3 h): let it finish, and read
  why before the next (CPU on two dedicated cores, or R2). And `peakRssMb` at the end against the
  4 GB.
- **H5 — Incomplete multipart uploads.** A Machine that dies mid-upload, or abandons one
  (`assemble.shardReplaced`, §2.8), leaves its parts (up to the archive's ~260 GB, ~$0.13 a day)
  until the bucket aborts them; rclone aborts only the failures it sees, and a re-run starts a fresh
  upload. Before the run, read the bucket's lifecycle rules in Cloudflare's dashboard (R2's default
  for a new bucket aborts after seven days — unverified for this one); after any failed assembly,
  `rclone backend list-multipart-uploads r2:<bucket>`, and abort what it left with `rclone backend
  cleanup r2:<bucket> -o max-age=1h` — **only while no assembler is up** (`scripts/aerial/spawn.sh
  status <campaign>` prints no `assembler` for any campaign that may be assembling): the cleanup
  aborts every upload older than an hour, a running assembly's included.
- **H6 — Select's single long steps** (B05-3's integration). The rule over the whole catalog, its
  invariant check, the manifest and the contact sheet each run with no beat inside them (they are
  synchronous; R brackets each with a beat and models each at 160 s). Late for `aerial_select` is
  10 minutes, twice its 5-minute gap. Watch the terminal's select lines; trips if the page reads
  *Late* while the terminal still shows one of those steps: let it finish, and note the step's time
  so the gap can be set from it. *Watch this on the first run.*
- **H7 — The assembler's start, before it decides.** Boot, the index reads, the overviews and the
  layout write no beat (the Machine holds its events until every refusal is behind it); R models it at
  6 minutes, the region's is estimated under 10; late for `aerial_assemble` is 20 minutes. Watch
  `fly logs --app skating-imagery`; trips at *Late* before anything is written. A Machine still
  reading is working; the laptop fails the row itself after 30 quiet minutes and the Machine stops
  itself after 20 minutes with no progress of its own. *Watch this on the first run.*
- **H8 — Verify's quiet steps.** Reading the archive's directories (~8.7 million entries over HTTP),
  the dates check (every deep tile against the index) and writing the report have no beat inside
  them; minutes each by estimate, late at 20. The spot reads beat every 25 tiles since the
  integration. Watch the terminal's verify lines; trips at *Late* while it is still on one of them:
  let it finish (verify only reads) and note the step's time. *Watch this on the first run.*

The page's *What to watch* carries H6–H8 in its words (`aerialWords`' `WATCH_SELECT_STEPS`,
`WATCH_ASSEMBLER_START` until the assembler's first write, `WATCH_VERIFY_STEPS`), beside H1–H5.

---

## §8 — Forks

Founder forks are marked F, governor forks G. **All eight founder forks were ruled on 2026-11-25**
(§1.2); each is kept here with its ruling for the record. The briefs (§10) build on each governor
fork's recommendation; G-6 is checked at build start.

### Founder forks

**F-1 — The maximum zoom. Ruled: (b), z18 everywhere (D317).** The question: (a) z17 everywhere plus
z18 where the source is 0.3 m, or (b) z18 everywhere. At 44°N a tile pixel is 0.86 m (2.8 ft) at z17,
0.43 m (1.4 ft) at z18. Under (a) the 0.6 m sources (all of New York and about 40% of Maine) would
stop at z17 and lose about half of what the camera recorded, and the map would need two stacked
layers; (b) shows all of it in one source for about $1.70 a month more.

**F-2 — Where the July offer appears. Ruled: neither the Overview nor the Inbox** — *"I think this
belongs in the Machinery pages eventually, where we manage the rest of the imagery runs"*, with no
interim surface: *"Don't worry about the interim, I'll have the Machinery built long before July."*
Stored data shaped for Machinery's imagery page, nothing else (§3.3). The Overview card and the
email are out of B05-2.

**F-3 — The pilot area. Ruled: (a)** — Champlain's north end plus the NH–MA strip across 72°W, ~40
cells (§7.4); widened by F-9 (c) to ~63.

**F-4 — Dev only, or dev and prod, now. Ruled: (a)** — dev only; prod points at the same dated object
at the cutover.

**F-5 — A summer photograph for skaters. Ruled: no (D316)** — *"I don't want summer for skaters at
all. This is purely to help admins place landmarks on the map properly"*; and of the clipped reveal of
one lake, *"at least not for now"*. Neither option the design offered (later via B04, or in this
phase) stands; nothing goes on B04's running list; revisited only on his word.

**F-6 — What the rack calls the two imagery rows. Ruled: (a)** — *Winter satellite* and *Summer
aerial* (Co7's rack half).

**F-7 — The six Maine cells with no summer frame. Ruled: (a)** — the 2 October 2023 frame at 0.3 m,
through the rule's off-season step, held to the committed six (§2.1). With it, a standing
requirement: the imagery's date is always shown, on every tile and region (D318).

**F-8 — Who reviews the cloud and glare candidates. Ruled: (a)** — the builder pre-screens with a
contact sheet; the founder confirms only the frames that would change a pick (§2.1.2).

### Governor forks

**G-1 — The phase token.** (a) `B05`, its own phase; (b) `A06j`, beside A06e's imagery; (c) a B01 PR
(`B01-8`). **Recommendation: (a)** — the `A` era is closed, `B02`–`B04` are taken, and the work has
its own workstreams, decisions and infrastructure, which is a phase by the README's rule.

**G-2 — Tile size.** (a) 512-px tiles, read by MapLibre at `tileSize: 512`, so the deepest level is
z17 in tile numbers while its pixels are z18's; (b) 256-px tiles. Same pixels either way. **The
recommendation: (a)** — a quarter of the tile requests (R2 Class B reads), directory entries and
WebP headers. D317 is worded in pixel terms so it doesn't depend on this.

**G-3 — Assembly.** (a) a streaming PMTiles writer from the shards and the old archive into a
multipart upload, no local copy; (b) a Fly volume and `pmtiles convert` (needs the MBTiles, a spool
and the output on disk — over a terabyte, past one volume, unverified); (c) the laptop (a 387 GB
download and upload, and the disk). **Recommendation: (a)**, proven on the pilot, written in
TypeScript (§2.4); (b) split by zoom band as the fallback if the writer fails its round trip.

**G-4 — The shard cache.** (a) The old archive is the cache: a rebuild re-tiles changed work tiles
and copies the rest from the live archive; (b) keep every build's shards in R2 (doubles storage,
~$70 a year). **Recommendation: (a).**

**G-5 — Who runs the heavy stages.** (a) The laptop orchestrates Fly Machines, as A06e's backfills
do (it must stay awake for the build, 7–9 h by the pilot's figures, §6.1; every stage resumes); (b) a "conductor" Fly Machine runs the
whole build so the laptop can close (it needs a Fly token and a Convex deploy key staged on the app —
new credential placements, a founder task); (c) Convex launches it from a console button. **The
recommendation: (a)** now; (b) or (c) is B01's hosted-runner decision.

**G-6 — Which bucket.** The archive must be publicly readable; the Fly app's staged R2 token is scoped
to `skating-imagery`, while the basemap and bathymetry are public in `skating-basemap` (the register
and the imagery README disagree on where the winter frames live). (a) `skating-imagery` under
`dev/naip/` if it already serves `VITE_IMAGERY_ARCHIVE_URL` publicly (no new credential); (b)
`skating-basemap`, with a new token scoped to it staged on the app (a founder task). **The
recommendation: (a), checked at build start** (T's first task, §10.5).

**G-7 — How many PRs.** (a) Two: the pipeline, then the app side (above); (b) one, held until the
full archive exists (one review, ~12,500–19,500 lines); (c) three, splitting the July check from the
web swap. **Recommendation: (a)** — the pipeline must merge before the full run is from main, and the
app side can't merge before the archive exists.

**G-8 — The pilot's run rows.** The run kinds are new, and a deploy of an unmerged branch's Convex to
dev can drop another branch's indexes (the shared-deployment rule). (a) The pilot writes its rows to
a throwaway local backend and dev gets rows from the full run on; (b) merge the widen alone first.
**Recommendation: (a).**

**G-9 — Splitting the archive by zoom band.** (a) One archive; (b) two or three by zoom band.
**Settled: (a)** by D317 (z18 everywhere is one source).

### New questions the rulings opened (2026-11-25)

**F-9 — Should the pilot also show the October and older-summer cells?** You chose the pilot area
(Champlain's north end plus the NH–MA strip, ~40 cells), and you also said two Maine rulings are to be
seen before they're final: the older summer frames that fill October-flown cells (*"let's see how it
looks and re-address in the future"*), and the 2 October 2023 autumn frame for the six cells north of
Rumford. Neither is in the pilot area, so as planned you'd first see them after the ~9 h region run.
Options: (a) the pilot as you ruled it, ~40 cells; you see the Maine cells after the full run and any
change is a partial rebuild of those cells; (b) add a strip north of Rumford — the six October cells
and their 2023 summer neighbors, plus a few cells where ME 2023 meets ME 2018 (~15 cells, ~55 in
all), so you see both rulings in the pilot; (c) (b) plus a New York join where 2024 meets the 2019
fallback (~8 more). The extra cells cost pennies and add a few minutes. **Recommendation: (b)** — it
puts both of the rulings you wanted to see in front of you before the expensive run, and a New York
2019 join looks like any other year join.

**Ruled: (c)** (the founder, 2026-11-25, through the governor) — the pilot is Champlain's north end,
the NH–MA strip, the Maine strip north of Rumford (the six October cells, their 2023 summer neighbors,
a few ME 2023/2018 cells) and a New York 2024/2019 join: ~63 cells (§7.4, §10.7).

### What the pilot opened (2026-11-27)

**F-10 — Autumn frames inside the calendar.** The pilot showed September flights already in color
(§2.1.4). **Ruled (the founder, 2026-11-27, D319):** the measured screen with his review of flight days
at 0.6; the cells with no green frame at 0.6 m or better keep their newest sharpest frame by rule; the
six October cells keep 2 October 2023. **His review: done, by rule (2026-11-28, D354).** Rather than
review the first proposal (524 entries by flight day), he adopted a wider green measure and approved
a strike rule — frame by frame, a turned pick kept when its replacement costs sharpness or two
years, struck regardless under 0.4 — so the rule's list (436 frames) is the reviewed list,
committed as `NAIP_FOLIAGE_STRIKES` with the review file `scripts/aerial/review/naip-20261127-foliage.json`.

**G-10 — The assembler's Machine size, for a run past its CPU burst** (opened at the PR's fifth
review, 2026-11-27). The governor kept the assembler on `shared-cpu-4x` from the pilot's 97 seconds,
which ran inside the burst balance a shared Machine starts with; the region's ~1.5 h assembly runs
well past it (the work tiles' balance drained in ~3 minutes under load, then ~0.44 of a core). The
assembler hashes and streams rather than decodes, so how far it slows is unmeasured. (a) Keep
`shared-cpu-4x`: no failure either way now (it is followed by a five-minute beat, not by zoom), at
worst a slower assembly, watched by H4 (§7.6). (b) `FLY_ASSEMBLE_VM_SIZE=performance-2x` with its
4096 MB: never throttled, a few cents more for the run. **Recommended: (b)** for the full run — the
assembly is the one stage that can't overlap anything, and a throttled one is hours of a 260 GB
upload. **Ruled (the governor, 2026-11-28): (b).** Recommended to the founder repeatedly without
objection; `spawn.sh`'s default is now `performance-2x` with 4096 MB (`FLY_ASSEMBLE_*` override it),
and H4 (§7.6) watches the rate.

### What the tenth review opened (2026-11-28)

**F-11 — How much of a `--from-current` build's copied bytes verify reads.** The founder ruled that
the assembler records what verify needs about copied tiles, so verify never needs the base (§2.4
step 4, §2.5). As built, verify's *copies* check reads **every** copied work tile's bytes back from
the public URL and holds them to the recorded digest, so any corrupted copy fails. Its cost is that
read: a `--from-current` build after one state's new flight copies most of the region, ~180 GB of a
~260 GB archive — about an hour at 50 MB/s from the laptop, several on a slower link (R2 charges no
egress; ~11,000 ranged GETs of up to 16 MiB). (a) **As built**: every copied byte. (b) Every copied
work tile's tile set (count, ids and lengths — from the directories, no data read), and the bytes of
a fixed sample of copied work tiles (say 8, ~1.2 GB): a systematic copy fault (offsets, layout) still
fails, but a flipped byte in an unsampled work tile passes, as an unsampled cut tile passes today.
**Recommended: (a)** until a region-scale verify shows the wall time is a problem — it is the only
one where a corrupted copy always fails, and verify runs once a campaign. **Ruled (the governor,
2026-11-28): (a), as built**; the README says what it costs at region scale, that verify prints a line
every 25 copied work tiles read back, and that a re-run is safe (it only reads) though not resumable.

### What B05-3's scoping opened (2026-11-29)

**F-12 — Where the summer aerial's build lives in Machinery** (Enrichment, its own sidebar entry, or
the Imagery page), asked in full at §11.2 with the recommendation (a), Enrichment. And the governor's
G-11 to G-18 there: the build grouped by campaign id with no campaign row; a quiet gap per stage and
the beats behind it; Mark failed as for any Enrichment run, Stop still hidden; the winter pump left
as built (it doesn't count the build's Machines); a beat as bookkeeping under §2.8; refusals before a
row left to the terminal; the July check's result left to B05-2; the run waiting for B05-3.
**Ruled 2026-11-29**: F-12 (b) by the founder (*"B for now, maybe C eventually"*), G-11–G-18 by the
governor as recommended; D365, D366.

---

## §9 — Not verified

Relied on from the scouts or from memory, not re-checked for this doc — **as of B05-1's integration
(2026-11-26), with what the build answered marked**:

- The **sizes**: ~387 GB ±30%, ~220 machine-hours, ~9 h on 25 Machines — **revised** by T's
  measurements and the integration's arithmetic (§6.1: ~550 GB, ~400 machine-hours, ~16 h; the
  6.59 M tiles checked against the quarter-quads' area). Still unmeasured: 9–10 TB of source reads
  (and the claim that reading fallbacks only where needed cuts that: the proof's windows read
  135–321 MB a z14 window, which at 64 a work tile is 9–20 GB a tile from the laptop — T estimates
  2–9 GB a tile, as a Machine reads only what shows); seconds per work tile on a Machine, and whether
  shared CPUs throttle under a sustained tile (§6.1). **Measured by the pilot (2026-11-26):** 0.86 GB read a work tile (0.35–2.5),
  ~1.5 TB for the region; 256 s a work tile on `performance-4x`; and **shared CPUs throttle** — a
  `shared-cpu-4x` drained its burst in ~3 minutes and ran at ~0.44 of a core after (§6.1). **Measured:** the date index of the real region
  (P's index proof over the scouts' picks, 2026-11-26): 9,168 cells, 141 flights, 168 KB raw,
  **26 KB gzipped**, 18 bytes a cell; the assembler's memory for a region-sized layout (P's scale
  proof, 8.7 M tiles): **1.39 GB peak RSS**, inside the assembler's 4,096 MB.
- **Planetary Computer**: blobs in West Europe and lossless 4-band COGs (as read by T's proof).
  **Answered:** NAIP's COGs **declare no nodata value and carry no mask; an unflown pixel is RGB
  0,0,0** (T, measured 2026-11-25), so the warps read alpha from `-srcnodata "0 0 0"` with
  `UNIFIED_SRC_NODATA=YES` — a pixel is nodata only when all three bands are 0, and dark water stays
  opaque (the Champlain window, on the lake, had no transparent pixel inside its cells); **anonymous SAS tokens live 15
  minutes** and the endpoint serves the current one however little is left (§2.2). Unverified: the
  STAC's paging behavior from Convex (B05-4, §10.21).
- **Ground facts**: ME 2023's 565 unflown North Woods cells, NAIP ending 0–7 km past the border, the
  ~300 m quarter-quad overlap, the 134 partial Maine picks (S's thumbnails found 140 partial picks
  region-wide). **Answered:** the cloud and glare cases (§2.1.2, the founder's review).
- **Infrastructure**: R2's 5 GiB single-PUT cap and 10,000-part multipart limit; Cloudflare not
  caching an object this size at the edge; R2's free 10 M Class B reads and $0.36/M; **R2's public
  URL serving a `Content-Encoding: gzip` object as such** — answered by the pilot (2026-11-26): it
  does, and decodes it for a client that doesn't accept gzip; Fly's outbound
  transfer rate; the Fly Machine's ephemeral disk size (a work tile's scratch is its shard plus
  small intermediates, a few hundred MB); `ams` being the right region for West Europe; **the
  bucket's location** — answered by the pilot: `ENAM` (S3 `GetBucketLocation`), so the assembler
  stays in `iad`; pushing a second image to `skating-imagery` under its own label without touching
  the pinned cutter image — answered: `aerial-20261126`, by Fly's remote builder, the app's Machines,
  config and secrets untouched; the Machine's root disk — answered: 8.35 GB, a work tile's scratch
  under 0.5 GB of it.
- **Tools.** **Answered:** `gdal raster tile --tile-size 512` (T's proof); `pmtiles verify` clean on a
  streamed archive and `rclone rcat` in 128 MiB parts (P's stream proof, re-run at integration: a
  1.8 GB archive in 15 parts through real `rclone` into a local S3 server, byte-equal, verify clean,
  92 MB/s, 832 MB peak RSS). **Answered by the pilot (2026-11-26):** against R2 itself, a 4.08 GB archive
  in 31 parts, byte-equal from the public URL, at 47.5 MB/s on a Machine in `iad` (~1.5 h for ~260 GB) —
  once the image's rclone was 1.74.4, not Ubuntu's 1.60.1, which can't `rcat` to R2.
- **Which bucket** serves `VITE_IMAGERY_ARCHIVE_URL` publicly (G-6). **Answered** (T, 2026-11-25, by
  hosts and names only): `skating-imagery`, from its own public host at the bucket's root; the
  register had it as `skating-basemap` and is corrected (`05` § 1).
- **The scouts' snapshot** was copied to the gitignored `scripts/aerial/.scratch/scouts/` (§10.3);
  S's first full walk is kept beside its campaign (`.scratch/naip-20261125/inventory/`, in S's copy).

Checked for the design: the inventory's composition by state, year, gsd and month; the mislabeled
Maine items (744, at 42.x°N, a `me_` prefix); the rule's picks re-run (identical to the scouts'); the
six October-only cells; the cloud scores' distribution; the 1,769 / 488 / 135 work tiles at
z11 / z10 / z9; that MapLibre 6.19 draws a missing `pmtiles` raster tile transparent rather than
falling back to its parent; that Convex already launches Fly Machines; that the skater web no longer
calls `useImageryReveal`. Checked for the rulings (2026-11-25, at `11290f1f9`): that no Machinery
mode, route or page exists (§3.4); that `InboxMap.tsx`, `CorpusHeadMap.tsx`, `BodyMap.tsx` and
`LakeEditorMap.tsx` draw or credit the aerial; that the rack's winter row reads *Aerial* in
`BodyMapPane.tsx`; that `importRuns` has `by_kind_started` and a Convex action can open its own run
(`standing.ts`); that `/admin/imports` takes `?run=`; that CI runs no Python; that D84 and D146 are
the decisions the skater ruling amends; and that no skater path on the web or the phone can show a
summer aerial today (§4.3).

---

## §10 — The builds: briefs

Written 2026-11-25 against `summer-aerial-tiles` rebased on main at `11290f1f9`. The governor's
harness is B01's (`plans/phases/B01-admin-console.md` §12, as *Briefs (B01-7a)* adapts it): builders
are subthreads, each in its own copy of the governor's worktree, committing there; their work comes
back by a file merge; disjoint territories keep the merges clean; builders never push or deploy.

### §10.1 — How these briefs work

- **A brief is pasted as two blocks**: *Every brief begins with this* (§10.2, its placeholders
  filled) and the builder's own section.
- **X lands first, alone** (§10.3). S, T and P start when the governor says X is merged, and pull it
  with `merge_worktrees`.
- **The phase branch** is `summer-aerial-tiles` (or the governor's cut of it), rebased on main.
  B05 shares no files with B01-7b's territory except `plans/` and the run-kind lists in
  `lib/enums.ts` and `scripts/run-log/src/types.ts`; X's hunk there is three lines, merged after
  whatever 7b has landed.
- **Decision numbers.** B05 holds D314–D318. B01-7b mints from D319 up.
- **Disk.** The machine had about 24 GB free on 2026-11-25; each builder's `pnpm install` is about
  2 GB, and the pilot's local proof windows are small. Four copies fit; the governor checks before
  starting a fifth.
- **The scouts' snapshot.** The catalog inventory, thumbnails and picks are in another session's
  scratchpad (`…/03acff8b-d7f9-4a22-a2da-2ee61a619aa9/scratchpad/naip2/`, about 380 MB, the
  inventory 12 MB in `inv/`). X copies `inv/` and `picks_T2.json` into the package's gitignored
  `scripts/aerial/.scratch/scouts/` before anything else, so S's fixture doesn't depend on a
  directory a reboot can clear. Never copy `tok.json` (a SAS token). *Done 2026-11-25:* `inv/`
  (seven `<st>.jsonl`, 69,207 rows, and their walk logs), `picks_T2.json` and `cloudall.json` (the
  scouts' per-pick thumbnail scores, 0.4 MB), 13 MB in all; the 380 MB of thumbnails stayed behind.

### §10.2 — Every brief begins with this

You are a builder for Phase B05 (the summer aerial as our own region-wide NAIP archive), in the
`skating-app` monorepo. Read `CLAUDE.md`, then `plans/phases/B05-summer-aerial.md` in full — §2 (the
pipeline), §2.7 (the date index), §7 (the build model) and §10 (these briefs) are yours; D314–D318 in
`plans/01-decisions.md` are the rules. The existing winter-imagery pipeline is the pattern, read and
never edited: `scripts/imagery/` (`cut-granule.sh`, `fan-out.sh`, `backfill.sh`, `status.sh`,
`tiles-to-mbtiles.py`, `Dockerfile`, `fly.toml`, `README.md`, `src/selectGranules.ts`), core's
`granuleSelection.ts` and `stacSearch.ts`, `scripts/run-log/` (`RunLogger`), and
`packages/convex/convex/importRuns.ts`.

You work in your own copy of the governor's worktree, on the phase branch, and commit there. Your
changes come back to the governor by a file merge. Start with `pnpm install --frozen-lockfile`, once.

The invariants:

```
- Never display an env file or a variable's value — not `cat`, `echo`, `env`, `printenv`, nor a
  `grep -v` that keeps values; a transcript is forever, and one such dump rotated five secrets. To
  learn which variables exist: `grep -o '^[A-Z_][A-Z0-9_]*=' <file>`. To load them:
  `set -a; source <file> >/dev/null 2>&1; set +a`.
- Never bare `git stash` / `git stash pop`: the stash stack is shared by every worktree and session,
  and a pop can land someone else's work. Set work aside with a WIP commit. Commit with explicit
  paths, never `git add -A` or `git add .`. Trailer:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `pnpm`, never `npx` (the root devEngines blocks npm, and the error doesn't say so). Run
  `pnpm install --frozen-lockfile` once in your own copy; never another install, never `pnpm add`.
  A dependency you need is a seam request.
- D3: no copy, score, decay curve or classification may say or imply that ice is safe, skateable,
  or "good to go", or predict it. The summer aerial is a photograph flown in summer; nothing calls it
  current or live.
- D316: the summer aerial is console staff's only. Nothing you write reaches a skater surface
  (`apps/web/src/components/skater/`, `apps/mobile/`).
- D40: tests land with the feature — Vitest for logic, `fast-check` for the selection rule and every
  piece of date or grid math, `convex-test` for functions; the goal is 100% coverage, relaxed only
  where a line genuinely isn't worth a test, and you say which. US spellings in all new text. No
  decision numbers or section marks in any UI text or email. The repo is public: no real person's
  name or address in a fixture.
- Territory: you own <paths>. Edit nothing else. A change you need outside it is a seam request in
  your report, never an edit. `scripts/imagery/**` is the live winter cutter's: read it, never edit.
- Targeted tests only: `pnpm --filter <package> exec vitest run <files>`, plus
  `pnpm --filter <package> check-types` and `pnpm exec biome check <files you touched>`. The full
  suite is the governor's.
- Run every gate in the foreground and wait for it inside the turn. Never start a gate, a build, a
  spawn or a watch in the background and end the turn: a turn that ends with work running reports
  nothing.
- No pushes, no deploys, no `convex dev` against dev, no `convex deploy` ever. No cloud spend (no
  `fly machine run`, no image push, no R2 write) except a step this brief marks as gated, and then
  only after the governor's explicit go for that step.
- Before you report: mutation-check the invariants your tests guard (B01 §12.5) and name the
  mutations; say which lines you left untested and why.
- Report as your final message, compactly: what landed (one line per commit); the gates you ran and
  their counts; the mutations run; seam requests; anything you could not verify; branch + HEAD.
```

### §10.3 — X: the seams (T0, lands first)

**Owns:**
- **The package skeleton** `scripts/aerial/`: `package.json` (`@skating/aerial`, private, ESM;
  dependencies `@skating/core`, `@skating/run-log`, `pmtiles` at the web's range `^4.5.0`;
  devDependencies as `scripts/imagery/package.json`'s plus `fast-check` `^4.10.2`; scripts
  `check-types`, `test` with coverage, and one per stage CLI), `tsconfig.json`, `vitest.config.ts`
  (imagery's shape and thresholds, the CLI shells excluded by name), a package `.gitignore`
  (`.scratch/`); the lockfile, from X's one `pnpm install` (X is the only builder who installs a
  dependency). Copy the scouts' snapshot into `.scratch/scouts/` (§10.1).
- **Core's typed stubs**, each exporting its final signature with a body that throws `PLACEHOLDER`,
  exported from `packages/core/src/index.ts` now so no later builder edits it:
  - `naipSelection.ts`: `NaipCandidate` (item id, quarter-quad key, labeled state, acquisition date,
    gsd, `naip:year`, bbox), `NaipExclusion` (item id, `cloud` | `glare`, `reviewedBy: 'founder' |
    'builder'`, `reviewedOn`), `NaipCellPick` (key, pick, `step: 'leafOn' | 'offSeason'`, stack,
    states), `NAIP_RULE_VERSION`, `selectNaipPicks(candidates, exclusions, offSeasonCells)` →
    `NaipSelection`, `diffNaipPicks(current: NaipManifest, next)` → `NaipPickDiff`.
  - `naipGrid.ts`: `quarterQuadCell(key)`, `quarterQuadAt(lat, lng)`, `quarterQuadsIn(bounds)`,
    `workTilesOf(key)`, `NAIP_WORK_ZOOM = 11`, `NAIP_MIN_ZOOM = 8`, `NAIP_MAX_ZOOM = 18` (D317,
    pixel zooms), `NAIP_TILE_SIZE = 512`, `naipTileZoom`, `WorkTile`, `workTileKey`,
    `parseWorkTileKey`.
  - `naipManifest.ts`: `NaipManifest` (§2.1.3), `NaipCellIndex` and `NAIP_CELL_INDEX_VERSION = 1`
    (§2.7, the format verbatim), `parseNaipCellIndex(json, archiveName)`, `naipIndexUrl(archiveUrl)`,
    `naipCreditRange(index, keys)` → `{ from: string; to: string } | null` (`YYYY-MM-DD` days),
    `formatNaipCreditRange(range)`, `AERIAL_STAGES`, `AerialRunOptions`,
    `aerialRebuildCommand(campaign, options: AerialRunOptions)`.
  - `naipExclusions.ts`: `NAIP_EXCLUSIONS: readonly NaipExclusion[] = []` and
    `NAIP_OFF_SEASON_CELLS` — the six keys of §2.1, final (the founder's ruling).
- **The run kinds' widen** (three lines each): `aerial_select`, `aerial_tiles`, `aerial_assemble` in
  `IMPORT_RUN_KINDS` (`packages/convex/convex/lib/enums.ts`, with a comment naming
  `scripts/aerial`) and in `ImportRunKind` (`scripts/run-log/src/types.ts`), and their rows in
  `scripts/run-log/README.md`'s table. `pnpm --filter @skating/convex codegen` to confirm
  `convex/_generated` doesn't change (commit it if it does).
- **The shared contracts** in `scripts/aerial/src/`: `keys.ts` (the R2 key layout of §2.4 and the
  build prefix of §2.2 — `archiveKey`, `indexKey`, `manifestKey`, `buildPrefix`, `shardKeys`, each
  taking an optional pilot name), `stages.ts` (the stage names, the flags of §3.1 and one
  `parseStageArgs`, the contract `run-aerial.sh` and every stage CLI share), and `shard.ts` (the
  pack's index entry, the done record with its input hash, image digest, timings and per-cell counts
  `Record<cellKey, Record<itemId, number>>`). Implemented and tested, not stubs: they are small, and
  three builders read them.

**Tests owed:** `keys.ts`, `stages.ts` and `shard.ts` at 100%; `importRunVocabulary.test.ts`
(`packages/guards`) green with the three kinds.

**Gates, in the foreground:** `pnpm --filter @skating/aerial check-types`,
`pnpm --filter @skating/aerial exec vitest run`, `pnpm --filter @skating/core check-types`,
`pnpm --filter @skating/guards exec vitest run`, `pnpm --filter @skating/convex check-types`, Biome
on every file touched.

**Mutation checks:** drop one kind from `ImportRunKind` (the vocabulary guard must fail); make
`archiveKey` ignore the pilot name (a `keys.ts` test must fail).

**Credentials:** none.

**As built (X, 2026-11-25).** The files are the contract; this is the map, and where it differs
from the snippets above, the files win. Core (all exported through `index.ts` already; S adds any
further export in its own files with no `index.ts` edit, since every line there is `export *`):

- `naipSelection.ts` — **built:** `NAIP_RULE_VERSION = 1`, `NAIP_STATES` (the seven) and
  `NaipState`, `isNaipState`. **Types:** `NaipCandidate { itemId, key, state: NaipState, acquired:
  'YYYY-MM-DD', gsd, year, bbox: [w, s, e, n] }`; `NaipExclusion { itemId, reason:
  NaipExclusionReason, reviewedBy, reviewedOn }`; `NaipPickStep`; `NaipCellPick { key, pick, step,
  stack (the fallbacks, pick excluded, next choice first), states }`. **Stubs:**
  `selectNaipPicks(candidates, exclusions, offSeasonCells): NaipSelection` — *returns* `{ picks,
  dropped: { coarse, outsideState, excluded }, offSeasonBeyondList }` rather than refusing, so the
  select stage refuses on a non-empty `offSeasonBeyondList` and the July check reports it;
  `diffNaipPicks(current: NaipManifest, next: readonly NaipCellPick[]): NaipPickDiff` (`cells:
  NaipCellChange[]` with `from`/`to` `NaipFrameRef | null` and `stackOnly`; `states:
  NaipStateChange[]` with `cells`, `newest`, `oldestReplaced`).
- `naipGrid.ts` — **built:** `NAIP_WORK_ZOOM = 11`, `NAIP_MIN_ZOOM = 8`, `NAIP_MAX_ZOOM = 18` (pixel
  zooms, §2.2 step 3), `NAIP_TILE_SIZE = 512` (G-2), `naipTileZoom(pixelZoom)` (pixel zoom → the
  archive's 512-px tile number), `WorkTile { z, x, y }`, `workTileKey(tile)` → `11/<x>/<y>`,
  `parseWorkTileKey(key)`. **Stubs:** `quarterQuadCell(key): BBox` (core's `BBox`, `minLat`…),
  `quarterQuadAt(lat, lng): string`, `quarterQuadsIn(bounds: BBox): string[]`,
  `workTilesOf(key): WorkTile[]`.
- `naipManifest.ts` — **built:** `NAIP_ARCHIVE_SUFFIX`, `NAIP_INDEX_SUFFIX`, `NAIP_MANIFEST_SUFFIX`
  (`keys.ts` and `naipIndexUrl` share them), `NAIP_MANIFEST_VERSION = 1`, `NAIP_CELL_INDEX_VERSION =
  1`, `AERIAL_STAGES` and `AerialStage`, `AerialRunOptions` (the flags of §3.1 as optional fields).
  **Types:** `NaipManifest` (§2.1.3 as amended: `frames` by item id, `basedOn`, per work tile
  `retile`, `archive?`/`cellIndex?` as `NaipPublishedObject { name, bytes, sha256 }`),
  `NaipManifestCell`, `NaipManifestWorkTile`, `NaipManifestFrame`, `NaipCellIndex` and
  `NaipCellIndexFlight` (§2.7 verbatim). **Stubs:** `parseNaipCellIndex(json, archiveName)` (throws
  on a refusal), `naipIndexUrl(archiveUrl)`, `naipCreditRange(index, keys: Iterable<string>):
  NaipCreditRange | null` with `from`/`to` as `YYYY-MM-DD` days, **`formatNaipCreditRange(range)`**
  (new: `Jun 2023` / `Jun 2021 – Aug 2023`, so W never formats a date itself), and
  `aerialRebuildCommand(campaign, options: AerialRunOptions)`.
- `naipExclusions.ts` — final: `NAIP_EXCLUSIONS = []`, `NAIP_OFF_SEASON_CELLS` (the six, checked
  against the scouts' inventory: each has a `…_030_20231002_…` frame).

`scripts/aerial/src/` (built, 100% covered):

- `keys.ts` — `parseCampaign(id)` (`naip-<YYYYMMDD>` / `naip-pilot-<YYYYMMDD>`, a real day),
  `isPilotName`, `archiveName` / `indexName` / `manifestName(campaign)`, `publishPrefix`,
  `archiveKey`, `indexKey`, `manifestKey`, `buildPrefix` (a pilot's is
  `naip/build/pilot/<name>/<campaign>/`), `buildManifestKey` (the select stage's manifest before
  publish), `shardKeys(campaign, tile: WorkTile, pilot?)` → `{ pack, index, done }`
  (`….pack`, `….idx.json`, `….done.json`), `parseArchiveKey(key)` (cleanup's `--old`),
  `inventoryKey(walkedOn, state)`, `AERIAL_SCRATCH` and `scratchPaths(campaign, root?)` →
  `{ dir, manifest, inventory, report, log }`. Every key function takes `(campaign, pilot?)` and
  **throws on a pilot campaign without its name or a name on a production campaign**.
- `stages.ts` — `parseStageArgs(argv, forStage?)` → `StageArgs` (every field present: `null` /
  `false` when absent), throwing `StageArgsError`; a stage CLI passes its own stage as `forStage`.
  `AERIAL_USAGE`, `ALL_STAGES`, `stagesToRun(stage)`, `stageArgsToOptions(args)` (→ core's
  `AerialRunOptions`, for `aerialRebuildCommand`), `parseCellList(text)` (the `--cells` file).
- `shard.ts` — `SHARD_TILE_ZOOMS` (`{ min: 11, max: 17 }`, tile zooms), `ShardIndexEntry { tileId,
  offset, length, sha256 }` (the brief's three plus the offset), `ShardIndex { version, workTile,
  entries }`, `ShardCellCounts`, `ShardDone { version, campaign, workTile, inputHash, image (pinned
  `…@sha256:…`), tiles, bytes, packSha256, timings: Record<step, ms>, cellCounts, finishedAt }`,
  `checkShardIndex(json, packBytes?)`, `parseShardDone(json)`, `tileInWorkTile(tileId, tile)`,
  `shardLanded(done | null, { campaign, workTile, inputHash })`.
- The stage CLIs are `src/cli/<stage>.ts` (`select`, `tiles`, `assemble`, `verify`, `cleanup`), each
  a `pnpm --filter @skating/aerial <stage>` script and excluded from coverage by name, as is P's one
  process boundary, `src/assemble/upload.ts` (the `rclone rcat` stream).

### §10.4 — S: selection

**Owns:** `packages/core/src/naipSelection.ts`, `naipGrid.ts`, `naipManifest.ts` (replacing X's
stubs), `naipExclusions.ts` (the entries, once reviewed), `naipCatalog.ts` (new: the Planetary
Computer STAC walk by POST paging and the anonymous SAS token, `fetch` injected — beside
`stacSearch.ts`, which the live winter poll shares and S does not edit), their tests, and the fixture
`packages/core/src/fixtures/naipInventory.jsonl`; in `scripts/aerial/src/`: `cli/select.ts` (the
stage CLI, `parseStageArgs(argv, 'select')`), `catalog*.ts` (the CLI side of the walk and the inventory archive), `score*.ts` (thumbnail
scoring and the contact sheet), their tests.

**Builds:** the rule of §2.1 exactly — the five steps, the envelope drop (§2.1.1), the exclusions
before the season step, the off-season step and its refusal outside `NAIP_OFF_SEASON_CELLS`, the
fallback stacks; the grid; the input hash per work tile (a stable hash of the stack ids, the rule's
version and the image's inputs); `diffNaipPicks`; the date-index helpers (`parseNaipCellIndex`,
which refuses another archive's index or an entry with no flight; `naipIndexUrl`;
`naipCreditRange`); `aerialRebuildCommand`. The select stage: the walk over the seven states, the
inventory archived to `scripts/aerial/.scratch/<campaign>/inventory/` (the private bucket's copy is the full
run's, by the governor's executor), the scores, the manifest, the run row (`aerial_select`, scope per
§2.6, heartbeat per state) through `RunLogger`, its counts and the whole-catalog invariants of
§2.1.3. The scoring step decodes thumbnails with GDAL (`gdal raster info --stats`, or a small helper
over the GDAL 3.13.2 already on the Mac) rather than a new npm image library; if that is impossible,
a seam request.

**The cloud pre-screen** (F-8 a): run the scores over the real catalog, sort the high ones into
false positives (set aside, listed), likely cloud or glare on a pick (a contact sheet showing each
beside the frame that would replace it, for the founder), and likely cloud on a fallback only
(decided by S, listed). The founder's contact sheet goes in the report as a path; S commits only
the entries the governor relays as confirmed, plus its own fallback-only ones marked `builder`.

**The fixture:** ~2,000–3,000 rows cut from the scouts' inventory (`scripts/aerial/.scratch/scouts/`;
a fresh walk if it is gone), holding every edge class of §7.3, as compact candidates (~400 KB).

**Tests owed:** the properties of §7.3 for the rule (`fast-check`), the grid, `quarterQuadsIn` and
the credit range; the fixture's known answers (the six off-season picks are the 2 October 2023
frames; the Long Island and Aroostook strikes fall back as §2.1.2 says; the 744 mislabeled items are
dropped; the 319 two-state cells compete); `parseNaipCellIndex`'s refusals; the walk's paging, short
answers and expired-token retry against a fake `fetch`. Core's thresholds stand; the goal is 100% of
`naip*.ts`.

**Gates, in the foreground:** `pnpm --filter @skating/core exec vitest run src/naip`,
`pnpm --filter @skating/aerial exec vitest run src/select src/catalog src/score`, both packages'
`check-types`, Biome on touched files. Then the select stage for real, as a dry run
(`--dry-run`: the manifest under `.scratch/`, no run row), on the laptop; report its counts against
§2.1's table.

**Mutation checks:** the two-year window `<=` → `<`; the 20 May clause dropped; the exclusions
applied after the season step; the off-season refusal removed; the stack's order reversed;
`quarterQuadsIn` off by one cell at an edge; `naipCreditRange` returning the first key's flight
only. Each must fail a named test.

**Credentials:** none. The STAC and the SAS token endpoint are anonymous; a SAS token is a short-lived
credential, so it is never printed, logged or committed.

### §10.5 — T: tiles, the worker and the entry point

**Owns:** `scripts/aerial/cut-aerial.sh` (the worker), `scripts/aerial/run-aerial.sh` (the entry
point, §3.1), `scripts/aerial/spawn.sh` (spawn, drain, reconcile, retry: `fan-out.sh` and
`backfill.sh`'s shapes, their caps and warnings carried over), `scripts/aerial/Dockerfile` (§2.2:
the same pinned GDAL base, rclone, `pmtiles`, Node 26 for P's assembler; entrypoints `cut-aerial`
and `assemble-aerial`), `scripts/aerial/fly.toml` only if `fly deploy --build-only` needs its own,
`scripts/aerial/README.md` (the runbook: the six ways to get Fly wrong, carried from the imagery
README; the stages; the pilot; publish and cleanup), `scripts/aerial/src/tiles*.ts` (the work units
from the manifest, the input hashes compared, the reconcile by done record — `shard.ts`'
`shardLanded`, never presence), `scripts/aerial/src/cli/tiles.ts` (the stage CLI),
`scripts/aerial/proofs/` (the warp proof), their tests.

**First task — G-6, before anything that writes:** find which bucket serves
`VITE_IMAGERY_ARCHIVE_URL` publicly and whether the Fly app's staged R2 token can write there, **by
names and hosts only**: compare the URL's host against the buckets' public hosts in a script that
prints only `matches skating-imagery: yes/no`, never the URL itself; `fly secrets list --app
skating-imagery` prints names and digests, never values. Report the answer; the governor decides (a
new token is a founder task).

**Builds:** the warp stack of §2.2 exactly (warped VRTs cut to each cell's own outline on z18's grid,
RGB only, alpha from nodata, the mosaic ordered pick last, fallbacks only where needed), `gdal raster
tile` at z11–z18 WebP q80 `--skip-blank` at the tile size G-2 rules (512), **the per-cell counts**
(§2.2 step 4: on the z16 grid, each frame's pixels in stack order, any pixel counts), the shard per
`shard.ts`, the done record; SAS refresh per work tile; `run-aerial.sh`'s stages, logging and
refusals (piped, no campaign, a `--pilot` against a non-local Convex target); the run row
`aerial_tiles` with a heartbeat every 25 work tiles. The local warp proof (§7.3) as a script over
real COG windows with GDAL on the Mac.

**Tests owed:** `tiles*.ts` at 100%: the work units from a manifest; a changed stack changes exactly
its work tiles' input hashes (a property); reconcile counts a done record with a stale hash as
outstanding and never counts presence (a property); the three retry rounds and the failed list.
`run-aerial.sh`'s argument refusals through `stages.ts`' tests (X's) plus a shell smoke run with
`--dry-run`. The warp proof's assertions, run locally, results in the report.

**Gates, in the foreground:** `pnpm --filter @skating/aerial exec vitest run src/tiles`,
`check-types`, Biome; `shellcheck` on the shell scripts if it is installed (say if not); the warp
proof; `docker build` of the image **locally only** (no push).

**Mutation checks:** reconcile by presence (a property must fail); the cutline dropped from one
warped VRT (the proof's "no pixel painted by a neighbor" must fail); the stack's order reversed (the
proof's "partial frame falls through" must fail); the counts taken before the stack's order (the
proof's "counts name exactly the frames that show" must fail).

**Gated step (the governor's go, cloud spend):** pushing the image to the Fly registry under its own
label (`fly deploy --build-only --push --app skating-imagery --dockerfile scripts/aerial/Dockerfile`
with an image label; never plain `fly deploy`; never re-pin `FLY_IMAGE`) and the pilot's spawns
(§10.7).

**Credentials:** `flyctl`'s own login on this machine (or the app's scoped `FLY_API_TOKEN`, if the
governor says to export it); the R2 credentials are the Fly app's staged secrets, read by the
Machine, never on the laptop. The env-file rule in §10.2 applies verbatim: never display a variable's
value, a token, or a SAS URL.

### §10.6 — P: pack — assemble, the date index, verify, cleanup

**Owns:** `scripts/aerial/src/assemble/` (the streaming PMTiles v3 writer: header, varint
directories, leaf splitting, clustered layout, dedupe by hash, copy-from-old by range reads, the
`rclone rcat` stream with 128 MiB parts, SHA-256 as it passes; and the date-index writer, §2.7),
`scripts/aerial/src/verify*.ts` (§2.5, every check), `scripts/aerial/src/cleanup*.ts` (§2.5's
refusals), `scripts/aerial/src/viewer/` (the report's viewer page: MapLibre over the public URL,
the credit from core's `naipCreditRange`), the stage CLIs `scripts/aerial/src/cli/{assemble,verify,
cleanup}.ts`, their tests. The `rclone rcat` boundary lives in `src/assemble/upload.ts`, the one
file X's `vitest.config.ts` already excludes for it. How the assembler ships in T's image (a
bundled `.mjs`, or `tsx`) is P's call, agreed with T by a seam request; the entrypoint script itself
is T's. *As built:* a bundled `.mjs`, written on the laptop by `bundle.sh` with the package's
`esbuild` devDependency (§2.2, *The image's TypeScript*), not in the image.

**Builds:** §2.3 and §2.4's assembler, §2.7's index from the manifest and the done records (and, for
unchanged work tiles, the current build's counts), §2.5's verify, cleanup and the viewer; the run row
`aerial_assemble`, heartbeat per zoom and per verify check.

**Tests owed:** the round trip of §7.3 (synthetic shards plus a synthetic old archive → the writer →
every tile read back by the `pmtiles` JS reader byte-equal; clustered order; a deduplicated tile
addressed twice; an unchanged work tile copied from the old archive by a faked range reader, with its
counts); the index (every tiled cell has an entry, a property; the pick's flight first; flights
distinct; it names its archive); every verify refusal by its own test (a missing work tile, a zoom
gap, a byte mismatch, an undated cell, an index naming another archive, a hash not the manifest's);
cleanup's two refusals (the newest key, anything live under a week). The goal is 100%; the `rclone`
and network boundary is the one excluded seam, named in the config.

**Gates, in the foreground:** `pnpm --filter @skating/aerial exec vitest run src/assemble src/verify
src/cleanup`, `check-types`, Biome; `pmtiles verify` (Homebrew's, on the Mac) on a locally assembled
synthetic archive.

**Mutation checks:** a varint off by one (the round trip must fail); the clustered flag cleared; the
index skipping a cell with tiles (verify must refuse); cleanup accepting the newest key.

**Gated step (the governor's go):** the pilot's assembly on Fly and its upload under
`dev/naip/pilot/<name>/` (§10.7).

**Credentials:** the R2 credentials are the Fly app's staged secrets, read on the Machine; cleanup on
the laptop uses the gitignored rclone remote the bathymetry scripts use (`scripts/lib/mirror-r2.sh`'s
pattern), named, never printed. Verify reads only the public URL. The env-file rule in §10.2 applies
verbatim.

### §10.7 — The pilot (gated, after integration)

Run by one executor the governor names, from the integrated phase branch, only after the governor's
go:

1. **A throwaway local backend** with the branch's Convex (the widen), per CLAUDE.md — never dev,
   never prod; `run-aerial.sh --pilot` refuses any other target.
2. **The image** pushed under its own label (T's gated step); its digest pinned for the run.
3. **The pilot**: `run-aerial.sh naip-pilot-<YYYYMMDD> --pilot champlain-nhma-me-ny --cells
   scripts/aerial/pilots/champlain-nhma-me-ny.txt --stage all` → select, tiles, assemble, verify,
   under `dev/naip/pilot/champlain-nhma-me-ny/`. *The list* (proposed at integration, 2026-11-26, for
   the governor to confirm): 64 cells — Champlain's north end 24, the NH–MA strip 16, the Maine strip
   16 (the six October cells, their September 2023 neighbors, one ME 2018 cell), a Catskills NY
   2024/2019 join 8 — which touch **27 work tiles, 200 cells cut in all** (the dry runs of select and
   tiles over the first walk say so). *Built (2026-11-26) with one more: a partial Maine cell, `4507038sw` —
   65 cells, 28 work tiles, 209 cut (What the build found, the pilot).* At §6.1's figures: ~6 machine-hours (~$0.15), 6–12 GB of shards,
   an archive of ~8–15 GB, ~20 GB out of Fly (~$0.40), well under an hour on 25 Machines.
4. **The look**: the verify report and its viewer page to the founder through the governor (the
   joins of §7.4, the credit's range across them).
5. **The numbers** (§7.4's list) into *What the build found (B05)*.

Then `/code-review xhigh --fix` over `main...<branch>`, the gates again, B05-1 opens. **The full
region run is the founder's go/no-go** on the pilot's numbers, run from main after the merge and the
widen's deploy and **after his foliage review is committed** (§2.1.4: the run's select stage refuses an
unconfirmed strike, and reads only the confirmed ones — done 2026-11-28, D354), on the walk that
list was made from, copied into the run's campaign (the select stage refuses another; the README's
step 3), by the executor the governor names — never by a builder.

### §10.8 — B05-2: the console reads our own archive

*Scoped 2026-11-29 against `origin/main` at `1a3736469` (after #207), on branch `b05-2-app-swap`.
Plans and briefs only; no product code yet.* The founder has made this the top priority: it must be
ready to merge the moment the full region archive is verified, and everything that can be built and
proven against the pilot archive (`naip-pilot-20261126`, `champlain-nhma-me-ny`, §7.4) is built and
proven first. This section replaces the brief sketch it held; §10.9–§10.21 are B05-2's scoping, in
the form B05-3's §11 uses. *Where §2.6, §3.3, §4, §5.3, §5.6, §6.2, §6.3, §7 and §9 said otherwise,
they are amended to point here.*

**What B05-2 is now.** Every console map that draws the summer aerial reads one 512-px raster
PMTiles source, `pmtiles://<VITE_NAIP_PMTILES_URL>`, instead of asking USGS's `USGSNAIPPlus` to
render grid cells on demand; the credit dates the photograph from the archive's date index over the
cells in view (*NAIP Aug 2023*; several flights, *NAIP Jun 2021 – Aug 2023*); a blank URL means no
*Summer aerial* row and no layer, never a broken one; the rack's winter row is renamed *Winter
satellite*; and the whole USGS path — `useImageryReveal`, its canvas and cache, core's
`aerialImagery.ts`, `imageryTiles.ts` and `webMercator.ts` — is deleted, with the old lake editor's
*Aerial* checkbox (the founder's rule on legacy pages, G-25) and the skater map's dormant wash. **It
is web-only: no Convex change, no schema, no deploy.** The July check leaves it for its own PR,
B05-4 (G-26, §10.21), so nothing in B05-2 waits on Convex or on July.

**What can start now, and what waits for the archive.**

| Can be built and proven before the full archive exists | Waits for the full archive |
| --- | --- |
| All of X, N and D (§10.15–§10.17): the source, the index, the credit, the states, the rename, the deletion, the guard, every unit test and story | Pointing `VITE_NAIP_PMTILES_URL` at it: both local web checkouts, then Vercel Preview and Production (the founder sets values; no brief displays one) |
| The console on the **pilot** archive on the dev server (`http://localhost:3000`, the only local origin the bucket's CORS answers, §10.9): a Body console tab over Lake Monomonac or a Champlain bay, Class conflicts' head map, both themes, the credit across the VT 2025 / NY 2024 line, request counts and the first view's time | The founder's reference lakes, Mascoma and Groton (where `AERIAL_PAINT`'s contrast was measured; outside the pilot), on the rendered console in both themes |
| The contrast of the inks over the archive's WebP against the USGS pictures of the same ground (a first pass is done, §10.9) | A sweep of the head maps on bodies across all seven states, and a view that spans several states' flights |
| `/code-review xhigh --fix`, every gate, CI green on the branch | The PR opens (G-27): one Greptile round, then merge with Production's variable already set |

**The staging (G-27).** One PR, commits in order: X's seams, then N's swap, then D's deletion. The
branch is finished and proven on the pilot before the archive exists, and opens when the full
archive has verified and the full-archive proofs pass, so it opens complete and merges in one round.
No dual path: the rollback after merge is Vercel's instant rollback to the pre-merge deployment
(seconds, no code; USGS's service is still up), then a revert of the squash if the fault isn't a
quick fix; unsetting the variable is a second lever (the row disappears; nothing breaks). §10.19.
*Amended at the integration (the governor, 2026-11-29):* the PR opens now, its first line saying not
to merge until the full archive is live, and is reviewed to a clean Greptile round on the pilot's
proofs; the full-archive proofs and Production's variable come before the merge, not before the
opening.

### §10.9 — What the console does today, checked against the code

Read at `1a3736469` (after #187's paint and inks, #199's credit under the switch, the narrow-pane
framing and the theme-switch fixes). Where §4 said otherwise, the code is right.

- **One hook feeds every live map.** `useBodyMapCanvas` (`admin/body/map/useBodyMapCanvas.tsx`)
  calls `useConsoleAerial` (the photograph, through `useImageryReveal`'s unmasked mode, `minZoom: 0`,
  `progressive`, anchored by `consoleAerialAnchor`, painted `AERIAL_PAINT`) and `useAerialCredit`
  (one identify call per snapped body center, `aerialIdentifyUrl` → `parseAerialScene`, cached per
  URL, failures not remembered), and lays the dark map's earth under the console's layers while the
  aerial is on (`useAerialGround`, `body-console-aerial-ground`). Every live map goes through it:
  the Body console (`BodyMap.tsx`, its rack row from `useAerialSwitch`, remembered per browser under
  `gli.admin.map.summerAerial`), and every embed through `InboxMap`: `CorpusHeadMap`, `CorpusPairMap`
  (two maps side by side), `RefitMap`, `PassShapeMap`, `FeatureHeadMap` and `ClassesHandler`'s band,
  all with `aerial` always on. So the swap is one hook, not six maps (§4.1 listed the maps; the
  seam is the hook).
- **The states** (`AerialLoad`): `loading` until every grid cell of the view is in; `loaded`;
  `failed` (no cell came); `partial` (some didn't). *Try again* asks for the missing cells; no
  timeout, because an abandoned cold render isn't cached. Words in `consoleWords.ts`'
  `AERIAL_LOAD_WORDS`: *Loading…*, *Didn't load*, *Part didn't load*, *Try again*, *Trying again…*.
- **The credit** (`AerialCredit.tsx`): `aerialCredit(capturedAt)` → *NAIP Jun 2023*, or *NAIP*
  alone when the identify call failed (Co18) — **no *Aerial ·* prefix** (the founder, 2026-11-27).
  In the Body console it is the *Summer aerial* row's sub-line, the state on a line under it and
  *Try again* under that, each line held to one line in the rack's `9rem`; on an embed, one line in
  the dock before the scale, the dark map's ink with `map-halo`, uppercase kicker. The stills
  (`BodyMap`'s and `InboxMap`'s, every story) take `aerialCapturedAt` and draw `AerialStandIn` for
  the photograph.
- **The rack's winter row reads *Aerial*** (`BodyMapPane.tsx`' `LAYER_LABELS.aerial`, also the
  Inbox's rack-less winter switch) — F-6's rename is still owed.
- **Zoom.** The Body console's ceiling is `MAX_ZOOM = 17` (`bodyMapFraming.ts`); the head maps'
  `HEAD_MAP_MAX_ZOOM = 19`. MapLibre's zoom is in 512-px terms, so its zoom 17 is exactly the
  archive's deepest level (tile zoom 17, 0.43 m a pixel at 44°N): **the console never overzooms,
  and the head maps overzoom by two levels**, not one. The floor is the framing less
  `ZOOM_OUT_ROOM = 1.5`: Champlain in the console's narrowest pane frames near 7.8 (an estimate
  from its extent), so its floor (~6.3) is under the archive's tile zoom 7, where nothing is drawn.
- **The protocol.** `lib/mapCanvas.ts` registers `pmtiles://` once (refcounted by `pmtilesUsers`),
  but each map constructs its own `Protocol` and only the first is registered — so no code can reach
  the registered instance today. `pmtiles` 4.5.0's `Protocol` caches a `PMTiles` per URL, and its
  header cache (`SharedPromiseCache`) **keeps a rejected header promise**: a failed first read stays
  failed for as long as that instance lives. MapLibre 6.19.0 draws a tile the archive doesn't hold
  as transparent (the protocol answers `data: null` for a raster) and reports nothing; a failed tile
  fires the map's `error` event with `sourceId` and `tile`, is marked `errored`, **counts as settled
  for `isSourceLoaded`**, and is never retried unless the source reloads with its data changed
  (`setUrl`, or removed and added).
- **The legacy lake editor** (`LakeEditorMap.tsx`, `/admin/water/$id`) draws the USGS photograph
  unmasked behind an *Aerial* checkbox, off by default, **with no date at all** (the source's
  attribution names USGS; no month).
- **Skater and mobile**: as §4.3 found, no skater surface draws a summer aerial. Left behind: the
  `imagery-loading` wash in `skater/map/mapLayers.ts` (and two lines of `mapLayers.test.ts` that
  expect it in the order), and comments naming `useImageryReveal` in `skater/map/useMapSpec.ts`,
  `skater/map/mapLayers.ts`, `lib/mapAttribution.ts`, `lib/env.ts` (the imagery archive's comment),
  `lib/waterMap.ts`, `packages/core/src/imageryArchive.ts` (`formatAerialSeason` in a comment), and
  on the phone `FreezeUpFrames.tsx`, `ImageryDock.tsx` and `MapView.tsx`.
- **Who else reads the USGS path's exports**, searched name by name: nothing outside the path itself
  and its tests. `tileBox` in `scripts/aerial` is that package's own function; `ImageryTile` in
  `admin/season/` is a component of the same name; `formatAerialSeason` is a comment in
  `imageryArchive.ts`; `IMAGERY_REPLACED_LAYERS` a comment in `waterMap.ts`. Two names survive:
  `FREEZE_UP_LAYER_PREFIX` and `insertBeforeLayerId` (`useFreezeUpFrame`, `useFreezeUpSeam`, and
  `consoleAerialAnchor`). Core's `webMercator.ts` is read only by `aerialImagery.ts`,
  `imageryTiles.ts` and the web's cache and canvas, so it goes too; `imageryMask.ts` stays (the
  winter passes and `landmarks.ts`) less `AERIAL_MASK_METERS`.
- **`nationalmap.gov` is not the USGS aerial alone.** `hydro.nationalmap.gov` (3DHP, A07b's
  requests), `epqs.nationalmap.gov` and `elevation.nationalmap.gov` (3DEP) are live integrations in
  `packages/core/src/corpusRequests.ts`, `elevation.ts`, `scripts/lake-depth` and `scripts/etl`, so
  §4.3's guard as written (*no `nationalmap.gov` anywhere in `apps/` or `packages/`*) would fail on
  the day it landed. It names `imagery.nationalmap.gov` and `USGSNAIPPlus` (G-28).
- **The env.** `apps/web/src/lib/env.ts` reads `VITE_PMTILES_URL`, `VITE_WORLD_PMTILES_URL`,
  `VITE_BATHYMETRY_PMTILES_URL` and `VITE_IMAGERY_ARCHIVE_URL`, each blank-safe (the bathymetry rule:
  blank ⇒ the layer never mounts). `VITE_NAIP_PMTILES_URL` is registered in `05` § 2c as planned and
  is in no `.env.example`, no checkout and no code. Not EAS: mobile has no console.
- **The pilot archive, read from its public URL (2026-11-29).** Header: PMTiles v3, clustered,
  WebP, tile zooms 7–17, 149,698 tiles, 323 KB of leaf directories. Archive and date index both
  `Cache-Control: public, max-age=31536000, immutable`, `ETag` exposed, ranges answered `206`; the
  index 808 B gzipped, 209 cells, 17 flights, two cells with more than one. Credits by core's
  rule over real views: Champlain's north end *NAIP Jul 2024 – Aug 2025*, one Champlain cell *NAIP
  Jul 2024*, the NH–MA strip *NAIP Aug 2023*, the Catskills join *NAIP Aug 2019 – Sep 2024*, a view
  in Québec *none in view*.
- **CORS** (the same read): the bucket answers `https://skating-app-eight.vercel.app` and
  `http://localhost:3000` and **refuses every other origin** — a Vercel preview's host
  (`skating-app-git-….vercel.app`) and Storybook's `http://localhost:6006` both get `403` on the
  range preflight. The basemap's and bathymetry's bucket refuse them too, so a Vercel preview has
  never drawn a map: **"verify on a Vercel preview" is not available** without a CORS change, and
  the live stories can't read the archive from Storybook (§10.10, G-27).
- **Contrast, a first pass (2026-11-29).** 19 pilot tiles at tile zoom 16 (a deterministic ninth of
  the cells: Champlain's water and shore, the NH–MA strip, Maine's autumn cells, the Catskills),
  decoded, `AERIAL_PAINT`'s `raster-brightness-max` 0.85 applied, against the same tiles' extents
  rendered by `USGSNAIPPlus` at 512 px: the shore's `fg1` (`#dadada`) holds **2.59:1** against the
  archive's brightest twentieth and **4.83:1** at its median (USGS's pictures: 2.61:1 and 5.21:1);
  `fg2` 1.49:1 and 2.77:1 (USGS 1.50:1 and 2.99:1). The archive is about 7% lower at the median and
  the same at the bright end — inside the band `AERIAL_PAINT`'s comment records for Mascoma and
  Groton (2.3–3.0:1 and 4.3–5.0:1). Whole tiles, not ink edges or label boxes: the rendered-console
  measurement is still owed (§10.17).

### §10.10 — The interrogation

**For the founder** (one question; everything else is the governor's, below):

**F-13 — How a date range sits under the *Summer aerial* switch.** Today the credit is one month,
*NAIP Jun 2023*, and it holds one line in the rack (and one line in a head map's dock). With our
own archive the credit dates the whole view, so wherever the view spans two flights it becomes a
range, *NAIP Jun 2021 – Aug 2023* — on the pilot, every view across the Vermont–New York line on
Champlain reads *NAIP Jul 2024 – Aug 2025*. That's 24 characters, and it doesn't fit one line under
the switch in the rack's `9rem` (about 15 fit beside the switch's indent, by an estimate from the
type sizes; N's story measures it), nor beside the scale in
a small square head map's dock. Options: (a) **wrap at the dash**: *NAIP Jun 2021 –* on the first
line, *Aug 2023* under it, in the rack and the dock alike; the rack keeps its width; a single month
stays one line; (b) **widen the rack** to fit the range on one line (about `11rem`), so the rack
grows when a range shows, and the dock wraps as in (a); (c) **drop *NAIP* in the rack only**: *Jun
2021 – Aug 2023* — still two lines at `9rem`, and the program's name leaves the console's credit
(NAIP is public domain, so its credit is courtesy). Never truncated, and never a single month for a
mixed view (D318). **Recommendation: (a)** — the rack doesn't jump as you pan, the program stays
named, and the stories show it at the narrowest pane and the smallest head map. The words stay
drafts for your copy pass. If you'd rather not be asked, the governor rules (a).

**Ruled 2026-11-29: (a), by the founder, "for now"** (*"I agree with A for now"*; the governor had
ruled (a) pending his word). A range wraps at the dash onto two lines — *NAIP Jun 2021 –* over *Aug
2023* — in the rack and in a dock; the rack keeps its width; a single month stays one line; never
truncated, and never a single month for a mixed view. The rule lives in one function
(`summerAerialCreditLines`, `admin/body/map/summerAerial.ts`, built with the seams), so widening the
rack later (option (b)) is a change there and in the rack's width, nothing else.

**Amended the same day (the founder, 2026-11-29), two more rulings on the rack's date line** (*"What
if we left-align the 'NAIP…' text with the left edge of the switch, rather than wasting the space to
the left? Could we fit the whole thing on one line that way? Also the loading state could be made
more streamlined by instead of putting 'Loading…' on its own line, we could show a spinner to the
right of 'NAIP' until the dates arrive?"*):

1. **The date line starts at the switch's left edge** and runs across the row's whole inner width —
   no longer hung under the row's name. *Measured* (`SummerAerialCreditFit.stories`, macOS
   Chromium, Saira at the assist size, fonts awaited): **129 px** of line at the rack's 9rem; a
   single month **85–89.5 px** (*NAIP Sep 2023* 85, the widest, *NAIP May 2020*, 89.5); the ranges
   **145.5–159 px** (*NAIP Jul 2024 – Aug 2025* 145.5, *NAIP Jun 2021 – Aug 2023* 146, the widest
   pair 159). A range is **16.5–30 px too wide before the 16 px slack** Linux's rounding wants, so it
   does not fit one line; unspacing the dash (*–* without spaces) saves ~5.5 px (153.5 at widest),
   which buys nothing. So the wrap stays, now as the fallback for what doesn't fit, decided by one
   function from the measured width (`summerAerialCreditLines(credit, available, measure)`, with
   `CREDIT_FIT_SLACK_PX` = 16): **every range wraps at its dash** (its lines at most 98 and 58.5 px),
   **every single month is one line** (≥ 39.5 px to spare). No smaller type, no abbreviated years,
   *NAIP* kept, the rack not widened; a rack of ~11rem would hold the widest range with its slack
   (option (b), still the founder's to take).
2. **Loading is a spinner to the right of *NAIP*, on the same line, until the dates arrive** — *NAIP
   ◌* — then the spinner gives way to the date(s). No separate *Loading…* line. The region is
   `aria-busy` while it spins and says *Loading the aerial's dates* to a reader (the spinner is
   decorative); it still announces one whole line per change of state (#199's rule).

**Amended again the same day (the founder, 2026-11-29), the rack's date line is always one line**
(*"truncate the text with an ellipsis then, and on hover we can either scroll it or let it overflow
its container or something? But keep it on one line"*; and *"I'm open to "Jun '21 – Aug '23" if it
will fit! I'd like the apostrophes to make it clear those are years and not days"*). With the
governor's rulings on top: overflow, not scroll; the ellipsis is CSS's, at the end, never a cut
string; the whole credit is always the accessible text and the live region's; the line takes focus
only while it shows less than the whole. One ladder, `summerAerialCreditLine(credit, available,
measure)`, decides from the measured width: (1) the credit whole if it fits; (2) else, for a range,
its short-year form, *NAIP Jun ’21 – Aug ’23* (U+2019 before each two-digit year, both ends
together), if that fits; (3) else the short form cut by `text-overflow: ellipsis`. A single month is
never shortened. On hover or keyboard focus the whole credit is laid over the line on the same
baseline and left edge, running past the rack over the map, ringed in the page's map ground
(`map-halo`, as the scale is — no plate). This replaces the wrap at the dash below; the dock is
unchanged (one line, the whole credit).

**How each state sits now (as built, B05-2 N):** in the rack, every line starts at the switch's left
edge —

| State | The rack | A dock (no rack) |
| --- | --- | --- |
| index and header not in yet | *NAIP ◌* (one line, as tall as a month's line) | *NAIP ◌* |
| loaded | *NAIP Aug 2023*; a range on one line — whole, else *NAIP Jun ’21 – Aug ’23*, else that cut with an ellipsis; whole on hover or focus | the same words, whole, on one line |
| `zoomIn` | *NAIP · Zoom in* (one line) | *NAIP · Zoom in* |
| `none` | *NAIP · None in view* (one line) | *NAIP · None in view* |
| `failed` | *NAIP · Didn’t load*, *Try again* on the line under it — or, once the dates are in (only tiles failed), the date line then *Didn’t load* then *Try again* | *NAIP · Didn’t load* (or the dates · *Didn’t load*), *Try again* beside it |
| `partial` | the date line — a photograph on screen keeps its date (D318) — then *Part didn’t load* on its own line, *Try again* under it | *NAIP Aug 2023 · Part didn’t load*, *Try again* beside it |

The rows move only where they must: the two states that offer *Try again* add the button's line (and
a failed or partial view with dates, the state's line). Focus that was on *Try again* when it goes stays on the
credit's words, as #199 built it. *Once the dates are in*, the first view's tiles may still be
landing: the line shows the dates and no spinner (the founder's "until the dates arrive"; the
photograph filling in says the rest) — **the governor may want the spinner held after the date
until the first view settles instead**; N builds the literal reading unless told otherwise. The kit
has no spinner component yet: N uses `LiveMark`'s (`faSpinnerThird` at 1em, `motion-safe:animate-spin`,
so reduced motion stops it) and offers it as a kit candidate.

**The rack's width follows its rows (the governor, 2026-11-29, the founder informed).** The rack is
10.5rem only while it holds the *Winter satellite* row or the *Summer aerial* row; a rack with
neither keeps the old 9rem. One rule in one place, `rackWidth(layers, summerAerial)` in
`BodyMapPane.tsx` (the widths in `RACK_WIDTHS`), derived from the rows present; the pane and every
story that draws a rack take their width from it. *Holds* means the row is there, not that it is
on or has anything to draw: a disabled row keeps its place, and *Winter satellite* runs 16.8 px past
9rem's inner edge whether or not a pass is lit. Every Body console rack holds *Winter satellite*
(`rackRows` lists every layer), so every console rack today is 10.5rem; the 9rem rack is what a rack
built without either row would draw. Rendered at the narrowest pane (316 px) both ways, both themes
(`BodyMapRack.stories`).

**And the zoomed-out state (the founder, 2026-11-29):** the state below the archive's widest level
reads ***Zoom in*** — not *Zoom in to see it* (*"Just 'Zoom in' is fine"*). Carried into G-22, §4.2, §10.11,
§10.12, N's brief and the proofs.

**Founder tasks, not questions** (each when its step comes; no brief displays a value): set
`VITE_NAIP_PMTILES_URL` in both local web checkouts to the pilot's URL for the pilot proofs, then
to the full archive's, and on Vercel Preview and Production before the merge (§10.19); optionally
add `http://localhost:6006` to `skating-imagery`'s CORS so the live stories can draw the archive in
Storybook (until then they show *Didn't load*, honestly).

**For the governor** (recommended rulings, each reversible). **All ruled 2026-11-29 by the governor
as recommended** (G-19–G-29); the build follows them.

- **G-19 — One source, one hook.** Every console map reads the same source through
  `useBodyMapCanvas`: `{ type: 'raster', url: 'pmtiles://<url>', tileSize: 512 }`, the zoom range and
  bounds from the archive's header, `attribution: 'USDA NAIP'` so MapLibre's collapsed attribution
  names the program; the layer `summer-aerial` painted `AERIAL_PAINT`, placed by
  `consoleAerialAnchor`, added only to the live map. *Recommended.*
- **G-20 — A blank URL hides the layer**: no *Summer aerial* row (the bathymetry rule, §4.1), the
  embeds draw without it and without a credit, and the viewer's stored switch is left as it is, so
  the row comes back on when the URL is set. Not a disabled row with a reason: D312's *never
  disabled* holds for a row that exists, and only developers and an unconfigured deployment ever
  see the blank state. *Recommended.*
- **G-21 — The date index: once a session, never undated.** Fetched when a console map first
  needs it, in parallel with the archive's header; one promise per URL in the module, a failure
  not remembered (a later map tries again); parsed by core's `parseNaipCellIndex` against the
  archive's file name, so an index for another archive fails the layer. **The layer is added only
  once both have loaded.** An index that fails to load is the layer failing — nothing draws, the
  credit says *Didn't load* with *Try again* — never a photograph with *date unavailable* (D318:
  *an undated aerial is never a shipped state*). *Recommended.*
- **G-22 — The states survive, read from MapLibre's events** (§10.11, point 3): *Loading…* from the
  switch on until the index, the header and the first view's tiles are in (a `sourcedata` for the
  source with `isSourceLoaded` — never `idle`), and not again on later pans; *Part didn't load* when
  a tile under the view fired `error` for this source; *Didn't load* when the header or the index
  failed, or every tile under the view did; *Try again* replaces the archive's `PMTiles` instance
  on the shared protocol (a rejected header is cached otherwise) and adds the source again. No
  timeout. Two new states: *Zoom in* below the archive's floor, and *None in view* when no
  cell under the view is in the index. *Recommended.*
- **G-23 — Zoom: no code.** The head maps keep their ceiling of 19 and MapLibre overzooms the
  archive's tile zoom 17 by two levels (softer than USGS's live render on a 0.3 m cell at 19, D317's
  accepted cost; the ceiling is for framing a small pond, not detail). Below tile zoom 7 the
  photograph isn't drawn — Champlain fully zoomed out in a narrow pane, an Inbox embed's wide
  reach — and the credit says so; extending the overviews deeper would be a pipeline change for a
  photograph at ~700 m a pixel, which places nothing. *Recommended.*
- **G-24 — Past the coverage, the aerial's dark ground shows**, not the basemap: `useAerialGround`
  lays the dark map's earth over the whole basemap while the aerial is on, so Québec's side of
  Memphremagog or Champlain reads as flat dark ground with the console's lines over it — as it does
  under the USGS path today. The light-on-dark inks need that ground; showing the basemap there
  would put light inks on the light theme's map. The credit dates only cells the index holds.
  *Recommended (§5.6 corrected).*
- **G-25 — The old lake editor loses its *Aerial* checkbox.** The founder's rule (2026-11-25): the
  old lake editor and the other pre-console pages are being retired; report legacy-only gaps, don't
  build them. Moving it to the new layer needs D318's dated credit on a legacy page — new work there.
  The Body console draws the aerial on every tab. Reported to the founder as a legacy-only gap; amends
  D318's list of maps (D368). *Recommended.*
- **G-26 — The July check leaves B05-2 for its own PR, B05-4.** It is Convex (a cron, a Node action,
  a table, a run kind and scope, a failing-jobs member), it isn't needed until July 2027, its notice
  lives on B05-3's *Summer aerial* entry (F-12 (b)), and it can't share a review boundary with the web
  swap. B05-3's G-17 (*the July check's result is B05-2's*) reads B05-4. Shape in §10.21.
  *Recommended.*
- **G-27 — One PR, no dual path; verified on the dev server, then production.** Commits: seams, swap,
  deletion. The bucket's CORS refuses Vercel previews (§10.9), and widening it for one PR's check is
  a change to a public bucket for little: the pre-merge proof runs on `localhost:3000` (the dev
  server, and a production build served there) against the full archive; the variable goes on
  Vercel Production before the merge; the merge's deployment is checked at once; the rollback is
  Vercel's instant rollback, then a revert. *Recommended.*
- **G-28 — The guard names the USGS aerial, not the agency**: no `imagery.nationalmap.gov` or
  `USGSNAIPPlus` in `apps/` or `packages/`, and no file under `apps/web/src/components/skater/`,
  `apps/web/src/routes/_skater*` or `apps/mobile/` imports the summer aerial's modules, its words or
  `naipPmtilesUrl` (D316 held by the build). *Recommended.*
- **G-29 — The deletion is whole.** The survivors (`FREEZE_UP_LAYER_PREFIX`, `insertBeforeLayerId`)
  move to `components/imageryLayers.ts`; `webMercator.ts` goes with its last readers;
  `AERIAL_MASK_METERS` goes; every comment that names the deleted path is corrected, on the phone
  too. *Recommended.*

Checked and not a question: D3 (a summer photograph with its flight months; nothing calls it
current); D316 (no skater path; the guard); D318 (never undated, the range for a mixed view); the
founder's admin UI rules and *no decision numbers in UI*; every refusal a toast is moot (the layer
makes no server call); US spellings; human wording (the new states' words are drafts).

### §10.11 — The design, point by point

**(1) The source.** Options: (a) one raster PMTiles source per map, from `VITE_NAIP_PMTILES_URL`,
through `useBodyMapCanvas` (the one place every live map passes); (b) a source per caller. **(a)**,
G-19. *When the variable is absent* (dev before the archive, a checkout without it, CI, Storybook, a
deployment not yet pointed): (a) the row hidden and the layer never mounted; (b) the row shown
disabled with a reason; (c) the row shown, failing when switched on. **(a)**, G-20 — never a broken
layer, and (c) would read as a fault.

**(2) The date index and the credit.** Fetched once a session, cached by URL, a failure not kept;
the header warmed in parallel (G-21). *The rule for the credit*: the cells in view are core's
`quarterQuadsIn(map.getBounds())`, recomputed on the layer's load and every `moveend` (a superset
of what is drawn — a cell half off screen, a cell whose strip under the view is empty — so the
range can only widen, never misdate); the range is core's `naipCreditRange(index, cells)` over the
cells the index holds; the words are `NAIP ${formatNaipCreditRange(range)}` — *NAIP Aug 2023* for one
month, *NAIP Jun 2021 – Aug 2023* for several. *In view at each zoom*: the same rule at every zoom,
since the overviews (tile zooms 7–10) are averages of the same cells; at the console's widest view of
Champlain about 3,600 keys, a cheap loop on `moveend`; on a head map at 19, one to four cells.
*The small head maps*: their own bounds, the same words, in the dock (F-13 for the layout). *An
index that fails*: options (a) hide the layer and say *Didn't load* with *Try again*; (b) draw it
with *date unavailable*. **(a)** — (b) is the shipped undated state D318 forbids.

**(3) Loading and failure.** What MapLibre honestly says (§10.9): a tile the archive lacks is drawn
transparent and reported nowhere; a failed tile fires `error` with `sourceId` and `tile`, settles for
`isSourceLoaded` and is never retried unless the source reloads; a failed header is a source
`error` with no `tile`, and `pmtiles` keeps the rejection. Options: (a) keep the four states,
redefined on those events; (b) drop to *Loading…* and *Didn't load*; (c) drop the states (tiles are
fast). **(a)**, G-22: *Part didn't load* is the only honest word for a hole in the photograph that
otherwise reads as *no photograph here*, and *Try again* is the one thing that fills it. *Which
tiles are under the view* is computed from the bounds and zoom (MapLibre rounds a raster source's
zoom, clamped to the archive's 7–17), never from MapLibre's internals; an errored tile's key that
leaves the view stops counting, one that returns counts again. *Loading…* only until the first
view settles after a switch-on or *Try again* — a pan's new tiles land in a few hundred milliseconds
and a flickering credit would say less. The *no timeout, because an abandoned cold render isn't
cached* rule goes: tiles are static.

**(4) Zoom.** The archive's tile zooms 7–17; MapLibre's zoom is in the same 512-px terms. The
console's ceiling, 17, is the archive's native pixel; the head maps' 19 overzooms by two levels,
natively. Below 7 nothing is drawn. G-23: no code, and the credit's *Zoom in* below 7.

**(5) Coverage edges.** Outside the seven states, past the border (NAIP stops 0–7 km into Québec,
New Brunswick and Ontario) and out to sea there are no tiles: the photograph stops at a straight
edge and the aerial's dark ground shows beyond it (G-24). Inside a cell, pixels no frame covers are
transparent the same way; the index still lists that cell's flights, so the credit over it names
them — wider, never wrong. A view whose cells the index holds none of reads *None in view* (rack) /
*NAIP · none in view* (dock), never a dateless *NAIP*.

**(6) Deleting the USGS path** — every file, and what stays (measured with `wc -l` at
`1a3736469`):

| Goes whole | Lines |
| --- | --- |
| `apps/web/src/components/useImageryReveal.ts` + `.test.ts` | 776 + 695 |
| `apps/web/src/lib/imageryCache.ts` + `.test.ts` | 244 + 49 |
| `apps/web/src/lib/imageryCanvas.ts` + `.test.ts` | 353 + 323 |
| `packages/core/src/aerialImagery.ts` + `.test.ts` | 268 + 242 |
| `packages/core/src/imageryTiles.ts` + `.test.ts` | 217 + 144 |
| `packages/core/src/webMercator.ts` + `.test.ts` | 107 + 106 |
| `apps/web/src/components/imageryLayers.test.ts`' reveal cases (`setLayersHiddenForBodies`, `IMAGERY_MIN_ZOOM`, `aerialAnchorId`; `waterOutlineColor` stays) | ~120 of 204 |
| **Whole files and cases** | **~3,640** |

Goes in part (~350, estimated): `consoleAerial.ts`' USGS halves (the reveal call, `aerialMasks`,
`aerialDate`, `creditPoint`, `forgetAerialDates`, `useAerialCredit`; ~150 of 317) and their tests
(~110 of 215); `LakeEditorMap.tsx`' `imagery` prop and reveal (~35) and the route's checkbox
(`routes/admin.water.$id.tsx`, ~20); the skater wash (`mapLayers.ts`, ~10, and two lines of
`mapLayers.test.ts`); `AERIAL_MASK_METERS` and its test lines (~10); `useBodyMapCanvas.test.tsx`'
mocks of the cache (~30); `core/src/index.ts`' three `export *` lines; `src/test/domTests.json`'s
`useImageryReveal.test.ts` entry; the attribution test's USGS string. **~4,000 deleted in all**, the
old estimate's ~3,600 plus `webMercator.ts`, which it didn't count. Stays: `FREEZE_UP_LAYER_PREFIX`
and `insertBeforeLayerId`, moved; `imageryMask.ts` (less one constant); `imageryArchive.ts`; the
winter passes whole. Docs: `04-integrations.md`' USGS NAIP row, `05`'s integrations line and the
`VITE_NAIP_PMTILES_URL` row (planned → live), `apps/web/README.md`'s table, `apps/web/.env.example`;
B01's register rows Co7 (the rack's names), Co15, Co18 and Co19 close at the merge (§10.19).

**(7) Performance and cost.** A first view on the pilot was ~1 s cold (*What the build found*, the pilot: MapLibre
idle at 906–1,072 ms, 13–16 ranges). Per view: the header and root once per protocol instance
(16 KB), a leaf directory or two per zoom (a region archive's leaves are ~19 MB in all, read a few
KB at a time, cached by `pmtiles`), and the tiles: a 1440 × 900 pane at 512 px is 12–15 tiles, a
pan or a zoom step a few more. Every range read is an R2 Class B operation: a staffer's session of
placing marks is a few hundred to a thousand; even ten staff at twenty sessions a month is ~200,000,
2% of the 10 million free a month (the skater basemap will be what spends that allowance at launch,
not this). The archive and index carry `Cache-Control: public, max-age=31536000, immutable`
(checked), so a browser keeps what it read (whether Chromium's cache keeps ranged `206` answers for
`fetch` is unverified; the integration reads DevTools' size column on a second view). `r2.dev` puts
no CDN in front, and a 260 GB object is past Cloudflare's cache limit on a custom domain too, so
every first read of a tile is R2's (§5.3's trigger stands). The index is ~26 KB gzipped for the
region (P's measure), fetched once.

**(8) The July check** — leaves B05-2 (G-26); its shape is §10.21.

**(9) Cutover** — §10.19: one PR, verified on the dev server against the full archive, Production's
variable set before the merge, Vercel's instant rollback after it.

**(10) Tests and proofs** — §10.18: what runs against the pilot now; the stories' stand-in
(`AerialStandIn`, unchanged) with the new credit and states; the contrast measured over real tiles.

**(11) What B05-2 does not do.** No Convex (the July check is B05-4); no change to the archive, the
pipeline or `scripts/aerial` (the overview floor stays at tile zoom 7); no summer aerial for skaters
anywhere (D316); no dated credit on the old lake editor (it loses the aerial); no new zoom limits, no
color matching; no CORS change and no R2 write (the founder may add Storybook's origin, a task);
no disabled row, no *date unavailable*; no service worker or tile cache of our own; no prod Convex
anything (the variable is a Vercel one).

### §10.12 — The contracts

*Names are the briefs'; where the code that lands differs, the code wins and the builder says so.*

- **`apps/web/src/lib/env.ts`** (X): `naipPmtilesUrl: import.meta.env.VITE_NAIP_PMTILES_URL ?? ''`,
  blank-safe, commented like the bathymetry line; `apps/web/.env.example` blank; the README row.
  *As landed:* typed `string` and trimmed.
- **`apps/web/src/lib/mapCanvas.ts`** (X): one module-level `Protocol`, created when the first map
  registers `pmtiles://` and dropped when the last unregisters, exported as `pmtilesProtocol():
  Protocol | null`. Behavior for the basemap, bathymetry and winter passes unchanged (the same
  instance they already use). *As landed (X), two more:* `pmtilesArchive(url): PMTiles | null` (the
  instance the protocol resolves `pmtiles://<url>` through, got or created and added — so N's header
  read warms the very cache MapLibre reads) and `replacePmtilesArchive(url): PMTiles | null` (*Try
  again*'s fresh instance, replacing that one archive's only). Both `null` while no map is up; a
  caller holding `liveMap()` always has a protocol. A theme switch on the only map drops and
  rebuilds the protocol, as it always did, so N re-gets its archive per live map.
- **`apps/web/src/components/admin/body/map/summerAerial.ts`** (X, new; N fills it): the pure seams,
  no React. Built by X: `SUMMER_AERIAL_SOURCE`/`_LAYER` (`'summer-aerial'`),
  `SUMMER_AERIAL_ATTRIBUTION` (`'USDA NAIP'`), `SUMMER_AERIAL_TILE_SIZE` (512),
  `summerAerialAvailable(url = env.naipPmtilesUrl)` (G-20; whitespace is blank),
  `summerAerialArchive(url = env.naipPmtilesUrl): SummerAerialArchive | null` (`{ url, source,
  indexUrl, name }` — `null` when blank, **throws** on a URL with no `….pmtiles` file: a deploy fault
  the layer shows as failing), `summerAerialSource(archive)` (G-19's spec) and
  `summerAerialCreditLines(credit, available, measure): string[]` with `CREDIT_FIT_SLACK_PX` (16)
  and `measureTextIn(host)` (F-13 as amended: one line when it fits with the slack, else a range
  wraps at its dash; measured by `SummerAerialCreditFit.stories`). Stubs N fills (they throw *not built yet*):
  `loadNaipIndex(archive, fetcher?)`, `forgetNaipIndex()`, `summerAerialCredit(range)`,
  `creditOf(index, bounds, zoom): SummerAerialCredit`, `tilesUnder(bounds, zoom)`,
  `addSummerAerial(map, archive, { beforeId, paint })`, `removeSummerAerial(map)` and the state
  machine `summerAerialStep(state, event)` over `SummerAerialLoad`, `SummerAerialEvent`,
  `SummerAerialState` and `SUMMER_AERIAL_START`. So the contract below's `loadNaipIndex`,
  `summerAerialCredit`, `creditOf`, `tilesUnder`, `summerAerialAvailable` and `SUMMER_AERIAL_SOURCE`
  live here, not in `consoleAerial.ts` (which keeps the hook and imports them); `loadNaipIndex` takes
  the derived archive, not a bare URL.
- **Core** (X, at the governor's word): `naipArchiveName(archiveUrl)` beside `naipIndexUrl` (the name
  the index must carry, from the same URL), and the pipeline's `indexName` derived through
  `naipIndexUrl`, so where the index sits is one rule for the web and the pipeline;
  `scripts/aerial/src/assemble/cellIndexRoundTrip.test.ts` writes an index with the assembler's own
  `buildCellIndex`/`encodeCellIndex`, gunzips it as a browser would and reads it with
  `parseNaipCellIndex` against the name the web derives.
- **`apps/web/src/components/imageryLayers.ts`** (X, new): `FREEZE_UP_LAYER_PREFIX`,
  `insertBeforeLayerId`, moved verbatim with their docs; `useImageryReveal.ts` imports them from
  here until D deletes it; `useFreezeUpFrame.ts`, `useFreezeUpSeam.ts` and `consoleAerial.ts` import
  from here.
- **`consoleAerial.ts`** (N), the new layer:

```ts
export const SUMMER_AERIAL_SOURCE = 'summer-aerial';   // and the layer's id
export type AerialLoad = 'loading' | 'loaded' | 'partial' | 'failed' | 'zoomIn' | 'none';
export interface AerialLoadView { load: AerialLoad; onRetry?: () => void; pending?: boolean }
export interface SummerAerialView extends AerialLoadView { credit: string | null }  // null while loading the index
export function summerAerialAvailable(url?: string): boolean;          // env.naipPmtilesUrl !== ''
export function loadNaipIndex(url: string, fetcher?: typeof fetch): Promise<NaipCellIndex>; // cached per URL
export function forgetNaipIndex(): void;                                // tests
export function summerAerialCredit(range: NaipCreditRange): string;     // `NAIP ${formatNaipCreditRange(range)}`
export function creditOf(index: NaipCellIndex, bounds: BBox, zoom: number): // the view's credit or state
  { credit: string } | { load: 'zoomIn' | 'none' };
export function tilesUnder(bounds: BBox, zoom: number): Set<string>;    // `z/x/y`, zoom rounded, clamped 7–17
export function useSummerAerial(a: { liveMap: () => maplibregl.Map | null; on: boolean }):
  SummerAerialView | null;                                              // null when off or unavailable
// kept: AERIAL_PAINT, consoleAerialAnchor, aerialCreditLine, aerialLoadView, useStillAerialLoad
```

- **`useBodyMapCanvas`** (N): `aerial` is forced off when `summerAerialAvailable()` is false;
  returns `aerialAvailable: boolean` (the rack shows the row only then), `aerialCredit: string |
  null` and `aerialLoad: AerialLoadView | null` from `useSummerAerial`; `useAerialGround` unchanged.
- **The stills** (N): `aerialCapturedAt?: number | null` becomes `aerialRange?: NaipCreditRange |
  null` on `BodyMap`'s and `InboxMap`'s stills and every story that passes it (the credit through
  `summerAerialCredit`; `null` draws *None in view*); `aerialLoad` takes the two new states.
- **`AerialCredit`** (N): the two new states' words (`AERIAL_LOAD_WORDS.zoomIn` *Zoom in* — the
  founder's words — and `.none` *None in view*, a draft), each after *NAIP ·*; the rack's lines
  start at the switch's left edge across the row's inner width (the founder's 2026-11-29
  amendment); lines decided by `summerAerialCreditLines(credit, available, measure)` (X's, with
  `measureTextIn(line)` and the line's `clientWidth`), the one place the wrap rule lives; loading
  is *NAIP* + a spinner on one line until the dates arrive (`aria-busy`, a reader hears *Loading
  the aerial's dates*), no *Loading…* line; the states sit as §10.10's table says; never truncated;
  `role="status"` and
  the focus rule unchanged.
- **`BodyMapPane`** (N): `LAYER_LABELS.aerial` → *Winter satellite*; `AERIAL_SWITCH_LABEL` stays
  *Summer aerial*; the row drawn only when the canvas says the aerial is available.
- **The guard** (D): `packages/guards/src/summerAerialSurfaces.test.ts`, G-28's two rules, each with a
  sample that must fail (a planted import and a planted host, in-memory).

### §10.13 — Builders, territories and order

Three builders: **X** (the seams) lands first, alone; then **N** (the new layer) and **D** (the
deletion) in parallel — D's whole-file deletions and its final gates run after the governor merges N
into D's copy, since N's rewrite is what stops importing the old path. The governor merges,
integrates (§10.18's proofs), reviews and opens the PR (§10.19).

| Builder | Territory (edits nothing else) | Waits on |
| --- | --- | --- |
| **X** | `apps/web/src/lib/env.ts` (the one line and its comment), `apps/web/.env.example`, `apps/web/README.md` (the variable's row), `apps/web/src/lib/mapCanvas.ts` (+ `mapCanvas.test.tsx`: the shared protocol), `apps/web/src/components/imageryLayers.ts` (new) and `imageryLayers.test.ts` (the survivors' cases added), the imports of the two survivors in `useImageryReveal.ts`, `useFreezeUpFrame.ts`, `useFreezeUpSeam.ts` and `admin/body/map/consoleAerial.ts` (imports only), `plans/05-accounts-and-credentials.md` (the variable's row: planned → read by the web, set at the cutover); *as landed, at the governor's word:* `admin/body/map/summerAerial.ts` (+ test, the seams), core's `naipManifest.ts` (+ test: `naipArchiveName`), `scripts/aerial/src/keys.ts` (`indexName` through `naipIndexUrl`) and `scripts/aerial/src/assemble/cellIndexRoundTrip.test.ts` (new) | nothing |
| **N** | `apps/web/src/components/admin/body/map/` — `summerAerial.ts` (+ test: the stubs' bodies; X's built pieces kept), `consoleAerial.ts` (+ test), `AerialCredit.tsx` (+ test, stories), `useBodyMapCanvas.tsx` (+ test), `BodyMapPane.tsx` (+ test), `BodyMap.tsx`, `BodyMapStill.tsx`, `BodyMapContract.stories.tsx`, `SummerAerialLive.stories.tsx`; `admin/body/consoleWords.ts` (the aerial's words); `admin/body/frame/bodyBoard.tsx`, `BodyConsole.stories.tsx`; `admin/inbox/map/InboxMap.tsx` (+ test, stories, `inboxMapFixtures.ts`), `ItemMap.test.tsx`; the corpus stories and boards that pass the photograph's date (`corpus/handlers/CorpusInspectorStory.tsx`, `Bays/baysStory.tsx`, `Duplicates/duplicatesStory.tsx`, `Features/featuresStory.tsx`, `Refits/refitsStory.tsx`, `corpus/map/passMapStory.tsx`, `OutlinePair.stories.tsx`, `corpus/corpusBoard.tsx`); any test asserting the winter row's old name (`tabs/imagery/ImageryTab.test.tsx`, `tabs/access/AccessTask.wiring.test.tsx`, `CorpusHeadMap.test.tsx`, `BodyConsoleRoute.test.tsx`) | X |
| **D** | deletes `components/useImageryReveal.ts` (+ test), `lib/imageryCache.ts` (+ test), `lib/imageryCanvas.ts` (+ test), core's `aerialImagery.ts`, `imageryTiles.ts`, `webMercator.ts` (+ tests) and their `index.ts` lines; `imageryMask.ts` (+ test: the constant); `imageryLayers.test.ts`' reveal cases; `src/test/domTests.json`; `admin/LakeEditorMap.tsx`, `routes/admin.water.$id.tsx` (+ the route's test, if it asserts the checkbox); `skater/map/mapLayers.ts` (+ test); comments only in `skater/map/useMapSpec.ts`, `lib/mapAttribution.ts` (+ its test's fixture string), `lib/env.ts` (the imagery archive's comment), `lib/waterMap.ts`, `packages/core/src/imageryArchive.ts`, and `apps/mobile/src/components/FreezeUpFrames.tsx`, `ImageryDock.tsx`, `MapView.tsx`; the guard `packages/guards/src/summerAerialSurfaces.test.ts` (new); `plans/04-integrations.md` (the USGS NAIP row), `plans/05-accounts-and-credentials.md` (the integrations line) | X; N merged before its deletions' gates |

**Seams.** X ↔ N: `env.naipPmtilesUrl`, `pmtilesProtocol()`, the survivors' module. N ↔ D:
`consoleAerial.ts` stops importing `useImageryReveal`, `aerialIdentifyUrl` and `parseAerialScene`
(N's), so D's deletions compile; `useBodyMapCanvas.test.tsx` drops its cache mocks (N's). Core ↔ N:
`quarterQuadsIn`, `naipIndexUrl`, `parseNaipCellIndex`, `naipCreditRange`, `formatNaipCreditRange`,
already built by B05-1 — N computes no date itself. **B05-3**: no shared code file but
`packages/core/src/index.ts`, where B05-3 adds `export * from './aerialBuild'` beside the line D
deletes: D rebases after B05-3 merges and keeps B05-3's line.

### §10.14 — Every brief begins with this (B05-2)

You are a builder for B05-2 (the console's summer aerial read from our own region archive), in the
`skating-app` monorepo. Read `CLAUDE.md`, then `plans/phases/B05-summer-aerial.md` §10.8–§10.21 in full
(yours), §2.7 (the date index), §4 (the app, as amended) and §7.4's pilot. D312, D316, D317 and D318
in `plans/01-decisions.md` are the rules; D367 and D368 (§10.20) are this PR's. The
patterns, read and never edited outside your territory: `apps/web/src/components/useFreezeUpFrame.ts`
(a `pmtiles://` raster gated on `sourcedata`, never `idle`), `apps/web/src/lib/depthBands.ts` (a
blank-safe archive URL), `apps/web/src/lib/mapCanvas.ts`, core's `naipManifest.ts` and `naipGrid.ts`,
and `scripts/aerial/src/viewer/viewer.ts` (the credit over the view, as the pilot's viewer draws it).

You work in your own copy of the governor's worktree, on the phase branch, and commit there; your
changes come back by a file merge. Start with `pnpm install --frozen-lockfile`, once.

```
- Never display an env file or a variable's value — not `cat`, `echo`, `env`, `printenv`, nor a
  `grep -v` that keeps values; a transcript is forever, and one such dump rotated five secrets. To
  learn which variables exist: `grep -o '^[A-Z_][A-Z0-9_]*=' <file>`. To load them:
  `set -a; source <file> >/dev/null 2>&1; set +a`.
- Never bare `git stash` / `git stash pop`: the stash stack is shared by every worktree and session.
  Set work aside with a WIP commit. Commit with explicit paths, never `git add -A` or `git add .`.
  Trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `pnpm`, never `npx`. Never another install, never `pnpm add`: a dependency is a seam request.
- D3: no copy may say or imply that ice is safe, skateable or "good to go", or predict it. The
  summer aerial is a photograph flown in summer, with its flight months; nothing calls it current,
  live or "of today".
- D316: the summer aerial is console staff's only. Nothing you write reaches
  `apps/web/src/components/skater/`, a `_skater` route or `apps/mobile/` (D's comment fixes excepted).
- D318: no frame of the summer aerial is ever on screen without its date — the layer is added only
  after its date index has loaded and named its archive.
- On screen: no decision number, section mark or phase token; human wording (the founder: relaxed,
  like a person); US spellings; the admin UI standing rules.
- D40: tests land with the feature — Vitest for logic, `fast-check` for the credit over the view and
  the tiles under it, stories for every state you draw (both themes, 1440 × 900 and the console's
  narrowest pane); 100% coverage, relaxed only where a line isn't worth a test, and you say which.
- Territory: you own <paths>. Edit nothing else; a change you need outside it is a seam request in
  your report. `scripts/aerial/**` and `scripts/imagery/**` are read-only.
- Targeted tests only: `pnpm --filter <package> exec vitest run <files>`, plus
  `pnpm --filter <package> check-types` and `pnpm exec biome check <files you touched>`.
- Run every gate in the foreground and wait for it inside the turn; a turn that ends with work
  running reports nothing.
- No pushes, no deploys, no `convex dev` against dev, no `convex deploy` ever, no Fly, no R2 write,
  no CORS change. Reading the pilot archive's public URL is fine (`VITE_NAIP_PMTILES_URL` set in your
  copy's `apps/web/.env.local` by the governor, read only by name).
- Before you report: mutation-check the rules your tests guard (B01 §12.5) and name the mutations;
  say which lines you left untested and why.
- Report as your final message, compactly: what landed (a line per commit); gates and counts;
  mutations; seam requests; what you couldn't verify; branch + HEAD.
```

### §10.15 — X: the seams (lands first, alone)

**Owns:** X's row of §10.13. **Builds:** the env line (G-20's premise), the shared protocol
(`pmtilesProtocol()`, so N's *Try again* can replace a failed archive instance — §10.9), and the
survivors' module with its importers switched. Nothing visible changes.

**Tests:** `mapCanvas.test.tsx`: two maps share one protocol, the last unmount drops it and the next
map registers a fresh one, `pmtilesProtocol()` is that instance while registered and `null` after;
`imageryLayers.test.ts`: `insertBeforeLayerId`'s three fallbacks (water then a road; water alone; no
style) and the prefix. **Mutations:** a second `Protocol` registered per map; the protocol kept after
the last unmount.

**Size:** ~200–300 lines, mostly tests.

### §10.16 — N: the new layer

**Owns:** N's row of §10.13. **Builds** §10.11's points 1–5 as §10.12's contracts say:

- `useSummerAerial`: while on and available, `loadNaipIndex(naipIndexUrl(url))` and the archive's
  header (a `PMTiles` added to `pmtilesProtocol()`, `getHeader()`) in parallel; then, on the live map
  only, the source and the `summer-aerial` layer at `consoleAerialAnchor`, painted `AERIAL_PAINT`;
  re-added on a theme switch (`liveMap` changes; the index and header are cached), removed when
  off, written only to the live map (the theme-switch lesson). The states from `sourcedata` +
  `isSourceLoaded` and `error` events for this source (G-22), tiles under the view by `tilesUnder`,
  the credit by `creditOf` on load and `moveend`. *Try again*: a new `PMTiles` for the URL on the
  shared protocol, the index fetched again if it had failed, the source removed and added. A
  refused index (another archive's, malformed) goes to Sentry once a session — a deploy fault, not
  a blip; network failures don't.
- The rack's row only when available; *Winter satellite* for the winter row (the Inbox's rack-less
  winter switch too); the credit's two new states (*Zoom in*, *None in view*), the rack's date line
  at the switch's left edge, loading as *NAIP* + spinner until the dates arrive, every state as
  §10.10's table sets it, and the lines from `summerAerialCreditLines` (measured width, 16 px slack:
  a range wraps at its dash, a month is one line) and never wrapped anywhere else; the stills'
  `aerialRange`; every story that passed a capture date passing a range (a one-month story and a
  range story at least, in the rack and the dock).
- `SummerAerialLive.stories.tsx` re-pointed at `env.naipPmtilesUrl` (still `!test`), saying in its
  docs that Storybook's origin needs the bucket's CORS (a founder task) and that without the variable
  the row isn't there.

**Tests:** `fast-check`: `creditOf` — for any index and bounds, `none` exactly when no cell under the
bounds is indexed, else every flight of every indexed cell under the bounds lies inside the range
and both ends are attained, and `zoomIn` exactly below 7; `tilesUnder` — any point inside the bounds
falls in a returned tile at the rounded, clamped zoom. Hook tests with a fake map: the source never
added before the index (a slow index; a failing index → *Didn't load*, no source); an index naming
another archive fails the layer; added only to the live map and re-added after a theme switch; *Part
didn't load* from one `error` with a `tile` under the view, back to *loaded* when that tile leaves
it; *Didn't load* from a source `error` with no `tile`; *Loading…* not raised by a later pan; *Try
again* replacing the protocol's instance and re-adding; off removes both; blank URL: no row, no
source, no credit, the stored switch untouched; `loadNaipIndex` shares one fetch between two maps and
forgets a failure. `AerialCredit`: the range's layout, the two new states, focus kept when *Try again*
goes. **Mutations:** the source added before the index; `none` returned as a dateless *NAIP*; an
errored tile counted after it left the view; *Try again* re-adding without replacing the instance;
the row drawn with a blank URL.

**Stories, both themes, at the rack's width:** the rack with one month, with a range (two lines),
*NAIP ◌* loading (`aria-busy`, the reader's words), *Part didn't load* and *Didn't load* with *Try
again*, *Zoom in*, *None in view* — each line's left edge at the switch's, within a pixel, and its
right within the row's inner edge (tolerances, never a zero-tolerance pixel assert); the loading
line's height equal to a month's within a pixel; the dock on the smallest square head map with one
month, with a range and loading; the console at its narrowest pane with a range.

**Size:** ~1,200–1,800 lines, about half tests and stories (§10.19).

### §10.17 — D: the deletion and the guard

**Owns:** D's row of §10.13. **Builds:** §10.11's point 6, every row; G-25's checkbox and prop gone
from the old lake editor (its tests updated); the skater wash gone with its two test lines; every
comment naming the deleted path corrected (on the phone, *mobile never had a summer tier*); the
guard (G-28); `04` and `05`'s lines. Before the guard lands, a search shows no reader of any deleted
name outside the deleted files (the list in §10.9 is the starting point, not the proof).

**Order inside D:** the guard, the lake editor, the wash and the comments first (no dependency on
N); then, after the governor merges N into D's copy, the whole-file deletions and their `index.ts`
lines, with every gate run on that merged tree. Rebase on main after B05-3 merges (§10.13).

**Tests:** the guard (each rule fails on a planted sample); the web suite, core's suite, `check-types`
across the workspace and `packages/guards` green after the deletions. **Mutations:** a planted
`imagery.nationalmap.gov` string in a web file and a planted `consoleAerial` import under
`components/skater/` (the guard must fail each); `insertBeforeLayerId`'s import reverted to
`useImageryReveal` (check-types must fail).

**Size:** ~250–400 added (the guard, the comments, the docs), ~4,000 deleted.

### §10.18 — Proofs owed, before and after the archive

*Run by the integration (the governor's named executor), never a builder; screenshots not committed.*

**Against the pilot, before the archive exists** (its URL in both local checkouts' `.env.local`, read
by name; public reads only, never an R2 write):

- **The console on the dev server** (`pnpm dev`, `http://localhost:3000`): a Body console tab on a
  body inside the pilot's cells — say Lake Monomonac (on the NH–MA line across 72°W, if the corpus
  holds it) and a bay of Champlain's north end — and Class conflicts' head map on one, both themes: the photograph, the
  credit (*NAIP Aug 2023*; *NAIP Jul 2024 – Aug 2025* across the VT/NY line), panning past the pilot's
  edge to *None in view*, zooming Champlain out past 7 to *Zoom in*, a theme switch with
  the aerial on, the narrowest pane. DevTools: no request to `imagery.nationalmap.gov`; the ranges of
  a first view counted (expect 13–16, the pilot's measure) and its time to the photograph (~1 s).
- **Failure, for real:** DevTools' offline toggle mid-pan (*Part didn't load*, then *Try again*
  filling it); a wrong URL in `.env.local` (*Didn't load*, no source); the index blocked by a request
  rule while the archive answers (*Didn't load*, nothing drawn — the D318 proof on a live map).
- **The contrast**, on the rendered console over the pilot's lakes, both themes, at 1440 × 900: the
  shore's `fg1` and `fg2` and the labels in their boxes against the photograph (median, worst tenth,
  brightest twentieth), the haloed scale and dock credit at 600 placements — `AERIAL_PAINT`'s
  comment's method — beside the same views over the USGS path on `main`. §10.9's tile-level pass says
  they should land within a few percent; if they don't, the fallback the comment names (full strength,
  edged lines) is a founder look, not a builder's call.

**Against the full archive** (after its verify passes; the founder's go on the full run is §7.4's):
*✓ Run 2026-11-30 against `naip-summer-20261130` on the dev server and a production build, both on
`localhost:3000` — results in "What the build found (B05-2)", *The full archive*. What stays open
is Production's variable, the founder's.*

- The same console proofs on Mascoma and Groton (the comment's reference lakes) and on bodies in each
  of the seven states, a Corpus pair map, a refit map and a feature head map; a view across two
  states' flights; the contrast numbers re-taken on Mascoma and Groton and written into
  `AERIAL_PAINT`'s comment in place of the USGS figures.
- A production build (`vite build`, served on `localhost:3000`) against it.
- Then the gates: `pnpm check-types`, lint, every suite uncached, `packages/guards`, CI green
  (including Convex's codegen-verify, untouched but run); `/code-review xhigh --fix` over the PR's
  range.

### §10.19 — Size, cutover and after merge

**Size.** Anchored on the console aerial's own PRs (`gh pr view`): #187 (the paint, the inks, the
theme-switch hang) **+937 / −90 over 31 files**; #199 (the credit under the switch with its states,
the scale's plate gone, the narrow pane's framing) **+1,369 / −302 over 30 files**; B01-7a's aerial
slice, `consoleAerial.ts` 286 + 212, `AerialCredit` 78 + 88 + 85. B05-2's swap rewrites #199's state
machine on new events and adds the index and two states, touching the same stories: about #199's
size. Sum of the briefs: X ~200–300, N ~1,200–1,800, D ~250–400 added — **~1,700–2,500 added; ~4,000
deleted** (~3,640 measured in whole files and cases, ~350 estimated in part), **~60–75 files.** Over
CLAUDE.md's ~5,000 lines counted both ways, for a reason: D305's rule puts a replaced path's
deletion in the PR that replaces it, and the deletion is its own commits, mechanical, ~4,000 lines
that are read as a list. Against §6.2's old B05-2 (~3,800–6,200 added with the July check, ~3,600
deleted), the web part is about the same; the July check's ~2,000–3,200 moves to B05-4.

**Cutover, in order** (G-27):

1. The full region run's verify passes and the founder has looked at its report (§7.4).
2. The integration's full-archive proofs (§10.18) pass on the dev server; the founder sets the
   variable in both local checkouts to the full archive's URL.
3. `/code-review xhigh --fix`, the gates, CI green; the PR opens; one Greptile round. *(Amended at
   the integration: the PR opened before steps 1–2, marked not to merge until they pass; §10.8.)*
4. **Before the merge**, the founder sets `VITE_NAIP_PMTILES_URL` on Vercel Production (and Preview,
   for when previews draw maps) — harmless before the merge, since `main` doesn't read it. Without it
   the merge's deployment hides the row (G-20) on the console he uses.
5. Merge; the production deployment checked at once (a Body console tab and a head map, both themes,
   the credit, no USGS request).
6. **Rollback**: Vercel's instant rollback to the pre-merge deployment (the USGS path back in seconds;
   nothing server-side changed); then a revert PR if the fault isn't a quick fix. Unsetting the
   variable is the second lever (the row goes; nothing breaks).
7. **After**: B01's register rows Co7 (rack names), Co15 (the cold first view), Co18 (the missing date)
   and Co19 (the skater hook's console parameters) closed; the roadmap's B05 entry — B05-2 merged, the
   day the web began serving the archive (cleanup's `--live-since`, §2.5); `05`'s row says live.

### §10.20 — Decisions

Proposed at the scoping (2026-11-29, then numbered D366 and D367) to be written once B05-3 merged, so
the two appends wouldn't collide. B05-3 merged as #210 with D365 and D366 (and #208 had taken D364),
so these were minted at the integration as **D367** and **D368**, in `01-decisions.md` (with
amendment notes on D312 and D318):

- **D367 — The console's summer aerial is read from our own archive** (amends D312's source and
  credit; D318's rule applied): one 512-px raster PMTiles source from `VITE_NAIP_PMTILES_URL` on
  every console map; the credit dates the cells under the view from the archive's date index, a
  range when they span flights; the layer is never drawn before its index has loaded, and a blank URL
  shows no row; the states read MapLibre's events; the USGS live fetch is deleted (D305) (F-13,
  G-19–G-24, G-27–G-29).
- **D368 — The old lake editor loses the summer aerial** (amends D318's list of maps): the founder's
  rule on retiring pages — no dated credit is built there; the Body console has it on every tab (G-25).

The July check's decisions belong to B05-4.

### §10.21 — B05-4: the July check, split out (G-26)

*A shape, not a scoping: scoped after B05-3 merges and B05-2 ships, built before June 2027.*
§3.3's design stands, with what the build has learned:

- **Where it runs: a Convex Node action** (`"use node"`), on a daily cron with a July gate (§3.3).
  One action: fetch the published manifest from `NAIP_MANIFEST_URL` (5.4 MB for the pilot, ~6–7 MB for
  the region — a JSON parse of tens of megabytes of heap, past the default runtime's 64 MB but well
  inside a Node action's), walk the catalog with core's `naipCatalog` (~70 POST pages, ~69,000
  items, a few minutes against an action's ten), apply core's `selectNaipPicks` with the committed
  exclusions and foliage strikes, diff with `diffNaipPicks`, write the `aerial_reassess` run row
  (scope `survey`) and, when something changed, the one open `aerialOffers` record. Never starts a
  Machine, never spends. *Not* a paged action across many runs (it would store the catalog in a table
  for one diff); *not* a laptop command (the founder asked for a cron, and Machinery's *Run now* can't
  run a laptop command). The walk's time and memory from a Node action are measured on a throwaway
  local backend before its PR opens (§9's open item).
- **Where it shows**: B05-3's *Summer aerial* entry (F-12 (b)), its open offer with cells, dates,
  what the live layer was built from, and the command; *Run now* for the check.
- **Size**: §6.2's 1,300–2,000 lines for the job (×1.5–1.6 honest: ~2,000–3,200) and the notice on
  the entry (~600–900, by B05-3's page).

---

## §11 — B05-3: Machinery watches a region build

*Scoped 2026-11-29 against `origin/main` at `1a3736469` (after #207), on branch
`b05-machinery-aerial`. Plans only; no product code yet.* The founder's instruction: build the
aerial's support in Machinery here (*"That thread has moved on"*), and the governor may start the
full region run once *"the relevant Machinery page(s) for the run are in good enough shape to
represent what'll happen"*. The run it must represent: ~9,168 cells, 1,764 work tiles, ~8.7 million
tiles, ~260 GB, 7–9 hours, ~$37, up to 25 Fly Machines, orchestrated from the founder's laptop,
resumable at every stage (§6.1, §7.4). **The token**: `B05-2` is spoken for (the app's swap, §10.8),
so this PR is `B05-3` though it merges first — a number names a PR as scoped, never shifted. It is
the smallest PR that makes the run watchable and safe to leave alone; §11.13 says what a fuller one
adds.

**Ruled 2026-11-29.** F-12 by the founder: *"B for now, maybe C eventually"* — the build gets its own
*Summer aerial* entry in Machinery's sidebar (§11.2). G-11 to G-18 by the governor, as recommended.
D365 and D366 are minted (§11.14). The sections below are amended to the ruling; where the scoping
drew the build on Enrichment, the text now says the entry.

### §11.1 — What the stages write today, checked against the code

Every stage writes one `importRuns` row through `RunLogger` (`world.row`), with `campaignId` the
campaign (`naip-<YYYYMMDD>`), the `aerial_*` kinds listed on Enrichment under the *derived* chip
(core's `RUN_LISTING`, `RUN_CHIPS`; the founder, 2026-11-28). `run-aerial.sh` is a plain stage loop:
**it opens no campaign row** (unlike `run-corpus.sh`), and the run logger's campaign CLI and the
server's `parentCampaign` know only `corpus_campaign`. What each stage writes:

| Stage | Row (kind · label) | Opens | Counts it writes | Beats (each a flush, so a `progressAt`) | Close |
| --- | --- | --- | --- | --- | --- |
| select | `aerial_select` · *Summer aerial: the frame rule over the NAIP catalog* | after the catalog-free preflight; its later refusals close it failed | `items<ST>` per state, `items`, `dropped*`, `foliageStruck`, `picks`; at close `manifestCounts` (`cells`, `frames`, `workTiles`, `workTilesCut`, `offSeasonNoLeafOn`, `offSeasonAllTurned`, `partial`, `unscored`, `borderCells`…), `scored`, `cloudCandidates` | **none** until its close (the walk and the thumbnail scoring are silent; `score.ts` sets no fetch timeout) | notes: cells and work tiles to cut; picks over the cloud threshold. The off-season cells' keys go to the terminal only |
| tiles | `aerial_tiles` · `tiles <campaign>` | after units and uploads: **every tiles refusal is before it, so a refused tiles stage leaves no row** | `workTiles`; `landed`, `outstanding` per read; `rounds` at close only | round 0's reconcile; then **only when `landed` crosses a multiple of 25** (`heartbeatDue`), read every 10 min (`ROUND_BEAT_MS`). A round that lands fewer than 25 (a retry round, a slow tail) and the drain before a reconcile (`settle`, up to 90 min) never beat | succeeded with a note; failed naming every work tile never landed (≤ 200 as `failures`) |
| assemble | `aerial_assemble` · `assemble <campaign>` | after the laptop's preflight; its refusals are before it | per Machine event: `workTilesRead`/`workTiles`, `overviewTiles`, `tilesAddressed`, `archiveBytes` (the plan's total, at layout), `zoomWriting`, `bytesWritten`; at close the record's (`archiveBytes`, `cellsDated`, `flights`, `peakRssMb`, timings, `zoom<N>Tiles`…) | one per new progress event, read every 30 s: none until the Machine has decided, then per zoom and ≤ 5 min within one (`HEARTBEAT_MS`) | notes: the archive's and the index's keys; a Machine's refusal relayed as its error |
| verify | `aerial_assemble` · `verify <campaign>` — **the same kind as assemble**, so Enrichment calls it *Aerial assemble* (`enrichmentPlan`'s step has no label prefix; the labels guard holds it so) | after its preflight | per check `<check>Problems` (`archive`, `counts`, `copies`, `spotreads`, `dates`, `pmtilesshow`) and the check's counts (`addressed`, `missing`, `compared`, `cells`, `flights`, `undatedTiles`…); `copiedWorkTilesRead`; `seamsSampled`, `cellsUnder99` | one per check, one per 25 copied work tiles. **The counts check reads 1,764 done records and indexes one after another with no beat** (~15–25 min from a laptop, unmeasured) | succeeded with `report <path>`; failed with the first three problems — a verdict, not a refusal |

What the read-only check said, verified and corrected:

- **Rows appear one per stage, ungrouped, on Enrichment** — true. Each opens Enrichment's plain run
  page; a list row has no headline (no aerial step has `stats`).
- **No stall verdict** — true: `RUN_QUIET_MS` names no aerial kind (deliberately, B05-1's ninth
  review, held by `runLiveness.test.ts` and `machineryRuns.test.ts`), so a hung stage reads *running*.
  **But Mark failed does appear**: `actionsShown.ts`' `UNPACED_MARK_AFTER_MS` offers it on any
  unpaced run quiet for an hour. *Wait* never appears (nothing is ever stalled), and Health and the
  lane read a dead stage as *running*.
- **Verify shows as *Aerial assemble*** — true (above).
- **Nothing shows the Fly Machines** — true, and **the premise that the build holds the winter pump
  back is wrong**: `spawn.sh` counts *every* live Machine on `skating-imagery` against its 25 (the
  pump's `granule-*` included) and waits for room for a batch, but the pump counts only its own
  (`lib/fly.ts`' `isCutMachine`, `liveCutMachines`; `imageryLive.ts`' room is
  `MAX_LIVE_MACHINES − live cuts`). So the build yields to the pump, never the reverse: while it runs
  the pump starts cuts as usual, and the app can go past 25 by the pump's few. Nothing server-side
  knows the aerial's Machines: the pump lists Fly only on its own ticks, and stamps only the cuts'
  count (`liveMachines`). The laptop knows (`spawn.sh status <campaign>`).
- **A refusal reaches the row only after the row opened**: select's catalog-side refusals, a
  Machine's `assemble.machine`, and verify's failed checks (a verdict). Its error is the refusal's
  sentence, with nothing saying it was a refusal rather than a failure. Every tiles, assemble-laptop
  and verify refusal is in its preflight, before the row: it prints `refused: …` to the terminal and
  the log, and Convex never hears of it.
- **Stop**: the logger's directive closes the row and calls `process.exit(130)` at its next flush.
  For tiles that is safe as built — `cli/world.ts`' `launched` runs each `spawn.sh` as its own process
  group and signals the group on exit, so no more Machines are spawned, and the lock is released on
  the `exit` event (`releaseOnExit`); Machines already started run on and land their shards. For
  assemble, the laptop stops following and the Machine assembles on (a re-run attaches or takes its
  record). Stop is drawn nowhere in the console (`actionsShown.ts`' `STOP_DRAWN`, D342).
- **Data**: the dev snapshot `dev-snapshot-after-7d-steps.zip` (2026-11-29) holds 256 `importRuns`
  rows and **no aerial row** — the pilot wrote its rows to a throwaway local backend (G-8 a), and no
  pilot log survives in a checkout here. Every field above is read from the code, not from a row.
  Whether dev has the run kinds' widen deployed isn't known from here (dev was not read); this PR's
  deploy carries it either way.

### §11.2 — The interrogation

**For the founder** (one question; everything else is the governor's):

**F-12 — Where the summer aerial's build lives in Machinery.** You put the aerial's stage rows on
Enrichment under *derived* on 2026-11-28, and you said the July offer belongs *"in the Machinery
pages … where we manage the rest of the imagery runs"*. The build needs a page that draws it whole:
its four stages, the Fly Machines, what to watch, how to carry on. Options:
(a) **on Enrichment**: opening any aerial row (or the link the run prints) shows the whole build in
Enrichment's detail column, laid out like a corpus campaign's page; nothing new in the sidebar;
(b) **its own sidebar entry, *Summer aerial***, under Pipelines beside Imagery: a list of builds and
the same build page, where the July offer would later live (~600–900 lines more, a new route and a
lane tail);
(c) **on the Imagery page**: one more mode on a page that is the winter season's (its head, its
crons and its granule list), the most work. **Recommendation: (a)** now — it is where you put the
rows, it reuses the campaign page you already know, and it is the smallest; (b) can come with the
July offer, when there is more than a build to show. If you'd rather not be asked, the governor rules
(a).

**Ruled (2026-11-29, the founder): *"B for now, maybe C eventually."*** The build gets its own
*Summer aerial* entry under Pipelines, beside Imagery: a list of builds and the build page, and later
the home of the July *newer flights exist* notice (still B05-2's). Option (c), a mode inside the
Imagery page, may come later, so the build page is one self-contained component that either a sidebar
entry or an Imagery mode can mount. (The governor had ruled (a) provisionally the same morning; the
founder's word replaced it before anything was built on it.)

**For the governor** (recommended rulings; each reversible). **All eight ruled by the governor as
recommended, 2026-11-29** (G-13's *as for any Enrichment run* now reads *as for an Enrichment run*:
the rows list on their own entry, with Enrichment's writes and gate):

- **G-11 — Group by campaign id; no campaign row.** The build is read from its stage rows by
  `campaignId` (`by_campaign`, bounded). A parent row like the corpus campaign's (a new kind, the
  campaign CLI and server parents widened past `corpus_campaign`, `listingOfRun`'s parent rule,
  `run-aerial.sh`'s trap) would add the script's flags, its exit status and a heartbeat between stages
  — about a minute of gap — for roughly twice the PR. The pipeline always runs the same four stages,
  so the page draws all four whatever was run. *Recommended: group by campaign id.*
- **G-12 — Measured quiet gaps for the three kinds, with the beats that make them honest**:
  `aerial_select` 5 min, `aerial_tiles` 10 min, `aerial_assemble` 10 min (§11.3, *The stall rule*).
  Late at 2× and stalled at 10×, core's factors unchanged. Provisional until the run's own lines
  measure them, as Ma1. *Recommended.*
- **G-13 — Mark failed and Wait as for any Enrichment run; Stop stays hidden.** Mark failed closes a
  row in the console and does nothing else: not the laptop's run, not a Machine. The page says so
  where the founder reads before pressing, and gives the command that stops the build's Machines.
  Stop stays undrawn (D342, `STOP_DRAWN`): for tiles it would stop spawning and leave the running
  Machines to land; for assemble it would only stop the laptop following — Ctrl-C does both, nearer
  to hand. *Recommended.*
- **G-14 — The winter pump stays as built.** It goes on cutting while a build runs; the build keeps
  the app at 25 counting the pump's cuts; the pump doesn't count the build's, so the app can go a few
  past 25 for a while (the cap was set by a backfill that piled up thousands, and 30 at a time cut
  cleanly; the pump's cuts run in `sjc` by default, the build's in `ams`). The page says it
  plainly. Making the pump count the build's Machines would hold winter cuts for up to ~5 h while
  tiles run. *Recommended: as built.*
- **G-15 — A beat is bookkeeping, not a write the stage decided** (§2.8 gains a third named
  allowance): select's new beats may land before one of its later refusals, as its walk and score
  memos may. `refusals.test.ts`' recording world counts progress flushes apart from the row's
  outcome. *Recommended.*
- **G-16 — Refusals before a row stay terminal-only in this PR.** Writing a one-shot failed row for a
  preflight refusal would put a second terminal's `lock.held` beside a live stage as a failure; the
  page says instead that a refused stage writes nothing here and to read the terminal. A refusal
  after the row opened is marked as one (a note), so the page says *Refused*. *Recommended.*
- **G-17 — The July check's result is B05-2's.** Its record (`aerialOffers`) and job don't exist
  until B05-2's Y and K; the build page leaves no placeholder for it. *Recommended.*
- **G-18 — The run waits for this PR**, merged and deployed to dev (the deploy asked of the founder
  and announced, with no campaign running: CLAUDE.md, 2026-11-29). *Recommended.*

Checked and not a question: the founder's admin UI standing rules (circles for people, capitalized
sub-lines, no key twice, the 12 px heading gap, new-tab app links, no admin pills, action-bar lines as
tooltips); D3 (the page speaks of a photograph's build, Machines, tiles and flight dates, never ice —
the D3 phrase list scans every string, `passWordsD3.test.ts`); no decision number, section mark,
phase token or check label like *H1* on screen; human wording; every refusal a toast (D268).

### §11.3 — What B05-3 builds: the smallest watchable version

**Where (F-12 (b), the founder's ruling).** Machinery › **Summer aerial**, its own entry under
Pipelines beside Imagery (*Local*: the build is orchestrated from the laptop), at
`/admin/machinery/aerial`. The middle column is **the builds**: one row per campaign, newest first,
at most ten (`machineryAerial.builds`) — the campaign id, its scope (*whole region*, *pilot* or the
narrowed states), its state (core's `aerialBuildState`), when it started, its last heartbeat and the
stage it reached. An empty list says what the entry is for without promising anything (*Summer aerial
builds you start from your laptop are listed here as they run.*). The detail column is **the build
page**; `?build=<campaign>` opens it (`run-aerial.sh` prints that link first and last; `naip-YYYYMMDD`
or `naip-pilot-YYYYMMDD`, validated), and `?run=<id>` opens the build a stage row belongs to (the run
log's `consoleRunPath`, the Overview's feed and the old imports redirect give a row's id). **The rows
list here, not on Enrichment** (core's `RUN_LISTING`, `importRuns.listedIn: 'aerial'`, D365): one home
is cleaner, so Enrichment stops listing them and every link computed for an aerial row points here.
The entry's sidebar tail, Health's verdict and the rail badge read the newest aerial build whole by the
same rule as its page (`machineryRuns.lanes`' `aerial`, `machineryHealth.summary`'s `aerial`, both
through `aerialTail`), so a late, stalled or failed stage raises the rail as a stalled campaign does,
and a refused one reads *refused* there as it does on the page (D370).

**The build page**, from one read (`machineryAerial.build`), laid out as the corpus campaign page
(`CampaignView`), from the kit's existing Machinery parts — `RunHead`, `StatGrid`/`StatTile`,
`HeartbeatStat`, `StageBar`, `RunActions`, `RunNotes`, `Section`, `FactList`, `Note`, `LiveRunTail`,
`CommandBlock`/`CopyButton`; one new table, *Stages*, on the kit table as `PassesTable` is:

- **Head**: the campaign id; *Summer aerial build · whole region · dev* (a narrowed build says
  *partial*); the badge — *Running*, *Late · 34 min quiet*, *Stalled · 2 h 5 min quiet*, *Waiting
  until 18:42*, *Failed*, *Refused*, *Nothing running*, *Checks failed*, *Built and checked*.
- **Four stats**: *Stages* (the stage bar and *1 done · tiles running · 2 to go*); the running
  stage's headline (*Work tiles 1,204 / 1,764 · landed · round 1*; *Written 112 / 262 GB · zoom 17
  · 46 MB/s, about 55 min to go*; *Checks 3 / 5 passed*; *Cells 9,168 · scoring thumbnails*);
  *Elapsed*; *Heartbeat* with *Your laptop reports about every 10 min*.
- **The Fly line** (a `Note`, while tiles or assemble runs): *23 of this build's Machines were up at
  16:10, as your laptop last counted. The build keeps the Fly app at 25 or fewer, counting the winter
  imagery's cuts; those cuts don't wait for the build, so they can add a few on top.* During assemble:
  *The assembler runs on one Machine.* **As integrated:** the time is the count's own
  (`machinesUpAt`, written with `machinesUp` only when Fly's listing answered), never the heartbeat's;
  a count older than two beats reads *Your laptop last counted at 15:20: 23 of this build's Machines
  were up then.*; before any listing has answered, *Your laptop hasn't counted this build's Machines
  yet.*
- **Stages**: Select, Tiles, Assemble, Verify — what each does, its state (*Done*, *Running*, *Late*,
  *Stalled*, *Failed*, *Refused*, *Not started*, *Ran before the last select*), started, took, and
  *2 runs* where a stage ran more than once; a row switches the tail and *Outcome so far* to its run.
  Verify is its own stage, told from assemble by its label (core's `aerialStageOf`). **As amended
  (D370)**: under a stage that ran more than once, each earlier run is its own row (*Earlier run*,
  indented), with its own state — dimmed once closed, and *Abandoned* with *Left open when a later
  run finished* for one an attempt-left-open rule lets go (below).
- **Live tail** (*Log* once ended): the shown stage's lines, the run logger's as today plus the new
  beats (*Round 1 · 1,204 of 1,764 landed · 23 Machines up*).
- **What to watch** (while tiles or assemble runs; words, never automation, from §7.6): for tiles,
  *Planetary Computer* (watch `fly logs --app skating-imagery` for *STAC lookup failed*, *no usable SAS
  token*, *429*; if work tiles die of them, stop the run in its terminal and run it again with
  `MAX_PARALLEL=15` — finished work tiles stay done, running Machines are waited for), *Fly's API*
  (*FAILED to spawn* and capacity waits in the terminal; past a few percent, run again with
  `POLL_SECONDS=15`), *The slowest work tile* (over 30 minutes, or a worker exiting 124: read why,
  then raise `AERIAL_TILE_DEADLINE` before the next round). For assemble, *The assembler's pace* (the
  rate in the stat; under ~25 MB/s let it finish and look into why; peak memory at the end against
  4 GB) and *Unfinished uploads* (after a failed assembly only: `rclone backend
  list-multipart-uploads r2:skating-imagery`; clear with `rclone backend cleanup r2:skating-imagery
  -o max-age=1h` only while `scripts/aerial/spawn.sh status <campaign>` shows no assembler). Each
  command copyable. **As integrated**, the phases no beat bounds are watched too (§7.6 H6–H8):
  select's long steps while select runs, the assembler's start until its first write, verify's
  quiet steps while verify runs.
- **What to check** (while late, stalled or waiting): *Your terminal* (is it still printing? a laptop
  that slept carries on when it wakes, and the Machines never stopped), *The log file*
  (`scripts/aerial/.scratch/run-<campaign>.log`), *Fly* (`fly machine list --app skating-imagery`), and
  one line: *Mark failed closes this stage's row here. It doesn't stop your laptop's run or any Fly
  Machine.*
- **Outcome so far**: the shown run's counts, humanized as Corpus's are, and its failures (a tiles
  failure's work tiles, five keys and *and 7 more*).
- **Your machine** (`CommandBlock`, one copy per line and *Copy* for all; core's `aerialCommands`):
  carry on (`caffeinate -i scripts/aerial/run-aerial.sh <campaign>` — each finished stage takes its
  record); the stage that stopped alone (`… --stage tiles`); the log (`tail -f …`); what's up on Fly;
  and *stop this build's Machines* (after stopping the run in its terminal): `fly machine list --app
  skating-imagery --json | jq -r '.[] | select(.name | test("^aerial-(asm-)?<stamp>(-|$)")) | .id' |
  xargs -n1 fly machine stop --app skating-imagery`, the stamp as `spawn.sh` names Machines.
- **Afterwards** (built and checked): the archive's key and size, tiles addressed, *Flown 2 Jun 2018
  – 14 Aug 2025* (verify's note, from the date index), cells dated, the off-season cells (the count by
  why, and their keys from select's note in a mono block), the check's report
  (`scripts/aerial/.scratch/<campaign>/report/index.html`, open it on the laptop), and a `Note`: *The
  console's maps don't draw this archive yet. Pointing them at it is the next piece of work.*

**Failure, said where it happened.** A failed stage's row reads *Failed* with its error quoted (a
tiles failure names its work tiles; *Run the tiles stage again: work tiles that landed stay landed*);
a refusal after the row opened reads *Refused* with its sentence; a failed verify reads *Checks
failed* with each check's problems count and the report's path. A stage refused before its row
leaves nothing to draw, and *What to check* says so: *A stage that refuses before it starts writes
nothing here: its reason is in the terminal and the log file.* **Between stages** (nothing running,
the build not done): *Nothing running · Tiles finished at 18:02, 47 min ago, and assemble hasn't
started.* — no verdict (nothing is open to judge) and *Your machine* drawn, since only the laptop
knows whether it is about to start the next.

**The stall rule (G-12), from what each stage guarantees once R's beats land:**

| Kind | Gap *E* | Late / stalled | What it rests on |
| --- | --- | --- | --- |
| `aerial_select` | 5 min | 10 min / 50 min | a `beat()` per catalog page walked and per thumbnail scored (the logger flushes at most once a minute); the longest unbeaten steps are the rule over the catalog, its invariant check and the sheet, seconds to a minute or two (unmeasured at region scale) |
| `aerial_tiles` | 10 min | 20 min / 100 min | a beat on **every** 10-min read (`ROUND_BEAT_MS`), landed or not, and while it waits for an earlier run's Machines (`settle`), plus each reconcile's flush; a read that fails still beats, saying so. The heartbeat is the laptop's; the work's progress is *landed*. A tick is 10 min plus a done-record listing (~1 min) |
| `aerial_assemble` (assemble and verify) | 10 min | 20 min / 100 min | assemble: the Machine's beat ≤ 5 min within a zoom (`HEARTBEAT_MS`), read every 30 s; the start (boot, the index reads, the overviews, the layout: the pilot's whole assembly took 97 s; the region's start is estimated under 10 min); late at 20 min is the Machine's own watchdog (`MACHINE_STALL_MS`), and the laptop fails the row itself after 30 quiet minutes (`FOLLOW_QUIET_MS`) — so the console's *stalled* means the laptop has stopped relaying (asleep, closed), while the Machine may be fine. Verify: a beat per check, per 25 copied work tiles, and (new) per 25 work tiles of the counts check |

**What Mark failed does and doesn't do to a build (G-13).** It writes the mark on the stage's row
(who, when, why; an audit row; *Undo* reopens it), so the build reads *Failed* and a re-run opens a
new row. It doesn't stop the laptop's process (its logger prints *marked failed … carrying on*, and
its own close lands beside the mark), doesn't stop a Machine (they run on and land their shards, or
assemble to the record a re-run takes), and schedules nothing (no aerial kind invalidates weather
cells). Offered from *late* (20 min of quiet on tiles or assemble); *Wait 30 minutes* from
*stalled*. Stop isn't drawn.

**The assemble ETA — ruled by the founder (2026-11-29, *"A"*): kept.** *About 54 m to go*, for
assembly only, only once two of the Machine's beats five or more minutes apart give a measured write
rate, always worded *about*, from the planned archive size the layout reports (`archiveBytes`), and
only while the stage writes (a closed row's last rate is history). Never negative, never past a day
(`AERIAL_LEFT_MAX_SECONDS`: a rate near zero gives none), never without a rate. Tiles never gets one.

**Out of this PR, said on the page or in §11.13**: an ETA for tiles (rounds make a rate misleading),
refusals before a row, the build's Machines on the Imagery page, the build's spend on the ledger
(Ma135), the July offer (G-17).

### §11.4 — The page, state by state

The Summer aerial page's three columns (the lanes, the builds, the detail), drawn once in full; the
other states show the detail column only. Words are the page's; numbers are examples.

**A build running: tiles.**

```text
┌ Machinery ────┬ Summer aerial · Builds ────────┬ naip-20261201 ─────────────── [ Running ] ┐
│ MACHINERY     │ [running] naip-20261201  3 h   │ Summer aerial build · whole region · dev   │
│  Health    ok │  Whole region · tiles · 4 min  │                                            │
│  Cost ledger  │ [built]   naip-20260601  6 mo  │ STAGES         WORK TILES  ELAPSED HEARTBEAT│
│ PIPELINES     │  Whole region · verified       │ ▮▮▯▯           1,204/1,764 3h 12m  4 min   │
│  Corpus    ok │                                │ 1 done · tiles landed ·    Started ago     │
│  Enrichment ok│                                │ running · 2    round 1     13:02   Reports │
│  Imagery   ok │                                │ to go                              ~10 min │
│  Summer aerial│                                │                                            │
│    running    │                                │ ⓘ 23 of this build's Machines were up at   │
│  Weather   ok │                                │   16:10, as your laptop last counted. The  │
│               │                                │   build keeps the Fly app at 25 or fewer,  │
│               │                                │   counting the winter imagery's cuts; those│
│               │                                │   cuts don't wait for it, so they can add  │
│               │                                │   a few on top.                            │
│               │                                │                                            │
│               │                                │ STAGES                     ON YOUR MACHINE │
│               │                                │ Select   Picks the frames…  Done   13:02 7m│
│               │                                │ Tiles    Cuts them into…    Running 13:09  │
│               │                                │ Assemble Puts the tiles…    Not started    │
│               │                                │ Verify   Checks the archive Not started    │
│               │                                │                                            │
│               │                                │ LIVE TAIL                            TILES │
│               │                                │ 15:59 Round 1 · 1,151 of 1,764 landed ·    │
│               │                                │       24 Machines up                       │
│               │                                │ 16:10 Round 1 · 1,204 of 1,764 landed ·    │
│               │                                │       23 Machines up               Follow ▾│
│               │                                │                                            │
│               │                                │ WHAT TO WATCH        OUTCOME SO FAR  16:10 │
│               │                                │ Planetary Computer   Work tiles    1,764   │
│               │                                │  fly logs … [⧉]      Landed        1,204   │
│               │                                │ Fly's API  …         Outstanding     560   │
│               │                                │ Slowest work tile …  Round             1   │
│               │                                │                      Machines up      23   │
│               │                                │ YOUR MACHINE                       [Copy]  │
│               │                                │ # carry on: each finished stage is kept    │
│               │                                │ caffeinate -i scripts/aerial/run-aerial.sh…│
│               │                                │ # stop this build's Machines (stop the run │
│               │                                │ # in its terminal first)                   │
│               │                                │ fly machine list --app skating-imagery …   │
└───────────────┴────────────────────────────────┴────────────────────────────────────────────┘
```

**Select running** (the first ~10 minutes): the headline stat *Cells · scoring thumbnails · 4,200 of
9,800*; no Fly line; *What to watch* holds select's long steps (§7.6 H6, as integrated); the rest as
above. **Assemble running**: the headline *Written
112 / 262 GB · zoom 17 · 46 MB/s, about 55 min to go* (the rate once two of the Machine's beats five
or more minutes apart are in; no time left before then); the Fly line *The assembler runs on one
Machine*; *What to watch* holds the pace and the unfinished uploads. **Verify running**: *Checks 3 / 5
passed · counts: 1,150 of 1,764 work tiles read*; no Fly line; *What to watch* holds verify's quiet
steps (§7.6 H8, as integrated).

**A stage stalled** (tiles; the laptop went to sleep at 16:10):

```text
│ naip-20261201 ───────────────────────── [ Stalled · 2 h 5 min quiet ] │
│ Summer aerial build · whole region · dev                              │
│ STAGES        WORK TILES     ELAPSED      HEARTBEAT (red)             │
│ ▮▮▯▯          1,204 / 1,764  5 h 17 m     2 h 5 min quiet             │
│ 1 done ·      landed ·       Started      Last heard 16:10            │
│ tiles stalled round 1        13:02        Reports about every 10 min  │
│ ⓘ 23 of this build's Machines were up at 16:10, as your laptop last   │
│   counted. …                                                          │
│ STAGES …  Tiles  Stalled                                              │
│ WHAT TO CHECK                                                         │
│ Your terminal   Is it still printing? A laptop that slept carries on  │
│                 when it wakes, and the Machines never stopped.        │
│ The log file    scripts/aerial/.scratch/run-naip-20261201.log          │
│ Fly             fly machine list --app skating-imagery          [⧉]   │
│ Mark failed closes this stage's row here. It doesn't stop your        │
│ laptop's run or any Fly Machine.                                      │
│ A stage that refuses before it starts writes nothing here: its reason │
│ is in the terminal and the log file.                                  │
│ YOUR MACHINE  (carry on · this stage alone · the log · Fly · stop)    │
│                         ┌──────────────────────────────────────────┐  │
│                         │  Mark failed  M     Wait 30 minutes  W   │  │
│                         └──────────────────────────────────────────┘  │
```

Late (tiles quiet 20–100 min) is the same with an amber badge and heartbeat, and *Mark failed* alone.

**An attempt left open (D370, the founder's ruling of 2026-11-30).** A stage's open row is
**abandoned** when a later row of **the same stage** (one build, so one campaign) started after the
open row was last heard from (its newest beat, else its start) and **succeeded unmarked** (core's
`aerialAbandoned`). An abandoned row holds nothing: the build reads exactly as it would without it
(running, late, stalled, the lead row of the lane and Health — none is it), so a build re-run to the
end after a killed attempt reads *Built and checked*. It is still listed, under its stage, as
*Abandoned* — *Left open when a later run finished* — and *Mark failed* stays available on it once a
person picks it in *Stages* (tidying, audited as any mark); nothing raises it: no action bar until
picked, no rail badge, Health not red, and never *Wait*. The rule's edges, each a test:

| The rows (one build) | Reads | Why |
| --- | --- | --- |
| an old select left open; a later select, then tiles, assemble and verify succeeded | built, the old select *Abandoned* | the night of 2026-11-30 (*What the full run found*) |
| an old tiles left open, no later tiles success; a later assemble (and verify) succeeded | running, the old tiles leading (stalled) | a later **stage**'s success doesn't let a row go: this is the only tiles run on record, nothing says it finished, and the assemble that followed may have read part of what it cut |
| an old select left open; a later select still running, late, stalled, failed, refused or marked | running, both held, the worst leading | a later **run** proves nothing finished: a stage running twice is still flagged |
| an old select that beat after the later one started (two processes at once, which the campaign lock is meant to prevent) | running, the old select leading | **still heard from, still held**: a row whose last word is newer than the later run's start (or that beats again) reads as before; equal instants hold. A row still beating never makes a build read better |
| an old tiles left open; a later tiles succeeded; a newer tiles running | running, the newest leading; the old *Abandoned* | the later success lets the old row go whatever runs after it |

The rule reads only the build's rows the page, the lane and Health already read (one `by_campaign`
range of at most 50): nothing more is read to judge it. It reads no clock, only the record.

**A stage failed** (tiles, after three rounds), and **refused** (assemble's Machine refused):

```text
│ naip-20261201 ───────────────────────────────────────── [ Failed ] │
│ STAGES … Tiles  Failed  13:09  5 h 2 m · 2 runs                   │
│ ⓘ 12 work tiles never landed: 11/602/745, 11/603/745, 11/598/741,  │
│   11/611/737, 11/602/750 and 7 more. Run the tiles stage again:    │
│   work tiles that landed stay landed. A Machine's log:             │
│   fly logs --app skating-imagery                                   │
│ LOG (tiles) …   OUTCOME OF TILES  Landed 1,752 · Outstanding 12 ·  │
│                 Rounds 3 · Failures 12 stored                      │
│ YOUR MACHINE  caffeinate -i scripts/aerial/run-aerial.sh           │
│               naip-20261201 --stage tiles  …                       │
```

```text
│ naip-20261201 ──────────────────────────────────────── [ Refused ] │
│ STAGES … Assemble  Refused  21:14  2 m                            │
│ ⓘ The assembler refused: this image's assembler writes assembly    │
│   record version 3, but the laptop that started it … rebuild the   │
│   image from the checkout you run the stage from … assemble again; │
│   nothing was read or written                                      │
```

**Between stages** (nothing open, not finished): badge *Nothing running*; under the stats, *Tiles
finished at 18:02, 47 min ago, and assemble hasn't started.*; *Your machine* with *carry on* first. No
action bar.

**Nothing reported yet** (the printed link opened before select's row): *Nothing has reported under
naip-20261201 yet. A stage's row appears here as it starts; a stage that refuses before it starts
writes nothing here — read the terminal.* and *Your machine*'s *carry on*.

**No build yet** (the entry opened with nothing listed): the builds column says what the entry is for,
promising nothing — *Summer aerial builds you start from your laptop are listed here as they run,
each with its stages and what to type next.* — and the detail column is empty.

**Done: built and checked.**

```text
│ naip-20261201 ─────────────────────────────── [ Built and checked ] │
│ STAGES ▮▮▮▮ 4 done   SIZE 262 GB   TOOK 8 h 41 m   CHECKS 5 / 5      │
│ STAGES  Select Done 7m · Tiles Done 5h 2m · Assemble Done 1h 31m ·   │
│         Verify Done 34m                                              │
│ AFTERWARDS                                                           │
│ Archive        dev/naip/naip-summer-20261201.pmtiles · 262 GB        │
│ Tiles          8,712,450                                             │
│ Flown          2 Jun 2018 – 14 Aug 2025                              │
│ Cells dated    9,168                                                 │
│ Off-season     86 cells · 6 with no summer flight, 80 turned  ▾ keys │
│ The report     scripts/aerial/.scratch/naip-20261201/report/  [⧉]    │
│ ⓘ The console's maps don't draw this archive yet. Pointing them at  │
│   it is the next piece of work.                                      │
│ LOG (verify) …                                                       │
```

*Checks failed* is the same with the failing checks' problem counts in red and the report's path; no
*Afterwards* archive line claims anything verify refused.

### §11.5 — The contracts

*As built by X (2026-11-29), after F-12's ruling; the names below are the code's.* Where the
scoping's contract and the code differ, the code is right: the differences are listed in *What the
build found (B05-3)*.

**Core** (`packages/core`, X's, all exported from `@skating/core`):

- `aerialBuild.ts`: `AERIAL_BUILD_STAGES` (four `{ stage, kind, labelPrefix, does }`, in order) and
  `AerialBuildStage` (`'select' | 'tiles' | 'assemble' | 'verify'`) — not `AERIAL_STAGES`, which
  `naipManifest.ts` already exports as `run-aerial.sh`'s six stage names; `AERIAL_STAGE_KINDS`,
  `AerialStageKind`, `aerialKindOf(stage)`, `aerialStageIndex(stage)`;
  `AERIAL_ASSEMBLE_LABEL_PREFIX` (`'assemble '`), `AERIAL_VERIFY_LABEL_PREFIX` (`'verify '`);
  `aerialStageOf({ kind, label })` → a stage or `null` (an assemble-kind label that is neither is
  neither); `aerialPilotOfLabel(label)`; `AERIAL_CAMPAIGN_ID`, `isAerialCampaignId(id)`,
  `isAerialPilotCampaign(id)`, `aerialStamp(campaign)`, `aerialMachinePattern(campaign)` (the RegExp
  the stop command's `jq` test spells); `AERIAL_COUNTS` (every count name a stage writes that the page
  reads, the new ones `thumbnailsScored`, `thumbnailsToScore`, `round`, `machinesUp`, `writeMBps`,
  `countsWorkTilesRead`, `countsWorkTiles`); `AERIAL_REFUSED_NOTE` and `isAerialRefused(notes)`;
  `AERIAL_FLOWN_NOTE_PREFIX`, `aerialFlownNote(first, last)` / `aerialFlownOf(notes)`;
  `AERIAL_OFF_SEASON_NOTE_PREFIX`, `aerialOffSeasonNote(why, keys)` / `aerialOffSeasonOf(notes)`;
  `AERIAL_REPORT_NOTE_PREFIX`, `aerialReportOf(notes)`; `aerialArchiveOf(notes)`;
  `AERIAL_VERIFY_CHECKS` (`{ check, count, label, optional }`, six, `pmtiles show` optional),
  `aerialCheckCountName(check)`, `aerialChecksFailed(counts)`; `aerialHeadline(stage, counts)` →
  `AerialHeadline` (facts per stage, every count `null` where unwritten, a part never over its whole,
  `secondsLeft` only from a positive `writeMBps` while bytes remain); `aerialWriteRate(samples)` (MB/s
  over the newest three beats since a restart, at least two, spanning `AERIAL_RATE_MIN_SPAN_MS`, five
  minutes; R's assemble stage writes `writeMBps` only from it); `AerialRunFacts`,
  `aerialRunLiveness(run, now)`, `aerialBuildState(runs, now)` → `AerialBuildState` (`phase`:
  `nothing | running | between | failed | refused | checksFailed | built`; `stage`, `next`, `current`,
  `shown`, `liveness`, and `stages`: four `AerialStageEntry` `{ stage, run, attempts, runs, earlier,
  state }`, `state` one of `done | running | late | stalled | failed | refused | notStarted |
  earlier`); `aerialStagePace(stage)`; `AERIAL_FLY_APP`, `aerialLogPath(campaign)`,
  `aerialCommands(campaign, stage | null, pilot = null)` → core's `CopyCommand[]` (carry on, the stage
  alone, the log, Fly, stop; a pilot campaign without its name drops the first two).
- `runLiveness.ts`: `RUN_QUIET_MS` gains `aerial_select`, `aerial_tiles`, `aerial_assemble`, each
  **the named constant its stage's beats import** — `AERIAL_SELECT_QUIET_MS` (5 min),
  `AERIAL_TILES_BEAT_MS` (10 min, which `tiles.ts`' `ROUND_BEAT_MS` becomes),
  `AERIAL_ASSEMBLE_QUIET_MS` (10 min), resting on `AERIAL_ASSEMBLER_BEAT_MS` (5 min, `assemble.ts`'
  `HEARTBEAT_MS`) and `AERIAL_VERIFY_BEAT_EVERY` (25, verify's `COPIES_BEAT_EVERY` and the new counts
  beat). `runLiveness.test.ts` pins each entry to its constant.
- `runListings.ts`: `RunListing` gains `'aerial'`; the three aerial kinds list there, with no chip.
- `enrichmentPlan.ts`: the four aerial steps are gone from `ENRICHMENT_STEPS` (they list on their own
  entry); nothing on Enrichment is theirs.

**Server** (`packages/convex`, X's):

- `schema.ts`: `importRuns.listedIn` widens by one literal, `'aerial'`. No index, no new field, no
  backfill needed on dev (it holds no aerial row); `importRunJobs:backfillListed` would re-list one.
- `machineryAerial.ts` (new): `build({ campaignId?, runId?, now? })` → `AerialBuildView | null` and
  `builds({ now? })` → `{ builds: AerialBuildRowView[]; more: boolean }`, both gated
  `machinery.read`, `now` through `callerNow` on Machinery's read clock.

```ts
type AerialStageRun = {
  id: Id<'importRuns'>; stage: AerialBuildStage; label: string;
  status: 'running' | 'succeeded' | 'failed';
  startedAt: number; finishedAt: number | null; progressAt: number | null;
  liveness: RunLiveness; livenessInputs: LivenessInputs | null;
  marked: boolean; refused: boolean; dryRun: boolean; stallWaitUntil: number | null;
  error: string | null; counts: { name: string; value: number }[]; notes: string[];
  failures: { stored: number; total: number; keys: string[] };   // keys ≤ 5
  scope: ScopeView;
};                                                   // satisfies core's AerialRunFacts
type AerialStageView = { stage: AerialBuildStage; run: AerialStageRun | null;
  attempts: AerialStageRun[]; runs: number; earlier: boolean; state: AerialStageState };
type AerialBuildView = {
  campaignId: string; pilot: boolean; pilotName: string | null;
  deployment: string; isProd: boolean; scope: ScopeView;       // the newest row's
  stages: AerialStageView[];                                   // four, in order
  phase: AerialBuildPhase; phaseStage: AerialBuildStage | null; next: AerialBuildStage | null;
  current: AerialBuildStage | null; currentRunId: Id<'importRuns'> | null;
  shownRunId: Id<'importRuns'> | null;
  liveness: RunLiveness; marked: MarkedView | null; waiting: WaitingView | null; // the shown row's
  campaignToo: null; clockSkewMs: number | null; capped: boolean;
};
type AerialBuildRowView = {
  campaignId: string; pilot: boolean; pilotName: string | null; scope: ScopeView;
  deployment: string; isProd: boolean;
  phase: AerialBuildPhase; phaseStage: AerialBuildStage | null; next: AerialBuildStage | null;
  stageReached: AerialBuildStage | null; startedAt: number; lastHeartbeatAt: number | null;
  liveness: RunLiveness;
  current: { id: Id<'importRuns'>; stage: AerialBuildStage; livenessInputs: LivenessInputs | null } | null;
  runs: number; capped: boolean;
};
```

  Reads: `build` — at most one point read (a `runId` to its row's campaign id), one `by_campaign`
  range (`eq` on a defined, validated campaign id — the index is on an optional field, and `eq` is the
  range's lower bound), newest first, `take(CAMPAIGN_RUNS_LIMIT)` (50), filtered to stage rows; at
  most two profiles; one `runEvents` row for the skew. `builds` — one `by_listed_started` range (`eq`
  on `'aerial'`) of `BUILDS_SCAN_LIMIT` (100) rows, newest first, for the newest `BUILDS_LIMIT` (10)
  campaign ids, then one `by_campaign` range of 50 per build: 600 rows and 12 ranges at the bounds.
  No parent row (G-11): the list is served from the stage rows within limits.
- `machineryRuns.ts`: `RunRowView` and `RunView` gain `build?: string | null` (`buildOf(run)`: a stage
  row's campaign id, else `null`); `lanes` gains `aerial: LaneTail` (the newest listed aerial row, as
  `enrichment`). `machineryHealth.summary` gains `aerial?: HealthCorpusView | null` (with
  `corpus: true`), for the rail badge, the Health lane and the callouts. `lib/machineryGate`: an
  aerial row's writes need `machinery.enrichment`, as Enrichment's.

**Web** (X's seams, W's page): `machineryTypes.ts` — `AerialBuildRead`, `AerialBuildArgs`,
`AerialBuildPageView`, `AerialStageView`, `AerialStageRunView`, `AerialBuildsView`,
`AerialBuildRowView`, `AerialLaneTailView`; `aerialSearch.ts` — `AerialSearch` (`{ build?: string;
run?: string }`) and `validateAerialSearch(raw)` (`build` by core's `isAerialCampaignId`, `run` by
Machinery's `runOf`, anything else dropped), for the route `/admin/machinery/aerial`'s
`validateSearch`; `overviewLinks.machineryPath` sends an aerial row's `?run=` to the entry.

**Scripts** (R's): the counts and notes above, written as R's brief says (§11.9). **The run log's
words** (`consoleUrl.ts`): `CONSOLE_PAGE_PATHS.aerial` is `/admin/machinery/aerial` (X, so the
widened listing compiles); R adds `aerialBuildPath(campaign)` → `/admin/machinery/aerial?build=<id>`.

### §11.6 — Builders, territories and order

Three builders: **X** (the seams and the read) lands first, alone; then **R** (the record) and **W**
(the page) in parallel, disjoint. The governor merges, runs the integration (§11.11's proofs), the
review and the PR.

| Builder | Territory (edits nothing else) | Waits on |
| --- | --- | --- |
| **X** (landed) | `packages/core/src/aerialBuild.ts` (+ test), `runLiveness.ts`, `runListings.ts`, `enrichmentPlan.ts` (+ tests), `index.ts`; `packages/convex/convex/machineryAerial.ts` (+ test), `machineryRuns.ts`, `machineryHealth.ts`, `lib/machineryGate.ts`, `schema.ts` (`listedIn`), `runListings.test.ts`, `runEvents.test.ts`, `machineryRuns.test.ts`, `convex/_generated`; `apps/web/src/components/admin/machinery/machineryTypes.ts`, `aerialSearch.ts` (+ test), `admin/overview/overviewLinks.tsx` (`machineryPath`); `packages/guards/src/enrichmentLabels.test.ts`, `aerialStageLabels.test.ts` (new); and, because the listing moved, two lines in R's files: `scripts/run-log/src/consoleUrl.ts` (`CONSOLE_PAGE_PATHS.aerial`, + test) and `run-aerial.sh`'s closing link | nothing |
| **R** | `scripts/aerial/src/tiles.ts`, `stage/tilesStage.ts`, `stage/selectRun.ts`, `selectStage.ts`, `catalog.ts` and `score.ts` (the beat hooks only), `assemble/orchestrate.ts`, `stage/assembleStage.ts`, `verify.ts`, `cli/verify.ts`, `world.ts`, `stageHarness.ts`, `refusals.test.ts`'s recording world (G-15), their tests; `scripts/aerial/run-aerial.sh`, `scripts/aerial/README.md`; `scripts/run-log/src/consoleUrl.ts` (+ test: `aerialBuildPath`); `packages/guards/src/scriptConsoleLinks.test.ts` | X |
| **W** | `apps/web/src/components/admin/machinery/aerial/**` (new: `AerialRoute.tsx`, `BuildsList.tsx`, `AerialBuildView.tsx`, `StagesTable.tsx`, `aerialModel.ts`, `aerialWords.ts`, `aerialFixtures.ts`, stories, tests), `routes/admin.machinery.aerial.tsx` (new), `MachineryLanes.tsx` (+ test, stories: the lane), `words/machineryWords.ts` (the lane's name), `frame/healthFrame.ts`, `frame/lampModel.ts`, `health/healthModel.ts`, `health/NeedsALook.tsx` (+ tests: the aerial verdict), the link sites that send an aerial row's id elsewhere — `admin/ImportsRedirect.tsx`, `corpus/CorpusRunsRoute.tsx`, `enrichment/EnrichmentRoute.tsx` (+ their tests) | X |

Every brief is pasted as §11.7's block, then the builder's own (§11.8–§11.10).

### §11.7 — Every brief begins with this (B05-3)

You are a builder for B05-3 (Machinery watching a summer aerial region build), in the `skating-app`
monorepo. Read `CLAUDE.md`, then `plans/phases/B05-summer-aerial.md` §11 in full (yours), §2.6, §2.8
and §7.6 (the stages' record, the decide-before-write rule, the first hours), and in
`plans/phases/B01-admin-console.md` *B01-8a — The design* (the corpus campaign page, the stall rule,
the writes) and *B01-8d — The design* (Enrichment). D341, D342, D351 and D353 in
`plans/01-decisions.md` are the rules this extends. The patterns, read and never edited outside your
territory: `apps/web/src/components/admin/machinery/corpus/CampaignView.tsx`, `PassesTable.tsx`,
`YourMachine.tsx`, `runs/`, `actions/`; `packages/convex/convex/machineryRuns.ts`; core's
`runLiveness.ts`, `runListings.ts`, `enrichmentPlan.ts`; `scripts/run-log/src/runLogger.ts`.

You work in your own copy of the governor's worktree, on the phase branch, and commit there; your
changes come back by a file merge. Start with `pnpm install --frozen-lockfile`, once.

```
- Never display an env file or a variable's value — not `cat`, `echo`, `env`, `printenv`, nor a
  `grep -v` that keeps values; a transcript is forever, and one such dump rotated five secrets. To
  learn which variables exist: `grep -o '^[A-Z_][A-Z0-9_]*=' <file>`. To load them:
  `set -a; source <file> >/dev/null 2>&1; set +a`.
- Never bare `git stash` / `git stash pop`: the stash stack is shared by every worktree and session.
  Set work aside with a WIP commit. Commit with explicit paths, never `git add -A` or `git add .`.
  Trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `pnpm`, never `npx`. Never another install, never `pnpm add`: a dependency is a seam request.
- D3: no copy, score or classification may say or imply that ice is safe, skateable or "good to
  go", or predict it. This page is about building a summer photograph: Machines, tiles, flight dates.
- On screen: no decision number, section mark, phase token, check label (*H1*) or refusal id; human
  wording (the founder: relaxed, like a person); US spellings; every server refusal a toast (D268);
  the admin UI standing rules (circles for people, capitalized sub-lines, no key twice, the 12 px
  heading gap, new-tab app links, no admin pills, an action bar's explaining line as its tooltips);
  the kit's Machinery parts before anything new.
- D40: tests land with the feature — Vitest for logic, `fast-check` for every rule a verdict or a
  count rests on, `convex-test` for functions (its harness enforces one `.paginate()` and the read
  limits); stories for every state you draw; 100% coverage, relaxed only where a line isn't worth a
  test, and you say which.
- Territory: you own <paths>. Edit nothing else; a change you need outside it is a seam request in
  your report. `scripts/imagery/**` and `packages/convex/convex/imageryLive.ts` are read-only.
- Targeted tests only: `pnpm --filter <package> exec vitest run <files>`, plus
  `pnpm --filter <package> check-types` and `pnpm exec biome check <files you touched>`.
- Run every gate in the foreground and wait for it inside the turn; a turn that ends with work
  running reports nothing.
- No pushes, no deploys, no `convex dev` against dev, no `convex deploy` ever, nothing aerial started,
  no Fly, no R2. A local backend is a throwaway one the governor names.
- Before you report: mutation-check the rules your tests guard (B01 §12.5) and name the mutations;
  say which lines you left untested and why.
- Report as your final message, compactly: what landed (a line per commit); gates and counts;
  mutations; seam requests; what you couldn't verify; branch + HEAD.
```

### §11.8 — X: the seams and the read (lands first, alone)

*Built 2026-11-29, amended to F-12 (b): the builds list, the listing moved, the entry's tail and
verdict and the search seam, as §11.5 says; what the build found is in* What the build found (B05-3).

**Owns:** X's row of §11.6. **Builds:** core's `aerialBuild.ts` whole (§11.5), the three
`RUN_QUIET_MS` entries with their comments, the enrichment steps' split and stats, the server read
`machineryAerial.build` whole and `build` on the run views, codegen
(`pnpm --filter @skating/convex codegen`; CI's `convex dev --once` is the real check), and the web's
type aliases. The read's bound is the CLAUDE.md shape: one range, `eq` on a defined `campaignId`
(the index is on an optional field), `take(50)`.

**Tests:** `fast-check` over random sets of stage rows (kinds, labels, statuses, starts, marks):
`aerialBuildState` gives exactly one state; *built* only when the newest verify succeeded after the
newest assemble, itself after the newest tiles; *running* exactly when a row is open and unmarked;
a stage row older than an earlier stage's newest reads *earlier*; `aerialStageOf` is total and never
calls a `verify …` label assemble. `aerialHeadline`: landed never over total, nothing negative, no
rate or time left from fewer than two beats or across a zoom restart. `aerialCommands`: the stamp
matches `spawn.sh`'s (`naip-` dropped, `pilot-` → `p`), every line runnable from the repo's root, the
stop selector matching an assembler and a work tile of this build and nothing of another's or the
pump's (an example list of names). `runLiveness`: each aerial kind late just past 2*E*, stalled just
past 10*E*, a wait holding a stall. `convex-test`: grouping by id, verify told apart, newest per stage
with `runs`, a running stage late and stalled by the clock, a mark and a late loader close, another
campaign's rows and a non-aerial row with the same id left out, the 51st row not read, a moderator
refused, `null` for an unknown id, `build` set on aerial rows only. **Mutations:** the verify prefix
dropped; *earlier* ignored; a gap halved; the `eq` widened to a range.

**Size:** ~1,400–1,700 lines, about half tests.

### §11.9 — R: the record

**Owns:** R's row of §11.6. **Builds:**

- **Tiles** (`tiles.ts`, `tilesStage.ts`): a beat on every progress read — `beat()` with the label
  *Round N · L of T landed · M Machines up*, whether or not 25 more landed; a read that fails beats
  *Round N · couldn't read the bucket this time*; a tick (and its beat) while `settle` waits for an
  earlier run's Machines (*Waiting for N Machines from an earlier run to finish*); each reconcile
  flushes; `round` counted as each round starts; `machinesUp` from `world.launch.live(campaign)` each
  tick (its `workTiles.length`; a listing that fails sets nothing). `RunRow` gains `beat`.
- **Select** (`selectRun.ts`, `selectStage.ts`, the hooks in `catalog.ts` and `score.ts`): `beat()`
  per catalog page walked and per thumbnail scored, labeled (*Walking the catalog · NY page 31*,
  *Scoring thumbnails · 4,200 of 9,800*), counting `thumbnailsScored` of `thumbnailsToScore` as it
  goes (each round adds to the second); at close, one note per off-season reason listing its keys
  (`off-season noLeafOn: …`).
- **Assemble** (`orchestrate.ts`): `writeMBps`, the bytes written over the Machine's clock across the
  last three zoom beats (at least two) spanning five minutes or more, set only then.
- **Verify** (`verify.ts`, `cli/verify.ts`): a beat every 25 work tiles of the counts check
  (`onCounts`, shaped as `onCopies`, counting `countsWorkTilesRead`); at close a note `flown
  <first day> to <last day>` from the date index's flights, beside `report <path>`.
- **Refusals after the row opened** (select, assemble's relay): the failed close carries
  `AERIAL_REFUSED_NOTE`.
- **`run-aerial.sh`**: prints the build's link under the Summer aerial entry
  (`/admin/machinery/aerial?build=<campaign>`, `consoleUrl`'s `aerialBuildPath`) first thing and in
  its closing line (X already moved the closing line off Enrichment, so the guard holds);
  `scriptConsoleLinks.test.ts` takes a query string on the kind's page.
- **Select's label** carries ` (pilot <name>)` for a pilot as the other three do, so a pilot build's
  page can print its run commands from its first row (core's `aerialPilotOfLabel`; `aerialStageLabels`
  in `packages/guards` holds every stage label to its stage).
- **README**: the build page, the heartbeat lines, what the gaps mean, and that Mark failed stops
  nothing on Fly.

Every write stays the logger's (rule 1: bookkeeping never breaks a stage). **Tests:** fake timers
over `runTileRounds` (a beat each tick with nothing landing, one during `settle`, a failed read still
beating, `round` and `machinesUp` set, a failed listing setting neither); select beats with a walk
and a score stand-in; the refusals harness (G-15: beats allowed, outcome writes still only open and
failed close) and the refused note; the rate from three beats, none from two or across a zoom
restart; verify's counts beat at 25 and 50 of 60 and the flown note from a fixture index;
`run-aerial.sh` printing the link (its stand-in test). **Mutations:** the tiles beat back on the
25-boundary; the settle tick removed; the refused note dropped.

**Size:** ~800–1,000 lines, about half tests.

### §11.10 — W: the page

**Owns:** W's row of §11.6. **Builds** the Summer aerial entry of §11.3 (F-12 (b)): the route
`/admin/machinery/aerial` (`validateSearch: validateAerialSearch`), its lane in Machinery's sidebar
under Pipelines beside Imagery (*Local*; its tail `lanes.aerial` by the same words and pace as
Enrichment's), **the builds list** (`machineryAerial.builds` on the read clock: one row per campaign,
newest first — the id, its scope, its state from the row's `phase` and `liveness` re-judged on the
page's clock through `current.livenessInputs`, started, last heartbeat, stage reached; *more* when the
server says so; the empty state of §11.4), and **the build page** of §11.3 in every state of §11.4,
from props, as one self-contained component (`AerialBuildView`) that a sidebar entry or a later
Imagery mode can mount: head, stats, the Fly line, *Stages*, the tail, *What to watch*, *What to
check*, *Outcome so far*, *Your machine*, *Afterwards*, the action bar through `RunActions` on the
current run; `aerialModel.ts` (the page's reading of core's facts: badge, stat lines, the stage
table's rows, which notes and sections show, the Fly sentence or none), `aerialWords.ts` (every word,
one module, for the copy pass); `?build=` opens a build, `?run=` the build its row belongs to, a
failed read a toast with *Try again* (D268), clocks as Enrichment's (the read clock, the minute, the
ticking second); writes as Enrichment's (`machinery.enrichment`, the server's gate). **The rail**:
`healthFrame` and Health's callouts count `summary.aerial`'s verdict as they count `enrichment`'s, and
the lamp lists a running aerial stage. **Every link to an aerial row** lands on the entry:
`ImportsRedirect`, `CorpusRunsRoute`'s and `EnrichmentRoute`'s moves of a run listed elsewhere
(`overviewLinks.machineryPath` is X's, done).

**Stories, one per state, both themes, 1440 × 900 and phone width:** nothing reported yet; select
running; tiles running (round 1, round 2 with a tail of retries); assemble before its first beat,
then writing with a rate; verify running; tiles late; tiles stalled with a wait held; assemble late
with the laptop asleep; a stage marked failed, then the loader's own close beside it; tiles failed;
assemble refused; verify's checks failed; between stages; built and checked; a build with an earlier
stage re-run (*Ran before the last select*); a partial build (`--states`); the builds list with two builds, with more, and empty; the sidebar with
the lane late and stalled. **Tests:** the model's
every branch (a table over states); the Fly line never drawn without `machinesUp`; no time left
without a rate; *Afterwards* drawn only for a passed verify; the D3 phrase list over every string
and rendered state; the wiring test (a list row opens its build, `?build=` and `?run=` open it, the
bar's writes gated `machinery.enrichment`, a refusal toasts); a stalled stage raising the rail badge;
each link site sending an aerial row to the entry. **Mutations:** the Fly line shown from a stale
count of a closed stage; *Afterwards* on a failed verify; the action bar on an on-time run.

**Size:** ~2,900–3,800 lines, about half tests and stories (the scoping's ~2,300–2,900 and the entry's
~600–900: the route, the list, the lane, the badge and the link sites).

### §11.11 — Proofs owed before the PR opens

- The gates: `pnpm check-types`, lint, the suites uncached, `packages/guards`, CI's time-zone job and
  codegen-verify; `/code-review xhigh --fix` over the PR's range; Greptile once.
- **A scripted build on a throwaway local backend** (made as CI's codegen step makes one; never dev):
  each stage CLI driven for real against stand-ins for Fly and R2 (the README's local end-to-end
  recipe with `--pilot`, which writes rows only to a local deployment, and `tilesScripts`' stand-in
  `spawn.sh`), the web pointed at that backend, the build page read in each state as it happens; one
  stage suspended (Ctrl-Z) to watch it go late at 20 minutes, *Mark failed* and its *Undo*, then
  resumed to watch its own close land beside the mark. Screenshots in both themes beside the
  stories (not committed).
- **The read at its bound**: 50 aerial rows under one id and a 51st, inside the harness's limits.
- **Not provable short of the run**: the stop command against Fly (its selector is unit-tested
  against a name list); the region's assembly start time and verify's counts-check time (the gaps are
  provisional: §11.12 tunes them).

### §11.12 — Size, and after merge

**Size.** Sum of the briefs, after F-12 (b): X ~2,900 as built over 28 files, about 60% tests (the
builds list, the listing's move and the entry's seams on top of the scoping's ~1,400–1,700), R
~800–1,000, W ~2,900–3,800 — **~6,600–7,700 lines outside `plans/`, ~70–80 files, about half tests and
stories**, over CLAUDE.md's ~5,000 for one review boundary (below). Anchored on Machinery's measured PRs
(outside `plans/`): #189 (B01-8a, the mode and the corpus campaign page) 17,369 lines over 118 files,
about 46% tests and stories; #191 (B01-8b-2, the Imagery page) 17,316 over 103; #197 (B01-8d-2,
Enrichment) 10,196 over 175. This page reuses 8a's parts (head, stats, heartbeat, stage bar, actions,
tail, commands) and adds one table, so its web half is sized at about a quarter of 8a's 9,063 web
lines. It may land just over CLAUDE.md's ~5,000; if so, the reason is one review boundary: the
record the stages write and the page that reads it can't be judged apart (a beat's cadence is the
gap's premise).

**After merge, in order** (as integrated, 2026-11-29):

1. **The deploy, asked of the founder and announced** (CLAUDE.md, 2026-11-29): `pnpm convex-dev
   --once` from main at the squash, codegen first, with no campaign running. It carries one schema
   literal (`importRuns.listedIn` gains `'aerial'`), and the run kinds' widen (B05-1) if dev hasn't
   had it.
2. **Read only**: Enrichment lists nothing new; Summer aerial lists no build;
   `/admin/machinery/aerial?build=naip-00000000` reads *Nothing has reported*.
3. **Rebuild the worker image from main before any build**, and pin it by its digest: the
   assembler's bundle changed again here (its beat constant now comes from core, and the laptop's
   follower writes the rate), beside the review fixes the pilot's image predates. Then `git pull` and
   `pnpm install` on the laptop, so `run-aerial.sh`, the stages and the logger are B05-3's.
4. **The full run, only after the founder agrees the deploy freeze and the start** (his rule, now in
   CLAUDE.md; §7.4), announced first; open the link it prints, and read §7.6's H1–H8 in its first
   hours.
5. **Afterwards**: the gaps measured from the run's lines (the longest quiet of each stage, as Ma1;
   H6–H8's steps timed), and `RUN_QUIET_MS` tuned in a one-line change; the doc lines this PR made
   stale corrected (§2.6's heartbeat column, §2.8's "no aerial kind is ever called stalled", §3.4, the
   B05-1 sweep's timers paragraph).

### §11.13 — What a fuller version adds

- **A row for the build itself** (G-11's alternative): the script's flags, its exit status, its
  heartbeat between stages and Stop between stages — through a widened campaign CLI and server parent.
- **The July check's offer and its *Run now*** on the Summer aerial entry (built here, F-12 (b)), with
  B05-2's record (G-17); and, perhaps, the entry becoming a mode of the Imagery page (the founder's
  *"maybe C eventually"*), which the self-contained build page allows.
- **The Fly app whole**: every live Machine on `skating-imagery` (the pump's and the build's) from a
  server listing, on the Imagery page as well as here, and the pump's *2/25 live* saying what else is
  up.
- **Refusals before a row** reaching the page as one-shot rows, with `lock.*` excluded (G-16).
- **A tiles ETA** from a rate the laptop computes within round 1, labeled as such.
- **The build's spend** on the Cost ledger (Ma135: the aerial's Machines at their own sizes).

### §11.14 — Decisions minted

Checked 2026-11-29 against `origin/main` (`1a3736469`), every remote branch and the open PRs (none):
the highest minted was D363. (Renumbered when the PR opened: #208 had landed D364 on main first, so these are D365 and D366.) Minted at the rulings (F-12 by the founder, G-11 to G-18 by the governor):

- **D365 — A summer aerial build is drawn whole from its stage rows, grouped by campaign id, on its
  own Machinery entry, *Summer aerial*** (F-12 (b), G-11, G-16, G-17).
- **D366 — The aerial stages are paced: a measured quiet gap per kind, each the constant its beats
  import; Mark failed marks a row and stops nothing on Fly; Stop stays hidden; the winter pump keeps
  its own count** (G-12–G-15).
- **D370 — An attempt left open that a later success of its stage outlived is abandoned and no
  longer holds the build; a refused build reads refused in the lane and Health** (the founder's two
  rulings of 2026-11-30; minted after D369, #214's, checked against `origin/main` and the open PRs).

---

## What the build found (B05)

**T0, the seams (X, 2026-11-25).**

- **The scouts' inventory rows** carry `id`, `dt`, `gsd`, `y` (a string), `c` (center) and `bbox` —
  **no `naip:state`**; the labeled state is the id's prefix (`vt_m_…`) or the per-state query the
  walk made. S's compact candidate decodes it either way.
- **Item ids can carry a second date**, the processing day: `me_m_4407028_ne_19_030_20231002_20240103`
  was flown 2 October 2023. Verify's *"every flight's date … matches its item id's"* (§2.5) reads the
  **first** date; a parser that takes the last would misdate every reprocessed frame.
- **The six off-season cells** each hold a `…_030_20231002_…` frame (0.3 m) and 0.6 m October frames
  of 2018 and 2021, with summer frames only at 1 m (2011, 2013, 2015) — as §2.1 says.
- **Zooms.** At G-2's 512-px tiles, the doc's pixel zooms and the archive's tile numbers differ by
  one (§2.2 step 3): shards hold tile zooms 11–17, the assembler builds 7–10. Core's
  `naipTileZoom` and `shard.ts`' `SHARD_TILE_ZOOMS` hold that in one place.
- **Codegen.** `pnpm --filter @skating/convex codegen` is the offline stand-in, whose output differs
  from the CLI's by template; after the widen it produced the same module set as the committed
  `_generated`, which was restored unchanged. The widen adds validator members only, so nothing in
  `_generated` moves; CI's `convex dev --once` step is the real check.

## What the build found (B05-1)

**S, selection (2026-11-25).**

- **The rule reproduces the scouts' picks on 9,123 of 9,168 cells.** The other 45 are one frame
  published under two states' labels on the same day (a border cell's two catalogs list identical
  pixels); the rule now breaks that tie by item id, so a pick is never a coin toss. §2.1's table
  shifts by that much between NH, MA and CT.
- **The first full walk** (`naip-20261125`, a dry run): 69,207 items (NY 30,983, ME 16,697, VT
  6,496, NH 6,168, MA 5,208, CT 2,842, RI 813), **9,168 cells, none without a pick**, 28,568 frames in
  picks and stacks, 1,764 work tiles, 140 partial picks, 319 border cells; 9,366 frames scored (every
  pick, then each partial pick's fallbacks round by round), 60 picks over 3% white, one fallback.
  The walk is kept beside its campaign and read back on a re-run, so a select after a refusal
  decides the same build.
- **The envelope's margin is pinned to the catalog's furthest real reach**: Vermont flies `4407361sw`
  on Champlain's New York shore, 0.25′ past its state's envelope; a zero margin dropped it and no
  test noticed (a mutation survived) until one did.
- **The three 2025 0.6 m picks in NH and CT are the rule, not a bug** (§2.1): New Hampshire's 2023
  0.3 m frame at `4407155ne`/`se` was flown on 3 October (leaf-off), and Connecticut has no 2023
  frame at `4107202se` at all.
- **Cell `4506827se`** (T reported the scouts' picks lacked it): they don't. `picks_T2.json` and
  `cloudall.json` both hold it, with the 20 July 2018 0.6 m frame (score 0, full coverage), and S's
  rule picks the same frame with an empty stack — its only other frames are October 2021 (leaf-off)
  and 1 m. Nothing to fix.
- **The cloud review**: two Aroostook frames struck, Long Island and New York City kept (§2.1.2).
- **A test that read core's fixture from `scripts/aerial`** was invisible to Turbo's hash (the
  `turboCache.test.ts` guard caught it); the select stage's tests read a 117-row slice of their own.

**T, tiles, the worker and the entry point (2026-11-25).**

- **No `-cutline`**: a cutline is applied on each source's own grid, and two frames on different
  grids disagreed about a join's edge pixel. Each frame is warped onto exactly its cell's pixels
  (§2.2 step 1).
- **Overviews are 2×2 averages**: cubic read past the window's edge and left a translucent rim
  (alpha 211–238) and a one-pixel spill at every work tile's edge, at every zoom but the deepest.
- **The 15-minute SAS rule**, the **z13 chunks**, and **NAIP's 0,0,0 fill with no nodata declared**
  (§2.2, §9).
- **The warp proof** on three real z14 windows (laptop in the US, network-bound): Champlain's NY 2024 |
  VT 2025 line, 2 of 9 stacked frames shown, 142 MB read, 77 s, 42.7 KB a deepest 512-px tile; the
  72°W UTM seam, 2 of 16, 321 MB, 130 s, 80.0 KB; a partial Maine 2023 pick falling through to 2021,
  3 of 4, 135 MB, 71 s, 75.5 KB. Every assertion held: cells partition each window, no frame paints a
  neighbor, no transparent pixel inside the cells, the pick shows wherever it has pixels, the counted
  frames are exactly the visible ones; the joins register at 0.00 px (72°W, both ways), 0.00 / −0.24
  px (NY | VT) and −0.51 px along the Maine forest join.
- **The image** builds locally from `ghcr.io/osgeo/gdal:ubuntu-small-3.13.2` plus rclone, jq,
  `pmtiles`, Node 26 (which needs `libatomic1`) and the two bundles, and cut the Champlain window to
  the laptop's counts. `pnpm install` inside the build fails the workspace's supply-chain check (a
  401), hence `bundle.sh`. Never pushed.
- **G-6**: `skating-imagery` (§9). **The assembler's region**: `iad`, overridable (§2.4).
- **Changing how a pixel is drawn means bumping `NAIP_TILING_VERSION`**, enforced by a fingerprint of
  the worker's GDAL lines and `TILE_SETTINGS` (`tiles.test.ts`).

**P, the assembler, the date index, verify and cleanup (2026-11-25).**

- **The writer** is checked against the spec and `pmtiles@4.5.0`'s reader: the 127-byte header,
  varint directories, the root inside the reader's first 16 KiB with leaves split as needed,
  clustered order, dedupe through a 128-bit content table, runs for consecutive repeats. The date is
  checked before a byte is written: every pixel's cell is dated from the cut's counts first.
- **Its proofs, re-run at integration (2026-11-26)**: the real region's date index, 168 KB raw and
  **26 KB gzipped** (141 flights, 531 cells dated by two); a region-sized layout of 8.7 M tiles in
  **1.39 GB peak RSS**; a 1.8 GB archive streamed through real `rclone rcat` in fifteen 128 MiB parts,
  byte-equal and `pmtiles verify` clean, at 92 MB/s.
- **The index's hash is over its decoded JSON**, not the gzip body (with S): the encoding is
  transport, and a CDN may re-encode it.
- **The viewer** is MapLibre 6.19.0 (the web's version, from unpkg) with core's own credit range,
  bundled by `esbuild`, which the package declares.

**The integration (2026-11-26).**

- **The merges were clean**: the three territories touched no common file beyond what each owned.
- **Seams closed**: one run-target rule for every stage (the builders' three copies disagreed — the
  tiles and verify stages let a build write its rows to prod or to an unknown deployment); the input
  hash now covers the frames the worker cuts (the rule moved into core as `naipFramesToCut`: a cell
  that became a border cell had its fallbacks cut while its hash stayed the same, so a
  `--from-current` build would have copied its old tiles); the tiling fingerprint reads core's
  version; the units use core's grid, checked cell for cell against the proof's decode; the
  assembler's manifest type is core's; the viewer's core-gated test runs. No `PLACEHOLDER`, `todo`
  or builder-gated skip remains: the skips left are P's three stream proofs (each run by hand, by its
  variable) and two tests that need GDAL, which CI doesn't have.
- **The local end-to-end run**: select and tiles through `run-aerial.sh` (dry runs, the kept walk, no
  network), the real worker on the whole of work tile `11/596/763` (four NY cells, 19% covered)
  against a local stand-in for Planetary Computer serving synthetic COGs, the bundled packer and
  assembler, verify through `run-aerial.sh` against local stand-ins for R2, and the index read back
  with core's parser: 1,139 tiles in 37 s on the laptop, a 1.9 MB archive of 1,143 tiles at zooms
  7–17, its index 147 bytes gzipped, every check passed, the credit *Aerial · NAIP Sep 2024*, an index
  naming another archive refused. The recipe is in `scripts/aerial/README.md`.
- **What that run found, each fixed with a test**: the worker died on any work tile its cells don't
  wholly cover (every coast, border and region-edge tile — `gdal raster tile` refuses a chunk outside
  its mosaic); the overview pass wrote a tile outside its work tile, which the packer refused (the
  overview runs are now bounded to the window; the fingerprint is re-recorded under tiling version 1,
  since no pixel inside changes and nothing had been built); verify handed `pmtiles verify` a URL it
  can't read, so it refused every build wherever the CLI is installed (`pmtiles show` now); and its
  coverage list named all 9,168 cells of a pilot's manifest.
- **The review found**: cleanup skipped its "never the archive the web points at" refusal when the web
  env couldn't be read (it now refuses); `run-aerial.sh` never loaded `scripts/aerial/.env.local`,
  where the runbook puts `AERIAL_IMAGE`, `R2_BUCKET` and `R2_REMOTE` (only `spawn.sh` did, so the tiles
  stage would have refused); and the credentials guard couldn't see any env read under a pipeline's
  `src/` subdirectories — the aerial's stage CLIs read theirs in `src/cli/` (it now scans the whole
  tree, and `05` registers what it found).
- **The manifest is ~6–7 MB, not 1.5–3**: it records every cell and every frame (the pilot's was
  5.4 MB before any counts). For B05-2: the July check fetches and parses it in a Convex action;
  a 7 MB JSON parse is tens of megabytes of heap, near the default runtime's 64 MB, so K measures it
  or runs the action in Node.
- **The cost**: ~$8 a month to keep (~$100 a year, against the ~$70 the founder accepted) and
  ~$30–40 a full build (against ~$20), because the design's 387 GB left out the pyramid above the
  deepest level (§6.1).

**The pilot (2026-11-26).** `naip-pilot-20261126`, `champlain-nhma-me-ny`: built on Fly and R2 end to
end, verified, and looked at. Every key under `naip/build/pilot/champlain-nhma-me-ny/` and
`dev/naip/pilot/champlain-nhma-me-ny/`; its run rows on a throwaway local backend; no Machine left.

- **The list grew by one cell**, `4507038sw` (65 cells, 28 work tiles, 209 cells cut): none of the 200
  cells the proposed list cut had a partial pick with a fallback, which §7.4 must show. It shows: a
  Maine 2023 0.3 m strip over its 2021 0.6 m fallback, dated `2023-09-30, 2021-09-04`.
- **Five defects, each fixed with a test** (commits on the branch):
  - **A pilot uploaded the catalog snapshot outside its prefixes** (`naip/inventory/<day>/`, shared with
    the full build) — found before anything ran; a pilot now archives nothing, and `selectUploads`
    refuses a pilot manifest that asks to.
  - **Every chunk failed on a 4-CPU Machine**: under 8 threads `gdal raster tile` runs a thread pool
    over `GDALGetThreadSafeDataset()`, which can't clone a VRT mosaic of warped VRTs ("Source dataset
    cannot be cloned"); the laptop, with more cores, spawned instead and passed. Reproduced locally by
    forcing the pool. Every tiler run is now `--parallel-method spawn`, byte-identical to a
    single-threaded run (89 real tiles compared); the fingerprint is re-recorded under tiling version 1.
  - **Ubuntu's rclone 1.60.1 can't `rcat` to R2**: every upload's first attempt answered `501
    NotImplemented` (the work tiles' `copyto` retried past it, "Attempt 2/3 succeeded"; `rcat` reads
    stdin once and failed the assembler outright). The image installs rclone 1.74.4 from rclone's own
    `.deb`, checked against its SHA256SUMS — and no build argument may start with `RCLONE_`, which
    rclone reads as a flag (`RCLONE_VERSION` became `--version` and failed the build).
  - **An opaque top tile broke the overviews**: GDAL's WebP writer drops the alpha of a tile with no
    transparent pixel, and the parent VRT asked every child for band 4 ("Illegal band #"). Each child's
    alpha is read from its WebP header; an opaque one gets a constant 255.
  - **Two progress writes raced**: the assembler's concurrent index readers reported 25 and 28 at once,
    two `rcat`s to one key, and rclone 1.74's post-upload check failed the assembly ("corrupted on
    transfer"). The progress hook is serialized.
  - Smaller: a pilot's `aerial_assemble` rows claimed `complete: true` (now only a build's); the
    viewer's date credit sat under MapLibre's attribution (now bottom left), and the viewer keeps its
    view in the URL (`#zoom/lat/lng`), so each join is a link.
- **Measured** (§6.1's last column): 28 work tiles in **9 minutes** wall on `performance-4x` in `ams`
  (256 s a tile, 178–356; tiling 213 s of it, counting 37 s), 318 CPU-seconds a tile, 24 GB read from
  Azure, 4.08 GB of shards (62–202 MB each), scratch under 0.5 GB above the image on an 8.35 GB root;
  the assembler in `iad` on `shared-cpu-4x`, 97 s, writing 4.08 GB at **47.5 MB/s** with **349 MB**
  peak RSS (P's region proof: 1.39 GB); 149,698 tiles, 37 leaf directories, 30 overview tiles.
- **R2, checked from the laptop**: the index served `Content-Encoding: gzip`, `Content-Type:
  application/json`, `Cache-Control: public, max-age=31536000, immutable`, 808 bytes — and decoded for
  a client that doesn't accept gzip; CORS answers `https://skating-app-eight.vercel.app` and
  `http://localhost:3000` (preflight for `range` too) and nobody else; the archive answers ranges with
  206 at its head and mid-file, and exposes `ETag` (`…-31`, the 31 parts of a 128 MiB multipart); the
  whole archive streamed from the public URL hashed to the manifest's SHA-256, byte for byte.
- **The look** (`report/shots/`): the joins register — roads cross Champlain's NY 2024 | VT 2025 edge,
  the NY 2024 | 2019 edge and the Maine edges without a visible offset — and **72°W is invisible**, at
  z16 and z12. What shows is **season and flight, not geometry**: a hard tone step at every join of two
  flights (VT's August 2025 land beside NY's July 2024; NY's 16 September 2024, already browning,
  beside its green 17 September 2019), and over open water a patchwork of tone between quarter-quads
  of one flight. No holes, no black edges, no cloud in the pilot's cells. The photograph stops at a
  straight edge at the last quarter-quads, 45.0625°N, about 7 km into Québec.
- **Maine's September is autumn.** The six October cells look like their "summer" neighbors, because
  those neighbors were flown on 27 September 2023 and are in full color too; what stands out is the
  **ME 2018 cells, flown in July and bright green** among them. And one 2018 cell (`4407012se`) holds
  an orange strip with a ragged edge on its west side: most likely USDA's own seamline within the
  quarter-quad, a part flown on another (autumn) day — which the date index can't see, since an item
  carries one date. Unverified; for the founder's eye with §5.5's revisit.
- **A first view in about a second**: headless Chromium on the laptop, a cold context each time, three
  places at z15 — MapLibre idle at 906, 906 and 1,072 ms after navigation; the first archive range at
  350–415 ms, the last answered by 760–930 ms (13–16 ranges).

**The foliage review (2026-11-27, D319).** Built on the analyst's uncommitted study of 2026-11-26 (the
greenness score and several rules re-run on the real catalog); the founder ruled the same day (§1.2).

- **The score is the analyst's, exactly.** Ported to exact integer tests (`49·G > 51·R` is GRVI over
  0.02), it reproduces his Python scores and turned verdicts on all 35,247 cached thumbnails, frame for
  frame. His no-verdict cut read a rounded vegetation share; the port reads the exact one, and no frame
  on this catalog differs.
- **The proposal matches his figures but for the cloud review's kept frames.** His measured rule changed
  1,076 cells (NY 425); the proposal changes **1,074** (NY 423): New York City's `4007438ne` and
  `4007439nw` keep their 13 September 2024 frames, which the cloud review kept on purpose and the screen
  never proposes. Every other cell picks what his run picked (9,166 of 9,168); 0.3 m → 0.6 m is 264 in
  both. He counted 86 picks still turned; here 88, the same two.
- **Not every kept-turned cell is 27 September 2023.** Of the 80 `allTurned` cells, 76 keep 27 September
  2023 at 0.3 m; `4507035nw`/`sw` keep 30 September 2023 at 0.3 m, and `4407047ne`/`nw` keep Maine's
  19 September 2021 at 0.6 m (no 2023 frame there; no green frame at 0.6 m or better).
- **A struck frame is demoted, not dropped** (the builder's reading of "strike", D319): it shows only
  where nothing green has pixels. In **105 cells** the new green pick is partial and a demoted frame is
  among the frames cut under it — 34 in the Catskills (41.x°N, 74–75°W), 39 along the Vermont–New
  Hampshire line (44.x°N, 71–72°W), the rest scattered; dropped, that part of each cell could be
  empty. The
  date index dates such a strip by its own frame. Partial picks stay at 140, as before.
- **The six-cell list is gone, and with it the refusal of a seventh** (ruling 3: a rule, not a hand
  list). The off-season step now names its cells, with why, in every run's log and the manifest.
- **The proposal's shape:** 16 whole flight days and 508 frame entries. Most frame entries are days where
  turned frames are a minority of the day: New Hampshire's 20 September 2025 0.6 m flight (186, all
  fallbacks under 2023's 0.3 m frames), New York's 19 September 2021 (90) and 13 September 2024 (59),
  and so on, 23 days in all. Fifteen proposed days change no pick at all.
- **Borderline (0.6–0.7):** 203 picks over 24 days stay; New York's 14 September 2024 holds the most (34),
  visibly yellowing in the analyst's sheet.
- **One new pick crosses the cloud threshold**, unreviewed: `4606701se` falls from ME 2021 to ME
  2018-07-21 at 4.7% white — Loring's runways and bare fields, a false positive by the builder's
  pre-screen. The applied run's cloud sheet holds it.
- **Rule 2, manifest 2.** `NAIP_RULE_VERSION` and `NAIP_MANIFEST_VERSION` are 2; the pilot's archive and
  manifest (rule 1) stay as built, and no `--from-current` build is ever based on a pilot.

**The foliage rule (2026-11-28, D354).** The founder's rulings on the analyst's recalibration (her
`.scratch/foliage-recal/NOTES.md`, uncommitted), built as a follow-up to #188.

- **The score reproduces the analyst's exactly.** Production's `foliagePixels`, through `scoreFrames` and `gdalDecode` over every cached thumbnail of the campaign's 18,939 targets, gives her `{valid, veg, turned}` on all 18,939, frame for frame — none differs, none unscored — so every share and verdict is hers. CI holds it with
  `src/foliageFixture.json`: 300 real thumbnails (40 per score band, 20 without a verdict, chosen by
  SHA-1 of the item id), 96 decoded pixels each — 64 evenly spaced and the 32 vegetation pixels
  nearest a turned-test boundary — with her counts on exactly those pixels from her own numpy
  expression, and her full-frame counts and share (Python's float repr, matched to the bit). The
  thumbnails can't be committed (~27 KB each); the fixture is 186 KB. Beside it, an exhaustive test
  over all 16.7 million pixels against her expression, and a property that no frame scores lower
  than under the first measure.
- **The rule's evaluation order differs from her sketch in one cell.** Her cost-aware option
  ("floor 0.4") weighed each cell's unstruck pick once and, if it was struck, struck every turned
  frame of the cell. The rule as built walks: struck, the cell's next pick is weighed against the
  same replacement. On this catalog that differs in **`4606929sw`** alone: ME 28 September 2023
  (0.36, under the floor) is struck; the next pick, ME 21 September 2021 at 0.6 m (0.54), would fall
  to 14 September 2018, three years older, so it is kept — she struck it too and landed on 2018. So
  **436 frames struck, not 437; 207 picks still turned, not 206**; 211 cells change and 52 go from
  0.3 m to 0.6 m in both, and the 18 under 0.4 are the same.
- **The 18 picks under 0.4 left** are 13 cells with no green frame at 0.6 m or better (western Maine,
  27 September 2023), three of the October cells and New York City's two glare frames the cloud
  review kept — not "the cells with no green replacement plus the six October cells" as first
  summarized: of the six October frames, two score 0.4–0.6 and one now reads borderline.
- **The 43 western Maine cells.** Their frames now read summer, so no strike reaches them and the
  off-season step would stop naming them — silently, with the same frame picked. They stay named:
  `FOLIAGE_RULED_OFF_SEASON` carries the ruling's 80 by name into the review file and the sheet
  (`ruled`), so the known off-season cells are 86, as before; the manifest's `offSeasonCells` is 43.
- **Frames that are a pick nowhere are struck** (188), as the first proposal struck them: struck,
  a turned frame sits below its cell's green frames in the fill stack, so it shows only where nothing
  green has pixels. In a cell whose pick is kept, the frames below it are left unstruck, so the pick
  is exactly the frame the rule kept (striking them could, in principle, move step 4's two-year
  window).
- **The identity.** `naipFoliageStrikesHash` covers every entry's id, reviewer and day, and is one of
  `naipBuildInputsHash`'s sections, so a build under the first proposal (`proposed`, 2026-11-27) can
  never be mistaken for one under this list; the rule's version (`NAIP_RULE_VERSION`, 2) is
  unchanged, because the selection rule itself is — it still reads only the list. The measure's
  version is the score cache's file name (`foliage-scores-v2.json`); the first cache is left unread.
- **The select stage's dry run with the list:** all 9,168 cells covered, no hole and no violation (`checkSelection`); 43 off-season (37 all turned, 6 never leaf-on), 149 partial picks, 28,566 frames, 1,764 work tiles. Cells changed against no strikes: ME 100, NY 75, VT 36, NH, MA, CT and RI none; 0.3 m → 0.6 m: ME 52, elsewhere none; the flight mix per state is §2.1.4's table. 58 picks are over the cloud sheet's 3% — none of them a pick the strikes made, so no new pick awaits a cloud look.
- **Mutation checks** (each run against `foliage.test.ts` and `foliageReview.test.ts`, all killed):
  the hue test `<` → `<=`, the chroma `>=` → `>`, `r > g` → `r >= g`, the share as `1 − turned/veg`
  (one bit off at a threshold), the floor `<` → `<=` (killed once a test put a pick at exactly 0.4),
  the cheap replacement's *and* → *or*, a kept cell striking every turned frame, stopping the walk
  after one strike, the two-year line `<=` → `<`, "coarser" by any gsd, and cloud-kept frames made
  strikable.

**The independent review of the foliage follow-up (2026-11-28)**, before its PR, code first and the
real catalog second. Each fix landed with a test:

- **The committed list built on any walk.** The select stage applied `NAIP_FOLIAGE_STRIKES` by item
  id to whatever catalog its campaign walked, and the full run is a new dated campaign, which walks
  afresh: a frame Planetary Computer added or reprocessed after 2026-11-26 would have been neither
  weighed nor struck, and nothing said so — a missing id strikes nothing, a new turned frame is simply
  a pick. The rule's answer depends on the walk (each pick is weighed against what its cell offers),
  so the list is now confirmed for the walk it was made from: `NAIP_FOLIAGE_STRIKES_WALK` (campaign,
  walk day, item count; the review file records the same, held equal by a test), and the select stage
  refuses another walk outside a dry run (`select.foliageWalk`), saying the two ways on (§2.1.4). The
  full run copies `naip-20261127`'s walk in (the README's step 3, the roadmap's step 4). The code
  review that followed widened it to the cloud review's exclusions (a frame struck for cloud after
  reading the applied cloud sheet — the roadmap's step 1 — could be the replacement a cheap-strike
  counted on), and made the review's "the committed list matches" compare the walk too. Greptile's
  first read added the walk's frames (`naipCatalogHash` of every item's id, day and gsd): a same-day
  walk with as many items but one frame reprocessed under a new id passed the day-and-count check.
- **A `--threshold` run was stamped as the founder's.** At any threshold the rule's entries were
  `reviewedBy: 'founder'` and the file's status REVIEWED, so a 0.5 run copied into core would have
  passed `select.unconfirmedStrikes`. He approved the rule at 0.6; at another threshold every entry,
  the file and the sheet now say proposed.
- **The sheet's ages read in another measure than the rule's.** "Older by" was days over 365.25 to
  one decimal, so `4507160sw` (VT 20 September 2025 → 22 September 2023, 729 days, struck as less
  than two years) read "2.0 yr", like the kept picks beside it. It now reads calendar years, then
  days, through the rule's own `isYearsBefore` (`1 yr 364 d`; `2 yr 7 d`), and the rule's words say
  "calendar years by flight date". On this catalog the two definitions decide no frame differently:
  no replacement is within a day of two years, none exactly two years older, no score exactly 0.4.
- **Not in "211 cells change": 16 strips.** A struck frame that is a pick nowhere sits below its
  cell's green frames, so where the pick is partial its strip can change: in 16 Maine cells with the
  same pick (`4506836se`, `4606934se`, …, by the applied run's cloud scores) the strip shows a 2018
  frame instead of a turned ME 21 or 29 September 2021 one. No pick moves (all 9,168 compared with and
  without those strikes). The other way round, a kept cell strikes only the frames walked past: 16
  kept cells leave an unweighed turned frame unstruck, and in one, `4606934sw`, it fills the strip
  (ME 21 September 2021) where its neighbor `4606934se`'s shows 2018. Both as D354 ruling 3 says;
  recorded, not changed.
- **Smaller, from the same code review:** the kept groups' labels no longer name 0.3 m → 0.6 m (a
  coarser replacement can be 0.5 m, or newer), the ruled cells' label no longer asserts the frame
  reads summer (true here, unchecked on a later walk), the hue constant's comment states the linear
  sextant (50° = 60° · 5/6, not a tangent), three stale comments, and one redundant full-catalog
  selection in the review. Not changed: a struck count that would include a person's whole-day
  ruling (none exists, and the screen never makes one), and a score of 0.5995–0.6 rounding to 0.6 in
  the file (two frames, both October–November, neither a pick the rule weighs).
- **Checked and sound.** The measure: production's `foliagePixels` through `scoreFrames` and
  `gdalDecode` gives the cached second-measure counts on 400 random frames, and that cache equals the
  analyst's on all 18,939, none scoring lower than under the first measure; the exhaustive test's
  reference is spelled differently from production (red the brightest, chroma as max − min); the
  fixture test runs production on her real pixels. Every comparison with 0.6 or 0.4 reads a green
  share (`greenShare`), never a turned one. The catalog's candidate resolutions are 0.3, 0.5 and
  0.6 m, compared in meters. The rule, re-derived by hand from each cell's candidates: struck —
  `4606929sw`'s 2023 pick (0.36), `4507160sw` (cheap, 729 days), `4407401ne` and `4407402nw` (cheap,
  one year), `4506805ne`, `4107401se`, `4307205ne`, `4507029nw` (under 0.4; the last to 0.6 m),
  `4407001ne` (no green, stays the pick), `4207159ne`, `4307414sw` and both of `4407112sw`'s (a pick
  nowhere); kept — `4606929sw`'s 2021 frame (0.54, 2018 three years back), `4407137se` and
  `4407119ne` (coarser, the replacement newer), `4107409sw`, `4207413sw`, `4506813ne`, `4307205nw`
  (older), `4507038nw`, `4407119nw`, `4606905se` (coarser and older). The 80 ruled cells are exactly
  the first proposal's `allTurned` cells, each with the same frame now, and the list only labels. The
  review file regenerates byte for byte from the kept walk; the select stage's own dry run with the
  committed list covers all 9,168 cells, no hole. The first measure's cache is never read (its name),
  the cloud cache is untouched, and the list's hash is a section of the build's identity. D354
  collides with no open PR's decisions (#194 holds D353). `spawn.sh` moved the assembler only.


**The independent review (2026-11-27)**, before the PR, of the whole branch and the foliage commits
in particular. Each fix landed with a test (commits on the branch):

- **`spawn.sh` spawned past the Machine cap.** Its wait for room gave up after twenty minutes and
  spawned the batch anyway (fan-out.sh's shape), so a `fly machine list` that kept failing — read as
  the cap — or an app the winter pump kept full got work-tile Machines on top of `MAX_PARALLEL`. A
  round now fails and spawns nothing more; the assembler's Machine waits under the same cap.
- **Cleanup read only `apps/web/.env`**, while the checkouts keep their URLs in `.env.local`: it
  refused every run, and with an `.env` lacking the variable it would have read "nothing is live" and
  deleted the archive `.env.local` points at. It reads every env file Vite does, by archive name.
- **`--from-current` built on any manifest it was handed.** A version-1 one (the pilot's) went
  through with its off-season cells misread, a narrowed build kept rule-1 picks under a rule-2
  stamp, and a production build could base itself on a pilot. It now refuses another format, a
  narrowed build on another rule, and the other kind of build.
- **A re-cut left the old done record over the new pack** until its own landed: a death between
  pack and index, then a manifest returning to the old hash, would have the assembler range-copy the
  wrong bytes. The worker drops the done record first.
- Smaller: verify left its row running when it threw; an assembly that stopped before its manifest
  refused every re-run as "already exists" (it now says what to delete; deleting by hand stays the
  answer, a ruling, §2.5); `--keep` kept the rclone config holding the R2 secrets; the foliage sheet
  told the founder a struck frame never shows; and D314 and §5.1 promised the aerial "can never show
  ice", which the off-season step can break (D312, D147's record, `04` and the older imagery docs
  said the same and now read "never evidence about ice").
- **The reviewer's open calls, ruled by the governor (2026-11-27):** the wording above; a struck
  flight day also strikes frames the catalog adds to that day later, accepted and said on the sheet
  (§2.1.4); and an archive orphaned by an assembly that died before its manifest is deleted by hand
  (§2.5).
- A property test now holds the proposal's flight-day entries to the selection's reading of them.

**The PR's review (2026-11-27)**, three comments on #188, each checked against the code and the data
before anything changed; each fix landed with a test (commits on the branch):

- **Verify read an item id's date with its own pattern**, which wanted a three-digit resolution
  token. The walked catalog's tokens: `060` 29,424, `1` 27,191, `030` 5,856, `.5` 3,876, `h` 1,587,
  `.6` 1,273 — and the `.5`, `.6` and `h` ids are 0.5–0.6 m frames of 2015–2016, so candidates: 5,156
  of the manifest's 28,566 frames, all in fallback stacks, 555 of them in the 319 cells whose
  fallbacks are cut. The pilot cut 42 and none showed; in the full build any that did would have
  refused the whole assembly after the tiles were paid for. Verify now reads core's
  `parseNaipItemId`, the one reader of an id (walk, select, verify), and **the select stage holds the
  manifest to verify's date rule before writing it** (`checkManifestFrames`), so a date problem never
  reaches a Machine.
- **Cleanup's week counted from the replacement's upload**, not its publication, which nothing
  records: `--live-since` now states it, and cleanup refuses without it, with one in the future or
  before the upload, and while no web env file points at the replacement (§2.5).
- **A strip narrower than a z16 pixel could stay transparent** (§2.2 step 4): fixed under tiling 2.
  Re-running the warp proof on its three windows of real frames: no check fired, the same frames show
  from the same reads (142.0, 320.7 and 135.2 MB), every assertion held.
- **Checked and left:** the catalog reader against every downstream reading of an id (the walk
  checks `datetime` against the id's first date; a kept walk's rows match their ids on all 69,207;
  the date index and the foliage strikes read the manifest's frames, never an id; the worker resolves
  a COG through STAC by id; `aerialImagery.ts`' scene-name resolution belongs to the USGS path B05-2
  deletes); and every other z18 fact taken from a coarser sample — `partial`, from the 200-px
  thumbnail, decides whether a cell's fallbacks are cut at all (the pilot's 286 pick-only cell and
  work tile pairs had the pick at every counted pixel; a sub-pixel strip in such a cell would have no
  fallback to fill it in any design short of cutting every stack), verify's coverage reads the same
  counts (a report, and now counts the strips), and a cell with z18 pixels but no z16 pixel in a
  window, which the real grid never has (0 of 18,225 pairs) and the unit now refuses rather than
  dropping silently.
- **Work tiles spawn on `performance-4x`** by default (the governor's ruling, §6.1).
- **The strip check's reads went uncounted** (a fourth comment): the worker's source bytes are the
  network statistics each `gdal_read` captures, and the counts helper ran outside it, so a check's
  remote reads (its in-memory warp of a 100 m box of a served, tiled 0.3 m GeoTIFF of noise: 803,080
  bytes, measured on GDAL 3.13.2 over a local range server) never reached the total. The same rule caught two older opens:
  a warp to VRT and the mosaic's open of each warped layer read the source's header, 16,384 bytes
  each. All three now run under `gdal_read`, so "bytes read from the source" has one counter; the
  helper's Python GDAL prints its statistics on stdout at exit like the CLI does (a real-GDAL test
  over HTTP holds that; a stand-in test on CI holds the sum). No check fired in the warp proof's
  three windows, so their totals above were short only by those header reads. Nothing drawn changed;
  tiling stays 2.
- **An empty stats file stopped the worker before its upload** (a fifth comment, on the fix above):
  real. The collector ended its loop on `[[ -s "$f" ]] && awk …`, so when the glob's last file was
  empty the loop returned 1, and `pipefail` with `set -e` stopped the worker after the pack, before
  the upload, silently and on every retry. A counts helper that runs no strip check prints nothing
  — the common case — and with 10–89 stats files the glob ends at `9.txt`, which is a counts file
  for three single-frame cells or a four-frame one. Reproduced on real frames (three single-frame
  cells at Champlain's 44.9375°N corner, work tile 11/606/737: the old worker packed 64 tiles and
  exited 1 with nothing uploaded; the fixed one landed them, 51.2 MB read). The stand-in tests had
  missed it twice over: their `gdal_translate` printed no statistics, where the real one reads the
  source, and their two cells put a deepest-zoom warp, never empty, at `9.txt`. The test is an `if`
  now, so the loop's status is 0 whatever comes last; the stand-ins print what GDAL prints, and new
  tests run three single-frame cells and a sweep of cell counts and depths (to 138 files, where
  `99.txt` sorts last).
- **The same audit, the whole worker and every script the pipeline ships**, for a failure `set -e`
  can't see. Two more were real and are fixed, each with a test: the mosaic's layers were read
  through a process substitution, so a `layers` that refused the counts read as no frame showing and
  an empty shard would land (the packer doesn't read the windows); and most reads of the unit sit in
  word lists, process substitutions and functions run under `||`, where a field jq can't read comes
  back as nothing — no `settings.bands` would warp every band with the red as alpha, no chunk
  `cells` would skip the chunk — so the unit's shape is now checked once, before any read. Checked
  and fine: every other `[[ … ]] && …` and `(( … )) && …` (none is a loop's, function's or stage's
  last statement where its status counts), the counters (`x=$((x + 1))`, never `((x++))`), the
  SAS, resolve and upload steps (every failure reaches a `|| return 1` or `|| die`), rclone's
  "not found" on the old done record, the redactor's drain; `spawn.sh` (a spawn failure is logged,
  not fatal, by design; `seq 1 0` and an unset `live` bite only at zero tries), `run-aerial.sh` (a
  stage's own status, tested), `assemble-aerial.sh`, `bundle.sh` and the warp proof's driver.
  `shellcheck` is not installed here and wasn't run. Nothing drawn changed; tiling stays 2.

**The PR's fifth review, and the sweep for what a pilot can't show (2026-11-27).** Greptile (4/5):
a healthy assembly times out. Real. Each fix landed with a test that failed first (commits on the
branch); nothing drawn changed, tiling stays 2.

- **The laptop called a long zoom dead.** The assembler reported progress once per zoom (when the
  zoom's first run finished), and the laptop failed the row after 60 minutes without a new event.
  At the pilot's per-zoom tile sizes (z11 49.7 … z16 36.4, z17 21.0 KB), each level a quarter of
  the one below, tile zoom 17 is **59%** of the bytes — **~154 GB of a ~260 GB region** (130–178 GB
  over 220–300), **~54 minutes** at the pilot's 47.5 MB/s (46–62), with z16 another 25.7%, ~23
  minutes. The quiet window was all of z17 plus the index and manifest: inside the hour by ~10% at
  the central figure, past it from ~289 GB or below ~43 MB/s (the pilot's whole z17 was ~50 s).
  Now the assembler beats at least every five minutes within a zoom (`HEARTBEAT_MS`, riding the runs,
  which are one work tile's zoom each, seconds apiece); the laptop's quiet limit is 30 minutes
  (`FOLLOW_QUIET_MS`); and the Machine stops itself after 20 minutes with no progress
  (`MACHINE_STALL_MS`, writing its error object), so a stuck read or upload frees its Machine and
  the laptop learns why. A test assembles six work tiles whose deepest zoom takes two hours of the
  Machine's clock and follows it from a simulated laptop with the defaults: it failed with "no
  progress … for 60 minutes" before the fix.
- **Losing the event stream never fails a live assembly.** The follower counts quiet only while it
  is awake and can read the bucket: a read that can't reach R2 (rclone's exit other than 3 or 4,
  "not found") or a gap between polls past two minutes (the laptop asleep) adds nothing, and
  whether the Machine is up is `spawn.sh`'s answer from Fly's list, which reads a failed list as "up".
  Only a Machine Fly lists as up whose readable progress hasn't moved for 30 minutes is called stuck,
  and the message says to stop it. Once the Machine has gone, the record is read through a blip (ten
  tries) before anything is called failed. **A re-run attaches**: `spawn.sh assemble` follows an
  assembler already running rather than start a second (two would stream the same archive past each
  other's "never overwrite" check), and starts nothing when the list can't be read; the laptop takes
  a finished assembly from its record (a run that lost its stream at the end is closed by the next
  as succeeded, never assembled twice); an earlier attempt's error object is never read as this
  run's. `spawn.sh`'s wait is 12 h and exits 3 when it gives up on a live Machine, which the laptop
  no longer reads as "stopped without a record". The Machine's progress writes are bookkeeping: a
  failed one (a transient R2 error on a tiny `rcat`) used to fail the assembly, and the stream waited
  on each; now neither (~100 writes at region scale, ~16 in the pilot).

**The sweep: every assumption sized by a 65-cell pilot, against the region** (9,168 cells, 1,764 work
tiles, ~8.7 M tiles, ~260 GB, 7–9 h on 25 Machines from a laptop). Fixed, each with a failing test
first:

- **A hung worker was never killed.** No deadline on a work tile, and GDAL bounds no stalled read
  (no `GDAL_HTTP_TIMEOUT` or low-speed limit): a Machine whose worker never exits holds a slot and
  bills `performance-4x` until someone looks. The pilot's 28 tiles took 178–356 s; the region's
  1,764 are 63× the chances. Every worker now runs under coreutils' `timeout --kill-after=60 3600`
  (`AERIAL_TILE_DEADLINE`; ~10× the mean, ~5× a border tile's estimated ~12 minutes), which signals
  the worker's whole process group — a test holds the real tool to it, children included — and the
  next round re-cuts it. The drain now waits 90 minutes, past the deadline.
- **A re-run doubled live work tiles.** A round whose capacity wait failed, a drain that gave up, a
  `fly machine run` that timed out after creating its Machine, or a laptop that lost the stage, and
  the next round spawned every outstanding work tile again beside its live Machine. `spawn.sh` now
  waits for a work tile whose Machine is up, and spawns nothing when the list can't be read ("can't
  tell" is never "none").
- **The tiles row was silent for a whole round.** §2.6 promised a beat every 25 work tiles; the
  reconcile ran only after a round drained — 9 minutes in the pilot, ~5 h for the region. A round
  now reads the done records every ten minutes (`ROUND_BEAT_MS`; ~1,764 GETs a read, ~$0.02 over the
  run), a failed read skipping a beat, never the round.
- **No read was retried.** The assembly's `httpStore` (and verify's) failed on the first network
  error or 5xx: ~270 requests in the pilot's assembly, ~17,600 in the region's (1,764 done records
  and indexes, their top tiles, ~12,300 runs). Now three retries at 1, 4 and 16 s for a network
  error, a 5xx or a 429, never a 404, another 4xx or a short read, and a stream only before its first
  byte.

Checked and fine, with the numbers:

- **Timeouts and retries.** `SPAWN_TIMEOUT` 120 s per `fly machine run` (per call, scale-free);
  the capacity wait, 240 polls (20 min) per batch of six against work tiles of 3–6 minutes; the
  follower's 30-s poll; the worker's SAS margin (180 s) against its longest single run — a z13 chunk,
  ~13 s in the pilot (213 s of tiling over 16 chunks), ~40 s on a border tile reading 2.5 GB — and the
  counts helper's 37 s; GDAL's 5 retries, curl's 3 (429 among them) for SAS and STAC, the chunk's one
  retry with a fresh token, rclone's 3 for uploads: per work tile, and a failed tile is re-cut by the
  next round. Planetary Computer's and Fly's rates sustained for hours are H1 and H2 (§7.6).
- **Listings.** The done records are one `rclone copy --include '*.done.json'` a reconcile: rclone
  pages S3's list at 1,000 and follows the continuation (~5,300 objects under `shards/`, six pages),
  and a failed list exits non-zero — the stage fails, never reads part of a listing as all of it.
  Cleanup's `lsjson --recursive` and `delete` of a prefix are rclone's, paged the same way. `fly
  machine list --json` holds 25 live Machines at most, the winter pump's included.
- **Arrays and arguments.** The run row forwards at most 200 failures (`MAX_FORWARDED_FAILURES`) and
  ~35 counts; a tiles failure's message names every failed work tile, ≤ 1,764 × 13 B ≈ 23 KB in the
  `convex run` argv (macOS's `ARG_MAX` 1 MiB, Linux's 128 KiB an argument). Units go to Machines by
  file: the largest of the region's 1,764 is 12.7 KB (median 9.5 KB, ≤ 16 cells and 68 cell frames;
  measured on the kept region manifest `naip-20261127`); work-tile lists by file; jq reads one unit
  or one machine list.
- **Memory.** The assembler: the scale proof re-run here under a 2 GB heap cap (V8's limit on a 4 GB
  VM): 8.41 M tiles, **1,372 MB peak RSS**, layout 2 s, plan 2 s; beside it `rclone rcat`'s two
  128 MiB parts in flight, `rclone serve http`, the writer's ≤ 128 MiB prefetch, the 5.8 MB manifest
  parsed and ~600 overview tiles (~30 MB): ~2.1 GB of 4 GB. The date index (26 KB gzipped) is built
  before the layout; verify's sample is on the laptop. Verify holds every tile's source in a map:
  ≤ 176 B a tile measured, ~1.5 GB for 8.7 M, under this laptop's 4,192 MB default heap limit (Node sizes it from the machine's memory: on a
  smaller laptop, run verify with `NODE_OPTIONS=--max-old-space-size=4096`).
- **Run-row writes.** Every logger call is swallowed (`@skating/run-log`'s rule 1): a refused write
  never fails a stage. The assembly beats at most once per 30-s poll, ~100–180 flushes over ~1.5 h;
  the tiles row ~30 over 5 h; the aerial kinds have no `RUN_QUIET_MS` entry, so Machinery never calls
  one stalled.
- **The upload.** `--s3-chunk-size 128M`, which rclone's streamed upload uses: 10,000 parts × 128 MiB
  ≈ 1.22 TiB against ~260 GB (~1,940 parts); a part is never near 5 GiB, the object nowhere near
  R2's ~5 TiB. An interrupted one is H5 (§7.6).
- **Disk.** A worker's scratch stayed under 0.5 GB of its 8.35 GB root with shards to 202 MB, and a
  work tile is at most 5,461 tiles, so the region's land tiles are the pilot's size class; the
  assembler spools nothing (the overviews are in memory, each parent's GDAL run in a scratch
  directory it removes).
- **The laptop asleep.** Select is local; the tiles stage's loops count polls, not time, so a sleep
  pauses them while the Machines carry on, and a re-run resumes by done record and now waits for
  live work tiles; verify reads through blips (above) and is read-only, so a re-run is safe; the
  assembly is above.
- **Clocks and order.** Landed is a done record's input hash, never a time; the newest archive is
  the key's date, one campaign a day; cleanup's week counts from `--live-since` (or a pilot's upload
  time); the follower compares the progress object's `at` for identity, never against its own clock.

**The PR's sixth review, and the sweep of every "already done" shortcut (2026-11-27).** Greptile
(4/5) on the fifth review's re-run rule: changed picks never reach the archive. Real. Each fix landed
with a test that failed first (commits on the branch); nothing drawn changed, tiling stays 2.

- **A re-run of `assemble` took any assembly record as "already assembled"** (the fifth review's
  "a re-run attaches"), without reading the build's manifest. Re-run select and tiles under the same
  campaign after the founder strikes a frame, and the tiles stage replaced the bucket's manifest and
  re-cut the changed work tiles, while `assemble` reported success on the old record and the archive
  kept the earlier selection; verify then said the re-cut work tiles "had not landed" — or passed,
  when the change moved no pick (a strike on a frame that never shows). A test assembles a campaign,
  changes one cell's pick, re-cuts its work tile and re-runs: before the fix the laptop answered
  "already assembled". **One identity** now says what an archive was built from — core's
  `naipBuildInputsHash` (§2.1.3) — and every stage holds a campaign to it (§2.4): the record carries
  it; the laptop compares it before it spawns and again on the record that lands; the assembler
  refuses a published campaign before it reads a shard (the same inputs as done, others as a new
  campaign's: what differs, and `--from-current` from the published one); verify holds the record,
  the published manifest and the build's to one value (§2.5); and **the door upstream is closed** —
  the select stage (not a dry run) and the tiles stage read the campaign's published manifest
  first, so other inputs never replace the manifest a published archive was built from (the tiles
  stage, with the same inputs, has nothing to cut and uploads nothing). Measured on the kept region
  manifest (`naip-20261127`, 5.8 MB, 9,168 cells, 1,764 work tiles): the hash takes 94 ms, a diff
  37 ms. The pilot's record (version 1) names no inputs and is never taken as a build's.
- **The work unit's geometry drew pixels nothing pinned** (the sweep): which pixels each frame is cut
  to (`pixelExtent`, core's outlines), the counts' window and ring, the chunks and the overview pass
  are computed in `tiles.ts`, and neither the input hash nor the worker's fingerprint saw them. The
  tests hold their properties, so a rounding rule changed from "centers inside" to "left edges
  inside" — other pixels, the same partition — passed all 537 tests, and a `--from-current` build
  would have copied the old tiles beside the new: a half-pixel seam at every join of a copied and a
  re-cut work tile. Real work tiles' units are now fingerprinted per tiling version beside the
  drawing (recorded under 2; the same mutation fails it).
- **Re-reading the fifth review's three commits**, two more were real: a progress write that hung
  (an upload R2 accepted, then stalled) held every later one behind it, so the laptop read an
  unmoving progress object while the archive streamed on and, after 30 minutes, told the operator
  to stop a healthy Machine — each write is now abandoned after two minutes (`PROGRESS_WRITE_MS`),
  the watchdog still fed by the events, never their writes, and the Machine exits once its record is
  written; and `readObject` read any "not found" in rclone's output as an absent object, so a laptop
  whose rclone has no config (`Config file "…" not found - using defaults`, then a failure to reach
  the bucket) read the record, the build manifest and a published manifest as absent — only exit 3
  or 4, or "object/file/directory not found", is absent now. Smaller: the earlier attempt's error
  object is read before the row opens and a failed read starts nothing (it was swallowed, so a blip
  could read an old message as this run's), and a Machine's refusal stays "refused" on the laptop.

Checked and sound, each "already done, skip" shortcut by what identifies its inputs and who compares
it:

- **The tiles stage's done records.** Landed is campaign, work tile and input hash, compared by the
  reconcile, the assembler and verify (`shardLanded`); the hash covers the rule's version, the tiling
  version, zooms and tile size, the work tile and each cell's pick, stack, `partial` and the frames
  cut (`naipFramesToCut`, which reads the states); `TILE_SETTINGS`, the worker's GDAL lines, the
  counts helper and now the unit's geometry are fingerprinted per tiling version. A cloud score
  changes no pixel and is outside the hash; a frame's COG is read by item id through STAC.
- **The kept catalog walk** is the campaign's by design (§2.1: a campaign reads one snapshot, its
  per-state counts checked against `walk.json`); its day is in the manifest and so in the identity.
  A change after publication is a new campaign, which walks afresh — or reads a walk copied in by
  hand (the README's recipe).
- **The score caches** (`scores.json`, `foliage-scores.json`) are by item id; a thumbnail is
  immutable by id, and neither measure has changed since it was written (`git log` on both). The
  measure itself is not in the key: a future change to `scorePixels`' or `foliagePixels`' constants
  must move its cache aside by hand. Not guarded; noted for the founder. **Since guarded for the
  foliage score** (2026-11-28, D354): its cache is `foliage-scores-v<FOLIAGE_MEASURE_VERSION>.json`,
  so the first measure's file is never read as the second's.
- **The date index** is built by every assembly from the manifest and the counts — the cut's, or a
  copied work tile's from the current manifest under the same input hash — never kept; verify checks
  its hash against the published manifest, and the client refuses one naming another archive.
- **Verify's report** is written afresh on each run; files a run doesn't write stay in the directory
  but nothing links them.
- **Cleanup's replacement** is `<campaign>`'s archive key, which must be in the bucket, newer than
  `--old` and the one the web's env files name, live a week by `--live-since`. What it copied is in
  its own archive by then (a `--from-current` build range-copies, never links).
- **`--from-current`'s copies**: each copied work tile's input hash is the current manifest's, read
  from the bucket by the name `basedOn` gives and the archive the manifest names; the assembler
  re-checks both, so a stale local `NAIP_MANIFEST_URL` copy only refuses.
- **The fifth review's other changes**: the retry wrapper repeats only reads (GET, HEAD, ranges), a
  404 is "absent", any other 4xx and a short read fail at once, and a stream only before its first
  byte; a programming `TypeError` is retried as a network one and then thrown unchanged (21 s, never
  masked). The tiles row's beats skip a failed read and never outlive their round. `spawn.sh`'s
  listing failures start nothing; its give-up reads a list that keeps failing as "still up" (exit 3),
  the conservative way.

Open, for the founder:

- **A campaign's keys after cleanup.** Cleanup deletes an old campaign's published three and its
  build prefix; nothing then stops the old campaign id being selected and published again, at keys
  CDNs may still hold for a year. One-line guard: the select stage refuses a production campaign not
  newer than the newest archive its prefix has held (cleanup would need to leave a marker for that).
  Not built; rare by hand.
- **An assembly that dies between its manifest and its record** leaves a published campaign with
  no record: the stage then refuses as "already assembled from these inputs", and verify refuses
  without the record. Rebuilding the record from the published manifest and the plan is possible;
  not built (two tiny uploads a second apart).
- **Two pilots on one day share Machine names** (`spawn.sh`'s stamp drops the pilot's name), so a
  re-run could attach to, or wait for, the other pilot's Machines. Pilots are run one at a time.

**The independent review of the last two rounds (2026-11-27)**, `b4dbfa253..053f9eea9`, read code
first and tried against the real tools where they are installed. Two defects, each fixed with a test
that failed first; nothing drawn changed, tiling stays 2.

- **The select stage decided a build on a thumbnail read that failed this time.** A failed read (a
  network error, a 5xx, a 429, an expired token's 403) was an unscored frame, never cached, and an
  unscored pick is cut as partial — so `partial`, its work tiles' input hashes and the build's
  identity all hung on that one read, and the next run, reading it again, could decide another
  build. Running the same command again is the README's resume, so: a resume during the assembly
  re-cut those work tiles (the tiles stage saw "outstanding" against the new hashes) and overwrote
  the packs the assembler was range-reading, into keys never overwritten; a resume after
  publication was refused as "other inputs" and sent the operator to a needless new campaign. (A
  laptop asleep during scoring makes it likely, not rare.) Reproduced in `selectStage.test.ts`: a
  pick unread, then read — before the fix the published campaign's re-run was refused, `cells: 1
  changed; work tiles: 2 changed`. Now `scoreFrames` names the reads a re-run may answer
  (`unreadable`), and anything but a dry run refuses while a **pick** is among them (its re-run reads
  only those, the rest cached); a fallback's failed read only thins the cloud sheet and is logged.
  No thumbnail, a 404 or 410, and a kept image GDAL can't decode stay unscored for good. The region's
  dry run (`naip-20261127`) had no unscored pick, so this refuses nothing on today's catalog.
- **The tiles stage re-cut work tiles under a live assembler.** Nothing stopped `spawn.sh tiles`
  while the campaign's assembler streamed (a resume like the one above, or a pick changed by hand
  before publication, the sixth review's case): a re-cut drops the done record and overwrites the
  pack and index at the keys the assembler reads, so it would stream the new pack's bytes at the old
  offsets into the archive — at best a short read that fails it, at worst wrong bytes published.
  `spawn.sh tiles` now spawns nothing while `aerial-asm-<stamp>` is up and something is left to cut,
  from the same one listing (`tilesScripts.test.ts`; another campaign's assembler doesn't count).

Checked and sound, each against the code (and the real tool where named):

- **The happy path from nothing, and every resume.** Real R2 (read-only, the pilot's prefix):
  `rclone cat` of a missing key exits **0 with nothing**, not 3 or 4, and `readObject` reads that as
  absent; a missing config exits 1 (`didn't find section`) and network or credential failures exit
  1, read as "can't tell"; `rclone copy` of a prefix that doesn't exist yet exits 0, so a first
  reconcile reads nothing landed; `rclone deletefile` of a missing done record exits 4, as the worker
  expects; `fly machine list --json` of an empty app prints `[]`, as the stand-in does. Select,
  tiles, assemble, verify and cleanup were traced from nothing and resumed at each boundary; the
  strike change before any build (same campaign, changed work tiles re-cut) and after one
  (`--from-current`, a new id) do what §2.4 says. **Verify against the real pilot** (`--dry-run`, its
  report put back after): one problem, "the assembly record names no inputs", every other check
  passed — the version-1 record and manifest are refused loudly, never misread. `--from-current` on
  the pilot's manifest is refused by format and kind; cleanup reads no record or manifest.
- **The identity.** Canonical JSON in fixed sections, keyed tables sorted, `perState` sorted, numbers
  as ECMAScript prints them (the same on any Node), `undefined` and missing alike; the assembler's
  additions are outside it and a JSON round trip changes nothing. Pixel-relevant inputs are in it or
  fingerprinted (rule, tiling, zooms, tile size, picks, stacks, `partial`, frames cut, the strike and
  exclusion hashes, the catalog read; GDAL lines, `TILE_SETTINGS`, the unit's geometry); the overview
  zooms are rebuilt by every assembly. Volatile: only the thumbnail scores, fixed above. Not in it,
  by design: the image digest (a rebuilt image under the same tiling version mixes encoders — the
  base and GDAL are pinned).
- **Timers.** The beat (5 min) < the Machine's stall (20 min) < the laptop's quiet (30 min); the quiet
  clock pauses only while reads fail or the laptop slept, and is bounded then by `spawn.sh`'s 12-h
  wait (exit 3, handled by its one caller) and, once the Machine has gone, ten late reads. GNU
  `timeout` is in the Ubuntu base (coreutils is essential there) and the deadline test runs the real
  one; a killed worker leaves no done record (it is dropped first, uploaded last, one PUT), and a
  killed work tile is re-cut at most three rounds.
- **Retries and best-effort writes.** Only reads are retried, a stream only before its first byte;
  404 and other 4xx fail at once. An abandoned progress write can land late and move the row's
  counts back — cosmetic: the follower acts only on the record and on Fly's list. Every abandoned
  promise is handled (`withDeadline`, `rcatSink`'s `exited`/`died`).
- **Shell.** `spawn.sh` refuses bash 3; `cut-aerial.sh` needs 5 and runs only in the image;
  `run-aerial.sh` runs on macOS's 3.2 (checked by hand: its argument and empty-array forms pass under
  `set -u`), except that 3.2 can't `wait` for the logger, so the log's last lines land a moment after
  the exit — cosmetic. `proofs/warp-proof.sh` uses `mapfile` (bash 4), a proof, not the pipeline.
  No `local x=$(…)`, `((x++))`, `sed -i`, `stat`, `date -d` or `sort -V` in a shipped script.
  `shellcheck` is still not installed.
- **The real-tool tests**, run here: `cutAerialServed` (3) and `aerialCounts` (4) pass on GDAL 3.13.2
  and Homebrew's Python 3.14; P's stream proof re-run through the changed assembler: 1.78 GB in 15
  parts, 121,122 tiles, byte-equal, `pmtiles verify` clean, 96 MB/s.

Open, for the founder (the three left at the sixth review, read again):

- **A campaign id reused after cleanup** can't happen in the planned sequence (each build is dated
  the day it runs), and would mix bytes only for a client that cached the old archive at that URL.
  The guard needs no marker: cleanup never deletes the newest archive, so the select stage could
  refuse a production campaign dated no later than the newest archive under `dev/naip/` unless it is
  that campaign. Not built.
- **An assembly dying between its manifest and its record** is a second's window; every re-run then
  spawns a Machine that refuses "already assembled from these inputs" (misleading: there is no
  record). Recovery as for an orphaned archive: delete the three published keys by hand (nothing has
  served them — but run verify first and it fetches the manifest through the public URL) and assemble
  again. Smallest guard: the laptop, finding no record but a published manifest, refuses before it
  spawns and says exactly that. Not built.
- **Two pilots on one day** share Machine names; with the guard above, a pilot's assembler now also
  stops the other pilot's tiles stage from spawning (conservative). Pilots are run one at a time;
  not in the plan. Not built.

**The PR's seventh review, and decide before you write (2026-11-27).** Greptile (4/5) on
`spawn.sh`'s live-assembler check: a refused re-run changes the active build. Real, and reproduced
(`operatorSequences.test.ts`; `refusals.test.ts`' `tiles.assembling`): re-run select with changed
picks and then tiles while the campaign's assembler streams, and `cli/tiles.ts` uploaded the new
manifest over the build key before `spawn.sh` refused; the assembler finished from the one before,
verify rejected the mismatch, and restoring the selection didn't repair it (tiles saw the matching
published manifest and uploaded nothing). The last four findings had one shape — a write, then the
check that refuses — so the fix is the rule and the test of it (§2.8), not one moved line. Nothing
drawn changed; tiling stays 2.

- **Every stage is a preflight and a body** (§2.8). The tiles stage now reads whether the campaign
  is published, what the bucket's build manifest names, and whether its assembler is up
  (`spawn.sh status`, new and read-only) before it writes a unit, a manifest or a Machine; under a
  live assembler it writes nothing unless the assembler is reading exactly this selection with
  every work tile landed (then there is nothing to write). A published campaign whose build manifest
  drifted is put back by the next tiles run, never while the assembler is up.
- **The inventory, as data**: 95 refusals, each with an id; the scan and the typed table make a new
  refusal without a case fail the suite. **Before this change, 39 of them broke the rule**: the
  seventh review's (`spawn.sh`'s live-assembler refusal, after the manifest and snapshot uploads —
  now two, `tiles.assembling` and `tiles.recutUnderAssembler`) and `spawn.sh`'s can't-list refusal
  the same way; every tiles refusal after the units were
  rewritten (the three run-target ones, `R2_BUCKET` and `AERIAL_IMAGE` unset, a published campaign
  of other inputs, the snapshot's three); every select refusal decided after the walk, which had
  already beaten the row once a state (the holes, the invariants, `--cells` uncovered, a pick
  unread, an undatable frame, a published campaign of other inputs, `R2_BUCKET` unset, the four
  `--from-current` checks, which ran only once the manifest was built); every assemble refusal the
  Machine decided that the laptop could have — published with or without other inputs, the orphans,
  a work tile not landed, the manifest's pilot, no work tiles, the base's three — each started a
  Machine to refuse (the published one now `assemble.publishedNoRecord`); the Machine's own refusals after its first progress write (the date index, an
  empty archive or zoom, a key that appeared, and the index and copy refusals past the first 25 work
  tiles); and the foliage review, whose proposal and sheet were written before the applied dry run
  that could still refuse.
- **What an interruption leaves** (§2.8's table). Two were unrecoverable by a re-run and are fixed:
  **cleanup deleted the archive first**, and the archive is what its plan reads, so a cleanup stopped
  after it refused every re-run (`… is not in the bucket`) with the index, the manifest and the build
  prefix left — it now deletes the archive last; and **the foliage review's** order, above. One is new
  as a refusal: an assembly that stopped between its manifest and its record (the sixth review's
  open item) is refused on the laptop before any Machine, saying to delete the three published keys
  by hand — the smallest guard that item named. The orphaned archive stays the ruling's by-hand
  delete.
- **Two terminals**: nothing was exclusive. Two tiles stages rewrote one units directory under each
  other's `spawn.sh`, two selects one kept walk; worse, a tiles stage's upload could land while the
  other terminal's assembler started. Built: **a campaign lock** (`src/campaignLock.ts`), a file
  created with `O_EXCL` in the scratch root before a stage reads anything, removed when it ends
  (and on Ctrl-C), naming its holder; a second stage refuses `lock.held`, and one left by a crash
  refuses `lock.stale` with the path to remove. Its reach is one checkout's scratch — see the open
  item below.
- **`--from-current` while its base assembles** is already refused (`select.fromCurrentUnpublished`:
  the base's manifest names no archive until it is published).
- **Small changes in what an operator sees**: the select row no longer beats once a state during the
  walk (its counts arrive with its close); a refused assemble opens no row (it opened one and failed
  it); every CLI says `refused:` for every refusal (a missing variable said `failed:`); a malformed
  `--live-since` is refused as `cleanup.liveSinceDay`/`Format`, in the same words, not re-wrapped.
- **The image must be rebuilt before the next build**: the assembler's progress gating and its
  earlier key checks are in `assemble.ts`, which the image bundles (as the fifth and sixth reviews'
  changes already require).

Open, for the founder:

- **The lock's reach.** It lives in the scratch root, so it covers one checkout. Two worktrees of
  this laptop running one campaign each have their own scratch (their own manifest and lock) and
  share the bucket. Options: (a) keep it per checkout — a campaign run from two checkouts already
  diverges in its scratch, and the full build runs from one; (b) move it to one per-user directory
  (`~/.cache/skating-aerial/locks/`), which covers every checkout on this laptop for one more path
  outside the repo; (c) a lock in the bucket, which would cover two machines but needs a conditional
  write `rclone` can't make (R2's `If-None-Match` through `--header-upload` is unverified, and
  verifying it is an R2 write). Recommendation: (b), a two-line change, if worktrees will ever run
  stages; otherwise (a) as built. **Ruled (the governor, 2026-11-28): (b)**, built at the independent
  pass below.

**The independent pass over the eighth review (2026-11-28).** A reviewer who didn't write the
restructuring read it against the pushed code (`ef1d0470f`), stage by stage, before the commit
messages. Three findings, each confirmed first, and the governor's ruling built:

- **The lock was left by two of the ways a stage's process ends.** It was released in the body's
  `finally` and on SIGINT, SIGTERM and SIGHUP — but `process.exit` and an uncaught exception or
  rejection skip every `finally`. The first is the run logger's own answer to Machinery's *Stop*
  (B01-8a, #189): it closes the row and calls `process.exit(130)` from inside the stage, so every
  stage stopped from the console left its lock, and the campaign's next stage refused `lock.stale`
  until the operator removed it by hand. Reproduced in a real process (`tsx`, the real world, a
  temporary lock directory): `process.exit(130)` and an uncaught throw each left the lock; SIGTERM
  didn't. Fixed: the release also runs on the process's `exit` event (`releaseOnExit`,
  `campaignLock.ts`), and `campaignLock.test.ts` runs eight endings in a real process — returns,
  throws, `process.exit`, uncaught, unhandled rejection, SIGTERM, SIGINT, SIGHUP — none leaving a
  lock. `kill -9` and a power loss still leave one, refused as stale.
- **The governor's ruling: one lock directory for the machine.** The lock sat in each checkout's
  scratch, so two worktrees took "the" lock of one campaign at once (reproduced). It is now
  `${XDG_CACHE_HOME:-$HOME/.cache}/skating-aerial/locks/<campaign>.lock`, created on demand
  (`lockDir`; `AERIAL_LOCK_DIR` overrides it — every test points it at a temporary directory, never
  home); the holder records its checkout's scratch, so `lock.held` names the checkout and
  `lock.stale` names the full lock path and the holder's own log. The recording world gives each
  test its own lock directory and holds it byte-identical with the bucket and the scratch.
- **Fly unlisted read as a verdict.** `tiles.flyUnlisted` and `assemble.flyUnlisted` were, before
  the restructuring, a failed `spawn.sh` listing (`failed: … exited 1`, retry); as refusals they said
  only that nothing was started. The message now says to run the stage again once `fly machine
  list` answers.
- **Doc drift fixed** (§2.6): the select row no longer beats per state (its counts come with its
  close; Machinery has no `RUN_QUIET_MS` entry for an aerial kind, so a silent row is never called
  late or stalled — nothing misreads it), and the assembler's row beats only once it has decided
  (index reads, overviews and layout are behind it; its counts for those arrive with the record).

Checked and sound: every stage's happy path against `ef1d0470f` (arguments, variables read, writes
and their order, exit codes, `run-aerial.sh`'s stage loop — nothing greps a message); each late
guard (`spawn.sh tiles`' live-assembler check before any `fly machine run`; the record that lands
held to the build manifest again; the Machine's own key checks at step 0 and before the first byte);
the fake world against the real one (`rclone cat` of a missing key exits 0 with nothing; a done-record
copy and an `lsjson` of a missing prefix are empty — read from R2 here; a missing config throws;
`spawn.sh status` on an app with no aerial Machine prints nothing and exits 0, read from Fly here);
cleanup's order — no partly cleaned campaign is ever the newest archive or a base `--from-current`
can take wrongly (its published manifest goes before its archive, and a base is read by that
manifest); `spawn.sh status` is read-only and its bash guard intact. Mutations, each caught: the
tiles upload, the select manifest, the cleanup prefix delete each moved above its refusal; the
assemble landed check and the tiles live-assembler check each removed; a catalog id and a case
each deleted (`check-types`). One weakness, not changed: the property test's 300 random worlds over
thirteen facts reach the dangerous combination (a live assembler, a changed selection, every
cheap fact passing) about once in 500, so the case tests are what hold it. The real-tool tests
(`cutAerialServed`, `aerialCounts`, GDAL 3.13.2) and the stream proof (1.8 GB through real `rclone
rcat`, 15 parts, `pmtiles verify` clean) pass on this branch.

**The PR's ninth review (2026-11-28).** Greptile (3/5) on `a51faa299`, four comments. All four real;
each reproduced by a test that failed first, then fixed. Nothing drawn changed; tiling stays 2.

- **Assembly overlapped running re-cuts** (`preflight.ts`). Cut selection A, start re-cutting B,
  lose the laptop with B's Machines up, put A back: a worker drops its done record only at the end
  of its cut, so A's records stood; the tiles stage's first reconcile found every work tile landed
  and succeeded without waiting (it waited for live work tiles only when it spawned), and the
  assemble preflight ignored `live.workTiles` — an assembler started then would take A's records
  and range-read B's packs at A's offsets. Reproduced in `operatorSequences.test.ts` (tiles returned
  0 with B's Machines up). Fixed in three places: assemble refuses while any of the campaign's
  work-tile Machines is up (`assemble.workTilesRunning`; can't list is still `assemble.flyUnlisted`);
  the tiles stage waits before **every** reconcile until none is (`spawn.sh drain`, read-only, and
  `runTileRounds`' `settle`), so the first and last reconciles read the records that stay against
  the current manifest's hashes, and a wait that gives up fails the stage; and the assembler, which
  can't see Fly, re-reads every cut work tile's done record after its last pack read and before its
  upload completes — a changed one abandons the upload (`ByteSink.abort`) and refuses
  (`assemble.shardReplaced`). The residual window, §2.8: none for the archive's bytes, resting on
  R2's read-after-write consistency and the worker's drop-first order. Tests: the two operator
  sequences; `assemble.workTilesRunning` and `assemble.shardReplaced` cases (the latter re-cuts a
  work tile on disk mid-stream; the bucket ends with no published key; a mutation that drops the
  re-read fails it); `runTileRounds`' order (`settle` before each read); `spawn.sh drain`'s own
  (which Machines count, the give-up, a failing listing read as "still up"); the property test now
  draws live workers.
- **A pilot rebuild cut the region** (`selectManifest.ts`). `--from-current` on a pilot took every
  work tile any cell touches and found no saved hash outside the pilot's area, so it marked them all
  `retile` — with `--cells` repeated too; and the `published.otherInputs` advice for a pilot was that
  very command. Reproduced in `selectManifest.test.ts`. Fixed the smallest sound way: a pilot is
  never a base (`select.fromCurrentPilot`: a changed pilot is a new pilot from nothing); the advice
  (`newCampaignAdvice`, used by `published.otherInputs` and verify) and `tiles.assembling`'s message
  say `--from-current` only for production; and the outcome is guarded whatever its cause — a pilot
  with no `--cells`/`--states` is refused before the walk, one whose plan would cut every work tile
  its cells touch at select (`select.pilotUnbounded`), and a pilot manifest built on a build (a
  scratch from before this fix, a hand edit) at tiles before any write (`tiles.pilotBased`).
- **Concurrent decodes lost scores** (`score.ts`). Every decode wrote `<jpeg>.ppm` beside the shared
  thumbnail, and a failure was a bare `return null`: two campaigns decoding one frame removed each
  other's output, and the loser read as unscored — not unreadable — so a select could cut a pick as
  partial and a foliage review omit a strike. Reproduced with two concurrent `scoreFrames` over one
  thumbnail (one came back null). Fixed: a private `fs.mkdtemp` directory per decode; a failure is
  unscored for good only when the decoder read the image and refused it (`UndecodableImage`: GDAL's
  own exit naming the file, its words checked against GDAL 3.13.2 here) or its output doesn't parse —
  anything else (not installed, killed, a disk error, its output gone) is unreadable, for a re-run;
  and every file two campaigns share is written whole (`atomicFile.ts`). **The sweep for the class**
  — every path a stage writes that isn't keyed by campaign: `.scratch/thumbs/<item>.jpg` (select,
  foliage: now atomic), the decode's output (now private), `.scratch/scores.json` (select, foliage)
  and `.scratch/foliage-scores.json` (foliage: atomic, and merged with what another campaign saved
  since they were read, which was dropped), the lock directory (`O_EXCL` per campaign, created with
  `recursive`: sound), and the done-record copies (`mkdtemp`: sound). Keyed by campaign and under
  its lock: the kept walk (now written atomically too, so a crash leaves no torn state file), the
  units and round lists, the scratch manifest, the report, and `run-<campaign>.log` (append-only).
  Off the laptop: the Machines' own disks.
- **The runbook deleted what later steps read** (`README.md`). It said to delete the build prefix
  once verify passed — the build manifest and the assembly record a re-run of assemble, verify and
  tiles read, and the shards verify spot-compares. Now: keep it until a later campaign's cleanup
  removes it with the old archive, as `cleanup.ts` always said (§2.5 corrected too). **The walk of
  every operator instruction**, command by command against the code (the README, §2.4–§2.5, §2.8,
  §7.4, §7.6's H1–H5, §10.7, the roadmap's after-merge list, every refusal that instructs): the
  `publishedNoRecord` recovery now names exactly the three published keys and says it applies only
  while nothing has served them (the governor's ruling), its loop uses `${R2_REMOTE:-r2}` rather than
  a fixed remote, and the build prefix stays; H5's `rclone backend cleanup … -o max-age=1h` aborts
  every upload older than an hour, a running assembly's included, so it now says to run it only
  while no assembler is up; the pilot advice above; the Machine's `assemble.noManifest` said "run
  the select stage" where the laptop's says "run the tiles stage" (the tiles stage uploads it); and
  the full run's steps (README step 3, the roadmap's) now say the image is rebuilt from main first.
  Every other command, flag, variable and key path was found to exist and do what it says —
  `fly deploy`'s flags and rclone's `list-multipart-uploads`/`cleanup` read from their own help
  here. Pinned by `readme.test.ts`: each `run-aerial.sh` command the README gives parses; a pilot
  command names its area; every `--flag` it names is placed with its tool (a stage's parses, a
  script's is in its usage); every variable it names is read by the package, is a core constant, or
  is named as another tool's; the by-hand keys are the key helpers' own; the lock path is
  `lockDir`'s; and the `publishedNoRecord` refusal carries the README's words.

Open, for the governor:

- **How big a pilot may be.** As built, a pilot must name an area and may not cut every work tile
  its cells touch — but `--states NY` (about a third of the region, ~550 work tiles, ~$12) passes.
  Options: (a) as built; (b) cap a pilot's cut (say 100 work tiles; the pilot was 28); (c) a pilot
  takes `--cells` only. Recommendation: (c) — the only pilot the plan runs is by `--cells`, and a
  state is no pilot — a three-line refusal at the argument check. **Ruled (c) by the governor**;
  applied in the independent pass below.

**The independent pass over the ninth review's fixes (2026-11-28)**, before Greptile's tenth: each
of the four fixes read against `a51faa299`, its siblings looked for, every finding reproduced by a
test that failed first. Nothing drawn changed; tiling stays 2.

- **A failed or stopped assembly completed its upload with the bytes so far** (`writer.ts`,
  `upload.ts`, `cli/assemble.ts`). The ninth review's `ByteSink.abort` was used only when the
  re-read refused; every other failure mid-stream — a read that failed past its retries, the byte
  count, the watchdog's `process.exit` after twenty quiet minutes, an operator's `fly machine stop`,
  a crash — left `rclone rcat`'s stdin open, and the process's exit closed it: **rcat completes its
  upload on the end of its input**. Measured here with rclone 1.74.4 against `rclone serve s3`
  (300 MB, three 128 MiB parts): a parent that exited without ending left a completed 300 MB object
  at the key; `abort` (SIGKILL before the end) left no object and one unfinished multipart upload.
  On a Machine the completion races the VM's teardown, but locally and in any case where rclone wins
  it published a truncated archive at a key the pipeline never overwrites (`assemble.orphans` next
  run, a hand delete). Fixed: `writeArchive` abandons the sink on any failure before the end (the
  byte count is now checked before it, not after); `rcatSink` SIGKILLs its rclone on the process's
  `exit` (an ended upload is complete already); and the Machine turns SIGINT/SIGTERM into an exit so
  a stop runs that too. Tests: `writer.test.ts` (a failed read, a wrong count and a refusal at the
  end each abandon and never end; a write that got through ends) and `upload.test.ts` (a stand-in
  `rclone` that lands its object only on the end of its input: an ended upload lands; a parent that
  exits, throws or is stopped mid-stream lands nothing — both fail on the commit before). The scratch
  proof after the fix: exit, uncaught throw and SIGTERM each left no object; `end` landed it whole.
  What it doesn't show: R2's own handling of an unfinished multipart upload (H5's lifecycle rule).
- **A kept thumbnail torn by an earlier writer was unscored for good** (`score.ts`). The ninth
  review's classification calls a decode GDAL refuses the image's own, and GDAL refuses a JPEG cut
  short (`ERROR 1: libjpeg: Premature end of JPEG file`, exit 1) or an empty one (`not recognized as
  being in a supported file format`) exactly as a bad image — read here from GDAL 3.13.2, which
  doesn't localize its messages (the same words under `LANG=de_DE`). A thumbnail an earlier writer
  left torn — before thumbnails were written whole, or a crash mid-write — was kept, so it failed the
  same way every run: a silent permanent null (a pick cut as partial, a turned frame missing from the
  foliage review). Fixed: a kept thumbnail the decoder refuses (or whose output doesn't parse) is
  dropped and the frame is unreadable, so a re-run reads it afresh; only a fresh read refused is the
  image's own — and a refused image is never kept (the first cut of this fix kept it, so the next run
  read it as torn: a pick unreadable every other run, caught by its own test's fourth run). Text GDAL
  might word otherwise (another version) reads as unreadable, never as a permanent null — the safe
  side. Test: `score.test.ts` (a torn and a garbled kept thumbnail are dropped and unreadable; the
  re-run fetches and scores both; a fresh read refused is unscored, not unreadable, on every run).
- **The tiles stage's wait was silent** (`spawn.sh drain`). Before the first reconcile it can wait
  up to ~90 minutes (`DRAIN_TRIES` × `POLL_SECONDS`) on an earlier selection's workers with nothing
  on the terminal, and its give-up line counted a failing listing as 25 Machines "still alive".
  Fixed: it says how many of the campaign's work-tile Machines are up and how long it will wait at
  most (or that the listing can't be read yet), and the give-up line says a failing listing counts
  as the cap. Tests: `tilesScripts.test.ts` (the line, and a first run — `fly machine list --json`
  answering `[]`, as it does today on `skating-imagery` — passing through silently).
- **A pilot takes `--cells` only** (the governor's ruling, above): `--states` on any stage of a
  pilot is `args.pilotStates`, and a pilot's select — alone or in `all` — without `--cells` is
  `args.pilotNoCells`, both refused by `parseStageArgs` before anything is read (zero-write cases in
  `refusals.test.ts`); a pilot's later stages take no `--cells`. The select stage's pre-walk check,
  now unreachable, is gone; `select.pilotUnbounded` stays for a `--cells` file reaching every work
  tile. The operator sequences and the refusal cases now give pilots a `--cells` file over the
  fixture (`stageHarness.ts`' `fixtureCellsFile`: one state's picked cells, what `--states` reached).
  The README's pilot command, `--cells scripts/aerial/pilots/champlain-nhma-me-ny.txt` (65 cells),
  parses and reads.

Found sound, against the code: `spawn.sh drain` is read-only (it lists, never starts or stops),
bounded (~90 min, then exit 3, and the stage fails rather than succeeding), counts only
`aerial-<stamp>-*` (not the assembler `aerial-asm-<stamp>`, another campaign's stamp — a pilot's is
`p<date>` — or the winter pump's `granule-*`), and reads a listing that keeps failing as "still up";
the bash-4 guard precedes it. The Machine's re-read: every cut work tile's record, after the last
pack byte and before the archive's upload ends; copied tiles are read from the base's published
archive, whose keys never change, so they need none; each read rides `httpStore`'s retries (a
failure past them fails the assembly, its upload abandoned — not a refusal, and not a publish); it
feeds the watchdog and should take seconds at the region's 1,764 work tiles (an estimate: 16 GETs in
flight), inside the five-minute beat; the index, manifest and record are written only after it. Read
through `rclone serve http`'s directory cache (five minutes by default), a record replaced in the
last minutes can make the re-read fail rather than refuse — the safe side; it can never read the old
bytes, since every read is a GET of the key. `atomicFile.ts` writes beside its target (one
filesystem); a `.part` left by a crash is never read (every reader opens a named file: the
thumbnails by item id, the caches and the walk by name, the snapshot upload by state). The score
caches merge another campaign's new entries and no code deletes one, so nothing is resurrected; two
saves at once are last-writer-wins on the merged map, which can drop a memo but never a score's
truth (a dropped one is scored again). `readme.test.ts` reads only its own package's files (the
README, `spawn.sh`, `cut-aerial.sh`, the pilot list), which Turbo hashes. Mutations: a scratch write
moved above `tiles.pilotBased`'s preflight and a Machine started above `assemble.workTilesRunning`'s
each failed its case; so did removing either `args.pilot*` check, the writer's abandon, the exit
kill, and the kept-thumbnail drop.

**Greptile's tenth review (4/5 on `d5d4008a2`), two comments.**

- **A stopped tiles stage kept launching** (`cli/world.ts`) — real. The console's stop is the run
  row's `process.exit(130)`, which drops the lock; `spawn.sh tiles`, a child Node never killed, went
  on spawning the rest of its round's paid Machines a batch at a time, and a re-run could rewrite
  the units it was reading. Fixed: every `spawn.sh` call runs as its own process group (`launched`),
  signalled as a whole on this process's exit — prepended, so before the lock goes; Machines already
  started land their own shards. A Ctrl-C now reaches only the stage, whose handlers exit, which
  stops the group the same way. Test: `launcher.test.ts` (a stand-in launcher spawning forever, with
  a call in flight; the stage exits 130; both are gone and nothing more is spawned) — fails without
  the group and the exit stop.
- *Its re-review (4/5 on `d7da158e1`, the same thread)*: the group missed in-flight spawn calls —
  coreutils' `timeout` puts itself in a process group of its own, so each `timeout … fly machine run`
  in flight outlived the group's signal (reproduced: the stand-in's `timeout 600 sleep 600` survived
  the stage's exit). Fixed: `spawn.sh`'s two laptop-side spawn calls run under `timeout
  --foreground`, which stays in the group and still kills `fly` on expiry (exit 124, checked); the
  no-coreutils degrade skips the flag. Tests: `launcher.test.ts` (that case, where `timeout` is on
  the PATH, as on CI; and both spawn calls written so).
- **Cleanup breaks a later verify of a `--from-current` build** (`cleanup.ts`) — real: a verify of B
  re-run after cleanup deleted its base A failed `counts` (A's directories were what told it which
  tile ids B's copied work tiles hold) and couldn't byte-compare them. B's archive itself is whole
  (copied tiles are copied bytes). **Ruled (the founder, 2026-11-28): record what verify needs at
  assembly time, so verify never needs the base, in this PR.** Fixed: the assembler digests each
  copied work tile from the bytes it streams — read from the base, and exactly what it wrote; a
  repeat takes its blob's hash — into `assembly-copied.json` beside the record, which names it by
  length and hash (record version 3; §2.1.3's record, §2.4 step 4). Verify holds the published
  archive to it — the tile set from the directories, every copied byte read back — and never reads
  the base, whether it is there or not: one rule (§2.5; the read's cost is F-11). Every reader takes
  version 3 only (`assemble.recordVersion` on a re-run; verify fails an older record). A copy of a
  copy digests the bytes it streams, never its base's record. Tests: `verify.test.ts` (B from A,
  verified, A cleaned up by the real plan, B verified again — fails on the old verify, reproduced;
  a byte flipped in a copied tile; a copied tile dropped, and one added; C from B from A with neither
  left; verify never reads A; an older record, digests the record doesn't name, another's, strays),
  `assemble.test.ts` (the digests equal those of the base's own shard indexes, which hashed every
  tile it cut), `copiedDigests.test.ts` (a property: any blobs, repeats and piece sizes digest as
  every tile's bytes would), `orchestrate.test.ts`.
  **And the residual it left** (below, *a `--from-current` campaign based on an older archive than
  the newest*): closed. Cleanup refuses `cleanup.baseInUse` while any build of its kind has its build
  manifest in the bucket, based on `--old`, and no record — its assembler, up or still to run, reads
  it; once the record lands it never does again. A build abandoned so blocks cleanup until its prefix
  is deleted by hand (the refusal says so). Tests: `refusals.test.ts`' zero-write case,
  `cleanup.test.ts`, `operatorSequences.test.ts` (refused, then the record lands, then cleaned).

**The independent pass over the tenth review's fix (2026-11-28)**, `1866eec51..1321bbd4f`, the code
read before the commit message, every finding reproduced by a test that failed first. Nothing drawn
changed; tiling stays 2; the founder's rulings stand (verify never needs the base and reads every
copied byte).

- **An image from before the record's version 3 would assemble, publish, and only then be refused**
  (`spawn.sh`, `cli/assemble.ts`, `orchestrate.ts`). The laptop learns what an image's assembler
  writes only from the record it leaves: a Machine on an image built before this change writes a
  version-2 record, which `finishedAssembly` refuses (`assemble.recordVersion`) and verify fails —
  after a ~90-minute stream and a publish at keys the pipeline never overwrites, so the campaign could
  only be redone by hand deletes or as a new one. Nothing tied `AERIAL_IMAGE` to the checkout but the
  README's "rebuild from main". Fixed: `spawn.sh assemble` hands the Machine `--assembly-record 3`
  (held equal to `ASSEMBLY_RECORD_VERSION` by `tilesScripts.test.ts`), and the Machine checks it
  before its first read (`assemble.imageVersion`, its error object relayed as `assemble.machine`); an
  image older than the flag refuses it as an unknown flag in `parseStageArgs` before it reads (held by
  `readme.test.ts`: the stage parser refuses it), and the laptop's "stopped without an assembly
  record" now says what that log line means. Refused seconds after the Machine starts, not before:
  the laptop can't read an image's code from its digest without the registry. Tests: a zero-write
  case (two: another version, none), `orchestrate.test.ts`, the spawn command.
- **The copies check was silent for its hour** (`verify.ts`, `cli/verify.ts`). At region scale it
  reads ~180 GB back with no line and no beat between the counts check and the spot reads; its
  `copiedBytesRead` summed the digests' tile lengths, a repeat counted again, not the bytes read.
  Fixed: a beat per copied work tile (`onCopies`), which the CLI prints and counts on the row every
  25; the count is the bytes read, each blob once; a read that fails says to run verify again. The
  README says what the check costs at region scale (F-11, now ruled: as built) and that a re-run is
  safe though not resumable.
- **Two small hardenings**: the digester names the segment of a tile left short (a piece of another
  segment's same-numbered tile was caught only as "ran past its length"), and verify checks the
  digests object's own version.

Found sound, against the code. *The first full run*: nothing is copied, so `old` is null, no digests
object is written, the record's `copied` is null, the digester is fed nothing it keeps (every
segment passes over it), verify reads no digests and its copies check reads nothing; the write order
is unchanged but for the digests object between the manifest and the record, an interruption there
being `assemble.publishedNoRecord`'s row (its hand recovery re-writes the object, a build-prefix key
the pipeline rewrites like the progress object). *The digest*: ownership of a tile is its work
tile's id range at tile zooms 11–17 on both sides (`workTileIdRange`, the overviews are 7–10 and
never copied); both enumerate with `tilesInRange` (runs expanded, a run starting before the range
included) in ascending id, the order `WorkTileDigest` enforces; a copied tile's layout key is its
base place, so it is never deduplicated with a re-cut tile even when byte-equal, while two copied
work tiles sharing a base blob share one in the new archive, and the digester's kept hashes are
keyed by that place across segments; rows are fixed-width (12 and 44 bytes), with the count and the
summed length compared apart. New tests build the nastiest cases end to end (a base of one blob for
every tile — runs, some across the work tiles' boundary — or for every other; both copied; one
copied beside a byte-equal re-cut neighbor), verify them with the base cleaned up, and flip one byte
of a blob both copied work tiles point at: each fails. *The read-back*: `httpStore`'s retries, a
short read thrown and never retried, inclusive ranges, at most four 16 MiB spans held; undici's
five-minute header and body timeouts bound a hung read. *Version 3*: no other reader of the record
or the digests object; `naipBuildInputsHash` reads the manifest only, which gained nothing; the
report renders checks by name. *`cleanup.baseInUse`*: read-only, one recursive listing of the
kind's build root (a pilot's builds never match a production one), a read that fails throws (never
"none in use"), and a published-but-unrecorded build blocks too — rightly, since its hand recovery
re-assembles from the base; deleting an abandoned build's prefix is safe by the README's rules (no
published key, nothing reads it). Mutations: a delete moved above `cleanup.baseInUse`'s decision, a
Machine started above `assemble.recordVersion`'s, the version check removed, `spawn.sh`'s version
changed, and the kept hashes cleared at a segment's end each failed their tests. Real tools: the
stream proof (1.78 GB through real `rclone rcat`, 15 parts, `pmtiles verify` clean), the GDAL and
`timeout` tests, all passing.

**Greptile on the independent pass (4/5 on `c4bec0dbf`), one comment.**

- **Two verifies shared one local server** (`upload.ts`' `serveHttp`) — real. Every verify served
  the private bucket on port 8789 (the dry-run assembler on 8788), and two verifies of different
  campaigns hold different locks, so both may run: the second's readiness probe was answered by the
  first's listener before its own `rclone serve http` failed to bind, and it read through that
  server — another bucket's records, if its settings differed, and in any case a server the first
  stopped when it finished. Reproduced with the real rclone: a listener already on the port, and
  `serveHttp` resolved and read that listener's bytes. Fixed: rclone binds a port of its own
  (`--addr 127.0.0.1:0`) and the URL is the one it reports having bound, so a server is used only on
  its own word; a child that exits first is a failure, whatever else listens. Tests:
  `upload.test.ts` (a stand-in: two at once each read their own bucket; one that fails to bind
  rejects while another serves; and the real rclone, two at once over two buckets, where installed).

Residual, not fixed (small, recorded): two pilots of one campaign date share Machine names
(`aerial-p<date>-*`, `aerial-asm-p<date>`), so one's live assembler reads as the other's — a tiles
stage refuses or a laptop follows the wrong Machine and then finds no record; nothing is
overwritten, and the plan runs one pilot. And a `--from-current` campaign based on an *older*
archive than the newest could have that archive deleted by cleanup under its assembler — the read
fails and nothing is published (*closed since, `cleanup.baseInUse`: above*).

## What the build found (B05-2)

**X, the seams (2026-11-29).** Rulings in: G-19–G-29 by the governor as recommended; F-13 (a) by
the founder, for now; *Zoom in* for the zoomed-out state (§10.10). The decisions stayed proposed
(§10.20) until B05-3's landed; minted at the integration as D367 and D368.

- **`pmtiles` 4.5 keeps a cache per archive, not per protocol.** A `PMTiles` built without a cache
  makes its own `SharedPromiseCache`, and `Protocol.add` keys the instance by its source's key (the
  URL). So replacing one archive's instance drops that archive's header, directories and kept
  rejection and nothing else — proven against the real library in `mapCanvas.test.tsx` (a header
  read answered `503` stays rejected with no second request; the replacement reads it again; the
  basemap's and bathymetry's headers are not read again).
- **The old per-map `Protocol` was harmless for the skater map**: the first map's instance stayed
  registered, closures intact, until the last map went. The shared one behaves identically for the
  basemap and bathymetry — the same handler resolves their sources as their styles write them
  (`buildMapStyle`, `contourSourceSpec`), and a theme switch on the only map still drops and
  rebuilds it — so N must re-get its archive (`pmtilesArchive`) per live map.
- **MapLibre's own types don't export `RasterSourceSpecification`**; the seams take it from
  `@maplibre/maplibre-gl-style-spec`, already a web dependency.
- **The pilot, read again (ranged, X):** 16 KB at the head of
  `dev/naip/pilot/champlain-nhma-me-ny/naip-summer-20261126.pmtiles` on the imagery bucket's public
  origin answered `206`, PMTiles v3, WebP, tile zooms 7–17; the index at the URL core derives
  (`…-cells.json`) answered `200`, names `naip-summer-20261126.pmtiles` (the name `naipArchiveName`
  derives) and holds 209 cells over 17 flights, as §10.9 found.
- **`naipIndexUrl` is stricter by one case**: a URL whose last path segment is the bare `.pmtiles`,
  or that ends in `/`, names no archive and is refused (it was accepted when the whole path merely
  ended `.pmtiles`). No published key is affected; the pipeline's keys are unchanged (`keys.test.ts`).
- **The date line, measured** (the founder's amendment, §10.10): 129 px at the rack's 9rem from
  the switch's left edge; a month 85–89.5 px, a range 145.5–159 px (153.5 unspaced) — a range can't
  be one line without widening the rack (~11rem), so it wraps at its dash by the measured rule.
  `SummerAerialCreditFit.stories` pins it in both themes with tolerances.
- **Contracts that moved** are marked *as landed* in §10.12: the pure seams sit in `summerAerial.ts`
  (not `consoleAerial.ts`), `loadNaipIndex` takes the derived archive, and the protocol offers
  `pmtilesArchive` and `replacePmtilesArchive` beside `pmtilesProtocol`.

**N, the swap (2026-11-29).** Every console map draws the aerial through `useSummerAerial`
(`consoleAerial.ts`), called by `useBodyMapCanvas`; nothing in the console calls the USGS path (the
old lake editor still does, for D). Rulings in: the rack's date line is one line, with short years
and the CSS ellipsis (founder, 2026-11-29; §10.10 as amended).

- **The rename doesn't fit 9rem.** *Winter satellite* runs 16.8 px past the rack's inner edge at
  9rem (measured in Chromium). The rack is `RACK_WIDTH` = 10.5rem, every row (the kit's is 8rem);
  the label keeps 7.5 px. The date line is then 153 px, not 129.
- **The date line, measured** (`SummerAerialCreditFit.stories`, macOS Chromium, Saira 12 px, every
  month pair of the region's years): a month 72.8–89.5 px; a range 129.6–159.1 px whole and
  104.1–133.6 px in short years (widest *NAIP May ’20 – May ’26*). At 10.5rem every short form fits
  (19 px spare) and the narrower whole ranges fit whole (the pilot's Champlain range, 145.5 px, reads
  whole); at 9rem 71 of 684 sampled ranges would be cut even in short years (by up to 4.6 px). No
  slack: the line is cut by the browser that draws it, so the decision is that browser's measure
  (half a pixel for the box's rounding); the 16 px slack and the wrap at the dash are gone.
- **What MapLibre's events can tell "Part didn't load"** (6.19): a failed tile fires `error` with
  `sourceId` and `tile` (its canonical `z/x/y`, the archive's 17 for an overzoomed camera) unless its
  status is 404 (pmtiles never answers one), and is never retried; a tile that came fires
  `sourcedata` with its `tile`; a tile the archive lacks comes empty and says nothing. So the state
  knows which tiles *it heard* fail and come — `partial` when one under the view failed and another
  came, `failed` when one failed and none under it came — and nothing about a tile MapLibre never
  asked for (beyond the archive's bounds). MapLibre also asks a failed tile's parents (zooms 12 down
  to 7, seen live), which fail too and are counted only if under the view at their zoom. A failed
  tile can still leave an older parent drawn, so a failed view with dates keeps them.
- **Live on the pilot** (`localhost:3000`, dev data read-only, signed in by a sign-in token): Lake
  Monomonac *NAIP Aug 2023*, Lake Alice *NAIP Jul 2024*, Lake Champlain *NAIP Jul 2024 – Aug 2025*
  (whole, one line), Memphremagog *NAIP · None in view* with the dark ground; a held index *NAIP ◌*;
  a blocked index and a wrong URL *NAIP · Didn’t load* with nothing drawn; every archive read failed
  then *Try again* recovered; alternate tiles failing on a zoom step *Part didn’t load*, then *Try
  again* filled it; a blank URL no row and no request. A cold first view: 9 archive range reads (the
  index, the header, directories, tiles); a pan 2–3 more; no request to USGS. *Zoom in* couldn't be
  reached live: Champlain's floor in the narrowest pane stayed at tile zoom 7 (it's proven in tests
  and stories).
- **Contrast over the real archive** (the rendered console at 1440 × 900, every overlay hidden, the
  map's pixels): the shore's `fg1` 2.69:1 (Monomonac) and 3.08:1 (Alice) against the brightest
  twentieth, 4.75:1 and 5.85:1 at the median; `fg2` (`#a6a6a6`) 1.55:1 and 1.77:1, 2.73:1 and
  3.37:1 — the same in both themes (one paint, one ink). Inside `AERIAL_PAINT`'s band (2.3–3.0:1,
  4.3–5.0:1); the dimming holds, not retuned. No scene label fell on archive tiles in the views
  reached, so the labels' boxes weren't measured over it.
- **A hydration warning** shows on every dev load of the Body console, the blank-URL run included
  (no aerial code mounted there), so it isn't this build's.

**D, the deletion and the guard (2026-11-29).** Nothing in `apps/` or `packages/` reaches USGS's
NAIP service any more. **+223 / −3,974 over 36 files outside `plans/`**, against §10.11's ~4,000
deleted. A search name by name (every export of every deleted file) found no reader
outside the deleted files but the ones changed below; there is no unused-export tool in the repo, so
that search is the proof.

- **Twelve whole files, 3,488 lines**: `useImageryReveal.ts` (740, not §10.11's 776: X had already
  moved the survivors out) + test (695), `imageryCache.ts` (244) + test (49), `imageryCanvas.ts`
  (353) + test (323), and core's `aerialImagery.ts` (268) + test (242), `imageryTiles.ts` (217) +
  test (144), `webMercator.ts` (107) + test (106), with their three `index.ts` lines and the
  `domTests.json` entry. `imageryLayers.test.ts` keeps only the survivors' cases.
- **Three more names the reveal alone read, not in §10.11's list**: core's `shapeSignature` (the
  reveal's mask key; its last caller was the lake editor's) and `IMAGERY_SOURCE_ID` /
  `IMAGERY_LAYER_ID` (the reveal's canvas source and layer), with their tests; `AERIAL_MASK_METERS`
  went as planned. `imageryMask.ts` keeps `SENTINEL_MASK_METERS`, `ImageryMaskInput`, `revealShape`
  and `outerRingsOnly` (the winter passes' bake and `landmarks.ts`).
- **`waterOutlineColor` went too, against §10.11's "stays"**: it had no caller since the old skater
  map left in B03-4 (#98), and its one rule beyond the theme outline was the reveal's white shore.
- **The old lake editor** (G-25): the *Aerial* checkbox, `LakeEditorMap`'s `imagery` prop and its
  reveal are gone, and the Satellite card's line *"The 0.3 m aerial reveal on the map is a different
  tier and is not governed by this"* with them (it named a control that no longer exists). What the
  page loses: an undated USGS photograph under the outline, off by default. Its tests never asserted
  the checkbox.
- **The skater map's dormant wash** (`imagery-loading`) and its two test lines are gone; the band
  fills now sit directly under the contour lines.
- **Comments and docs**: every comment naming the deleted path is corrected, on the phone too
  (*mobile never had a summer tier*); the attribution test's fixture is now the new source's
  `USDA NAIP` (MapLibre lists credits shortest first, so it leads); `04`'s USGS NAIP row reads
  retired, `05`'s USGS line drops NAIP, the root README names our own archive. No env variable,
  CSP entry, proxy or route ever served the USGS path (it was a CORS `*` service fetched straight
  from the browser), so none is removed and nothing changes on Vercel or EAS.
- **Left, outside D's territory**: `scripts/imagery` (read-only) still names `imageryCanvas` and
  `webMercator.ts` in comments (`revealMasks.ts`, `cut-granule.sh`) and `groundMetersPerPixel` in its
  README, as history of where an idea came from. Staff browsers keep the old cache's Cache Storage
  bucket (`aerial-tiles-v1`, up to 400 cells) until the browser evicts it; nothing reads it.
- **The guard** (`packages/guards/src/summerAerialSurfaces.test.ts`, G-28): no tracked file under
  `apps/` or `packages/` names the service's host or name (built from parts, so the guard isn't
  among them; `hydro.`, `epqs.` and `elevation.` pass), and no file under the skater components,
  the `_skater` routes or `apps/mobile/` imports `summerAerial`, `consoleAerial`, `useSummerAerial`,
  `AerialCredit`, `aerialSwitch` or a `SummerAerial…` module, or names `AERIAL_LOAD_WORDS`,
  `naipPmtilesUrl` or any `…NAIP_PMTILES_URL`. Each rule has planted samples that must fail and
  look-alikes that must pass; mutation-checked by a real planted host in a web file and a real
  planted `consoleAerial` import in `skater/map/` (each fails its rule), and the survivors' import
  pointed back at `useImageryReveal` (check-types fails).
- **N's files, two touches**: the rack stays `RACK_WIDTH` = 10.5rem, one constant (accepted pending
  the founder), and its comment no longer says a range wraps at its dash (the one-line ruling
  replaced that); *NAIP · Zoom in* stays as built. (*Superseded at the integration: the width now
  follows the rows, below.*)

**The independent review (2026-11-29).** `origin/main` (#208, #209) merged clean.

- **A URL that names no archive went to Sentry with the URL in it**: core's refusal quotes it
  whole, query included. The report now says this in its own words. That same path refuses
  synchronously, so its *Try again* stayed stuck on *Trying again…*. Both are fixed, with tests
  that failed before the fix.
- **The skater guard only matched a file's own import specifiers.** A skater file importing
  `BodyMap`, `InboxMap` or a barrel that re-exports the hook got past it. The guard now follows
  imports module by module, and it covers every route except the console's. Proven with a real
  planted `InboxMap` import.
- **Comments still describing the deleted reveal as live** (the imagery archive's env lines on
  web and phone, its client and test, the Copernicus area floor) were reworded.
  `scripts/imagery` stays as history (governor).
- **From `/code-review`**: focus is kept when the rack's date line is redrawn; a pending retry
  is forgotten when the switch goes off; the tile zooms and tile size now come from core's NAIP
  constants (the values are unchanged).
- **Left as is**: a date index that answers 4xx is treated as a blip and not reported. In a
  dock, state words still wrap, as #199 built it (`text-balance`). The old Cache Storage bucket
  is left to eviction (governor).

**The integration (2026-11-29).** `origin/main` with B05-3 (#210) merged by content: two conflicts.
Core's `index.ts` keeps main's new `aerialBuild` export and this branch's deletion of
`aerialImagery`; this file keeps both phases' *What the build found* whole, B05-2's first. Nothing
B05-3 added reads a deleted module (a search for each deleted file's name over every file #210
touched: only USGS *elevation* mentions, which are another service).

- **The decisions, renumbered**: #208 and #210 took D364–D366, so §10.20's proposed D366 and D367
  are minted as **D367** and **D368**, with amendment notes on D312 (its source and credit, as built)
  and D318 (the old lake editor leaves its list of maps). Only this file and the roadmap named them;
  no code did.
- **The rack's width follows its rows** (the governor's ruling, §10.10): `rackWidth(layers,
  summerAerial)` in `BodyMapPane.tsx` is the one rule, wide (10.5rem) for a rack holding *Winter
  satellite* or *Summer aerial*, the old 9rem for neither; `RACK_WIDTHS` holds the two; the credit
  stories take their width from the rule. Tests for each case (the rule and the pane's class), and
  `BodyMapRack.stories` draws all four at the narrowest pane (316 px), *Both* and *Neither* in both
  themes too, asserting the
  width and that no row's name runs off its plate. **What it found**: every Body console rack holds
  *Winter satellite*, disabled where no pass is lit (`rackRows` lists every layer; a layer with
  nothing keeps its place), so every console rack draws 10.5rem today, with or without an archive;
  the 9rem rack is drawn only by a rack built without either row, which no console map does. And
  9rem is the old width only of a rack with the USGS row: a rack with no aerial row drew the kit's
  8rem on main (no console rack did).
- **The body was framed under the wide rack** (found by `/code-review`): the camera's room for the
  chrome (`FIT_PADDING.left`, 175 px since B01-3's 8rem rack) cleared the 9rem rack by 11 px, but
  the 10.5rem rack ends at 188 px, so on the narrowest pane (316 × 830, Mascoma fitted by width) the
  west shore landed 13 px under the rack's plates. Now 200 px (the rack's inset, its 168 px, 12 px
  clear), with a test that fails on 175; the narrowest pane's room for the body goes from 71 px to
  46 px across, the cost of the wider rack.
- **The PR opens now** (the governor), marked not to merge until the full archive is live; §10.8's
  staging and §10.19's step 3 are amended to say so.
- **A lost lead-in** in §10.10 (*the state below the archive's widest level…*, the *Zoom in* ruling)
  is restored.

**The full archive (2026-11-30).** `naip-summer-20261130` (223.8 GB, tile zooms 7–17, 9,168 cells,
140 flights 17 Aug 2015 – 20 Sep 2025, verified) read by the console on `localhost:3000`: the dev
server, then a production build, dev Convex read-only, signed in by a sign-in token. No request to
USGS on any view. *#211 merged (2026-11-30, at `ab8de3a98`) while these ran, before the merge with
#213 below, so main's CI went red on #213's Bathy suite (its ink test, a stale mock of the deleted
USGS hooks); the follow-up that carries these proofs fixes it.*

- **`origin/main` merged (#212, #213) by content, no conflict**; what needed care was #213's Bathy
  layer. Its `contours` band sits over the `raster` band, and `rasterAnchor` returns the contour
  layer while it is up, so the summer aerial (`consoleAerialAnchor`) goes under the lines whichever
  is switched on first, under a winter pass, and on the new map after a theme switch. Proven in the
  layer contract (six add orders with a pass) and on the live hook against a fake map (both orders,
  a theme switch, Bathy off and on); a mutation that anchors the aerial above the contours fails
  six cases. #213's Bathy suite mocked the deleted USGS hooks; it now runs the real summer aerial
  over a stubbed index (its ink test had been passing for the wrong reason: a blank URL ignores
  `aerial`). **The rack**: *Bathy* fits 9rem, and a disabled *Bathy* that says why (wrapped for the
  tooltip) spans the rack like every row, at 9rem and 10.5rem (`BodyMapRack.stories`, within a
  pixel; a mutation dropping the hinted row's full width fails both).
- **The contour lines over the photograph take the dark map's ramp in both themes** — rendered and
  measured identical (light and dark, Newfound at Bathy + Summer aerial). They are faint: a line
  pixel against the same pixel without it is 1.08:1 at the median (1.14:1 at the ninetieth
  percentile) over the photograph, against 1.12:1 (1.28:1) over the dark map itself and 1.34:1 over
  the light map. Decoration by design (D82); whether they should read stronger over the photograph
  is a founder look.
- **CORS**: the bucket answers `http://localhost:3000` and `https://skating-app-eight.vercel.app`
  for the archive and the index (a ranged GET with each `Origin`: `206`, the origin echoed).
- **The sweep** (screenshots dark, three light; at least two bodies a state). The corpus holds no
  body in Connecticut or Rhode Island — its states are NY, VT, NH, ME and MA — so those two states
  were read through Massachusetts bodies on their lines, zoomed out past them.

  | Body | State | Credit | Seen |
  | --- | --- | --- | --- |
  | Lake George | NY | *NAIP Aug 2019 – Aug 2025* | covered; strong quilt at the lake's framing (a darker 2019 block around the south end against the bluer 2025 cells) |
  | Kenoza Lake | NY (by PA) | *NAIP Sep 2019* | covered, crisp |
  | Lake Champlain | NY/VT | *NAIP Aug 2019 – Sep 2025* | the whole lake at tile zooms 8–9: the Adirondack side quilted in dark-green and pale rectangles; the photograph stops at the border in a straight edge, dark ground beyond |
  | Lake Groton | VT | *NAIP Jun 2023* | covered, even |
  | Lake Memphremagog | VT/Québec | *NAIP Aug 2025 – Sep 2025* | the US end photographed, Québec flat dark ground with the lines over it; panned north, *NAIP · None in view* |
  | Caspian Lake | VT | *NAIP Aug 2025 – Sep 2025* | covered, even |
  | Newfound Lake | NH | *NAIP Aug 2023* | covered, even |
  | Mascoma Lake | NH | *NAIP Jun 2023* | covered; a diagonal tone line across the south basin (lighter water south of it) — a seamline inside NAIP's own frame, not a cell edge (ours are straight north–south and east–west) |
  | Occom Pond | NH | *NAIP Aug 2025* | covered at the console's z17, a little soft |
  | Square Lake | ME (far north) | *NAIP Aug 2021 – Sep 2021* | covered; a hazy, bluer band along the south (the September flight) with a stepped edge |
  | Eagle Lake (Fish River) | ME, partial cell | *NAIP Jul 2018 – Sep 2023* | covered; the strongest quilt seen: a pale, hazy rectangle over the east half with straight edges |
  | Kennebago Lake | ME, off-season cell | *NAIP Sep 2021 – Sep 2023* | covered; autumn color (orange and red) over most of the view, a green block on the east, a light band across the water — the off-season cells as the run named them |
  | Eagle Lake (Mount Desert) | ME, coastal | *NAIP Sep 2023* | covered, even |
  | Toddy Pond | ME | *NAIP Sep 2023* | covered, even |
  | Quabbin Reservoir | MA | *NAIP Aug 2023* | covered; sun glint on one arm |
  | Spy Pond | MA | *NAIP Jul 2023* | covered; bright roofs and roads |
  | Lake Monomonac | MA/NH | *NAIP Aug 2023* | covered, no seam at the line |
  | Long Pond (Nantucket) | MA, coastal | *NAIP Jun 2023* | covered; bright sand and tidal flats |
  | Breakneck Pond | MA/CT | *NAIP Aug 2023*; zoomed out *NAIP Jul 2023 – Aug 2023* | covered; a mild tone step at a cell row |
  | Congamond Lakes (South Pond) | MA/CT | *NAIP Aug 2023* | covered; a straight darker stripe in the water, inside one flight's frame |
  | Wallum Lake | MA/RI | *NAIP Jul 2023*; zoomed out *NAIP Jul 2023 – Aug 2023* | covered, no seam at the line |
  | Lake Chaubunagungamaug | MA (by CT, RI) | *NAIP Jul 2023 – Aug 2023* | covered, even |

  No body showed a hole, cloud or missing cell. The quilt (Lake George, Champlain, Square, Eagle,
  Kennebago) is the overviews' and the flights' color — §1.3's accepted v1 quilt — and strongest
  where a partial or off-season cell meets its neighbors.
- **The credit, live**: a month (most bodies); a range whole on one line (every range met fit the
  rack's 153 px whole — the short-year form and the ellipsis were never needed live; the stories
  hold them); *NAIP · None in view* (Memphremagog panned into Québec); *NAIP · Zoom in* (Champlain in
  the narrowest pane, 1,100 px page, at load — reached live this time); *NAIP · Didn't load* with *Try
  again* (the archive's requests blocked), then filled when unblocked; the index blocked while the
  archive answered: *Didn't load*, nothing drawn; *Part didn't load* from every other tile failing on
  a zoom, then *Try again* filled it (with every tile of the zoom failing, *Didn't load* keeping the
  dates — the older tiles still drawn — as built); Bathy and Summer aerial together on Newfound,
  either switched on first, both themes; Class conflicts' head map (Sodus Bay, *NAIP Sep 2024* in
  its dock) and Duplicates' pair map (*NAIP Aug 2023*), both themes; the narrowest pane with a range
  (Mascoma *NAIP Jun 2023 – Sep 2025*, Groton the same).
- **Numbers**: a cold first view is 7–12 range reads — the index, the header (with the root
  directory), one leaf directory, 4–9 tiles, 0.3–1.0 MB — and the first tile lands 0.47–1.10 s after
  the first read (median ~0.65 s; the pilot's ~1 s). The switch turned on over a loaded body: first
  tile 0.75 and 1.01 s (dev server), 0.61 s (production build). A zoom step or pan: 4–10 more, 0–2 of
  them directories. The archive has one level of leaves (2,144, 18.7 MB in all) under a 4.7 KB root,
  as the pilot did, so its size costs no extra round trip.
- **Contrast** (the rendered console, every overlay hidden, `fg1`/`fg2` against the map's pixels):
  Mascoma and Groton `fg1` 3.2–3.4:1 against the brightest twentieth, 4.6–5.1:1 at the median,
  6.3–6.7:1 beside the shore (3.3–3.5:1 its worst tenth) — at or above the USGS band, so
  `AERIAL_PAINT`'s comment now carries these. Over bright ground (Spy Pond, Long Pond, Congamond)
  `fg1` drops to 2.1–2.2:1 against the brightest twentieth (4.4–5.4:1 at the median; beside the
  shore 2.1–2.5:1 at the worst tenth). The dimming holds on the reference lakes; over roofs and sand
  it is a step under the band's floor — the fallback the comment names (full strength, edged lines)
  stays a founder look. Identical in both themes.
- **A theme switch hung the map three times early in the session** (the system scheme flipped with
  the aerial on: the re-created map drew the basemap or nothing, `load` never came, the credit stuck
  on *NAIP ◌*), the signature of B01's theme-switch hang. It did not come back in about a hundred
  more flips — aerial on and off, with and without request interception, on the dev server and the
  production build — so no cause is named and nothing is changed; it is the founder's to watch for.
  **Hunted again the same day, not reproduced:** in headless Chromium (SwiftShader, as these proofs
  ran) with a cold context per trial, the aerial on — ~350 flips of a Storybook harness over the real
  archives (flips before and after the first `load`, bursts of two and three inside 200 ms, a
  `visibilitychange` right after each flip with the CPU throttled ×12 so MapLibre's worker ping
  restarts the pool), and 86 flips of the console itself on the dev server (`emulateMedia`, 24 of
  them straight after a cold start with Vite's dependency cache cleared). Every re-created map fired
  `load`, every credit dated. Ruled out by reading: the app's aerial code (everything waits on
  `liveMap`, so nothing of it runs before `load`), the shared `pmtiles` protocol (the Body console's
  map is the page's only one, so a re-create drops the protocol and builds a fresh one, and no cache
  or rejection crosses maps — **only while no other map is mounted**: a second map keeps the protocol
  and its caches alive across the switch), MapLibre 6's worker pool (terminated and rebuilt per
  switch on the only map; its global dispatcher re-binds on `create`), the sprite (it fires `data`,
  so a frame). Left standing: a request that never settles — `load` waits on every tile in view and
  on the sprite, and nothing times a `pmtiles` header out. So the shell now **reports a stuck map**:
  after 30 s visible without `load` (`LOAD_STALL_MS`, from zero each time the page is shown) it logs
  what MapLibre says it waits on — each source, style and sprite, tiles, whether it would call itself
  loaded (then only a frame was missing), how many errors came before — whether it was a re-create,
  and how early in the page; and sends that to Sentry once a page (`reportLoadStall`, no PII).

## What the build found (B05-3)

**X, the seams and the read (2026-11-29).**

- **`AERIAL_STAGES` was taken**: `naipManifest.ts` already exports it (and `AerialStage`) as
  `run-aerial.sh`'s six stage names, `cleanup` and `all` among them. The build's four are
  `AERIAL_BUILD_STAGES` and `AerialBuildStage`.
- **Verify is told from assemble by its label alone, with no new kind**: both write `aerial_assemble`
  with the same scope (`assembleScope`), and the labels are `assemble <campaign>` and `verify
  <campaign>` (with ` (pilot <name>)` for a pilot). A new kind would have meant the run-kind lists in
  four places and a widen; the label prefix is one constant each in core, and
  `packages/guards`' `aerialStageLabels.test.ts` holds every writer's label to its stage. Existing
  rows need nothing (dev holds none; the pilot wrote to a throwaway backend).
- **The entry's rows needed one schema literal, not a parent row**: `importRuns.listedIn` widens by
  `'aerial'`, so the builds list is one `by_listed_started` range on a defined value and a
  `by_campaign` range per build (600 rows at the bounds). The Convex guard holds `listedIn` to
  `RunListing`, and `run-log`'s `CONSOLE_PAGE_PATHS` is keyed by it, so both moved with the listing;
  `run-aerial.sh`'s closing line printed `/admin/machinery/enrichment` and the console-links guard
  would have failed on it, so it now prints the build under the entry (R rewrites it with the opening
  link).
- **A pilot campaign's commands need its pilot's name** (`--pilot`, or every stage refuses), and
  select's label doesn't carry it, so a pilot build with only a select row prints no run command;
  R adds the name to select's label (§11.9).
- **Verify's counts beat needs its whole**: `countsWorkTiles` joins `countsWorkTilesRead` in the
  names, so the page can say *1,150 of 1,764*.
- **The stop command** filters `(.name // "")` (an unnamed Machine would stop `jq`'s `test`) and uses
  `xargs -r` (GNU's xargs runs once on empty input; macOS's ignores the flag and never does).
- **"A rate across a zoom restart"** is read as the assembler's bytes going backwards (a new
  Machine): `aerialWriteRate` in core reads only the beats after one, and R's assemble stage writes
  `writeMBps` from it, one rule for both.
- **An older attempt left open** (a laptop killed mid-stage, its row never closed) keeps the build
  *running* and is its current row whenever it is the worst by the stall rule, so *Mark failed* acts
  on it; *built* needs every stage's newest row to count and to have succeeded unmarked.
  **Superseded 2026-11-30 (D370)**: an attempt left open that a later run of its stage outlived and
  finished is *abandoned* and holds nothing (§11.3, *An attempt left open*; the follow-up's findings
  below). One left open with no such later success still holds the build, as here.
- **The list rows' headline** (an Enrichment step's `stats`) would have printed raw bytes for
  assemble; moot now that the rows list on their own entry, whose list draws its own facts.
- **Writes**: an aerial row's *Mark failed* and *Wait* are gated `machinery.enrichment`, as
  Enrichment's laptop runs (`lib/machineryGate`); Stop stays undrawn.
- **The codegen**: `_generated/api.d.ts` was hand-edited for `machineryAerial` and matched CI's
  `convex dev --once` on a throwaway anonymous local backend byte for byte; the widen moves nothing
  else in `_generated`.

**R, the record, and W, the page (2026-11-29; merged by the integration, not each recorded by its
builder).**

- **Every stage beats within its gap in every phase**, proved at region scale on test clocks through
  the real run logger (`beats.test.ts`, `selectBeats.test.ts`): tiles' paced beat (a tick reads what
  landed and Fly's count two minutes ahead of the beat; a slow read still beats, saying so, and its
  answer is a beat of its own), the wait for an earlier run's Machines, select's walk and scoring and
  the beats around its long steps, the assembler's zoom beats relayed, verify's counts check. The
  25-landed boundary is gone. A beat is bookkeeping (G-15): the refusal harness allows it in one
  place (`stageHarness`' `BOOKKEEPING`).
- **Select's catalog and thumbnail reads gained a one-minute timeout** each (they had none, so a hung
  fetch was an unbounded quiet), and a pilot's select label names its pilot.
- **W's page** is one self-contained component (`AerialBuildView`) on Machinery's parts, every state
  of §11.4 from fixtures built the way the server builds its read; the lane, the rail and Health count
  the newest aerial stage row; every link to an aerial row lands on the entry.

**The integration (2026-11-29).**

- **Round numbering, one answer**: R counted `round` 0 during the first reconcile (its wait for an
  earlier run's Machines included) and W drew 0 as *Checking what landed before*; core's comment said
  *0 is the first*. Core now names it (`AERIAL_FIRST_RECONCILE_ROUND`), and both sides read the
  constant.
- **The Machines count needed its own time**: a failed Fly listing left `machinesUp` in place while
  the beat moved `progressAt` on, so the Fly line's *up at HH:MM* (timed by the heartbeat) could be
  wrong. The tiles stage writes `machinesUpAt` (the laptop's clock, ms) with the count, only from a
  listing that answered; the page times the count by it, says *last counted at* once it is older
  than two beats, and *hasn't counted yet* before any; *Outcome* draws it as a clock.
- **The lane's name was cut** (*Summer a…*) when its tail was long (*Local* and *ok 20 min*): the kit's
  lanes now drop the tag out of sight first; past it the name is cut, never the count (the review
  corrected the integration's version, which cut the count: below).
- ***Mark failed*'s tooltip** on a build's stage says what it does there: *Marks this stage failed
  here. It stops nothing on Fly.* (`RunActions`' optional `what`; every other caller keeps the
  generic words.)
- **The assemble ETA** (ruled by the founder, §11.3): a sane estimate only — never non-positive, never
  past a day, never without a positive rate, never on a closed row; a crawl reads *0.4 MB/s*, not *0
  MB/s*. The planned size is the layout's whole archive, so the estimate slightly overstates the tail
  (the directories), which *about* covers.
- **The unmeasured quiet phases**: verify's spot reads now beat every 25 tiles; select's single long
  steps, the assembler's start and verify's directory reads, dates check and report stay unbeaten,
  each estimated well under late, and are first-run watch items (§7.6 H6–H8, and the page's *What to
  watch*).
- **The halves meet, end to end** (`scripts/aerial/src/aerialBuildE2E.test.ts` →
  `packages/convex/convex/aerialBuildE2E.test.ts` → `apps/web/.../aerial/aerialBuildE2E.test.ts`):
  the real stage code writing through the real run logger, every call replayed into the real Convex
  functions and read back through Machinery's reads, then fed to the page's model. **No name
  mismatch**: every count and note the page reads arrives with a value — the built page's archive,
  size, tiles, flown span, cells dated, off-season cells and their keys, report path, checks — and
  the only *not reported yet* left is the truth (an assembler before its first write). At exactly 2×
  and 10× the tiles gap and a millisecond past each, the page, the lane, Health and the action bar
  give one answer; Health says *late* for a held stall, by its own vocabulary (core's `runHealth`).
- **What the page says and doesn't, confirmed by the code**: the winter pump isn't held back by a
  build (the build counts the pump's cuts against 25; the pump doesn't count the build's, so the app
  can run a few past 25 for a while); *Mark failed* stops nothing on Fly — not the laptop's run, not a
  Machine; a refusal before a row opens stays terminal-only (G-16).
- **What a fuller version adds** is §11.13 (a row for the build itself, the July offer, the whole Fly
  app from a server listing, refusals before a row, a tiles ETA, the build's spend).
- **Size, measured**: 13,202 lines over 106 files outside `plans/` (`git diff --shortstat
  origin/main...HEAD -- . ':!plans'`: +12,833 −369), about 59% tests, stories, fixtures and the
  recorded snapshots — over the scoping's ~6,600–7,700 and CLAUDE.md's ~5,000. The reason is §11.12's:
  the record and the page are one review boundary; the overshoot is W's page and stories (~5,900),
  R's region-scale proofs (~1,900) and the end-to-end proof (~1,100).

**The independent review (2026-11-29)**, before the PR opened (a reviewer's own read by defect class,
then `/code-review` over the range):

- **A Fly listing could freeze the tiles stage's beat**: `spawn.sh status` (read on every tick since
  R's beats) ran under `spawnSync`, so the event loop — every timer the beat rests on — stopped for as
  long as `fly machine list` took, and for good on one that hung. `flyStatus.ts` reads it beside the
  event loop, gives it up after two minutes and signals its process group.
- **One rule, two answers on a re-run**: the sidebar's tail and Health read the newest stage row,
  the page the worst open row of the build; a killed laptop's open attempt beside a re-run going well
  read *stalled* on the page and *running* (later *ok*) in the sidebar and the rail. `aerialTail`
  judges the newest build whole by core's rule (one more `by_campaign` range of ≤ 50 on `lanes` and
  `summary`); `aerialFactsOf` is the one reading of a row both feed it.
- **Carry on dropped the build's flags**: for a `--states` or `--from-current` build it ran select
  over the whole region, and tiles would then cut all of it on Fly; for a pilot it was always refused
  (no `--cells`). Core's `aerialCommands` takes `narrowed` (a pilot always is): no line runs select;
  the stages after it are given alone (they read the manifest), and the page says why.
- **Verify's verdict and a crash were one state**: the pmtiles reader's check never reached the row;
  a failed verify closed with no report note (so *Checks failed* never showed the report); and a
  verify that threw after one check counted problems read *Checks failed*, its error hidden.
  `closeVerifyRow` closes a verdict with its report, and core's `aerialChecksVerdict` needs it.
- **Smaller**: the build's scope is select's (assemble's whole-region scope flipped a narrowed build's
  kicker); Health titles a stage row by stage and build; *What to watch*'s late minutes come from
  core's pace; between stages says a stage that ran before the last select needs running again; a
  tiles wait after a round names the round's own Machines; a failed later builds read keeps the
  list; the kit lanes never cut a count (rendered at 320 px, the Corpus sidebar's skater surfaces read
  *Dormant · not in campaign 4…* for 411).
- **Left as they are**: a restart inside one assembly leaves the last rate on the row until the new
  one is measured (≥ 5 minutes, and worded *about*); a build of exactly 50 rows says it is capped
  (reading a 51st to tell would break the read's stated bound); the run logger's `convex run` is
  synchronous with no timeout (every loader's, unchanged here).

**The page's polish (2026-11-29, after #210; web only, before the full run).** Found when the page
was mocked into Paper; nothing the pipeline, its image or Convex reads moved.

- **Commands drew in Menlo.** Tailwind's preflight gives `code`, `kbd`, `samp` and `pre` a mono
  stack of their own, so a `<code>` inside a block set in `--family-mono` never inherited it:
  *Your machine* and *What to watch* (and Corpus's *Your machine*) drew in SF Mono/Menlo beside
  Martian Mono. `app.css`'s base layer now sets those elements to `--family-mono`, as `body` is set
  to `--family-sans`; Martian Mono was already self-hosted. The legacy pages' explicit `font-mono`
  (`ConstantCard`, Tuning) keep Tailwind's stack: `--font-mono` stays deferred (the design
  registry's `TAILWIND_DEFERRED`), and those pages are retiring.
- **Outcome printed record keys** (*Spotreads problems*, *Counts work tiles read*). One map,
  `aerialWords.COUNT_LABELS` (`countLabel` for the patterned keys — frames per state, tiles per
  zoom, the assembler's timings), names every count the stages write today; a test fails when a
  core `AERIAL_COUNTS` key or a verify check's problems count has no label, and an unknown key
  still humanizes.
- **A refusal said two ways.** The badge said *Refused*, the *Ended* stat the row's raw *failed*.
  The page now says a state by one function (`stageStateWords`): the table, the badge of a failed or
  refused build, and the stat (`endedWordsOf`, through `HeartbeatStat`'s optional `endedWords`).
  The reason reads as a sentence (`asSentence`: a plain first word capitalized, a period added, its
  words untouched), not in a quote's italics (a `Quote` is someone's words). The stages line breaks
  only after a dot. **The sidebar's tail and Health still say *failed* for a refused build**: the
  lane tail and Health's verdict carry no refusal (`machineryRuns.laneTailOf`,
  `machineryHealth.summary`), so saying *refused* there is a Convex change, left for after the run.
  **Done 2026-11-30** (the founder's second ruling that day, in D370's PR): both say *refused*.
- **Builds-list rows grew a line** where two chips didn't fit (*checks failed* beside *whole
  region*). The kit-candidate `RunRow` keeps its chips on one line of a live chip's height; short of
  room the scope chip gives way, out of sight, as a lane's tag does.
- **Every story showed the tiles log.** Each stage row now draws a log of its own, in the run
  logger's real lines (`stageEvents`: its `start`, the stage's flushes and beats, its close), and
  the stories' fake server refuses in the server's own words (*Someone is already waiting on this
  run.*, mirrored and held to `machineryWrites.ts` by `packages/guards`' `storyRefusals.test.ts`),
  counts a wait from the page's clock, and moves the page when a wait lands and when it is undone.

## What the full run found (2026-11-30)

**Campaign `naip-20261130`, the whole region, on dev**, from the founder's laptop: select → tiles →
assemble → verify, **7 h 24 min** end to end, verified.

- **Durations**: select 3 s (the walk was the reviewed one, copied in; every thumbnail score was
  cached); tiles 5 h 27 min; assemble 1 h 37 min at 44.2 MB/s (H4's floor is ~25), its peak memory
  1,429 MB of the `performance-2x`'s 4 GB; verify 19 min.
- **Fly**: one round; one spawn reported failed that had started anyway (H2's *failed to spawn* that
  isn't one — the Machine ran and landed); a peak of 25 Machines. **H1–H8 all quiet**: no Planetary
  Computer refusals, no slow tile against the deadline, no *late* on any quiet step.
- **The archive**: `dev/naip/naip-summer-20261130.pmtiles`, **223,798,036,199 bytes** (223.8 GB),
  **8,780,822 tiles**; 9,168 cells dated from 140 flights, 2015-08-17 to 2025-09-20; 43 cells
  off-season (as select named them).
- **Storage, measured**: the build prefix (224.9 GB) stays beside the archive until a later
  campaign's cleanup, so ~449 GB is stored, **about $6.70 a month**, not the archive's ~$3.40 alone
  (§6.1, the README).

**The first launch, and why it read *Stalled* (fixed by D369).** The founder's first launch was
stopped by him with a Ctrl-C about three seconds in, during select: he had pasted the start commands
with a trailing `# comment`, which zsh (without `interactivecomments`) complains about. Select took
the signal as every stage does — its campaign lock's handler released the lock and exited 130 — but
its row, opened a second before, was never closed, and **`run-aerial.sh` went on to `══ tiles`**,
which refused for want of a manifest. He re-launched 16 s later, and that run built and verified the
archive. The dead select row stayed open, so the build page, the sidebar lane and Health read the
finished build as *Stalled*, which was the page's rule (an older attempt left open keeps the build
running, so *Mark failed* acts on it; that rule is unchanged here). The founder then ruled that such
a row is *abandoned* once a later run of its stage succeeded (D370, *What the follow-up found*,
below); dev's row was closed by hand the same day, so dev's build reads *Built and checked* either
way.

- **Why the script went on**: on the laptop, `pnpm` is a version-switching launcher (pnpm 10.26.2
  starting the workspace's pnpm 12.21.0), and **it reports 0 when the stage under it is interrupted**
  — measured through the real chain (`run-aerial.sh` → `pnpm` → `tsx` → the stage), with the stage
  exiting 130. `set -e` read a stage that succeeded. Without that launcher in the chain (a `pnpm`
  started under `pnpm test`) the same Ctrl-C ended the script by the signal, as it should.
- **Why the row stayed open**: a row closed only by its loader's own `succeed` or `failed`, and an
  exit by a signal handler (or `process.exit`, an uncaught throw, a `main` that never settles) skips
  both.
- **And a stage busy at the Ctrl-C could lose even its exit**: the stages ran under `tsx`'s CLI,
  which relays a signal to its child and, when the child hasn't answered within about 60 ms, kills
  it with SIGKILL (measured; tsx 4.23.15). A stage inside a synchronous `convex run` at that moment
  — the run logger's calls are synchronous — would die with no handler run, no exit, its row open and
  its lock left behind. The stage scripts now run `node --import tsx src/cli/<stage>.ts`: the same
  loader, no parent process to kill the stage.
- **And a Ctrl-C through `pnpm` arrives twice**: the terminal's, and `pnpm`'s own forward of it a few
  milliseconds later (measured). The campaign lock's handlers were registered `once`, so the second
  met Node's default and could end the stage mid-release or mid-close (seen under load in
  `interruptChain.test.ts`). They now stay registered and act on the first signal only.
- **The fixes (D369)**: the stage scripts run under `node --import tsx`, not the tsx CLI.
  `run-aerial.sh` traps SIGINT, SIGTERM and SIGHUP, and once the interrupted
  stage returns it stops with the signal's status and runs nothing after it, whatever `pnpm`
  reported (`interruptChain.test.ts`: the real chain, Convex and the stage's work stood in, with this
  machine's `pnpm`, with a stand-in that reports 0 as the launcher does, and with select busy in a
  synchronous call at the Ctrl-C; and a SIGTERM to the job and a hang-up, which the log's own writer
  now ignores so the stop line still reaches the file and the status is the signal's). Every run
  logger's row
  closes itself on the process's `exit` — *Stopped by a signal: SIGINT, a Ctrl-C (exit code 130)*
  for a signal a stage turned into an exit, *The process ended without closing its row (exit code
  N)* otherwise — leaving alone a row closed already or marked failed in the console; a second
  Ctrl-C pressed while that close runs is taken and dropped, and the close's calls run outside the
  terminal's process group, so it still lands. Every stage
  CLI runs its `main` through one wrapper (`runCli.ts`) that fails loudly, exit 1, when the loop
  empties before `main` settles (Node would exit 0), so a stage left waiting on nothing never reads
  as done. And every `convex run` is bounded: the logger's calls by one beat (60 s: a hung call costs
  the row one beat, and the stage carries on), every other call by ten minutes (an action's own
  limit; nothing a loader calls is one), each given up with its whole process group killed.
- **What still escapes**: SIGKILL, a power cut, and a signal a loader leaves to Node's default (the
  ETL loaders: Node then ends without an `exit`) — those rows read *running* until the stall rule
  calls them, as before. The logger adds no signal listener of its own: a listener makes a
  synchronous loader deaf to Ctrl-C until it next yields, and most loaders never do.
- **The worker image needs no rebuild for this**: the assembler's bundle (`assemble.mjs`) carries
  the run logger and the new wrapper, but on a Machine no row is opened and the assembler's
  `process.exit(0)` ends it as before; nothing it records (the record's version, its counts, the
  beats) changed. A later rebuild picks the change up. (The Machine runs the bundle with plain
  `node`, so the tsx change doesn't reach it.)
- **The ETL loaders still run under the tsx CLI** (`pnpm --filter @skating/etl load`, and the rest):
  the two that handle a signal themselves (`archive-io`'s downloads, `lake-depth`'s elevation
  snapshot) can be killed by tsx the same way when busy in a synchronous call. Left for a follow-up:
  this change is the aerial build's.

**The loaders' follow-up (2026-11-30, D369 amended).** Measured before moving them, on tsx 4.23.15
and Node 26.13.1, with a real `RunLogger` and stand-in calls:

- **Under the tsx CLI, a loader with no signal handler closes its row on a Ctrl-C** whenever its
  event loop is free: tsx's child preflight hears the signal and, finding no listener of the
  loader's own, calls `process.exit(130)`, so `exit` fires and the row closes *Stopped by a signal*.
  Only a loader inside a synchronous call is SIGKILLed, row open. The bullet above (*the ETL
  loaders: Node then ends without an `exit`*) had that half wrong.
- **Under `node --import tsx` the same loader closes nothing**: no listener, so Node's default ends
  it without an `exit`, free or busy. The move alone would lose the row close the async loaders
  (the fetchers, the merge, the landmark match) have today, and gain nothing for the synchronous ones.
- **A listener doesn't fix it for a synchronous loader**: one with a listener of its own and fifteen
  synchronous calls, sent a Ctrl-C during its third, ran all fifteen, closed its row **succeeded**,
  and only then exited 130. Most loaders are synchronous end to end (`load`, `load-sub-areas`,
  `load-landmarks`, `backfill-cells`, the campaign CLI), so a listener makes a Ctrl-C a no-op there.

So the loaders stay on the tsx CLI, pending a ruling on how their rows close. **`run-corpus.sh`**,
the wrapper that runs them in sequence, now stops as `run-aerial.sh` does: SIGINT, SIGTERM and
SIGHUP trapped, the stop said in the log, the campaign's row closed with the signal's status,
nothing after the interrupted pass (`runCorpus.test.ts`: each signal, through a `pnpm` that reports
0 and one that doesn't; all seven fail on the old script). Before, a SIGTERM or a hang-up closed the
campaign's row *succeeded*, and the log writer died on all three signals (on the Ctrl-C because of
its own `trap '' INT`). A `kill` of the script's PID alone isn't sent to the pass, so the script
stops only once that pass ends on its own. And the script — `run-aerial.sh` too — waits for its log
writer on the macOS system bash (3.2), where bash can't `wait` for a process substitution: it polls
the writer, five seconds at most, so the stop line reaches the file there as well.

## What the follow-up found: an attempt left open, and refused everywhere (2026-11-30)

**The incident.** The full run's first launch was stopped with a Ctrl-C a second into select; the
re-launch 16 s later built and verified the whole archive (*What the full run found*). The killed
select's row stayed open, so the build page, the sidebar lane and Health read a finished, verified
build as *Stalled* for hours — the rule §11's build wrote down (*an older attempt left open keeps the
build running*). D369 makes a process close its own row on exit and on a Ctrl-C; a SIGKILL, a power
cut and a signal left to Node's default still leave a row open, so the console needed a rule of its
own. (Dev's row was closed by hand on 2026-11-30, through the logger's finish, so dev already reads
*Built and checked*; the test fixture keeps the row open, as it was.)

**The founder's rulings (2026-11-30).** **B**: *a still-open attempt that is older than a later
succeeded run of the same stage is abandoned and no longer holds the build* (D370). And **a refused
stage reads *Refused* in the sidebar lane and in Health, as it already does on the page**.

**What was built, and the calls made building it.**

- **One rule in core** (`aerialAbandoned`, inside `aerialBuildState`): the page, `aerialTail` (the
  lane and Health) and the builds list all take it from the one function, so they can't answer two
  ways. `AerialBuildState` lists the rows it let go (`abandoned`) and each stage its attempts' own
  states (`attemptStates`, *abandoned* among them — a stage's newest row never is). Corpus and
  Enrichment don't share it (their verdicts are `campaignLiveness` and `runLiveness`): untouched.
- **A later success, not a later run** (the ruling's words): a later run still open, late, stalled,
  failed, refused or marked lets nothing go, so a doubled stage is still flagged by the worst-open-row
  rule. **The same stage only**: a later assemble's success doesn't let an open tiles row go (the
  only tiles run on record; nothing says it finished). Both are rows of the test table in §11.3.
- **Still heard from, still held**: *heard* is the row's newest `progressAt` (the server stamps it at
  the start and at every write), else its start; a later run must have started strictly after it.
  A row that beat after the later run started, or beats again, holds the build. A fast-check
  property holds it: adding a row still beating past every start of its stage never makes the build
  read better — it reads running, at least as badly as that row alone.
- **The page**: each earlier run is a row under its stage (*Earlier run*), toned by its own state and
  dimmed once closed or abandoned, *Abandoned* with *Left open when a later run finished*. A person
  who picks it gets the action bar with *Mark failed* alone (audited, as any mark); nothing raises
  the bar for it, no *Wait* (its quiet is history). The server still accepts a *Wait* on such a row
  (it is stalled by its own quiet): harmless — a wait on a row that holds nothing changes nothing —
  so the write wasn't taught the build's rule.
- **Refused in the lane and Health**: `LaneTail.state` and core's `HealthWord` widen with
  `refused` (red, ranked beside `failed`; never a cron's word — a cron's refused run stays
  *retried*). The lane's tail is `refused` when the build's phase is (`aerialLaneTailOf`, from the
  same stored note the page reads, `AERIAL_REFUSED_NOTE`, unmarked); Health's verdict comes from
  core's `runHealth` given the refusal. Every reader of both unions handles it: the lane words
  (`laneTailWords`, now typed so a new state fails to compile instead of reading *ok*), the Inbox's
  zero line, the health word tables and the weather and cron words keyed by `HealthWord`. A mark
  still reads *failed* everywhere. *Checks failed* still read *failed* in the lane and Health (not
  asked then; done the same day, *What the loose ends found* below).
- **The review's finds, fixed before the PR**: a picked abandoned run never takes the action bar from
  an open row that needs a hand (late, stalled, held); the *Stages* stat reads the attempt that holds
  a build (two at once: *3 done · select stalled*, never *4 done* beside *Stalled*); Health's laptop
  row says *Refused … its reason is on the build page*, not *slower than usual* (a `default` the
  widening fell into); and Health's day rollup no longer counts an abandoned row as a stalled laptop
  run, judged over the day's own rows of its build as they stood at the day's end (no read added: a
  later run that started after the day couldn't let it go by then, and a re-run that succeeded only
  after midnight hadn't yet — Greptile's find on #217). Left as they are: the day bars count a refused
  stage among *failed* (`cronDays.local` has no refused count; red either way), and a corpus or
  enrichment lane never says *refused*.
- **Considered, and why the rule holds for a stage run on Fly**: assemble's beats are the laptop's
  relay of a Machine's, and tiles' work is Machines', so a laptop that dies mid-stage leaves its row
  silent while a Machine may work on. A re-run of the stage that **succeeded** is the record's proof
  the stage's work is done: assemble's re-run attaches to the running assembler or takes its record,
  and tiles' re-run waits for an earlier run's Machines before it reconciles (§11.1). *Your machine*'s
  stop line and *What's up on Fly* are where a Machine left over shows.
- **No schema or validator change**: everything is read at query time; the views gain fields
  (`attemptStates`), no stored field. The functions changed, so dev needs `convex dev --once` after
  merge.
- **Tests**: core's table and properties (above); last night's five rows, exactly, read built and
  checked at any later clock (core, web) and through the real Convex reads (`machineryRuns.test.ts`,
  and the end-to-end record's new `abandoned.json`); one table over every recorded read — the page's
  badge, the lane's word and Health's — covering refused and every other state
  (`aerialBuildE2E.test.ts`, web).

## What the loose ends found: checks failed everywhere, and the campaign row's close (2026-11-30)

Two loose ends the follow-ups logged, closed in one PR: D370 extended, and D369's amendment extended.

**Checks failed reads *Checks failed* everywhere.**

- **The server could never have said it.** `aerialFactsOf`, the one reading of a stage row the lane
  and Health take (`aerialTail`), left out the row's notes, and verify's report note is what tells a
  checks verdict from a crash (`aerialChecksVerdict`). Only the page's own view added them. So core's
  phase rule alone wouldn't have reached the lane or Health: they'd have read *failed* even with
  `failedAs` wired. It carries the notes now, so the lane, Health and the page read one record.
- **One rule in core for how a failed row ended**: `aerialFailedStateOf` gives *refused*, *checks
  failed* or *failed* (a mark first, then the refused note, then verify's checks verdict), for the
  *Stages* table's row and the build's phase alike. `AerialStageState` widens with `checksFailed`,
  so verify's row says *Checks failed* beside a badge that says it, where it said *Failed* before.
  `aerialFailedAs` hands the phase's word to the lane (`aerialLaneTailOf`) and to Health
  (`runHealth`'s `failedAs`, which replaces #217's `refused` flag: two flags could have disagreed).
- **The words**: *Checks failed* on the page and in Health's row; *checks failed* in the sidebar's
  tail, the builds list's chip and Health's *Every job* state; Health's laptop line *Checks failed 14:06
  · the report is on the build page*; Inbox's zero line *The last run failed its checks*. Rendered,
  the callout and the heartbeat cell read *1 checks failed*, so a count of it now reads *1 failed
  its checks* (`healthWordCounted`, the one place a count meets a word). All of them pass the D3
  list. The *Ended* stat agrees (`endedWordsOf`), though a checks-failed page draws its checks stat
  in that place.
- **Every reader of the widened unions handled**: `LaneTail.state`, `LaneTailState`, `HealthWord`
  (the title and tail tables, the cron and weather words, `cronAtOf`) and `AerialStageState` (the
  stage bar, the stat line, the row's tone). Health's laptop line was a `default` that read *slower
  than usual* for any word it didn't name, *refused*'s old trap. It now names every word, so a
  widening fails to compile there. The rail badge and Health's callouts count by tone, red, so they
  count it with no change. The day rollup and the 7-day bars keep counting it among *failed*
  (`cronDays.local` has no count of its own; red either way).
- **No schema change, no stored field**, and no read added: the notes were already on the rows the
  `by_campaign` range (≤ 50) reads.
- **Tests**: core's table of how a failed row ended (a verdict, a crash, a report with no problems,
  a mark, a refusal, another stage) and a fast-check property over any failed verify (its row, the
  phase and the tail word agree); the real Convex reads in `machineryRuns.test.ts` (the verdict, then
  the same row with no report, then marked); the end-to-end record (`reads.json`'s *checks failed*
  read now carries `checksFailed` on the lane, Health and verify's row, and *built* lists the earlier
  verdict by its own word); the web table over every recorded read, plus one word checked across the
  badge, the table, *Ended*, the lane, Health and the builds list; stories for the lane and Health
  card, dark and light, and the page at full width and on a phone.

**`run-corpus.sh`'s campaign row can't be left open by a signal's timing.**

- **A second Ctrl-C while the row closed killed the close.** `finish` reset the traps and ran the
  close in the terminal's group, so the second press (the usual answer to a stop that seems slow)
  reached `pnpm` and the CLI under it, and the script died with them. The row read *running* until
  the stall rule called it.
- **A signal during the open could lose the row's id.** The open ran in a command substitution in the
  terminal's group: a Ctrl-C after Convex made the row and before the id came back left a row the
  script never learned of, and so never closed.
- **The fix**: the open and the close each run as a background job under `set -m`, which gives them
  a process group of their own on bash 3.2 and 5 alike, with a terminal or without one. The terminal's
  Ctrl-C and hang-up, and a `kill` of the job's group, reach the script but not the call. Ignoring the
  signals in the script alone wouldn't do it, since Node resets any signal disposition it inherits.
  During the close every further signal is ignored; once it's done, a signal ends the wait for the
  log's writer as it always did, so a writer held open by something left running can't make the
  script deaf. During the open, a signal is held, and said once (*stopping as soon as the campaign's
  row is open*), then honored once the id is read: the script stops with the signal's status and
  closes the row it made. Each call has a backstop of 210 s, by the shell's own clock (a test sets it
  lower), past the CLI's own bounds below; reached, the call's group gets a SIGTERM and, 5 s later, a
  SIGKILL, and the script says so. A hung deployment can't hold the terminal.
- **And the campaign CLI meets the script halfway** (the review's find): its calls had the ten-minute
  limit of any `convex run`, and the open printed the row's id only after its log line, so a slow
  deployment could have the open given up after the row existed and before its id came out. Each of
  its calls is now bounded to one beat (60 s), as the run logger's bookkeeping is, and the open prints
  the id the moment the start answers. An open given up later, in its log line, has already left the
  id, and the row is closed.
- **And the backstop ends what the CLI started** (Greptile's find on #220): the script first gave a
  call up at 90 s with a SIGKILL of its group. That could cut the CLI's own bounded calls short (a
  close makes up to three, each up to 65 s with its tee's grace), and the SIGKILL ended the tee
  without letting it end the `convex` command it had started in a group of its own, which then ran
  on, orphaned. The backstop is now 210 s, past the CLI's worst case, and it sends a SIGTERM first,
  which the tee passes on, then a SIGKILL 5 s later. A real-chain case stands a Node tee in for the
  CLI's and checks its command is gone; it fails on the SIGKILL alone.
- **Tests** (`runCorpus.test.ts`, the real script against a stand-in `pnpm`, in its own process group
  as a terminal gives it, each waiting for a marker before it signals): a second SIGINT, SIGTERM or
  SIGHUP while a slow close runs (the close lands, the status is the first signal's, the stop is said
  once); each of the three, twice, during a slow open (the open lands, the hold is said once, the row
  closes with the signal's status, no pass runs); a hung close and a hung open given up at their
  limit, their groups gone; an open given up after it printed the id, its row kept and closed; and
  a close given up whose tee had started its command in a group of its own, that command ended.
  All ten fail on the old script. All 30 cases pass with `bash` 5.3 and with `/bin/bash` 3.2 first
  on `PATH`. The campaign CLI's own tests hold the order (the id before the log line) and the bound
  on every verb's every call. The suite's cleanup never kills its own process group: on the old script the stand-in
  shared it.
- **`run-aerial.sh` has neither hole**: it keeps no row of its own; each stage's logger opens and
  closes its row, and that close already runs shielded (D369). Not measured, and left as it is: a
  signal during a stage logger's own `importRuns:start` could likewise make a row whose id never
  comes back. Such a row reads by the stall rule, and once a re-run of its stage succeeds it is
  abandoned (D370).
