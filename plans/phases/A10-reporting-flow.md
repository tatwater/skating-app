# Phase A10 — Reporting: one sheet, three doors

> **Scoped 2026-09-18; A10-1, A10-2, A10-2b and A10-3 built 2026-09-21.** Founder ask: the reporting flow must feel effortless while
> collecting as much hard data as a skater can give — the least taps, no forced order, the
> author's own voice kept, every report style the community already writes accepted (a one-line
> hazard, a lake writeup, a multi-lake day, a before-and-after-work pair, a drive-by), suggested
> answers a skater can "yep, yep, yep" through without the layout ever moving under them, and a
> post that always lands even with no signal.
>
> **Depends on:** Phase 08 (the recorder + Strava push), A09 (sub-areas as places), A06d + A06e
> (access points, access alerts, solar times), 09a / A05b / A05c (hazard authoring and identity),
> Phase 06 (polymorphic thumbs), A08 (delivery). All landed on dev. **Blocks nothing.**
>
> **Research:** [`research/report-corpus-classification.md`](../research/report-corpus-classification.md)
> — 2,449 community emails hand-classified; 53% contain a report. Every vocabulary and ordering
> call below cites it.
>
> **Decisions minted at scoping:** D186–D200 in [`01-decisions.md`](../01-decisions.md).

---

## Why this exists

Today's `ReportForm` (mobile and web, mirrored) is a single scroll of every field in the schema,
each rendered the way the schema stores it: a datetime picker for when you got off, chip rows for
ice types and surface, a `Single | Range` + `measured | estimated` widget per thickness reading,
one number for snow, a pin for the put-in, a text area. It works, and it is the shape of the
schema, not the shape of a report. The corpus says what a report is shaped like: a quarter of
them are five chips and an access note, a fifth span more than one body or more than one visit,
half locate something by compass or by bay, forty percent give a thickness — but by poke count,
lower bound and "supportable" nearly as often as by a measured number — and **96% never say when
the skater left the ice**, the one fact the whole freshness model sorts by.

The phase replaces the form with a **sheet** that can be filled three ways, wraps per-body reports
in a **Post** that carries the narrative, and gets the hard data out of prose when the author lets
it. It is the last piece of the enrichment era that faces the skater as an author rather than a
reader.

## The shape — Post and Report (D186)

A **Report** stays what it is: one body, one visit, one `skateEndTime`, the hard data, and every
downstream consumer unchanged — body feed, bounties, D56 contradiction, D59 decay, A09 bay
membership, notifications. A **Post** is the new object: the narrative, the photo set, the
ordering, and one or more Reports. The newsfeed and the profile show Posts; the body page and the
map show Reports. A Post **requires at least one Report** — the platform is for reports, and the
email lists remain the place for questions and planning (founder call). Photos are tagged to the
Post *and* to the Report they belong to, so a body page can show its photos without the Post.

That resolves every multi-thing case in the corpus with the same move: the Champlain
circumnavigation is one Post with several Reports (bay membership already handled by A09); the
before-and-after-work day is one Post with two Reports on one body, two end times, and the
freshest-eyes sort just works; a drone flight over the bay is one Post whose single Report is a
scouting observation.

## The sheet (D187)

One scrollable **report sheet**, fixed section order forever, every section collapsing to a
one-line summary once filled, *How was it?* pinned at the top. No wizard: a skater who wants to
put the thickness first scrolls to thickness. The sheet is also the **review screen** after prose
extraction and the **edit screen** after posting — one component, three entrances:

1. **Door one — the chips.** Open on a body, tap through. This is the native format for the
   quarter of reporters who write five-chip reports.
2. **Door two — the page.** The same sheet opened with the prose area focused and everything else
   collapsed below it. Write; the sections fill in as extracted chips (§5) as paragraphs complete;
   scroll down to review. With extraction off, the minimum set (D189) is met by hand.
3. **Door three — the track.** Opened from a finished recording, a pushed activity, a GPX file, a
   parking-lot detection or an unreported skate: bodies, end time, start, put-in, photos-in-window
   and hazards-passed are filled before the skater sees the sheet. The skater's job is *How was
   it?* and anything the track can't know.

**Two tiers of suggestion (D188).** What the author *said* and what someone else *implied* are
different things and the sheet treats them differently:

- **Ghost chips** — suggestions from anything other than the author's own words: other skaters'
  recent reports on the body, the weather, the track's geometry, a prior visit. Outlined, glyphed;
  only a tap makes one solid and only solid persists. Peer suggestions render as one collapsed line
  per section — *"2 people said glass earlier today — same?"* — that expands to ghost chips.
- **Extracted chips** — values a machine read out of the author's own prose (§Extraction). These
  arrive **pre-selected**, marked *from your writing*, with their evidence span a long-press away,
  and **persist unless the author deselects them**. The author already said it once; making them
  say it again with a tap is how reports end up half-complete. An extraction below its field's
  precision floor (§1.4) demotes to a ghost chip — confidence decides the tier. When any extracted
  chip exists, the Post button becomes **Confirm & Post**: one screen lists everything *from your
  writing* — the safety-flavored values first (don't go, suitability, thickness, hazards) — and one
  tap both confirms and posts. Never a tap per chip; always one glance (founder call, 2026-09-19).

Nothing another skater or a model *guessed* is ever stored as this author's observation; nothing
the author *wrote* is thrown away for lack of a tap. The layout never reorders around either.

**One Post button, and a draft.** On mobile, *Post* never fails for lack of signal: it enqueues,
flushes if online, and otherwise lands on the *Waiting to send* screen (§9). *Save draft* stays as
the deliberate "not done yet" — a skater must never face "finish now or lose it" — but it is not
the fallback for no bars. On web there is no queue: a Post with no connection fails with a message
and the draft survives a refresh (§10).

**The freshness window (D199).** A Report's end time may be at most **seven days** before now and
never in the future (the existing clock-skew tolerance stays). The picker cannot offer an older
date; a saved draft, a queued item or an imported track older than the window is refused with a
plain message — at flush too, so a phone that comes back online after a week does not post a
stale report. Editing an existing Report is always allowed. `reportTime − skateEndTime` is stored
on every report and is reviewed after a season before the window is tightened.

**The minimum set (D189)** per Report, engine-independent: a body, an end time, *How was it?*, and
one of {an ice or surface chip, a thickness reading, a hazard}. A scouting Report substitutes
"still open / frozen over / snow-covered" for the last term. Prose alone never posts; with
extraction on, prose usually satisfies the set and the review is a confirmation; with it off, the
same fields are four taps.

## The fields, section by section

Every section below names its storage; §2 carries the schema diff. Imperial in, metric stored
(D25) throughout.

**How was it?** Two axes on one row each (D190): `skateQuality` great / good / fair / poor, and
**suitability** — *don't go* / *experienced only* / *not for beginners* / *beginner-friendly*.
"Don't go"
lives on the suitability axis because it is a claim about *who*, not about "safe" (D3 explicitly
makes don't-go reports first-class). The quality row's left end must never read as safe; the copy
is checked for that.

**How did you see it?** (D191) *On the ice* (default) / *from shore* / *someone told me*. Two taps
to change. Stored as `observedFrom`; the reader-facing card carries it. This is where the corpus's
15% scouting and 9% relay land: three peer values of one provenance field, none of them a kind.
The one asymmetry is in the minimum set — a shore observation may substitute *still open / frozen
over / snow-covered* for a chip it cannot honestly offer, while a relayed thickness is still a
thickness reading, just marked secondhand.

**When did you get off?** (D192) Required. GPS fills it exactly when a track exists. Otherwise a
chip row: **"04:12 PM"** — the minute the sheet was opened, pinned, kept if the draft is resumed
later — then half-hour steps backward, then a date picker bounded by D199. Preselected only when the open time
falls in plausible daylight for the body (A06e's solar times); after dark, nothing is preselected
and the row starts at sunset. `skateEndPrecision: gps | minute | half_hour` is stored; there is
no part-of-day value on purpose. Start time or duration stays optional, same widget as today.

**Ice and surface.** The existing chip rows, plus **where** (D193): after a chip is selected a
small affordance offers *whole lake* / *mostly* / *patches* and the `where` union — a named bay
(A09), a compass **sector** (N / NE / E … / center / near shore, computed from the body's geometry
by `compassPointFor` so "north end" renders as a soft highlight), or a coarse **point** from a tap
on the mini-map (the A05b tap-to-place primitive). Named landmarks ("off Shelburne Point") are a
later ETL (§Later); the union reserves `point` with a `name` for them. Storage widens
`iceTypes: string[]` to `{type, where?, note?}[]`, same for `surfaceTags`.

**Snow** (D194). Three chip rows from the corpus — **coverage** (none / patches / lanes through it
/ mostly / everywhere), **impediment** (didn't matter / slowed me / avoided areas), **drifts**
(none / avoidable / everywhere) — plus optional depth (dusting / ~inches) and *plowed path*.
`snowCoverCm` becomes a `snow` object; the old number backfills as `depth`. Dry-vs-heavy texture
stays in prose for v1 and is watched.

**Thickness** (D195). Quick path: a chip row *under 2 / 2–3 / 3–4 / 4–6 / 6+ / didn't check* with
scope *everywhere I tested* or *at this spot* (a `where`). Precise path: today's readings, with
`THICKNESS_METHODS` widened to `measured | estimated | poke`, a **poke count**
field on `poke` (person-relative; the reading keeps the count and the skater's own inch estimate
separately), a lower-bound-only reading (`minCm` without `maxCm`), and a `supportable |
unsupportable` flag a reading may carry — the skater's word, never ours. Multiple readings, each
with an optional `where`.

**Hazards.** D55 bundling stays. Three additions: (a) *mark one here* — the A05b authoring flow
launched from the sheet with the Report as provenance; (b) **you skated past these** — the track
∩ each active hazard's stored `bbox` footprint, computed client-side over the cached per-body
hazards, yields a tick-through list that files confirmations `via: 'report_flow'` (the value has
existed since D12 with no caller); (c) a `ridge_crossing` passage marker is offered on any
pressure ridge the track crossed; (d) with **no track**, the same component asks *did you see any
of these?* over the body's active hazards — bounded, nearest to the chosen put-in first, the D52
verdicts plus an explicit *didn't go there* so that silence is never a vote. The track version is
the no-track list filtered by the path.

**Access.** Tap your put-in and lot on the mini-map with A06d's known points drawn; *use my
location* if still there; a GPS start point **snaps only within a fixed radius** (D198,
`PUT_IN_SNAP_METERS`, start at 150 m) and otherwise asks. Then optional **condition chips** on the
put-in or lot (D197) — `icy_lot`, `mud_at_launch`, `plank_needed`, `walk_in`, `plowed_trail`,
`snowed_in` — a **separate** `ACCESS_CONDITION_REASONS` set on the same `accessAlerts` row, so
they ride A06d's decaying, corroborated alerts with the Report as provenance without reading as
blockers (a live blocker demotes the launch in directions; a plank does not), plus a one-line
note. This structures "plank needed at the
boat launch" and "pull-off is sheer ice, park on the road" without a new table.

**Photos.** *Photos from your skate* is one tap: a media-library query over the activity window
(±30 min; "same day" as the wider option), EXIF read on device for time and coordinate, plotted
along the path as a local preview *before* anything uploads. The skater picks the subset; the
rest are simply not uploaded — **nothing is ever deleted from the camera roll**. `placeOnMap`
stays the D42 opt-in and is the visible consequence of the preview. A photo can be tagged *this is
a hazard*, which opens (a) above pre-located from its coordinate or its position in the track.
Vision-suggested hazard types are §Later. **Video** is a second pass (§8.3): the same window query
returns clips, but `photos` is image-shaped and video wants a device-made poster frame, a size
ceiling, playback on both surfaces and probably R2 rather than Convex file storage for a
drone-length clip. Drone footage needs no vendor API for that — the DJI app saves clips to the
phone's camera roll, where the window query already finds them.

**Title and prose.** A Post has a **title** — the community's subject-line habit, "Crystal Lake,
Enfield 12/6" — and a body; the sheet encourages both and extraction reads both. Prose is always
available and always the author's; it lives on the Post, not the Report (a Report may carry a
short per-body note). With extraction on it is also door two.

## Extraction (D196)

Prose → structured fields is **author-side**: it fills the author's own sheet, the author reviews
every field with its evidence span before anything persists, and the author is the claimant. It
is not Q9's reader-side digest and does not touch L6. The contract is engine-independent:

```
{ text, bodyCandidates[], subAreas[], sectors[], enums }
  → { reports: [{ bodyRef, visit?, fields: { iceTypes: [{ value, confidence, evidence }], … } }] }
```

Runs as a Convex action over title + body, per completed paragraph (debounced), online only —
offline the prose is kept and the sheet is filled by hand. Each value comes back with a
confidence; at or above its field's floor it is an **extracted chip** (pre-selected, persists
unless deselected), below it a ghost (D188). **Opt-out** is a persisted profile preference; an
opted-out author still gets an *Extract from my writing* button per Post, and their minimum set
is the same four taps. The privacy policy gains a sentence: report text you choose to have parsed
is sent to a model provider for that purpose only.

**Two engines, two stages, built from the start** (both keys are in hand):

- **Stage A — Claude, segmentation.** Haiku 4.5 first, Sonnet 5 if the eval says. Title + body →
  observation *units*: which sentences belong to which body and which visit, plus candidate spans
  — numbers with units, poke counts, compass phrases, named places, clock times. Structured
  outputs against a Zod schema. This is the multi-hop, free-string half: Jev is documented weak on
  indirection and cannot return a string it was not offered.
- **Stage B — Jev, voting.** Per unit, one request fanning out a `noul` over every enum value (ice
  types, surface tags, hazard types, snow facets, suitability, don't-go, `observedFrom`) and a
  `choice` over Stage A's candidates for thickness, snow depth and `where` (the body's bays and
  sectors as options, `none` hatch). Jev returns a calibrated probability per value — the tier
  decision reads straight off it, and a value it was never offered cannot appear.
- Both behind one `Extractor` interface; a Claude-only extractor exists too. The eval runs both
  per field: if Claude-only matches Jev on the enums, Stage B is not earned and is dropped.
  Cost is under a cent per report either way; latency is two round trips, ~2–4 s per paragraph.
- `ANTHROPIC_API_KEY` and `TYPESAFE_API_KEY` live in the Convex dev env; their `05-accounts` rows
  land with §5.1, when code first reads them and `credentialsRegister.test.ts` demands the rows.

## The corpus replay (D200)

Three seasons of community email, replayed into a **dedicated replay deployment** as Posts and
Reports by fake authors on the dates they were sent — never on the shared dev deployment, where
the alpha crew would be reading other people's words under invented names (the L5 line, whatever
the byline says). Two things it buys, in order of value:

1. **A populated world.** Decay, seasons, weather-since, contradiction settling, bounty
   fulfillment and the freshest-eyes sort were all built against a handful of test reports. The
   replay gives every one of them 1,300 real reports across three winters to be judged on, and the
   founder a feed that feels like a season.
2. **The coverage check.** For every email with a report in it, the extraction pipeline (§Stage A +
   Stage B) produces the Post and its Reports *and* a **miss list** — anything the author said that
   the contract has no slot for. The miss list is the "pause and decide" list the founder asked
   for, generated in an hour rather than a season. The question it answers per email is the one
   that matters: *could this person have conveyed what they wrote through our components?* Not
   whether they would have tapped it.

Mechanics, all of which exist or are one internal function away: `REPORT_SOURCES` has carried
`imported` since Phase 02 (Q8's inbound-bridge shape); an internal `posts.importBackdated`
bypasses D199 and stamps `reportTime` from the email date; fake profiles via the Clerk CLI on a
replay Clerk instance (or profile rows with a synthetic subject — a call at build); the weather
archive already reaches past 92 days (D153); hazards in prose become hazards on the body located by
`where`. The replay deployment is disposable — wiped and re-run whenever the contract changes —
and its data never migrates anywhere.

## Built record — A10-1 (2026-09-21, `phase-a10-reporting-flow-1`)

§1 (the eval and the contract), §2.1–§2.3 (the schema, widened → deployed → backfilled → narrowed
on dev) and §3 (the core sheet model), in twelve commits off `main` at `b6ced1de`. Suites at build:
core 2,858 · convex 1,698 · extraction 24 · web and mobile unchanged and green. Dev backfilled:
`reports.backfillA10Shapes` lifted 2 rows, `posts.backfillFromReports` created 2 Posts. **Prod is
deferred, as for every phase since A01.** Eval spend: $8.3 of the founder's $20 (Haiku $2.1,
Sonnet 5 $6.2 including 28 failed calls); Jev $0.053 for 310 requests / 2.0M tokens — a blended
2.7¢ per MTok, ~40× under Haiku's input rate (founder, from the console).

### What shipped, by workstream

- **§2.3 the vocabulary** in `@skating/core` (`OBSERVED_FROM`, `SUITABILITIES`, `SIGHTINGS`,
  `SKATE_END_PRECISIONS`, `SNOW_*`, `THICKNESS_METHODS` + `poke`, `THICKNESS_SCOPES`,
  `WHERE_EXTENTS`, `SECTORS`, `ACCESS_CONDITION_REASONS` disjoint from the blockers) and the `where`
  union as one object (`where.ts`). `06-data-model.md`'s register and its guard test cover them.
- **§2.1–§2.2 the schema**: `posts`; `reports.postId` / `putInId` / `skateEndPrecision` /
  `observedFrom` / `sighting` / `suitability` / `snow` / located chips / widened readings;
  `photos.reportId`; `accessAlerts.reportId` + `idempotencyKey`. `validateReportInput` accepts the
  pre-A10 input shapes forever and normalizes at the contract; `minimumSetGaps` is D189 as a pure
  check. Every reader goes through `iceTypeKeys` / `surfaceTagKeys`; the server DTOs keep the key
  arrays, so the clients changed by one call each.
- **§3.1** `reportSheet.ts` — the reducer: fixed sections, fill and summaries, the three tiers, the
  touched-field rule, the sequence guard, the sheet's own `observedFrom` default that yields to the
  author's prose, `confirmList` safety-first, `toReportInput`, `sheetGaps`.
- **§3.2** `sectorGeometry.ts` — wedges + `middle` partition, `near_shore` overlapping, cast from
  the interior point and clipped with turf; fast-check over six real dev outlines (a committed
  fixture: Willoughby, Morey, Dunmore, Shelburne Pond, Waterbury Reservoir, Curtis Ponds).
- **§3.3** `endTimeChips.ts` — the pinned minute, the local half-hour ladder, solar gating, the D199
  predicate; fast-check across both 2026 DST transitions and the week boundary.
- **§3.4** `passedHazards.ts` — bbox prefilter, footprint distance, segment crossing for linear
  hazards; **§3.5** `photoWindow.ts` — the padded window, the same-day option, EXIF-then-path
  placement.
- **§1.1** `packages/extraction` — the contract (types + Zod, misses first-class), `Extractor`, the
  floors table, and three engines: Claude-only, Stage A (segmentation) and Stage B (Jev voting).
- **§1.2–§1.4** the harness under `training_data/tools/eval/` (gitignored): the stratified sample,
  the runner with a dollar cap, the recall-tier and value-tier scorers, the floor sweep, the label
  drafter, and `review.html` for the founder's pass.

### What the eval found — first run, provisional

The 147-email stratified sample (≥ 15 per report kind, seed 20260921) plus 60 non-report emails
for the recall tier's false positives. Three engines: Claude-only Haiku 4.5, Claude-only Sonnet 5,
Claude Haiku + Jev. Value labels are **Sonnet's draft, unverified** — the founder's pass through
`review.html` is what turns these into floors that ship.

| engine | ¢ / email | mean latency | has_report F-score | hazards F-score (recall tier) | thickness F-score | poke F-score |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| claude-only Haiku 4.5 | 0.64 | 4.4 s | 93% | 83% | 88% | 93% |
| claude-only Sonnet 5 | 4.22 | 37.4 s | 99% | 89% | 86% | 100% |
| Haiku + Jev | 0.49 + Jev | 4.6 s | 96% | 84% | 83% | 96% |

- **Sonnet is 7× the cost and 8× the latency of Haiku** for a few points of precision, and 28 of
  147 calls failed on output length (`max_tokens` at 8,192 — raised to 16,000; three still fail on
  journal-length emails). Not the sheet's engine.
- **Jev's calibrated probabilities separate; Haiku's self-reported confidences mostly do not.**
  Against the draft labels, Haiku's confidence reaches the target precision on one field
  (`iceTypes` at 0.90); Jev reaches it on `iceTypes` (0.93 → 81%, 121 values), `surfaceTags`
  (0.99 → 82%, 38), `hazards` (0.98 → 94%, 17) and `accessConditions` (0.66 → 80%, 10). **Stage B
  is earning its place on the enums** — the plan's drop condition ("Claude-only matches Jev") did
  not hold on this run. Thickness reached 90% at 0.98 on one pass and lost it on the re-run with
  support exactly 10; no floor.
- **The two Claude engines disagree on ~40% of values** (712 of 1,474 drafted values contested
  between Sonnet and Haiku), and only a tenth of that is report-splitting (visit numbering, "the
  Broads of Newfound" as its own body). That is the case for the verification pass in one number:
  precision against a draft is precision against Sonnet's opinion.
- **Jev is noisy below 0.5 and over-fires on `thin_ice`, `ridge_crossing`, `supportable` and the
  snow facets** (a `noul` at 0.3 for every hazard type on a long unit is common); the floors
  absorb it, but the sheet must never show a below-floor Jev value as anything but a ghost.
  Jev's infrastructure returned 503 / 529 on 7 of 147 calls — the pipeline needs a retry.
- **Haiku over-returns `quality`, `supportable`, `endTime` and same-day visits** on the recall
  tier (supportability precision 7%: it infers "held me" where the author gave no word; end-time
  precision 39%: it turns "this morning" into a clock time despite the prompt). Prompt work for
  A10-4, measured against verified labels.
- **The miss list is already informative** on three emails: air temperature, crowd size, snow
  texture ("unbonded drifts"), time *on* the ice, "the surface changed color as the sun set" —
  every one a real slot the sheet lacks, exactly what D200 wants at corpus scale.

**Provisional floors** (`PRECISION_FLOORS`, `basis: 'provisional'`): `iceTypes` 0.93,
`surfaceTags` 0.99, `hazards` 0.98, `accessConditions` 0.66 from the Jev run; everything else a
ghost. Nothing ships to a skater on a provisional floor (A10-4 checks `basis`).

### Deltas from the plan — read these before extending

1. **The §1.3 cache warning was misdiagnosed** — the prefix order was right; Haiku 4.5's minimum
   cacheable prefix is 4,096 tokens and the prompt was ~800. Corpus-scale passes use the Batch API.
2. **Sectors: `middle`, and `near_shore` overlaps** (founder, 2026-09-21; D193 amended). The eight
   wedges + `middle` carry the partition property; `near_shore` is a band.
3. **The narrow happened in A10-1**, not A10-5: `iceTypes` / `surfaceTags` are objects only and
   `snowCoverCm` is gone from the schema. The old forms keep working because the *mutation args*
   stay wide and the validator lifts the bare shapes — the dual-write validator §2.4 budgeted is
   the contract, not a second schema. The old forms' edit path was lossy for everything the sheet
   adds (a chip's `where`, the snow facets, a poke's count, the vantage, the suitability) until the
   PR #71 review: `reportFormFromReport` now carries all of it through `ReportFormState.carried`
   and `buildReportInput` re-emits it, restoring the form's own round-trip contract. Client-side
   rather than in `reports.update`, because the server cannot tell "this client has no control for
   it" from "the author cleared it" — only the client knows. Both forms also offer only
   `FORM_THICKNESS_METHODS` (no `poke`): they have no count field, so a poke reading could never
   validate from them. **Installed clients are not a migration concern here:** prod has never been
   initialized and the one APK is the founder's EAS preview, rebuilt from the branch, so the read
   APIs return the stored objects with no compatibility shim (which would also block §12.1).
4. **A structured-output schema with fourteen typed lists is "too large"** (Anthropic 400: the
   compiled grammar); the Claude wire shape is one flat `values` list with a `field` discriminator,
   and the wrapper validates enum-shaped strings against the vocabulary so an unknown value is a
   `miss`, not a failed parse.
5. **Jev `noul` answers carry no confidence** — the probability is the number (D196 note). Jev
   has no TypeScript SDK; the client is one `fetch`.
6. **A sighting needs a vantage off the ice** in both engines' mappings, mirroring the validator —
   Sonnet returned `sighting: frozen` for on-ice authors 91 times before the gate.
7. **§12.3 named**: the water-body map on feed cards and on the sheet, with A10-2.
8. **The `reportSheet` reducer keeps a `defaulted` flag** on the sheet's own `observedFrom: on_ice`
   chip: solid (serializes) but steps down to a ghost when the author's prose says otherwise — a
   default is what stands until someone says so, and the author counts.

### Owed

- The founder's verification pass (`training_data/google_group/eval/review.html`) → verified
  floors; A10-4 is gated on `basis: 'verified'`.
- A retry on Jev 503 / 529 in the pipeline, and Stage B's per-unit requests in parallel; the
  recall tier over the full 2,449 via the Batch API when the corpus replay (A10-2 §1.5) needs it.
- `photos.reportId` is now written by `reports.create` / `reports.update` beside the list it
  mirrors (`syncReportPhotoLinks`), and a photo another report claims is refused at the write —
  so `posts.create` (A10-2) inherits one photo, one report, rather than having to establish it.
  The backfill returns `photosShared` for any legacy pair that broke the rule (none on dev).
- Two seams the self-review found for the next PRs: `ExtractedWhere.placeName` is structurally a
  core `Where` with nothing set, so the sheet must map it to `point.name` when it applies an
  extraction (A10-4), never pass it through; and `accessAlerts.reason` still narrows to the blocker
  set until §7.2's write path lands (A10-2).

## Built record — A10-2 (2026-09-21, `phase-a10-reporting-flow-2`, PR #72)

§2.4 (the plumbing: `posts.create`, moderation, purge, export, the feed), §7.2's server half, §9.4,
§12.1, the `showPutIn` switch that had waited on a local branch since 2026-09-20, and PRIVACY.md's
sentence about it. Eighteen commits off `main` at `8c53098c`, ~6,600 lines over 91 files. Suites at
build: core 2,905 · convex 1,730 · web 573 · mobile 112. No data runs; the schema change (`accessAlerts.reason` widens) needs a
`convex dev --once` before the app is used against dev.

**Deferred to A10-2b by the founder's size rule** (this PR is ~6,600 lines with the switch; 9k was
too many): §9.1–§9.3 (the queue reshaped around Posts, D55 ids in the draft, *Waiting to send*),
§12.2 (aggregates learn `where`), §12.3 (the water-body silhouette on cards and the sheet), and the
profile history as Posts. §1.5 (the corpus replay) waits on the founder's eval review — the engine
decides what the pipeline stores — and ships with its run, `posts.importBackdated` included.

### What shipped, by workstream

- **§2.4 the write path** — `lib/reportWrite.ts`: `createReportRow` writes one Report with its
  hazards, photos, bay membership, track link and side effects; `createPost` gates the author
  once, dedups on the Post's key, validates the title and prose (`validatePostInput`, bounds in
  core), inserts the Post first so each member is **born with its `postId`**, writes the members
  in the author's order, and fills `reportIds`, `latestSkateEndTime` (the max) and `photoIds` (the
  ordered union — `postPhotoIds`). `reports.create` is the one-Report form of the same path and
  stays until A10-5 removes the last pre-sheet form; its key is both the Post's and the Report's.
  A Report's own key is stored and a reuse refused, never shared.
- **§2.4 the create-only rules** — `assertMayPost`: D199's window, then D189's set, per Report,
  after its hazards are filed and before the Post is written; a throw rolls the transaction back.
  The three sentences live in core and the pre-sheet forms ask them client-side
  (`formCreateRefusal`) before posting — never on an edit, never on *Save draft*.
- **§2.4 moderation** — `post` is a flag target and a moderation target. Hidden or removed
  cascades to every visible member with an audit row each (`cascadedFromPostId`); a Post restore
  brings back only what that cascade took down. `applyReportStatus` is the one place a Report's
  verdict moves its counter, body card, bay join and Post sort key. **Zero visible members hides
  the Post as a stored fact** (`derivePostVisibility`, audit row `derivedFromReportId`), and a
  member restore brings a Post hidden *that* way back — the feed's gate stays in the index.
- **§2.4 purge, export, sweeps** — `contentPurge` gains `posts` first (title + body, aged on
  `latestSkateEndTime`); `reportRedaction` now also clears a located chip's `note` (missed since
  A10-1); `dataExport` enumerates `posts`. The photo sweeps add no `posts` arm on purpose — the
  album is derived from the members — and say so where each argues its completeness.
- **§2.4 / §12.1 the feed** — `posts.listFeed` replaces `reports.listFeed`: Posts paginated on
  `by_moderation_and_latest_skate_end_time` with the season bound in-range, then a `PostCardData`
  per Post: the words over the members the viewer's filters matched, in the author's order, the
  members the filters hid counted (`omittedCount`), the members a moderator hid neither shown nor
  counted, a Post with nothing to show dropped. The card builder and the narrowing moved to
  `lib/feedCards.ts`, shared with the offline cache and the recommended strip. `FeedCardData` gains
  `suitability`, `observedFrom`, `sighting`.
- **§12.1 the cards** — `PostCard` on both surfaces over one `buildPostCardView`: the author's
  words (who, when, title, prose clamped with the rest a tap away in place) over one `FeedCard` per
  Report, each a button to that Report; two or more lakes get a hairline rail with a mark per
  lake, the day's itinerary in the author's order; a legacy Post (one Report, no words) draws no
  header and *is* the card it always was. The report card leads with the author's suitability
  ("Don't go" in the warning treatment), shows the vantage only off the ice, and a sighting.
- **§12.1 the details** — both ReportDetails: the same axes; each chip with its `where` in words
  (`describeLocatedChip`, lifted from the sheet reducer, compass words not letters; `reports.get`
  returns `bayNames`); snow in one line (`describeSnow`, shared with the sheet); the Post's title
  and prose over the data and the other lakes of the day one tap away (`posts.getForReport`).
- **§7.2 the server half** — `accessAlerts.reason` widens to `ACCESS_REASONS`; `create` takes the
  author's own `reportId` (theirs, about this body) and the queue's `idempotencyKey`;
  `blockedIds` is built from the blockers alone; one label map in core replaces two client copies
  that would have rendered a plank as "Access problem". The pickers still offer the blockers only —
  the conditions' door is the sheet (A10-3).
- **§9.4** — the queue asks the create-only rules at flush **before the uploads**; a server
  refusal parks the draft with the server's sentence (`flushErrorMessage` reads
  `ConvexError.data`), not the wire form; `UnreportedSkates` stops offering a skate outside the
  window.
- **The `showPutIn` switch** (Phase 04 debt) — rebased onto A10-1 (two additive conflicts) and
  landed as the first two commits; PRIVACY.md now describes it.

### Deltas from the plan — read these before extending

1. **`reports.create` stays** as the one-Report form rather than being deleted: both pre-sheet
   forms and ~180 test call sites use it, and one path underneath makes the two entrances one rule.
2. **No version gate on D189/D199** (D189, D199 amended): the fixtures that posted notes-only or
   January-dated reports spread a minimum-set constant nothing downstream reads (`suitability` +
   `glass`) and post at a fresh time; an aged fixture moves the clock for the write.
3. **The Post's album is derived**, so "one writer keeps three fields from drifting" became
   `syncPostPhotos` (the union) + `syncReportPhotoLinks` (the back-link) — and the sweeps needed
   nothing. `lib/postPhotos.ts` became `lib/postSync.ts`, with the sort-key writer beside it.
4. **"Zero visible Reports ⇒ not shown" is stored** (D186 amended) — the read-side rule alone would
   have re-opened the `isDone: false` short-page problem the in-index gate exists to close.
5. **`refreshPostLatestSkateEnd` keys on visible members** — a Post whose freshest Report a
   moderator hid sorts on the freshest one a reader can still see.
6. **The body page already shows several latest Reports** (`listByWaterBody`, paginated); §12.1's
   "several, not one" needed no change there. The profile history stays per Report until A10-2b
   renders `PostCard`s.
7. **Notifications needed no change**: a multi-body Post enqueues one candidate per body, which is
   what a favoriter of one body should hear; the tap target was already the Report.

### Owed

- `convex dev --once` on dev before the app is used (the `accessAlerts.reason` widening).
- ~~A10-2b: §9.1–§9.3, §12.2, §12.3, the profile history as Posts.~~ Built, stacked on #72.
- **§7.2's client half (A10-3) must decide the cap:** conditions and blockers share
  `MAX_ACCESS_ROWS_PER_BODY` (64) on `by_water_body_status_expires_at`, so a lake with many live
  "plank needed" rows could push a live "gate locked" out of the window `blockedIds` is built from.
  Nothing writes a condition until the sheet does; a reason column in the index or a second bounded
  read for the blockers is the fix, and it lands with the first writer.
- The replay PR (§1.5) after the founder's eval review: the deployment (a `skating-replay` project
  is the recommendation — preview deployments auto-delete after 5 / 14 days), the snapshot import,
  `posts.importBackdated`, the runner and `replay-summary.md`.

## Built record — A10-2b (2026-09-21, `phase-a10-reporting-flow-2b`, PR #73 stacked on #72)

The half the size rule split off A10-2: §9.1–§9.2 (the queue around Posts, D55 offline, *Waiting
to send*), §12.2 (aggregates learn `where`), §12.3 (the silhouette, D203), and the profile history
as Posts. Nine commits off `-2`, ~2,900 lines over 44 files. Suites at build: core 2,947 · convex 1,733 · web
576 · mobile 112. No schema change, no data run.

### What shipped, by workstream

- **§9.1 the queue is Posts** — core `draftQueue.ts`: `PostDraft` (the words plus one or more
  `ReportDraft`s, each with its own key, body, form, photos, track and `hazardRefs`) flushed by
  `flushPost` as one `posts.create`. Every Report is resolved, validated and held to the create-only
  rules before any Report uploads; then the uploads; then one create — one bad leg parks the whole
  Post, named by its lake, and a sound first leg spends nothing on it.
  `postDraftFromLegacy` lifts a pre-A10-2b row; the mobile store's fourth migration runs it row by
  row under the `post` kind (tested against real sqlite). The pre-sheet form saves a one-Report
  Post and edits a Post's first Report; the sheet (A10-3) edits them all.
- **§9.1 D55 offline** — `hazardRefs` carry a server id or the queue's local id; the bundle prompt
  offers the phone's queued hazards beside the server's (`local:`-prefixed); the flush resolves a
  local ref through the hazard queue, which now **keeps a flushed hazard's row** (`done`, with
  `hazardId`) while a draft points at it and sweeps it after (`removableHazardItems`) — the rule a
  flushed track's row already followed. A bundled hazard is the observation the minimum set asks
  for at flush. Online, a checked hazard still in the queue is **flushed at submit** and attached
  by the id it lands with (`resolveBundledHazardIds` over `resolveQueuedHazardId`); one that cannot
  be sent stops the post with a sentence (`UNSENT_HAZARD_REFUSAL`), never a silent omission.
- **§9.2 *Waiting to send*** — the Report tab's queue: the signal state in one sentence from core
  (`WAITING_TO_SEND_COPY`; offline: "…it's safe to close the app"), hazards first, then the Posts
  labeled by title or lakes (`postDraftLabel`), *Sync now* only with signal.
- **§9.3** — nothing to build until extraction exists (A10-4); the prose already rides the draft
  (`PostDraft.title` / `body`).
- **§12.2 aggregates learn `where`** — `whereOverlaps` / `whereCoversBody` in core. Corroboration
  (`shareIceType`) needs a shared type *about the same water*; the contradiction test keeps the
  by-key reading (a shared type anywhere keeps a pair out of the queue); the recommended bar wants
  black ice claimed of the lake — not one bay, one sector or "patches". Feed filters stay
  by key on purpose: black ice in the north is black ice on the lake.
- **§12.3 the silhouette (D203)** — core `bodySilhouette.ts` (payload, ring simplification to a
  240-point budget, the equirectangular fit, the SVG path builders; fast-check over the fit, the six
  real outlines over the budget); the server builds the per-body half once per page in
  `bodyInfoFor` from the polygon the card read already carried and the per-report half in
  `toFeedCard` (put-in only when the viewer may see it, the skate trimmed under D58's clip, the
  first located chip's `where` — its sector and its bay together, never one chip's sector beside
  another's bay); `BodySilhouette` on web and mobile draws the same paths. The card's right column
  is the time over the silhouette.
- **§12.1 the profile history** — `getPublicProfile` returns `posts: PostCardData[]` through the
  feed's `toPostCard`, bounded in Posts *and* in member Reports hydrated (one number, cut at a Post
  boundary); both profile pages render `PostCard`s.

### Deltas from the plan — read these before extending

1. **The silhouette is computed per page, not stored** — the body doc's polygon is already in the
   card's read, so simplifying it costs CPU and no bytes; a stored `cardRing` would have meant a
   backfill plus five writer sites. If a profile ever says otherwise, the per-body half is one
   function and can move to the row.
2. **The card carries the skate's path** (the founder's "the report track is static") — simplified
   to the same budget, D58-clipped for a stranger. The plan's §12.3 named only the put-in and the
   sector.
3. **A flushed hazard's row is kept, not deleted** — the plan said "the ids must ride the offline
   draft" and left the resolution unsaid; keeping the row with its server id is the same rule the
   track queue already had, and the sweep is the same shape (`sweepHazardItems` beside `sweepTracks`).
4. **Contradiction stays by key** while corroboration reads `where` — asymmetric on purpose: fewer
   awards for different places, no more flags for them.
5. **The flush resolves hazard refs before the create-only check and the uploads** (self-review),
   so a ref that comes back empty cannot pass the minimum set and then fail the create after the
   photos were spent; a hazard flushed on demand this way frees its photo files like one flushed by
   the drain (`flushOneHazard`).
6. **Reopening a draft applies its saved bundle choice** as the opt-outs once the candidates load —
   the last explicit choice wins over D55's pre-checked default, including for a hazard that synced
   in since. A call made at build; say so if the default should win instead.
7. **The bundle window is one rule** (`bundleWindow` in core): the prompt's queued candidates and
   `hazards.listBundleCandidates` read the same skate-window-or-24-hours.
8. **An online post flushes a checked queued hazard at submit** (PR #73 review). The build had it
   silently unattached — "no id yet, posts on its own" — which lost the author's explicit, shown
   choice (D55: never silent) whenever a transient sync failure or an unfinished drain left the row
   without a server id. Now the form asks the queue for the id, flushing the row if it must, and a
   hazard that cannot go stops the post with what to do; the posted form then runs the drain's
   sweep (`sweepFlushedHazards`) so the spent row is not re-offered to the next report on the lake.
   The draft path is unchanged. Because the submit and a reconnect drain can now reach one row
   together, every per-hazard flush runs through one keyed guard (`createKeyedSingleFlight` in
   core): a second caller joins the flush already running, and one that arrives just after it
   settled is handed the row's server id — never two uploads of one hazard's photos.
9. **The flush checks every leg before any leg uploads** (PR #73 review): two passes over the
   Post's Reports, so a two-lake Post whose second leg is stale or under-observed spends none of
   the first leg's photos. The on-demand hazard flush stays in the first pass — it is not an upload
   spent on this Post, and the minimum-set count needs it.
10. **The silhouette draws one chip's `where`, whole** (PR #73 review): the first located chip's
    sector and bay together, never a sector from one chip beside a bay from another — a wash and a
    ring that composed "the south end of North Bay" out of "black ice, south" and a reading in
    North Bay was a place no one claimed.
11. **The profile history is bounded in Reports, not only Posts** (PR #73 review): the fifty-Post
    window could hydrate five hundred cards (a Post is up to ten), each with every thumbnail URL —
    `photoIds` has no per-report cap on the write path. One number bounds both, cut at a Post
    boundary. A paged history is the next step if a profile ever wants more than the window.

### Owed

- A10-3 device pass of the queue: a two-lake Post saved offline, a queued hazard bundled, the
  *Waiting to send* line with airplane mode on and off.
- The A10-3 sheet edits every member of a Post draft; the pre-sheet form edits the first.

## Built record — A10-3 (2026-09-21, `phase-a10-reporting-flow-3`, PR #75 stacked on #73)

§4.1, §4.3, §4.4, §6 and §7 — the mobile sheet, every door but GPX and the parking-lot detection —
plus what the kickoff added: held drafts (D204), author edits with history and author deletes
(D205), the weather beside the end time, the A10-2 owed alert cap, and `putInId` written at last.
Founder calls at the kickoff, all settled before code: one full-screen sheet for every door (the
drawer routes to it, never a form inside it); the Reports tab *is* the sheet, Drafts and *Waiting
to send* behind its header; a draft never auto-posts; the end time fetches that hour's weather and
a start shows the whole run; D52's verdicts + *didn't look*; no moderator put-in authoring exists
(a feature doc, `features/access-point-authoring.md`, and the proposal queue is *derived* from the
reports' points); no adding a Report to a Post; no Figma mocks — built to taste with the design
skill, to be re-skinned. Suites at build: core 2,967 · convex 1,742 · web 573 · mobile 122. One
schema change (`contentRevisions`, additive) and one enum widening (`author_delete`): a
`convex dev --once` before the app is used against dev.

### What shipped, by workstream

- **§4.1 the sheet** — `apps/mobile/src/components/sheet/`: `ReportSheet` (the page: the words at
  the top at most ~30% of the screen, one `ReportSections` stack per lake, *+ another lake* / *+ an
  earlier visit*, *Save draft* / *Post*; *Cancel* / *Save changes* on the edit door), `SheetSection`
  (the fixed-order header row with its one-line summary; collapse is the author's tap, never the
  sheet's — a section that auto-collapsed after the first chip would yank the row the next chip is
  on), `SheetChip` / `ChipRow` (the three tiers drawn: solid filled, ghost dashed with a `+`,
  extracted hollow with a ✎ — A10-4's tier exists on screen already). The state is a module store
  (`sheetStore.ts`) over a pure model (`sheetModel.ts`, tested): the Post sheet over core's Report
  sheets; the doors; the draft round trip incl. a lifted pre-sheet `form` draft; the refusals
  before Post (the set's gaps, then the validator's shapes, then the window), each Report named by
  its lake. The doors (`sheetDoors.ts`) read the device: GPS → the cached lake (else a body-less
  sheet with the coord, resolved at flush), the queued track's window stamped `gps` and its start
  snapped (D198), the unreported skate's path from the author's own list, the dwell (Phase 09b),
  the draft, the published Report and its Post's words.
- **§4.2 the doors** — the drawer's *Add a report*, the finished-skate card, the unreported list, a
  draft, a published Report's *Edit*, and the tab; the old `?track=` / `?activity=` on `/water/[id]`
  redirect to the sheet so a notification still lands. `ReportForm` and `draft/[id]` are gone on
  mobile; web's form stays for A10-5. **The search door landed here** (`BodyPicker`: the catalog's
  search online, the lakes this phone has viewed offline) because §4.3 needs it.
- **§4.3 multi-Report Posts** — one section stack per Report with the lake's name and silhouette as
  its header; a lake added after the last, an earlier visit right after its source on the same body;
  never the last one removed (D186); the put-in switch carries to the next lake.
- **§4.4 peers** — `peerSuggestions` / `peerLine` in core over the body's recent cards (the
  `recentCardsForBodies` read the drawer already makes; the offline report cache when it is not
  back); one collapsed line per row, the values as ghosts, once per body.
- **The sections** — *How was it?* (D190, *don't go* in the warning fill); *How did you see it?*
  (D191; the sighting row only off the ice); *When did you get off?* (D192: the pinned minute, the
  half-hour ladder, the picker bounded by the week, daylight preselect, the GPS chip from a track;
  a start time or a duration; **the archive's weather for the hour under it, the whole window with
  a start, *Not what you saw? Correct it* storing `source: 'user'`**); *Ice and surface* with the
  `where` affordance under each selected chip (`WherePicker`: mostly / patches, the bays, the
  compass sectors + middle + near shore + head / mouth in a bay, a point tapped on the silhouette);
  *Snow* (D194; the depth as chips — a dusting, ~1"…~12" — and *plowed path*); *Thickness* (D195:
  the band row stored as one `estimated` reading per band, the scope, precise readings — a number,
  a range with either end optional, pokes with the skater's own inch guess — the method, *held me*
  / *didn't hold*, a where per reading); *Hazards* (below); *Access* (below); *Photos* (today's
  pipeline, held on the sheet until Post copies them into the draft's files; §8.1's window query
  is A10-4); a per-lake note.
- **§6 hazards** — *Mark one here* hands off to the map's `HazardCapture` (`requestHazardCapture`
  on the map context; the capture places by map tap when the skater is not on that ice, since a
  GPS fix from the couch would drop the pin on the couch, and returns to the sheet on Done; the new
  pin arrives as a D55 bundle candidate). The D55 prompt as it was, its saved choice applied to a
  reopened draft. The tick-through: **you skated past these** over the track ∩ each active
  hazard's footprint (`passedHazards`, §3.4's first caller, with *you were in it / you crossed it /
  N m off*), else **did you see any of these?** over the body's active hazards nearest the chosen
  put-in (bounded to eight), the author's own pins excluded; the three D52 verdicts + *didn't
  look*; only an answer files, at Post, through the hazard queue as `via: 'report_flow'` (D12's
  second bullet, built) — observed at the end time. A crossing's *still there* reads *crossed here*.
- **§7.1 the put-in picker** — the silhouette, larger and tappable (`LakeMap`; core gains
  `Projection.fromXY`): A06d's launches as named dots (the nearest four as chips too), lots as
  squares, a tap on a dot chooses, *somewhere else* takes a tap on the water as the report's
  `point` with no `putInId`, *use my location* is the offline path; a track door snaps its start
  inside `PUT_IN_SNAP_METERS` before the sheet opens. `reports.putInId` is written from here —
  checked with the body in hand (`assertPutInOfBody`: live, this lake's), a string at the wire
  like core's input, last-write-wins on an edit.
- **§7.2 the client half** — the condition chips against the chosen put-in, or the lot for the
  lot-shaped reasons (`icy_lot`, `snowed_in`, `plowed_trail`) when one is chosen, plus a one-line
  note; filed **after the Post creates** with the Report as provenance, one idempotency key per
  reason, checkpointed on the draft; a server refusal on one (a launch hidden since) is skipped, a
  network failure retries through the idempotent create. **The owed cap** (A10-2): the live-alert
  reads take blockers and conditions as separate pages over the same index range, so a lake of
  planks cannot push a locked gate out of `blockedIds`; the test fails without the fix.
- **D204 held drafts** — `DraftStatus` gains `draft`, the flush skips it, the tab's header counts
  Drafts and Waiting; a dirty sheet a new door would replace is parked in Drafts first.
- **D205 author edit and delete** — `posts.update` (the words, last-write-wins, `editedAt`);
  `contentRevisions` written by `posts.update` and `reports.update` before the patch (typed at the
  boundary, `lib/revisions.ts`; purged with the words by the departed-user sweep as a `revisions`
  category; in the data export); `reports.remove` / `posts.remove` through the moderation cascade
  (`authorRemoveReport` / `authorRemovePost`), audited `author_delete`; *Delete report* on both
  surfaces' report pages; an *edited* mark on both surfaces' cards (`FeedCardData.edited`,
  `PostCardData.edited`).
- **Also** — `toReportArgs` in the mobile flush passes the content through whole: it had listed
  fields by name and dropped a queued draft's snow depth, and every A10 field, at flush.

### Deltas from the plan — read these before extending

1. **The sheet is a full-screen route, not the drawer's form** (founder). The drawer's live-map
   pin-drop is gone from the report path; the silhouette is the picker everywhere, online and
   offline, and the put-in you tapped is the dot the card draws (D203's shape at both ends).
2. **The words are at the top, not the bottom** (founder): the title and prose lead the page at
   most ~30% of the screen; *How was it?* is the first section under them. `SHEET_SECTIONS` keeps
   `writing` last as the per-lake note.
3. **Weather beside the end time** (founder): a new use of the archive the panel already fetches
   (`weatherWindow.ts`), no new Open-Meteo cost; a correction stores `source: 'user'`, an
   uncorrected sheet leaves the block to the server's autofill as before, and an edit re-sends the
   stored block with its source so `mergeEditedConditions` keeps the provenance.
4. **§6 (d)'s verdicts are D52's three + *didn't look***; the reducer's `gone` is gone. A
   tick-through "gone" would have been `fully_healed` under a softer label — the one vote D52
   makes deliberately hard.
5. **§7.1's "create-new falls through to the A06d put-in flow" — no such flow exists.** Put-ins are
   the ETL's and `setPutInAccess` is moderator-only. *Somewhere else* stores the report's `point`
   alone; the derived-cluster read is the proposal queue; the authoring tool is
   `features/access-point-authoring.md`.
6. **Confirmations from the sheet ride the hazard queue**, not `posts.create`: they are the
   skater's votes on other people's pins, idempotent per user per hazard server-side, and the
   hazard queue flushes first. A re-post of a reopened draft refreshes rather than double-counts.
7. **Held drafts are a new status, not a flag** (D204), so every reader of the queue —
   `flushablePosts`, the counts, the two screens — agrees by construction.
8. **A Post never gains a Report** (D205); the sheet's *+ another lake* is create-only, and the
   edit door is one Report and its Post's words.
9. **The mobile capture places by tap when asked from the sheet off the ice**; the FAB's own rule
   (on the ice you are standing on, and nowhere else) is untouched.
10. **`reportSheet`'s `select` with a value replaces an existing chip's value** — a retyped reading
    is a tap with a value, not a delete and an add.
11. **The Post sheet's model lives in core, not on mobile** (added to this PR at the A10-5 kickoff,
    2026-09-22): `apps/mobile/src/lib/sheetModel.ts` → `packages/core/src/postSheet.ts`, because the
    web console (§10) is a second composition of the same model and a rule that differed between the
    two surfaces — which gaps refuse a Post, what *Save changes* addresses — would be one rule with
    two answers. The move is mechanical: ids are plain `string` in core as everywhere else, and each
    surface casts at its own wire (mobile already did this for `photoIds` and the storage ids). What
    stays on mobile is what is native — `sheetStore` (the module singleton), `sheetDoors` (the GPS
    fix, the queued track, the cached lake) and `sheetActions` (upload, queue, flush).
12. **A checked queued hazard holds or parks the Post; it is never dropped** (founder, at the merge of
    #73 into this branch, 2026-09-23). A10-2b delta 8 fixed the online form's submit, but the sheet
    posts through the queue, and the queue's rule was still "a ref that cannot resolve is left out"
    — the same silent loss on every *Post*. The rule now lives in `flushPost`, so the online and
    offline paths are one: `resolveHazardId` answers with core's `queuedHazardResolution` — `sent`
    (attach it), `waiting` (a transient failure: the Post stays queued and goes after the hazard,
    so *Post* still never fails for lack of bars), `refused` (the row is parked in `error`: the Post
    parks with a sentence naming the hazard and pointing at *Waiting to send*, where the row can be
    deleted), `gone` (the author deleted the row: nothing left to attach). A draft whose create was
    already sent is exempt, like the create-only rules — it may be live. The form's
    `resolveBundledHazardIds` / `UNSENT_HAZARD_REFUSAL` went with the form; the keyed single-flight
    stays as the row's guard though every caller now runs inside the coalesced drain. D55 amended.
13. **A door that fails to open says so** (PR #75 review): the tab's `openDoor` chains had no
    rejection handler, so an edit door whose query failed sat on "Opening your sheet…" for ever.
    Both now land on a *Try again* that re-navigates the same door through `doorHref`'s fresh stamp.
14. **An edit is one transaction** (PR #75 review): `reports.update` takes the Post's words
    (`post`) and applies them through `editPostWords`, the helper `posts.update` is now a shell
    over, so a refusal of either half lands neither. Words re-sent unchanged write nothing — no
    revision, no *edited* mark — so a chip edit no longer claims the Post's words were edited.
15. **The edit door's uploads checkpoint** (PR #75 review): each blob id and the photo row's id
    are written onto the open sheet as they land, so a retried *Save changes* never re-uploads a
    blob — one no photo row names is a leak `sweepOrphanPhotos` cannot see.
16. **`accessAlerts.kind` is stored and indexed** (PR #75 review; founder call over a reason-keyed
    index, which would have made the lot walk 24 ranges per lot — Champlain's 160 lots near a
    function's call budget). The live reads range on `(target, status, kind, expiresAt)`, so each
    kind is capped in its own range and the take is the whole read; before, one shared range was
    filtered by reason set, bounding the answer but not the scan. Required from the start of its
    life in the tree: it landed optional with a backfill, dev turned out to hold no alert rows
    (checked 2026-09-23) and prod is uninitialized, so it was narrowed in this PR and the backfill
    removed.

### Owed

- **Device pass** on the Android preview build (the founder, on their own time): every door; a
  two-lake Post saved offline, a queued hazard bundled, *Waiting to send* with airplane mode on and
  off (the A10-2b owed pass, now on the sheet); the silhouette picker's tap accuracy on a real
  outline; the weather line's latency on a cold cell.
- The moderator's revision comparison (D205) — the web console, A10-5.
- **Moderator put-in and lot authoring** — `features/access-point-authoring.md`, after A10.
- `convex dev --once` on dev before the app is used (`contentRevisions`, `author_delete`,
  `accessAlerts.kind`).
- The typed-routes artifact (`.expo/types/router.d.ts`, gitignored) regenerates on the next
  `expo start`; `/drafts` and `/queue` were added to the local copy by hand.
- RN render tests for the sheet — the harness is still unbuilt (the *End-to-end tests* register
  row); the sheet's logic is in core and `sheetModel.ts` on purpose, and the components are thin.

## Built record — A10-5 (2026-09-22, `phase-a10-reporting-flow-5`, PR #77 stacked on #75)

§10 (the web console), §8.2 (the browser's photo half) and D205's moderator comparison. Built
**ahead of A10-4** on a founder call (2026-09-22): §10 depends on §3 (A10-1) and the section set
(A10-3), not on §1.4's floors, and a keyboard surface is how the reading side gets exercised by
something other than the two backfilled Posts on dev. The cost of jumping was named and accepted:
if §1.5's miss list asks for a new *field* or *section* it now costs two surfaces. An enum value
costs nothing — every chip row reads the core array.

Founder calls at the kickoff, all settled before code: build the whole console, not a testable
half; §8.2's plain attach comes forward, its EXIF window stays with A10-4; the old web `ReportForm`
dies and the lake links to the console; design to taste with the design skill (no Figma frame);
D205's comparison rides here as its own commit; and `sheetModel.ts` was lifted into core on the
`-3` branch first, so #75 carries the move and this PR only uses it.

### What shipped, by workstream

- **The lift (on `-3`, PR #75)** — `apps/mobile/src/lib/sheetModel.ts` → `packages/core/src/postSheet.ts`
  with its test. Ids are plain `string` in core as everywhere else and each surface casts at its own
  wire; `saveSheetEdit` gained two casts and nothing else moved. What stayed on mobile is what is
  native: `sheetStore`, `sheetDoors`, `sheetActions`.
- **§10.1 the authoring view** — `/post` (a full-screen route; `apps/web/src/components/sheet/`).
  Two columns: the lake's map and the photo rail sticky on the left, the words and the ten sections
  as panels on the right. `ReportConsole` holds the Post; `ReportPanels` is mobile's
  `ReportSections` in web's clothes — the same sections, order, sub-labels and conditional rows,
  because the sheet is one thing with two compositions. `LakeMap` is mobile's SVG over the same
  core helpers (`silhouetteProjection`, `sectorHighlightPath`), clickable, wrapped in a real button
  so it is focusable; every launch, bay and sector it can pick is also a chip beside it, so the map
  is the pointer's shortcut and never the only way to say where.
- **§10.2 tabs over one map** — a tab per Report, the active one's lake drawn on the left; a
  *Post* refusal switches to the leg it names and marks it.
- **§10.3 state** — a module store (`lib/sheetStore.ts`) over core's reducer, with `localStorage`
  under it: a reload restores the words and the chips. **Not TanStack Form** — see delta 1.
- **§8.2 photos** — drag-and-drop or the picker, through the same `processPhoto` the old form used;
  the blobs live beside the sheet (`lib/sheetPhotos.ts`) so the sheet itself stays JSON, and the
  upload is `flushPost`'s step 4. A placed photo draws on the map and wears a ring on the rail.
- **The post path** — `lib/sheetActions.ts` runs core's `flushPost` with browser effects injected.
  Web has no queue (§10.3), so `persist` is a no-op and a failure returns the checkpointed draft,
  which the next attempt resumes from: a photo that landed is never uploaded twice. Everything
  ordered — resolve the lake, re-validate, resolve bundled hazards, ask D189/D199 in the server's
  words, upload, one transactional `posts.create`, then the D197 alerts — is core's, unchanged.
- **The doors** — `?body=` from a lake, `?edit=` from a published Report, nothing for a blank Post
  (`lib/sheetDoors.ts`). A restore only serves a door it still answers.
- **Hand-offs** — *Mark one here* links to `/water/$id?hazard`, the drawer's existing
  `HazardForm` over the real map; the Post waits in the store and the new pin returns as a D55
  candidate through the prompt's own window query. `/water/$id` gained the `?hazard` param for it.
- **The old form is gone** — `ReportForm.tsx` (854 lines) and its test deleted; `/water/$id` links
  to the console, a published report's *Edit* opens its edit door, and *Post* is in the nav.
- **D205 the moderator comparison** — `contentRevision.ts` in core (the per-field diff, the
  descriptions, the history that pairs each snapshot with what replaced it),
  `contentRevisions.listForTarget` / `countForTarget` (moderator-only, over `by_target`), and
  `RevisionHistory` on the report page for the Report and its Post. Claims are **marked, never
  ranked** (D3). A skater still sees only *Edited*.

### Deltas from the plan — read these before extending

1. **No TanStack Form** (§10.3 named it). The plan named it before the sheet had a model. It has
   one now — a reducer in core, with `validateReportInput` and `postRefusals` already written — and
   the console's fields are chips, not inputs with their own validation. A form library over that
   would be a second home for field state and a second answer to *is this Post postable*. The one
   free-text field that wants care is a `<textarea>`. §10.3's `localStorage` half is built.
2. **No *use my location*** (the phone's `AccessSection` has it). A browser's fix at a desk places
   the put-in at the author's desk. The lake is the picker on web.
3. **The route is `/post`, not `/report`.** `/report/$id` is the published Report's page; a console
   one segment above it would read as the same thing. A Post is what is being written (D186).
4. **A restored sheet has no photos**, and says so by having none. The `File` behind a picked photo
   dies with the tab; a thumbnail that cannot be uploaded is worse than none. The words and the
   chips are what is expensive to lose.
5. **An edit is never restored from storage.** The published Report is the durable copy, and a
   stale draft of it restored over a later save would undo that save without a word.
6. **A tab closed mid-upload leaves its objects to the 30-day orphan sweep** (`photoOrphans`),
   which is what that sweep is for. Web's reclaim-on-abandon lives in `usePhotoDrafts`, which the
   console does not use — the sheet's photos go through `flushPost` like the phone's, so there is
   one upload path and one set of checkpoints rather than two.
7. **Photos are addressed by the Report on an edit.** `photos.getUrls` takes a `reportId`, and on
   the edit door the sheet's own id *is* the Report's (`postSheetForEdit` seeds it that way).
8. **`useSheetBody` on web has no offline cache** — there is no browser equivalent of the phone's
   body and report caches, and a desk has signal. Otherwise it is the same shape from the same
   queries.

### The self-review pass — what it caught

Fifteen findings, eleven fixed in the branch. Worth naming, because three were the sort that ship:

1. **The tick-through's votes were never filed on web.** The panel says *Only what you answer is
   sent*, and nothing was: `postSheetOnWeb` called `flushPost`, and `flushPost` has never read
   `passedVerdicts` — that is the phone's `queueConfirmations`, which the console had no twin for.
   Now `fileConfirmations`, best-effort after the Post lands and after an edit saves. **A safety
   vote silently discarded is the worst defect class this phase can produce**, and a chip row that
   looks right is exactly how it hides.
2. **The door rebuilt the Post under the author.** `sheet` was in the effect's deps, so picking a
   different lake than the URL named made the restore disagree with the URL and the half-written
   Post was replaced. A door is now answered once per mount (`answered` ref), and — separately — a
   **dirty** sheet answers every create door: a URL is a door, not a command, and a door must never
   destroy work.
3. **One `ReportPanels` instance served every tab.** No `key`, so `SkateWeather`'s fetched hours
   carried across a tab switch and lake A's weather printed under lake B until the refetch landed.
   `key={active.id}` — which also fixed the same-lake-two-legs peer-ghost case the review found
   separately.

The rest: free text run through `humanizeEnum`'s underscore replace in the revision diff (an
underscore-only edit read as *no change*); the own-pin filter passing everything while the profile
loaded; the duration input dropping what was typed when nothing had set an end time; `useSheetBody`
called three times for one lake; an `Intl` formatter per ladder chip per render.

**Skipped, with reasons:** the `photoIds` diff counts rather than lists (deliberate — a moderator
wants *three became one*); the per-keystroke `localStorage` write (debouncing trades the refresh
fidelity §10.3 exists for against a sub-millisecond saving).

### The PR #77 review — what Greptile caught

Three P1s, all outside the diff's lines, and all real.

1. **A retry after a sent create dropped every change made since** (both surfaces). After a create
   went out and no answer came back, the console kept the attempt, but the sheet stayed editable
   and the retry rebuilt the draft from it under the same key. The server answers that key with the
   Post it already has, so a change made in between was shown and then dropped without a word. The
   phone had the same hole: *Waiting to send* offered **Edit** on a `creating` row, and re-saving
   it also lost the `creating` mark. The same was true after a create that *landed* and a later
   condition filing failed (a `postId`, status back to `pending`). The rule now lives in core,
   `postCreateSent` (`creating`, or a Post id), with its sentence `POST_SENT_COPY`. On web the store
   refuses an update to a sent sheet, the editing areas go `inert`, *Post* reads *Try again*, the
   local refusals are skipped (as `flushPost` skips the create-only rules), and `postSheetOnWeb`
   resends the attempt itself rather than a rebuild. The attempt is stored beside the sheet, so a
   reload keeps the lock, and a stored sent Post is restored ahead of whatever door was opened: it
   may be live, and only a retry can find out. On the phone, *Waiting to send* shows the sentence
   instead of **Edit**, and `postSheet` / `saveSheetAsDraft` refuse a sent draft as they refuse
   one that is mid-flush. Once the Post is up, its page's edit door is the way to change it.
2. **A stored sheet crossed accounts.** It was one browser-wide `localStorage` record with no
   owner, and sign-out cleared neither it nor the in-memory copy. The next account on a shared
   browser could open `/post` and publish the last one's words under its own name. The record now
   carries its Clerk owner (`skating.reportSheet.v2`; the ownerless v1 is removed on the first bind)
   and restores only to that owner. `AuthGate` binds the owner (`useSheetOwnerBinding`), and a
   change of account drops the open sheet and its photos. Every *Sign out* goes through
   `useSignOut`, which forgets the sheet everywhere first. A lapsed session keeps the stored copy for
   the same author: it is scoped to them, and losing a half-written Post to a token expiry would
   be its own defect.
3. **An edit could half-commit**: `reports.update`, then `posts.update`. Fixed by the merge of
   `main`, which brought A10-3 delta 14's one-transaction edit: the console now sends the Post's
   words inside `reports.update`, as the phone does.

### Owed

- **The future-skate telemetry is dead on both surfaces.** Deleting the web `ReportForm` removed
  the last caller of `analytics.recordClientSignal('report_rejected_future_skate')` (Phase 07-2);
  mobile lost it in A10-3 when `ReportForm` went there. `hasFutureSkateTimeError` has no caller
  either. The sheet refuses a future end time client-side through `postRefusals`, so the server
  never sees the case the signal exists to measure, and `SKATE_TIME_FUTURE_TOLERANCE_MS` can no
  longer be tuned on evidence. Re-establishing it is a **scope call** — where in the sheet pipeline
  a refusal becomes a signal, on both surfaces — not a patch, so it is named here rather than
  guessed at.
- **A10-4's half of the console**: the extraction wiring (§5) must light up *both* surfaces when
  the floors land, and §8.1's window logic applied to a desktop drop by `takenAt` (§8.2's other
  half). The chip's `extracted` tier is already drawn on both.
- **Playwright over the console** — the flows this PR adds are the first web flows worth an E2E
  pass (`backlog/e2e-tests.md`); the panels' logic is in core on purpose and the components are
  thin, but *post a two-lake Post* is a click path no unit test covers.
- **The web edit door's uploads do not checkpoint** (A10-3 delta 15's other half).
  `saveSheetEditOnWeb` uploads each new photo in a loop, and a *Save changes* that fails after an
  upload re-uploads it on retry. The first copy is a blob no photo row names, which
  `sweepOrphanPhotos` cannot see. The phone writes each blob and row id onto the open sheet as it
  lands; the web door wants the same, through `updateSheet`.
- The founder's pass through the console on a real lake with real data, and a re-skin if the
  to-taste dark mode is not the Figma language.

## Built record — A10-6 (2026-09-23, `phase-a10-reporting-flow-6`, PR #78 stacked on #77)

The re-skin (D206): the sheet built to spec in A10-3 and A10-5 read as a form, and the founder
asked for it to read as an instrument — FUI (00-vision), Resolve-like on a desk, blocky and dense
on a phone, black and white with color only where it means something. Designed first as static
mockups (headless Chrome renders, kept outside the repo in `skating-mockups/a10-sheet/`) through
three founder rounds, then built as the first of two PRs; the second (A10-7) is photos that assign
themselves, place-mode and the track import. Five commits off `-5`, ~6,600 changed lines over 61
files. Suites at build: core 3,019 · convex 1,748 · web 649 · mobile 112. No schema change, no
data run.

Founder calls, all before code: no new typefaces yet (Saira is the wider Figma redesign's; the
sheet ships in the apps' current faces plus a `$mono` token); the console is a viewport-locked
application surface; a WHEN section with end, start and duration, all three also set from the
timeline; extracted chips are a *weaker inversion* of the selected style, never amber; two-pixel
radius app-wide if it is a token change (it is, on both surfaces); sheet-only scope; the words
belong to the Post; photos carry the lake they are on; the compass ring is transient and summoned
by the question; the where cards are a carousel, not a stack; "end", not "got off"; the weather
cards are vertical like the drawer's; the status bar loses the minimum-set lamps and gains the
per-Report counts; the inspector loses its header; the tabs are in time order; one *Another
report* button.

### What shipped, by workstream

- **Core** — `compassRing` (eight arcs around the silhouette's origin, cut on the wedges' own
  bearings; `ringSectorAtXY` reads a click's bearing with the same rule the wedges use; `null`
  when no ring ≥ 36 px fits), `sheetTimeline` (the day as a ruler: sunrise/sunset, start/end,
  now on the same day only, the other Reports as spans, photos at their minute, the D192 ladder as
  ticks; fraction ↔ instant to the minute; never shorter than six hours, never longer than a day),
  `weatherBand` (one card per archived hour with the drawer's lockup; the run summary as ranges and
  changes, "clear, snow after 4 pm"), `reportsInTimeOrder` / `sectionsFilled` on the Post sheet.
  All tested; fast-check was not reached for because none of it is safety math.
- **Tokens** — `radius.xs = 2` in `@skating/design`; the web `--radius` is 2 px (shadcn's `sm`/`md`
  subtract from it and CSS clamps to zero); every numeric Tamagui radius step is 2 with `$full`
  kept round; a `$mono` Tamagui font (Menlo / monospace) for the readouts.
- **Web** — `/post` joins the map routes as an app surface (`isAppSurfaceRoute`; no lake search in
  its header). `ReportConsole` is three columns: the Post column (title, prose, every photo with
  its lake's number, the active Report's bright), the Report tabs in time order with a ten-segment
  meter each and *Another report* (a menu: the same lake at another time / a different lake), the
  instrument (`LakeMap` with hazards drawn at their footprints' centers, the timeline with
  draggable carets, the weather band), the inspector (the ten panels, *Post* at its foot), a
  status bar (saved in this browser · n s ago, each Report's n / 10, the photo count, online).
  `ConsoleMode` is the transient state — `where` or `putIn` — that the question blocks set and
  the instrument reads; `.sheet-dim` is everything else while one is open; Escape leaves.
  `WhereCards` is the carousel; `WherePicker` gains `instrument` (no inline map; the console's lake
  is the map). `EndTimePanel` is *When* with End / Started / How long rows and no weather (the
  band has it). `AccessPanel`'s put-in question is a block that arms put-in mode. `SheetChip`,
  `SheetPanel` (status square, eyebrow, brackets, `QuestionBlock`) re-drawn; the weather glyphs
  lifted out of `ForecastPanel` into `weatherGlyphs.tsx` so both rows draw one symbol per word.
- **Mobile** — `ReportSheet`: the header with boxed Drafts/Waiting counts; sticky report tabs
  (`stickyHeaderIndices`) — *Post* scrolls to the words, a Report tab switches and scrolls past
  them, *+* asks the two-answer question; one Report at a time; the action bar (n / 10, Save
  draft, Post) above the tab bar. `EndTimeSection` is *When* with the `react-native-svg`
  timeline (tap-to-choose on the ladder; no drag in a scrolling sheet), the three rows, and the
  weather cards in a horizontal row. `WhereCards` puts the lake and its ring inside the block;
  `LakeMap` gains `ring` / `litPins` / `onTapSector`. `AccessSection`'s put-in question is a block
  with the launches lit. `SheetChip` / `SheetSection` re-drawn as on web.

### Deltas from the mockups — read these before extending

1. **The where mark on a chip is decorative**, not a button: a button inside a button is invalid
   HTML, so the row's *Where?* chip ("2 of 3 to answer") opens the cards on the first unanswered
   one. The mock's per-chip click is lost; the count is the affordance.
2. **The track readout shows a recording when there is one and nothing otherwise.** The founder
   asked for a real call to action (upload a GPX, import from Strava) when the app did not record;
   that is A10-7's, with the import it calls.
3. **Photos are still per Report on both surfaces.** The Post column's photo grid shows every
   Report's photos with its number and dims the inactive Report's; adding and removing is the
   Report's own Photos section. Assignment by time and location, the `?` menu, place-mode and the
   camera-roll reel are A10-7.
4. **The status bar's photo count is a count**, not "n of m assigned" — there is nothing
   unassigned until A10-7.
5. **The mobile timeline does not drag.** A caret in a `ScrollView` is a scroll waiting to happen;
   the ladder ticks tap and the chips and pickers set all three exactly.
6. **`ConsoleMode` is React context, not the sheet store** — it is view state, and a mode must not
   survive a reload, a tab switch or a hand-off to the map.
7. **The put-in mode's handlers ride a ref** (`AccessPanel`): they close over the render's sheet
   and the mode is armed once when the question opens, so Biome's dependency rule and the
   instrument's click agree.

### The self-review pass — what it caught

Fourteen findings, thirteen fixed in the branch, one retracted. Three worth naming:

1. **The where cards re-armed the mode on every render.** `WhereCards` set the console's mode
   from an effect keyed on the card's `onChange`, which the ice panel rebuilt per render, and the
   console re-rendered on every mode change — a render loop, reproduced in a harness that never
   finished. The mode is now armed on the card's identity and answer, and the callbacks ride a
   ref (the pattern `AccessPanel` already used). The harness is the regression test.
2. **Escape left the mode but not the question.** The ring went away and the block stayed open,
   so the next click on a chip re-armed it. `ConsoleMode` carries `onExit`; the provider calls it
   on Escape and the block closes with the mode.
3. **A caret click committed a time.** Pointer down and up without movement wrote the caret's
   own instant back as a `minute` end and dirtied the sheet; a drag now commits only on movement,
   and its bounds are the panel's rules drawn (START < END ≤ now, D199 — strict since the PR #78
   review).

The rest: the ladder filtered to the end time's day like everything else on the ruler; the
where-mode wash showing the open card's answer only; the weather hook answering `[]` on a rejected
fetch so the cards can say "no archived weather" rather than "reading" forever; one formatter per
model; the ladder's accessible names zone-correct from core.

### The PR #78 review — what Greptile caught

Three findings on the merge of `main`, all real; a fourth (the season-close alert is scheduled
after the write, in a separate step, so a failure between the two loses it) is `imageryIngest`
code from #74 that the merge brought in, not this PR's, and is left for its own fix.

1. **A dry archived hour always drew clear.** `archivedHourCondition` used the precipitation rule
   and nothing else, though the archive's hours carry the WMO code, the archive's only word for a
   dry sky. An overcast or foggy hour got a sun or moon and read "clear" in the summary, on both
   clients. The code now decides the sky when nothing fell (`wmoCondition`, the table
   `hourCondition` already used, now shared); clear is left for a clear code, an unknown one, or a
   row written before codes were requested.
2. **The carets could meet — a zero-minute skate.** The drag bounds were START ≤ END, the rule
   `resolveSkateWindow` also allowed, so either caret dropped on the other posted a skate of no
   length. Worse, and in the same place: the ladder's ticks were never bounded at all, so a tap on
   a half-hour at or before the start *inverted* the skate — on both clients. The bounds are core's
   now (`timelineCaretBounds`: the carets a minute apart, the end at or before now), the web drag
   and both ladders read them (a tick outside is drawn faded and not offered), and
   `resolveSkateWindow` refuses an equal pair too, so the WHEN fields and the ruler agree. The
   server's `validateReportInput` still accepts an equal pair, so no stored Report becomes
   uneditable over it.
3. **A failed weather read never retried.** The self-review's `[]` on a rejected fetch was final:
   nothing in the effect's keys changed on reconnect, so a sheet opened without signal said "no
   archived weather" until its lake or day changed. The hook now marks the failure and asks again
   on the next reconnect (the browser's `online`; NetInfo's offline → online edge on the phone). A
   real answer, empty or not, stays final, and a failure with signal does not loop.

### Owed

- **Screenshots and a device pass** (the founder): the console at 1440 and below the `lg`
  breakpoint (it stacks), where-mode and put-in mode on a real lake with launches, a two-lake
  Post's tabs and timeline spans; the Android preview build for the sticky tabs, the timeline's
  tap targets, the weather cards' scroll, and the app-wide two-pixel radius (every Tamagui
  `borderRadius="$n"` in the app is 2 dp now — the cards, the drawer, the bounty list).
- A10-7: photos (§8.1), place-mode, the `?` menu with the put-in and lot targets, photo ↔ hazard
  both ways with near-pin suggestions, GPX and Strava import with a real CTA, "n of m assigned".
- RN render tests for the sheet — the harness is still unbuilt; the timeline, ring and band math
  are in core and tested there, and the components are thin.

## Built record — A10-7 (2026-09-23, `phase-a10-reporting-flow-7`, PR #79)

> **Corrected by A10-8:** the camera-roll reel below never ran on a device — SDK 57's
> `expo-media-library` throws from the calls it made (A10-8 delta 1). A10-8 rebuilt it, iOS-only.

The second PR of the re-skin, the founder's approved split: what the sheet does with **photos and
tracks**. Four commits, built off `-6` and rebased onto `main` once #78 merged; ~2,700 changed
lines over 38 files. Suites at build: core 3,040 ·
convex 1,748 · web 651 · mobile 115. No schema change, no data run. **Two native
modules** (`expo-media-library`, `expo-document-picker`) with their config plugins: the phone
needs a new EAS preview build.

### What shipped, by workstream

- **§8.1 assignment (core `photoAssignment`)** — a photo lands on the Report whose skate window
  holds its capture time (the window is [start − 30 min, end + 30 min], or two hours back from the
  end without a start; the nearest end wins a tie between two visits to one lake), else on the
  Report whose lake's bounding box (plus 250 m) holds its location, else in the Post's **pool**.
  On a Report, a location on the water — inside the outline, 50 m clear of every shore — places
  it (D42 amendment, `onWater`); the box never does. `PostSheet.photos` is the pool;
  `addPostPhotos`, `reassignPool` (quiet, when a lake's box arrives), `movePhotoToReport`,
  `sendPhotoToAccess`, `dropPhoto`, `placePhotoByHand`, `photoCounts`; the pool rides the draft
  round trip (`PostDraft.photos`, a JSON field — no migration). A pool photo nobody placed is the
  Post's refusal (`unassignedPhotosMessage`), in the sheet and at flush alike; one sent to the
  put-in or the lot is uploaded after the Post lands and attached (`accessPoints.attachPhoto`),
  checkpointed like a Report's photo, a refusal skipped like a condition alert's (flush step 8).
- **The capture time** — read on device from EXIF on both surfaces (`exifr`'s `DateTimeOriginal`
  on web; the picker's EXIF or the library's `creationTime` on the phone, `exifTakenAt` parsing the
  zone-less EXIF clock as the device's local time), carried as `DraftPhoto.takenAtMs`, never sent.
  Since A10-10 (D478) both apps read the offset tag beside it: a time with its offset places a
  photo along a track as it is (`takenAtExact`), and one without is read in the lake's own zone
  (`takenAtWall`), never the device's.
- **Web** — the Post column's rail is the pool and every Report's photos: the lake's number in the
  corner (a click opens the menu), an amber dashed `?` on the pool's, ● / □ on one bound for the
  put-in or the lot, the placed mark, and ◎ on a Report photo with no location (place-mode: the
  instrument's third mode, a click on the water). Drop or pick photos on the column; each lands
  where the day says. `bodyOutlines` records every drawn lake's outline so the pool re-runs for a tab
  that is not active. *This is a hazard…* leaves the photo's location and file in `hazardPrefill`
  and opens the lake's drawer with the form; the form takes it once on mount, and offers the open
  Post's photos within 150 m of any pin (`photosNearPoint`). *+ Add your track* on the instrument:
  a GPX file → `parseGpx` → `processTrack` → `gpsActivities.ingestTrack` → the Report's
  `activityId`, its end stamped `gps` and its start set; the activity's path drawn on the lake.
  The status bar reads *n of m assigned*.
- **Mobile** — *Photos from your skate*: `expo-media-library` queried for the skate's window (core's
  `photoWindow` / `sameDayWindow` / `photosInWindow`, built in A10-1 and unused until now), a tap
  includes (EXIF read on device, files copied out of the roll, the roll untouched), a blue corner
  for placed; a photo with no location on a recorded skate is placed along the track at its minute
  when that point is on the water (core's `placeOnLake`; A10-1's `placePhoto`, never used by either app, was deleted in A10-10); *Place* opens the lake to tap; *Hazard* hands a copy of the
  photo and its location to the map's capture through a module-level note (`lib/hazardPrefill.ts`,
  web's shape), which the capture takes on its nonce (the pin lands at the photo once a type is
  chosen). The capture offers
  the open sheet's photos near its pin. *+ Add your track* in WHEN: `expo-document-picker` → the
  same parse, clean and ingest, online only.

### Deltas from the plan — read these before extending

1. **Strava import is not built**, and is a founder call. The connection is write-only by
   decision (`strava.ts` says why); reading an activity means `activity:read` on the consent and a
   re-connect for every linked account. The CTA says what Strava's own export does, and the roadmap
   carries the question.
2. **Assignment by location uses the lake's bounding box; placement uses its outline.** A wrong
   assignment moves a photo between the author's own tabs; a wrong placement publishes a
   coordinate. So *which Report* reads the box plus 250 m (two lakes whose boxes overlap resolve to
   the first in the Post's order), and *placed* reads the polygon both surfaces already hold for
   the lake, 50 m clear of every shore (`onWater`, `PHOTO_PLACE_SHORE_SETBACK_M`). Built on the box
   alone first; the PR #79 review caught it (below).
3. **A photo added from a Report's own Photos section is that Report's** — the rules run on the
   Post-level add (web's column, the phone's reel and picker); a section's picker is an explicit
   choice of lake. The phone has no pool: with one Report on screen at a time, every photo has a
   lake the moment it is added.
4. **Place-mode is a third `ConsoleMode`**, not a where card: it has one photo and one answer.
5. **Auto-placement is a D42 amendment**, recorded there: on-lake coordinates only.
6. **The mobile hazard capture's prefill is a module-level note**, not a route param: a
   `DraftPhoto` is a pair of file URIs, and the capture's nonce is the ask it belongs to. Built on
   the map context first; the self-review moved it (below), because the Reports tab has no
   provider for that context.

### The self-review pass — what it caught

Fifteen findings, fourteen fixed in the branch. Three worth naming:

1. **The mobile sheet crashed on mount.** `PhotosSection` read the map's context for the hazard
   prefill, and the Reports tab has no `MapSelectionProvider` above it — the throwing hook took
   the whole sheet down. The prefill is a module-level note now (`lib/hazardPrefill.ts`, the same
   shape as web's, with a test), taken by the capture on its nonce; the context is untouched.
2. **Photo → hazard shared one file two ways.** The hand-off passed the sheet photo's own file
   URIs to the capture, whose Cancel and the hazard queue's post-flush sweep delete what they
   were given — the Report's photo with it. The hand-off copies the files first.
3. **A GPX retry minted a new key each attempt.** A second click after a lost ack would have
   ingested the same file twice; `planGpxImport` derives the key from the file and the Report,
   and both surfaces share it (with the `endTime > startTime` guard the server refuses without).

The rest: a self-closing `<trkpt/>` swallowed the next point; a reload restored pool photos with
no blobs behind them; a retried web Post re-uploaded pool photos; place-mode offered on a photo
whose lake was not the one drawn; the prefilled photo re-offered as a suggestion; a stale
`placeOnMap` carried to a lake the coordinate is not on; the drop zone live on an edit.

### The PR #79 review — what Greptile caught

Two P1s and two P2s, all real.

1. **The box placed photos the water would not have.** Auto-placement asked the lake's bounding
   box plus 250 m, so on any lake that is not a rectangle an EXIF coordinate on an island, across
   a cove or at a house on the bank read as *on the lake* — and a placed photo's coordinate is
   stored and served. Placement now asks the outline (`onWater`: inside the polygon, 50 m clear
   of every shore, an island's included), which both surfaces already held for the drawn lake;
   the box is left to assignment, where a wrong answer only moves a photo between the author's own
   tabs. Web's `bodyBoxes` became `bodyOutlines`. The phone's track fallback asks the same test of
   the track point, since a shutter before the first fix clamps to the track's first point — the
   launch, which the author may keep to themselves (D58).
2. **A canceled photo → hazard left its pin armed.** `HazardCapture` stays mounted across the map's
   routes, and Cancel before a type was chosen never consumed the prefill's coordinate — the next
   capture, the FAB on another lake, would have dropped its pin at the canceled photo. The reset
   that clears every per-capture field clears it and the attached-photo ids too. No test: the
   phone still has no component harness (Owed).
3. **A namespace-prefixed GPX was refused** (`<gpx:trkpt>`). The parser takes an optional prefix
   on every element and requires a close to repeat its open's.
4. **A GPX file of any size was read and parsed on the UI thread.** Both surfaces refuse a file
   over `GPX_MAX_BYTES` (20 MB, ~10× a three-hour one-second log) before reading it
   (`gpxSizeRefusal`).

### Owed

- **A new EAS preview build** (two native modules and their permission strings), then the device
  pass: the reel on a real roll (permission, the *same day* toggle, a photo with EXIF GPS on the
  lake landing placed), *Place*, *Hazard* landing the pin at the photo, a GPX from a watch.
- The web pass: a drop of mixed photos on a two-lake Post (some by time, some by location, one
  `?`), the menu's put-in target filing an access photo after Post, place-mode, a hazard opened
  from a photo, a Strava GPX export.
- **RN render tests** — the harness is still unbuilt; the rules are in core and tested.
- **Photos near a hazard's pin** suggest from the *open* sheet only; a hazard drawn with no sheet
  open has nothing to suggest, by design.

## Built record — A10-8 (2026-09-28, `phase-a10-reporting-flow-8`, PR #80)

Photos, asked for when they're wanted. Re-scoped the morning of the build (the plan below records
why), then four workstream commits and one review commit; ~4,400 changed lines over 56 files,
docs included. Suites at build: core 3,153 · convex 1,809 · web 695 · mobile 120. **One schema
change** (a new `photoPickerSessions` table; `oauthStates` widened by `consumedAt` and an
`OAUTH_PROVIDERS` union — both additive, no backfill). **One native module**
(`expo-share-intent` 8) and a manifest change: the phone needs a new EAS preview build. *From
Google Photos* ships dark until its OAuth client exists.

### What shipped, by workstream

- **§8.4 photos, asked for when they're wanted** — the Photos section reads the library
  permission's state without a prompt (core `libraryAccess`), and the only prompt is a tap on
  *Show photos from your skate*; limited access gets *Choose more*, a final decline *Open
  Settings*, and the state is re-read on the way back. The reel moved to SDK 57's class-based API
  (`Query`, `Asset`); A10-7's calls had been throwing stubs (below). **Android reads no library**:
  the manifest blocks `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, `READ_MEDIA_AUDIO` and
  `READ_MEDIA_VISUAL_USER_SELECTED` (`appConfig.test.ts` fails a build that would bring one back),
  the reel is iOS-only, and *Add photos* is the system picker, which asks for nothing and shows
  Google Photos. Every phone door now makes its draft photo through `sheetPhotos.toDraftPhoto`, and
  the reel's placement rule is core's `placeOnLake`, so the picker also places an unlocated photo
  along a recorded track.
- **§8.5 the library grid (iOS)** — `app/photo-library.tsx`, from the strip's *See all*: the skate
  or the whole day, paged 90 at a time, three columns under a sticky header per local hour (core
  `libraryGrid`: an hour is an instant, so the fall-back night's two 1 AMs stay apart and say which
  is which; fast-checked across four zones including St. John's), an ice rail on the skate's hours,
  the other Reports' numbers, *Select all from the skate*, a long-press preview, *Add n*. What is
  already on the Report opens checked; unchecking removes it and its files. The reel and the grid
  share which library photo became which draft (`libraryPicks`).
- **§8.6 From Google Photos (web)** — `googlePhotos.ts`, `GooglePhotos.tsx` and the
  `/google-photos/callback` page. One consent per pick (`access_type=online`), no refresh token;
  the hour's token lives only on its `photoPickerSessions` row, which the page deletes, an hourly
  cron sweeps and account deletion erases. Google returns to the web app, where `complete` runs as
  the signed-in person and consumes only their own state. Items are recorded at list time and a
  fetch may name only those; the token goes only to a `googleusercontent` https URL; bytes over
  8 MB are refused; every call to Google is bounded at 20 s. Core `googlePhotosPicker` reads
  Google's answers. PRIVACY.md gains the photo-choice paragraph, the Google Photos sentence and the
  Limited Use disclosure; `05`, `06` and `08` (new **L20**) carry their rows.
- **§8.7 share to Gli** — `expo-share-intent`: Android intent filters for one or many `image/*`, an
  iOS Share Extension (configured, untested), and a `+native-intent` rewrite for its link. Core
  `sharedPhotos` decides where a share lands: a new report, or — when the open sheet has something
  in it — one question, *Add to this one* or *New report*. A new report from a share names the lake
  only when a photo was taken on one the device has cached, and offers the latest capture as a
  ghost end time (a new `photos` suggestion source, drawn on the End row, where the *now*
  preselect stands aside for it). A shared file's time and fix come from core `readJpegExif`,
  bounds-checked and fuzzed.

### Deltas from the plan — read these before extending

1. **A10-7's reel never ran on a device.** SDK 57 made `getAssetsAsync` / `getAssetInfoAsync` from
   the package root into stubs that throw; the reel's `catch` read the throw as an empty roll. The
   A10-7 record above describes a reel that shipped; it shipped dead. Nothing loads a native module
   in a test, so a throwing stub typechecks — the lesson is to read a dependency's build output
   for `throw` when it deprecates, not its types.
2. **The Google Photos callback is the web app's, not the Convex site's.** Built first as Strava's
   shape — a Convex-site start route planting a session cookie, the callback checking it — the
   self-review found a forwarded start link defeats it: whoever opens the link gets the cookie. The
   only thing that tells a victim from the person who minted the state is the Gli session, which
   lives on the web origin, so the callback lives there too. **Strava's connect flow has the same
   hole** (Owed).
3. **The page never judges by its window.** Google's pages may set a cross-origin opener policy
   that severs the popup from its opener, after which `window.closed` reads `true` mid-pick. The
   pick ends when its session does, or on *Cancel*.
4. **A Google Photos nonce is marked `consumedAt`, not deleted,** so the polling page never reads
   the gap between the consume and the session's row as *gone*; the session's own write deletes
   it, and every failed ending does.
5. **The phone has no Google Photos door**, and Android no reel or grid (founder calls 2026-09-28).
6. **A shared photo's location never becomes the Report's coordinate.** Built first as the tab's
   GPS fallback (a coordinate the flush resolves); caught before commit, since a photo taken at
   home would travel with the report.
7. **Shares land in the handler, not through a door** (third Greptile round; above).
8. **A track places only the photos taken during it** — tightened from A10-7's rule, which let the
   track clamp any time to its ends.
9. **The grid's tiles read each original's uri** (`Asset.getUri`), which on iOS may fetch an
   iCloud original to draw a 74-pt tile. `expo-image`'s `ph://` thumbnails would not; it is a new
   native module for a screen nobody can run yet, so it waits for iOS (Owed).

### The self-review pass — what it caught

`/code-review xhigh` over `main..phase-a10-reporting-flow-8`: fifteen findings, fourteen acted on
in one commit (its message lists them). Four worth naming: the forwardable consent link (delta 2);
the severed window (delta 3); a share reset on backgrounding, so one that arrived before sign-in
died on the trip to the mail app for the code; and *New report* behind a dirty edit, which the
report tab would hold and the share would be dropped. The one not acted on is the Android
picker's location (Owed).

### The PR #80 review — what Greptile caught

Five findings on the first pass, all fixed in one commit. Two were data loss:

- **The grid stopped short, and its pages skewed.** A tile whose uri would not resolve left the
  page, so a page read short and the grid marked itself done; the next page's offset was the tiles
  drawn, not the rows read. `libraryPhotos` now reports `scanned`, and the grid pages on it.
- **A second share overwrote the first.** One staging slot, and the handler went on to the next
  share while the first's door was still opening. Staged shares are now keyed by their door's id
  and released once their sheet is built, and a share waits for its own door's sheet before the
  next one asks about "the report you have open".

And three P2s: *Select all from the skate* pages through the window (to 2,000, and says so past
it); the Photos section's *Add photos* keeps the photos that landed when one fails; and a Google
Photos pick cancelled before its state arrived, or during Google's consent, now spends the state —
`close()` only ever removed the session.

The second and third passes each found a P1 in the previous pass's fix, both the same shape: a
share whose door did not open (too slow for a ten-second wait, then held behind an edit) stranded
its photos. The fault was the design, not the patches — shares were routed through the Report tab's
door and the handler waited on it — so the third round replaced it: **the handler finishes each
share itself** (builds the report, sets aside what was open with the door's own
`parkForNewDoor`, puts the report on screen, and only then navigates; the tab adopts it by
`?share=`). No share waits on another screen, so none can be stranded between the two; a share
that cannot land is said to the person, who chooses.

A second `/code-review xhigh` ran before that round was pushed (fifteen candidates, thirteen fixed,
one taken in part, one owed). Worth naming: a photo taken **after** a recorded track was placed at
the track's last fix — on the ice, published (D42) — because `placeOnLake` let the track clamp any
time; it now places only inside the track. A pick cancelled while its callback ran still stored a
live token; `storeSession` now refuses a state that is gone. `toDraftPhoto` copied every photo into
permanent storage, which leaked wherever no draft followed (an edit, a replaced sheet); it now
leaves the files in the processing cache as the picker always did, and *Save draft* copies them.
And the grid's rail ran into the hour after a skate that ended on the hour; hours are half-open.

The fourth pass (on the merge of `main`) found the handler's own version of a window the Report
tab's doors have always had: parking saves a snapshot, and the save copies photos, so an edit typed
meanwhile was in neither the draft nor the share's new sheet. The handler now parks again if the
sheet changed under the save, and after three tries leaves it on screen and says so. The tab's own
doors keep the window (A10-3); it is narrower there, since a door is the person's own tap.

### Owed

- ~~The Google OAuth client~~ — **done 2026-09-28** (founder): *Skating App – Photos*, a Web
  application client in the Firebase project beside Clerk's, the one scope on the project's Data
  Access, the redirect `<WEB_APP_URL>/google-photos/callback`, both variables on Convex dev. The
  project stays **in production** (Google sign-in through Clerk lives there too), so until Google
  verifies the scope a picker sees Google's *unverified app* screen (L20). The first real run is
  after merge, when the callback page is deployed where `WEB_APP_URL` points. Two assumptions it
  checks: picked items' `baseUrl`s are on `googleusercontent.com` (anything else is dropped), and
  `/autoclose` closes the picker window.
- **Google's OAuth verification**, with the Play and App Store registration (founder call
  2026-09-28; L20).
- **The Pixel pass** (a new EAS preview build): the Report tab opens with no photo prompt; *Add
  photos* opens the system picker with Google Photos in it; **whether a picked photo keeps its
  location** — if not, request `ACCESS_MEDIA_LOCATION` on the *Add photos* tap; a share from
  Google Photos, one and many, with nothing open, with a draft open, and with a published report's
  edit open; a share before sign-in.
- **iOS, when it is set up:** register the App Group `group.com.teaganatwater.gli`; run the reel,
  the grid (thumbnails through `expo-image`), and the Share Extension (a HEIC arrives undated).
- **Strava's connect link can be forwarded** (Phase 08; delta 2): someone could mint a state and
  send `/strava/start?state=…`, and a victim who connects would link their Strava to that person's
  profile, which can then push activities to it. The fix is the same shape as §8.6's — a callback
  where the Gli session is — but the phone opens that flow in an in-app browser with no Gli
  session, so it is a design call, not a patch. On the roadmap.

## Built record — A10-9 (2026-09-29, `phase-a10-reporting-flow-9`, PR #82)

What the founder's first ten verified emails taught, acted on. Not a scoped PR: the founder
reviewed ten messages in `review.html`, wrote more notes than the emails had words, and asked to go
over them together; every call below is theirs from that conversation (2026-09-29), and the build
flew without check-ins after it. Nine commits off `main` at `7f8086ae`. Suites at build: core
3,168 · convex 1,811 · web 709 · mobile 125 · extraction 37. **One schema change**, widened →
deployed → backfilled → narrowed on dev in the build (`reports.sighting` → `reports.sightings`).

### What the first ten found

- **The sample was harder than the corpus, by design.** It is stratified (≥ 15 per report kind), so
  multi-day journals and same-day changes are 21% of it and 5% of report-bearing corpus messages;
  71% of real reports are plain lake writeups. The ten drew two group-leader journals early.
- **76 drafted values: 39 accepted, 37 rejected — and 22 of the 37 were one email**, a season
  wrap-up the engines turned into eleven reports. Without it, 72% accepted. `observedFrom` was the
  weak field (9 accepted / 13 rejected), then `sighting` (1 / 4); `surfaceTags` (8 / 1) and
  `quality` (3 / 0) held. Values only the second engine proposed were 7 / 22.
- **The rejections were rules the engines broke, not vocabulary**: digests and invitations read as
  reports; a forecast's snowfall read as a snow depth; *don't go* for a lake the author was leading
  a tour on, because one lobe was thin; a portage around a ridge as a `ridge_crossing`;
  `unsupportable` from "4 inches"; a relayed "open water yesterday" folded into today; "skating was
  limited to the south shore" with no `where`. Two real gaps: air trapped under the ice (D208) and
  "several hundred acres of thin ice" (D209). One parser bug: 133 bodies still carried a quoted
  thread (Yahoo's indented attribution, Outlook's `From:` block).
- **The founder's modeling question** — should a Post hold Reports that hold Observations, each with
  its own vantage and time? — was answered by the labels: they accepted `on_ice` *and* `shore` on
  Willoughby (the author on the ice at the north launch; the south end open, seen from the road) and
  wanted Massabesic's "ice from Rocky Point to Kimball's Point" located from an author who drilled
  100 feet out. What was missing was *seen, not skated* for part of a lake (D210).

### What shipped, by workstream

- **§1 the vocabulary** — `air_pockets` (D208): Tier B, point-and-radius 40 m, `crack` family,
  a new weather class `insulated` — no cold term, because air insulates the ice over a pocket and
  cold must not fade the pin faster, and shell ice's thaw persistence — and stale copy that says so. `large_areas` (D209) between `mostly` and `patches`, never
  covering the body; *Large areas* in both where-pickers. `06-data-model.md` and the research decay
  table carry both.
- **§2 located sightings (D210)** — `LocatedSighting` in core, `sightingsOf` for either shape;
  `sightingAllowedFrom(vantage, where)`: any from shore or secondhand, from the ice only one whose
  `where` does not cover the body; `SIGHTING_FROM_ICE_MESSAGE` shared by validator and sheet. The
  args accept the single `sighting` forever and refuse a client that sends both. The sheet's field
  is `sightings`, multi and located; both surfaces offer the row from every vantage — from the ice
  as *What did you see but not skate?*, where a tap opens the where cards at once (the one required
  where), with questions that read for a state (*Where was it still open?*). Cards and details list
  every sighting with its place (`describeSighting`). Dev: 2 reports scanned, none carried one.
- **§1 the extraction contract** — `sightings` located, matching the sheet's key; the vantage gate
  per sighting (`sightingKept`: a `placeName` counts as a part of the lake); Stage B votes
  sightings as located nouls and frames `ridge_crossing` as a crossing on the ice. **`aboutBody`**
  (D211): `{ bodyRef, topic, evidence }`, topic `parking` · `access` · `feature` · `character` ·
  `other`, through both engines, from any text, stored nowhere yet. `denseVisits` renumbers each
  body's visits so a model's "yesterday is visit −1" no longer fails the whole result.
- **§1 the prompt rules** (both the Claude-only prompt and Stage A): observations only, decided
  sentence by sentence; a different day is a different visit; weather is never a value; suitability
  is about the body and a partial warning is a located hazard; `ridge_crossing` only on the ice;
  `supportable` only in the author's word; a limit on where the skating was is a `where` on the
  values; the parts seen but not skated are located sightings, and open or skimmed ones hazards
  too. Glosses for the new values; "not yet skateable" dropped from `skim`, a judgment.
- **§1.2 the harness** (gitignored) — the corpus parser cuts every earlier-message marker and keeps
  a forward that opens a body (587 of 2,469 bodies changed, 24 emptied — attribution-only replies
  and bare "Sent from my iPhone" — none left carrying a thread); the reviewer opens in a
  corpus-weighted order (`reviewOrder.ts`), carries the founder's saved work forward, and gains
  *not a report*, *accept / reject the rest of a visit*, an *about the body* box, located adds with a
  where parser, the attachment gallery and the value options; the scorer counts only reviewed rows
  (it had been scoring 137 empty rows as ground truth) and reports message-level report presence;
  runs take `--tag` and `--ids`.

### The second eval run — partial

Against the ten verified emails (loose match; small n, read as direction): `observedFrom` precision
Haiku 35% → 67%, Haiku + Jev 41% → 86%; the season wrap-up now yields no report from every engine.
But Haiku missed three emails the founder found reports in — a relayed hazard map read as advice, a
one-line drive-by, and an invitation's one observation — because the gate fired on the email, not
the sentence; the Jev pipeline missed two. Sonnet got all three and turned the wrap-up into zero
reports and six body facts (44 facts over 37 emails). The gate now says *sentence by sentence*
with those three as its examples; **that wording is unmeasured**, because the Anthropic credit ran
out mid-run: Sonnet drafted 37 of 110 (six of the reviewed ten, 31 of the next hundred), and the
Haiku and Jev re-runs on the new wording made no calls. Spend: Haiku $0.69, Jev pipeline $0.82,
Sonnet $1.66.

### After the top-up — the errors first, then Sonnet 5.5 (2026-09-29, later)

The founder refilled the Anthropic credit and asked for the failures to be fixed before any more
spend. Every non-credit failure across all runs was one bug: **Sonnet thinks adaptively at `high`
effort by default, the thinking is spent from the same `max_tokens` as the JSON**, and long emails
came back cut off mid-string — reported by the SDK's parse helper as "Unterminated string", hiding
the stop reason. `callStructured` now streams with a 32k budget and checks `stop_reason` first
(`ClaudeIncompleteError`); `ClaudeCallOptions` carries `effort` and a per-model thinking-off; Jev
retries 429 / 5xx / 529 with backoff. The eval scorer had its own bug: it paired reports by visit
number, so an engine that split "open water yesterday" into its own visit scored a perfect
Willoughby as all misses; it now pairs each body's reports by shared values.

**Claude Sonnet 5.5** (`claude-sonnet-5-5`, released 2026-09-28) needed only its ID and a rate row:
same price as Sonnet 5, and none of its five breaking changes touch a structured-output call. Its
512-token cache minimum means the system prompt now caches. At `medium` effort with adaptive
thinking it was faster, cheaper and more accurate than with thinking off. **Haiku 4.5 retires "not
sooner than 2026-10-15"** (the models overview), so no engine should be built on it.

Runs (the sentence-level gate, measured this time), against the ten verified emails and the
sample's 60 non-report emails:

| engine | ¢ / email | median latency | reports found, 150 drawn | false reports, 60 non-report | `observedFrom` precision (10 verified) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Sonnet 5.5, medium | 1.5 | 4.6 s | 146 | 2 | 80% |
| Haiku 4.5, sentence gate | 0.4 | 3.5 s | 126 (was 119) | 4 | 80% |
| Haiku + Jev, sentence gate | 0.6 | ~5 s | 125 | — | 40% |
| Sonnet 5 (first run) | 4.2 | 29 s | — | — | 47% |

Zero errors over ~400 calls. Sonnet 5.5 now drafts every unreviewed message in the review page,
contested against Haiku; a rebuilt page refreshes a draft only where the reviewer has not touched
the message. Spend this round: $3.1.

### The self-review pass — what it caught

`/code-review xhigh` over the branch found 14; 13 are fixed in the last commit. The one that
mattered most: **renaming the sheet's field would have thrown on every sheet an earlier build
saved** — the phone's saved and queued drafts, the web sheet kept across a reload — because every
reader indexes `fields[key].chips`. `reviveSheetState` (core) fills a missing field and lifts the
old chip into the list, and both stores revive on read. The A10-1 note that the installed APK is
not a migration concern was about the server's read APIs; a draft on the phone is. Also caught: a
sighting whose place a surface cannot name read as the whole lake (now *part of the lake*); the
revision diff flagged an untouched claim across the rename; Stage B could not locate a sighting by a
place name, so D210's own example was dropped; `air_pockets` had lost shell ice's thaw
persistence. Left: the where-question state now lives in four copies across the surfaces, and *N of
M to answer* reads as required where a where is optional — on the ice chips as much as sightings.

### The PR #82 review — what Greptile caught

- **P1 — a dangerous sighting made no pin.** D210 said an open or skimmed part seen from afar is a
  sighting *and* a hazard, but only the extraction prompt was told so: a skater tapping *Still open,
  south end* posted a line on the card and nothing on the map. Fixed where it belongs, on the server
  at report create and on an edit that adds one (D210 amended): the pin's shape is the named part of
  the outline, and it is skipped where the author drew one. The sheet says the pin will be theirs.
- **P2 — one place per sighting type.** Open water at both ends could not be said. A second place is
  a second chip of the type (`open#2`, the key stored reports already had); *Another place* on the
  where card, for ice and surface chips too, which had the same limit since A10-3. The where-card
  model moved into core (`whereCardsFor`), retiring the four hand copies the self-review flagged.
- **P1 (second review) — a smaller drawn pin cancelled the area's pin.** "Skipped where the author
  drew one" had been written as *same type, footprints touching*, so a 40 m pin inside *Still open,
  south end* stood in for the whole south wedge, and the rest of what they reported had no warning.
  Now the drawn pins must *cover* it (`drawnCoversDerived`: same type, their union over ≥ 99.9% of
  it, failing open). A partial drawing gets both pins, and auto-merge unions them if they touch, so
  warned area never shrinks. The earlier test had asserted the bug.
- **P2 (second review) — the hint promised a pin that wasn't made.** *Goes on the map* showed for any
  open or skim sighting with a `where`, but near shore and an extent alone derive nothing. The sheet
  and the server now read one rule (`whereNamesPinShape`); the copy is unchanged. What the sheet
  still can't see: a bay the body doesn't know, an outline with no sector frame, or a wedge no
  simplification fits under the vertex cap. All three are server-side edge cases.

### Open-Meteo's local times are an hour off across DST — found 2026-09-30, fixed here

Not A10 work. It rides on #82 so it ships before the first real season. While pulling one
morning's weather by hand, Open-Meteo put a December sunrise at 08:19 (it was 07:19 EST).
Measured against the forecast, archive and historical-forecast endpoints: under `timezone=auto`
Open-Meteo applies **the offset in force at request time** to every hour and day in the response,
and never switches at a transition. `unixtime` values are unaffected.

- **`weatherArchive.fetchLocalHourly` trusted those stamps.** Its docblock said `iso8601` was
  "DST-correct without a timezone database"; that assumption was false. A backfill that crossed a
  change filed every hour on the far side of it into the wrong hour, and near midnight into the
  wrong day. It now asks for `unixtime` and stamps each hour with `localStampAt` (core) against the
  response's zone. A window edge that no longer starts at local midnight is dropped, not written
  over a stored day.
- **The season watcher** (`imageryIngest.fetchDailyLows`) used `daily=temperature_2m_min`, whose
  days are cut the same wrong way. The CLI twin used UTC days, so the two could disagree about when
  winter began. Both now read hourly and cut through `dailyLowsFromHourly` (core).
- **The weather-timeline demo cache** was labeled an hour late throughout (a September fetch of
  January). `fetch-archive.ts` stamps locally now; re-run it before re-exporting the SVG.
- `weather.ts` (unixtime + a per-hour zone offset) and `conditions.ts` (absolute instants) were
  already correct.
- **Existing dev `weatherDays` rows are left to age out** (founder, 2026-09-30); no real season has
  started.

### Deltas from the conversation — read these before extending

1. **Per-value vantage was proposed in the conversation and not built.** Reading the code, it needs
   a vantage control on every chip on both surfaces, or an extracted value the author cannot
   correct (D196 forbids that). A located sighting says the same thing (D210). The founder had left
   this call to the build.
2. **An open or skimmed part seen from afar is both a sighting and a hazard.** The sighting is the
   reader's line (*Still open, south end*); the hazard is the map pin that decays and warns — the
   safety object (D3). One fact, two representations with different jobs, stated in D210 so neither
   engine nor sheet has to guess.
3. **"Other engine only" rows are gone from the drafts.** They were 7 accepted of 22 on the first
   ten, and when two engines split visits differently they arrive as duplicates. Disagreements still
   show as the contested highlight.
4. **The next batch is drafted by the best Sonnet run that exists** — new prompt for 31 of the next
   100, first prompt for the rest — and the page names the drafter per message.

### Owed

- **Top up the Anthropic credit** (founder), then: the Haiku and Jev re-runs on the sentence-level
  wording (~$2.20), Sonnet on the rest of the next hundred (~$4.60), and a fresh draft for the
  batch. Both are one command each in `training_data/tools/eval`.
- The founder's next review pass, in the corpus-weighted order; the floor sweep once about fifty
  messages are reviewed.
- `aboutBody`'s moderator queue, "holes" in the sheet, a where by distance along a track, surface
  through the day, the resolver's spelling — roadmap § A10 Deferred.

## Built record — A10-10 (2026-12-19, `photo-track-placement`): photos placed along the track on both apps

The founder asked for every way a photo gets its place on both apps: the file's own location, the
report's track at the minute the photo was taken, and the person's hand. The phone had all three
since A10-7; the web had the first and the last. This adds the track to the web through one rule
in core that both apps now follow, revising D207's line on Google Photos picks (D478). The first
build left four questions; the founder ruled on them the same day (D478's A–D), and the rest of
this record is the build as ruled.

- **Where a report's timed track comes from.** The server keeps an activity's `path` as a line
  with a start and an end time and no time on any point (`toGeoJsonLineString`), so a track read
  back from it (an unreported skate, a phone's recording opened on the web, a published report's)
  cannot say where the skater was at a minute, and places nothing. Drafts don't sync between
  devices. The timed tracks are the ones the device made or read: on the phone, its own recording
  (`getTrack`) or, new here, an imported GPX file's points; on the web, a GPX file imported in the
  sheet. `planGpxImport` returns the cleaned points with their times beside the path. A point whose
  `<time>` names no zone (no `Z`, no offset) is used by the import as before; a file with any
  such point keeps none for placing, so the points kept are always the ones the stored path is
  drawn from (the hidden put-in's trim relies on it, below).
- **The time rule, one for both apps and every source (`placementInstant`, core `photoTime`).**
  EXIF writes the camera's wall clock with no zone; `exifr` revives it in the browser's zone and
  ignores `OffsetTimeOriginal`. Both apps now read the pair raw (`readExifTakenAt`): with the offset
  the time is exact (`takenAtExact`); without, the wall clock is kept as written (`takenAtWall`,
  `YYYY-MM-DDTHH:MM:SS`, additive and optional on `DraftPhoto`, so every saved draft still loads)
  and read in the lake's IANA zone at placement (`wallClockInstant`, core `zonedTime`). That read
  counts only when the clock names exactly one instant in that zone: the skipped spring hour and
  the repeated fall hour place nothing. Times count only within the image cleaner's bounds, which
  the two readers share (`exifFacts.ts`: 1980 through 2100, an offset within ±14:00 in 15-minute
  steps). `takenAtMs` decides which report and which day. Against main: a Google Photos pick goes
  by Google's time whenever it has one, as before; on the web, an uploaded file whose EXIF time
  carries its offset now goes by that true instant, where main read the clock in the browser's
  zone; on the phone nothing changed, except a file whose only time is `DateTimeDigitized` with
  `OffsetTimeDigitized`, now read with that offset. Fast-checked: a
  wall clock round-trips through its zone's formatter; a nonexistent or ambiguous time is never
  placed; the process's own zone (run under two `TZ` values) never changes where a photo goes.
- **Where each app gets the lake's zone.** Its own public query, `waterBodies.timeZone`
  (`lib/lakeTimeZone.ts`): the IANA zone Open-Meteo named for the lake's weather cell, from the
  newest seven `weatherDays` rows of its browse cell, then of its filter cell, by the
  `by_cell_day` index: one body read (following a merge, as `get` does) and at most 14 small
  indexed reads, no new dependency, and reactive, so the zone arrives when the rows do. Only the
  report sheet subscribes, on each app. The first build put it on `waterBodies.get`; Review 10
  moved it out, because every lake page holds `get`, and the daily `refreshTierDays` cron patches
  even unchanged rows (and any cache-miss weather read writes), so every such write re-ran the hot
  query for everyone on the lake. `get` is main's shape again. Only a region's zone counts
  (`isRegionTimeZone`: not `UTC`, `GMT`, an `Etc/` zone or an alias with no region; Open-Meteo's
  `timezone=auto` answers a region's for any point on land, so a bare `GMT` is its lookup missing).
  It is null for a lake whose weather nobody has read; the sheet's own weather cards read it,
  which writes the rows. The web holds zones in a module store (`lib/lakeZones`) filled by
  `useSheetBody`. The phone's `useSheetBody` returns `lakeTimeZone`, the live zone else its cache
  (`cached_body_zones` in the body-cache database, LRU-capped at 50 like the bodies), written by
  the sheet only, so a sheet with no signal has it for any lake whose sheet the phone opened with
  signal. The alternative, a zone lookup bundled into each app, was not needed.
- **Google Photos picks (web).** The page downloads each pick and runs it through `processPhoto`
  like any file, so the file's own EXIF time places it: with its offset it is exact, carried as
  `takenAtInstantMs` beside Google's time (which still assigns the report and day, so a date
  edited in Google Photos wins there, as on main); without it, the lake's zone reads it. Google's
  `createTime` places only a file with no time at all (`pickedPhotoTime`); it names its zone, so
  the server passes it as exact. Every pick is placed along the track this way (D478 A). A file
  whose time the reader refuses (outside 1980 through 2100, no real calendar time, or an offset
  tag filled with something that isn't an offset) has a time all the same: it is carried as
  `takenAtRefused` and places nothing, Google's time still assigning its report and day (Greptile
  on #298). One reader decides for every door, `fileTimeFields`: the first date tag the file fills
  decides, a later tag never stands in for a refused one, and a blank-filled tag (`    :  :  `,
  EXIF's unknown time) counts as absent.
- **The phone.** `photoTimeOf` (`lib/photo.ts`) gives the same time fields from the picker's or
  the library's EXIF through core's reader; the library's own `creationTime`, an epoch instant,
  is exact for a file with no EXIF time, and never for one whose EXIF time was refused.
  `toDraftPhoto` places through core's `placeOnReportLake`
  with the report's candidate (`reportCandidate`: the outline, the track, the lake's zone), on
  every door: the reel, the grid, the system picker, a share into an open sheet. The phone's own
  zone no longer places anything; `exifTakenAt` still reads it for the report and the day.
- **A GPX imported on the phone places photos (D478 C).** `TrackImport` keeps the file's timed
  points in the drafts database (`imported_tracks`, by activity; `saveImportedTrack`), and
  `trackPointsFor` (`lib/trackPoints.ts`) reads a report's recording first (through `processTrack`,
  the cleaning its upload goes through, so the trim cuts where the stored path's does), else its
  import. A photo added after the
  import places along it, and `PhotosSection` runs `placeAlongTracks` for its report whenever its
  candidate changes, so the photos already there are placed as the import, the zone or the outline
  arrives, or the put-in switch changes. A failed write costs only that placement.
- **The web's tracks survive a reload (D478 D).** `lib/sheetTracks` keeps the points in memory
  for the tab and in IndexedDB (`lib/sheetTrackDb`, `skating.reportSheet.tracks`) for a reload,
  following the photos' store: the same scoped database (`createScopedDb` in `sheetPhotoDb`), the
  same claim from the stored sheet record (its owner, its draft, and now the activities its reports
  link), restored on load and reconciled on every claim. A failed write or read costs the track on
  a reload, today's in-tab behavior, and never the sheet. Never sent, never synced.
- **How long a timed track sits on the device.** On the web: a stored track the claim doesn't name
  is deleted, so it goes when the Post goes out, the draft is discarded or replaced, the report's
  track is removed, or the account changes. An abandoned draft's points stay as long as its sheet
  record, seven days from its last save (`STORED_MAX_AGE_MS`); the first page load after that sweeps
  the record, and the track with it. A browser that never opens the app again keeps them until its
  site data is cleared. On the phone: an import is kept while a saved draft or the open sheet links
  its activity; it is pruned when a draft is deleted (sent or discarded), at each import, and when
  the app opens. A sheet closed unsaved leaves its import until the next of those. Local
  recordings keep their own rules (Phase 08). Neither the imports nor the recordings and drafts
  are scoped to a person: they survive sign-out, so the next account on the phone keeps the last
  person's imported points until a prune drops them (a known limit, below).
- **The hidden put-in (D478 B), fail closed.** With `showPutIn` off, `reportCandidate` clips the
  placement track by `PUT_IN_CLIP_M` (150 m) at both ends with `clipTrackEnds`, which shares
  `clippedEnds` with the map's `clipPathEnds`. A photo the track would place inside the trimmed
  stretch stays unplaced; one it had placed there is unplaced, its placement left free; a hand
  placement is never touched. Showing the put-in places them again. Both apps.
  - **It hides at least what the map hides (Review 10).** The map trims the stored path, which the
    web thins past 8,192 points (`downsample`, now core's, a subsequence of the same points), and
    150 m along a thinned line reaches further along the skate. `clipTrackEnds` takes both trims,
    the stored one mapped back to the fixes it kept, and keeps what both keep. Fast-checked: a
    track-placed photo's instant is never outside what the map's trimmed path shows. The phone
    stores its paths unthinned.
  - **What the device can't judge, it doesn't keep (Review 10).** The first build left a track
    placement standing whenever the outline, the track or a zone-less clock's zone was missing, so
    a photo placed 80 m from the launch, reloaded with a failed IndexedDB restore (or posted before
    the restore or the outline landed), then posted with the put-in hidden, went up at 80 m from the
    hidden launch; on the phone, the same for a sheet reopened offline with no cached outline and
    sent from the queue. Now `hiddenPutInPlacement` (core `trackPlacement`) unplaces such a photo
    in the sheet, outline or no outline, on any Post, and the ordinary pass places it again when
    the missing piece arrives and it falls outside the trim. And every upload is judged as it is
    built (`sendablePlacement`), through one core function: the create's flush (`flushPost`, both
    apps, via a `placementKnown` effect: the web's `tabPlacementKnown`, the phone's
    `queuedPlacementKnown`) and each app's edit save. A track placement on a hidden put-in goes up
    with a coordinate only when judged again then against the trimmed track; otherwise without one,
    and the send never waits. The share door's sheets reach the server only through the queue, so
    the flush's check covers them. Fast-checked over arbitrary photos and missing pieces: no upload
    carries a track placement within the trim, nor any when the track, the outline or a zone-less
    clock's zone is missing; hand and own-location photos go as the author left them.
  - **A row an unsent attempt made says what the sheet says at the send (Greptile on #298).** A
    photo row stores the coordinate it is created with, and the server has no way to change it.
    The first build reused a row an earlier attempt made (a retry after a later upload failed, a
    queued draft reopened on the phone, an edit's second *Save changes*) without asking the gate
    again, and the web's retry even put back the earlier attempt's photo whole, so a photo moved,
    taken off the map, or left on a put-in hidden since could post its old coordinate. Now each
    row's placement is recorded beside its id (`rowPlacement`), and before the create a row is
    reused only while it still matches `sendablePlacement` now (`rowStillSays`, to the bit; a row
    with no record never matches). Otherwise the draft forgets the row and its files and the photo
    is uploaded again with what it says now, and the old row is deleted (`photos.remove`,
    best-effort: a row nothing attaches is never served, and the 30-day orphan sweep takes what
    the delete misses). A launch photo's row is held to never placed the same way. The web's
    retry keeps only an attempt's uploads beside the sheet's photo as it is now (`withUploadsOf`).
    No server change: the uploader's own delete already covered an unattached row, and a new
    write on a photo's coordinate would have widened what an author can change on a posted one.
    The cost is a second upload of the two files, and their two upload grants, for a photo whose
    placement changed between a failed attempt and its retry, and that upload can meet the hourly
    photo limit where the reused row would not have (it is then left out or refused as any upload
    a limit stops; the old location is never sent either way). Once the create has gone the Post is
    resent as it went (the sheet takes no change then, as before). Fast-checked over sequences of
    failed uploads and changes (a hand move, *Take it off the map*, the put-in hidden or shown, a
    lake change, the track lost or back), on the phone's path and the web's: every row the Post
    attaches is live and says what the gate says at its send.
  - **An old row is deleted only where nothing can have attached it (Review 13).** `photos.remove`
    deletes a photo its caller owns even if attached. The create's flush deletes before the create
    goes out (`postCreateSent` false), when no Report names the row. The first fix had the edit
    saves delete before the `reports.update` that replaces the row, so an earlier *Save changes*
    that landed with its answer lost, followed by a second whose update failed, left the live
    Report naming a deleted photo. Each edit save (both apps) now deletes only once its update has
    landed, and leaves the row alone if it fails. A launch row with no record (an earlier build's)
    may be attached already, an attach whose answer was lost, and that build carried a Report
    photo's row to a launch placed or not, so it can be trusted neither as unplaced nor as
    unattached: it is forgotten and replaced by a fresh unplaced row, never deleted. If it was
    attached, the launch can show the photo twice (a known limit, for a draft from before this
    build whose attach answer was lost); one nothing attaches is the orphan sweep's.
- **Gaps.** `placeOnLake` refuses a time before the first fix or after the last (no clamp), and
  `trackPositionAt` a gap longer than 15 minutes or two fixes more than 100 meters apart, on both
  apps; an instant on a fix is the fix. A recorder keeps no fix while the skater stands still
  (`appendPoint`'s 5 m gate), so a stop to take a photo still places; a lost signal doesn't.
- **Which wins, one function for both.** `placeOnReportLake` (core `trackPlacement`): its own location
  on the water, else the track at an instant, else unplaced. A hand placement (`placement: 'hand'`)
  and *Take it off the map* (`'off'`) are the person's. `placeAlongTracks` (on the web
  `usePlaceAlongTracks`, on the phone `PhotosSection`) places an unplaced photo only by the track,
  places a held hand pin once its lake's outline shows it on the water, and judges a track
  placement again (moved, or unplaced) as the track, the zone or the put-in switch changes, but
  not a wall clock's while the zone isn't there. A track placement drops its coordinate when the
  photo moves to another report. A10-1's `placePhoto` (it clamped to the ends and crossed any gap)
  is gone. Taken off the map (`takenOffTheMap`, both apps), a track placement loses the track's
  point: before Review 10 the phone's *Place* chip put it back at that point as a hand placement,
  which the hidden put-in's rule then never touched; now *Place* opens the lake map.
- **Who unplaced it (Review 13).** The lake round trip (Greptile on #298) re-placed any unplaced
  photo with no `placement` by its own location, and before it the ordinary pass placed one along
  the track. But main's phone chip took a photo off as `placeOnMap: false` alone, its own location
  kept and no `off` written, so a draft saved that way on a preview build and reopened here came
  back placed at its own GPS, and posted it (a main-era hand pin taken off the same way too). Now
  the rule is: nothing automatic places an unplaced photo unless the app shows it was the app that
  unplaced it. The mark is `unplacedByApp: true` on the photo, set where the app unplaces on its
  own (`placeOnReportLake` finding no place, a hand pin off the lake's water, `withoutTrackPlacement`
  for the hidden put-in, the web's lake change through `unplacedByTheApp`) and dropped when the
  photo is placed or taken off. Absent is the person's call (`heldOff`), so a draft from before
  it, in either store, needs no migration and reads the safe way; both stores keep the whole photo
  record, so the mark survives a save and reload. `placeAlongTracks` (`replaced`,
  `hiddenPutInPlacement`) never places or moves a held-off photo; the hidden put-in still drops a
  track point from one. The cost: an older draft's photo the app had left unplaced (its own
  location off the water) is no longer placed by a track imported later; placing it is a tap.
  Moving a photo to another report still runs the rule afresh, as main did. Fast-checked: for any
  unmarked unplaced photo and any run of automatic passes (outline, track, zone, put-in switch),
  it stays unplaced and unmarked, and no upload built from it carries a placement.
- **What the person sees.** The tile's mark reads *Placed on the lake from your track*, and the
  strip says *Some photos were placed where your track was when you took them. Check they're in
  the right spot. Open a photo's menu to move one or take it off the map.* (a draft for the
  founder's copy pass). Moving is the existing *Place it on the lake*; *Take it off the map* is new
  on the web. The phone's reel hint now says *A blue corner means it's placed on the lake.* (also a
  draft); it stamps `placement: 'track'` on a track placement, `'hand'` on its *Place* chip and a
  tap on its lake map, and `'off'` when *Placed* is tapped to take a photo off
  (`lib/photoPlacement.ts`).
- **Unverified, needs a device or an account:** whether Google's download keeps the EXIF time tags
  (if it strips them, every pick falls back to `createTime`, still exact); what the iPhone's and
  Android's pickers hand over (Android's `expo-image-picker` gave no offset tag in A10-8's pass, so
  its photos now go by the lake's zone; whether either passes `OffsetTimeOriginal` through is
  untested); that the library's `creationTime` is the capture instant. The lake's zone is wrong for
  a camera whose clock was never set to local time.
- **Owed / found:** after a report is posted, no surface can move or un-place a photo's position
  (an edit keeps or removes whole photos). A photo's own GPS location near a hidden put-in is
  placed and sent as before (an older gap than A10-10, not this rule's). Both are on B04's running
  list (2026-12-20), with the phone's missing move, what its *Place* does after a take-off, the
  phone's unverified time reader, and the tracks and drafts that survive sign-out.
- **Known limits, not fixed:** a photo taken off the map and picked again is a new draft, and is
  placed again by the rule. A camera's clock that drifts from the track's moves a placed photo
  along the track by the drift. A published track's start and end times let a reader estimate
  roughly when a placed photo was taken, from where it sits along the line. The phone's
  `imported_tracks`, like its recordings and drafts, survives sign-out: the next account on the
  phone keeps the last person's imported points until a prune, tied to the open founder decision
  on whether phone drafts are scoped per person. No code for it in A10-10.
- **Known limits review 11 found, not fixed:**
  - Phone recordings are placed on the processed track (`processTrack`: smoothed, and its tail
    trimmed as before). A photo taken standing still at the very end of a recording, with no usable
    location of its own, is no longer placed by the track, and a mostly stationary recording can
    place nothing.
  - The phone knows a lake's zone offline only if its sheet was opened on that lake with signal
    before; a wall-clock photo on any other lake waits for the zone (unplaced on a hidden put-in).
  - The phone's hazard prefill can take a coordinate the track gave a photo, once the sheet has
    judged it.
  - A crash between a photo's row and its checkpoint can judge the photo again on the retry, against
    what the device holds then.
  - In an edit, kept photos already posted are not judged again if the put-in is hidden later; their
    coordinates were already public.
  - A phone draft saved before this build can hold a photo the old code pinned to the track's
    first or last fix with no `placement` mark. The hidden put-in's checks (`hiddenPutInPlacement`,
    `sendablePlacement`) judge again only photos marked `placement === 'track'`, so such a photo
    would post at the put-in even when the put-in is hidden. The founder's ruling (2026-12-20): not
    fixed now, since nobody has a phone build that can submit a report; it is fixed, or old drafts
    are discarded, before a phone build that can post ships.
- **Two web property tests failed once under load** (`sheetRemoval.properties`, seed 7;
  `sheetStore.properties` "age"), each in one full run while the machine's 15-minute load average
  was about 8, and both passed alone repeatedly, the failing seed included, and in the next full
  run. A test artifact, not a product bug: the fake-IndexedDB deadline in the fixtures
  (`DEADLINE_MS` in `sheetStore.fixtures.ts`) is 15 ms against production's 10 s, and the track
  store is its own database, so a loaded machine can miss the test's deadline.

## Plan — A10-8 (scoped 2026-09-24, re-scoped 2026-09-28): photos, asked for when they're wanted

**Founder ask (2026-09-23):** connect Google Photos and Apple Photos, ask them for every photo in
the skate's window (or the day, before the window is set), and browse that list to choose what to
include. **Go-ahead 2026-09-24** on three recommendations; **re-scoped 2026-09-28** after the
founder's first device pass on A10-7 and a check of the platforms' rules, both below. Stacked on
nothing: `main` has A10-7.

### What the device pass found — 2026-09-28, read this first

- **The photo prompt blocked the sheet.** Opening the Report tab asked for the photo library at
  once, before a lake or a time. The reel's effect requested permission whenever the sheet had an
  end time and Photos was open, which every new sheet has. On Android 14+ that prompt is the
  *Select photos / Allow all* dialog, so the person had to choose which photos Gli could see before
  the report had a lake.
- **The reel never ran on a device.** SDK 57's `expo-media-library` throws from
  `getAssetsAsync` and `getAssetInfoAsync` imported from the package root (the class-based API
  replaced them). A10-7's reel called both, its `catch` read the throw as an empty roll, and the
  sheet said *No photos from those hours.* Typecheck saw only `@deprecated`, and no test loads the
  module.
- **Google Play restricts the library permission.** Since 2025-05-28 an app may hold
  `READ_MEDIA_IMAGES` / `READ_MEDIA_VIDEO` only when the system photo picker cannot serve its core
  function (gallery-type apps), and a custom picker does not qualify on its own. Attaching photos
  to a report is the picker's case. A10-7 added the permission.
- **Android's system photo picker already reaches the cloud.** It needs no permission, shows the
  person's Google Photos library (backed-up photos not on the phone) beside the device's, and on
  current versions asks whether to share a photo's location. `expo-image-picker` already opens it.

So on Android the phone reads no library; the system picker is the door, and it already holds what
a Google Photos connection would have added there.

### What the providers allow — checked 2026-09-23

- **No cloud API reads a photo library by date any more.** Google removed the Library API's read
  scopes on 2025-03-31 (`photoslibrary.readonly` and its siblings answer 403); an app may now
  list only what it created itself. Apple has never had a web API for iCloud Photos.
- **Google's replacement is the Photos Picker API.** The app creates a session and gets a
  `pickerUri`; the person picks **inside Google's own UI**; the app polls the session until
  `mediaItemsSet`, then lists what was picked. The only session setting is `maxItemCount`: **no
  date filter, no preselection.** Scope `photospicker.mediaitems.readonly`. A picked item carries
  `createTime` (capture, not upload), size and camera, and **no location**; its bytes come from a
  `baseUrl` that needs the bearer token and lives 60 minutes, and Google strips location from the
  bytes too. The app must pass **Google OAuth verification** before the public can use it; until
  then it runs in testing mode for a named test-user list, where a refresh token expires in seven
  days.
- **On the phone the library is already reachable** (`expo-media-library`). On iOS that library
  includes iCloud Photos (the reel downloads what is not on the device). On Android it holds what
  is **on that phone**, and Play's policy keeps it out of reach (above).

So: the phone's list is ours to draw on iOS; Google's list is Google's to draw, and ours starts at
what the person picked. There is no Apple path on web.

### The calls (founder)

1. **(2026-09-24) Web gets *From Google Photos*:** an OAuth consent; the verification review with
   the store registration (2026-09-28 — the project stays in production, so the alpha clicks
   through Google's *unverified app* screen rather than running in testing mode).
2. **(2026-09-28) The phone does not, for now.** Android's system picker already shows Google
   Photos. The one case left is an iPhone that backs up to Google Photos, and it waits.
3. **(2026-09-24, narrowed 2026-09-28) The library becomes a full-screen grid opened from the
   Photos strip, on iOS.** Android never asks for the library (Play's policy); its door is the
   system picker. The strip stays as the compact view.
4. **(2026-09-28) Nothing asks for photos until the person reaches for them.** The sheet reads the
   permission's state silently; the prompt comes only from a tap.
5. **(2026-09-28) No stored Google token.** Every *From Google Photos* is its own consent (one tap
   once granted) followed by the picker, in one browser trip. The access token lives in the picker
   session's row for at most its hour and is deleted with it. That leaves no connection to manage,
   revoke, export or sweep, and testing mode's seven-day expiry never applies.
6. **(2026-09-28) Picked bytes come back from an action**, not an HTTP route. The Convex client
   already carries the caller, and the web needs no CORS or hand-built auth header.
7. **(2026-09-28) Gli is a share target on both phones.** Android through an intent filter (no
   permission); iOS through a Share Extension, configured here and untested until iOS is set up.
   Shared photos open a new report; if the open sheet already has something in it, one prompt
   asks whether to add them to it or start a new one.

### Workstreams

§8.4 through §8.7 below, in that order; one PR, commits per workstream. Estimate ~3,000 lines.
**D207** records the calls (pickers, never a library on Android; no stored token).

### Owed before code (Google Photos only; the rest needs nothing)

- ~~A **Google OAuth client**~~ — done 2026-09-28 (see the built record's Owed): a Web
  application client in the Cloud project that already holds Firebase, the one scope on the
  project's Data Access, the redirect `<WEB_APP_URL>/google-photos/callback`, and
  `GOOGLE_PHOTOS_CLIENT_ID` + `GOOGLE_PHOTOS_CLIENT_SECRET` on Convex dev. The project stays in
  production rather than testing mode, which is project-wide and would lock Google sign-in to
  test users too.
- **iOS, when it is set up:** an App Group (`group.com.teaganatwater.gli`) registered for the
  Share Extension.

## Review pass — 2026-09-19

A fresh-eyes review against the code, before any build. What it found and what changed:

- **Wrong claims corrected.** The flush order is hazards → tracks → reports, not tracks first.
  `compassPointFor` is a label lookup; the sector geometry is new (§3.2) and casts from the
  interior point. `strava_path` has no caller either — passed-hazards is a first build, not a
  wiring job (§3.4). A min-only thickness reading is a validator change, not a schema one.
  `validateReportInput` requires only body + end time, and its header says a notes-only "don't
  skate here" is valid by design — so the minimum set is create-only (§2.4). `reportTime −
  skateEndTime` is a query, not a field. The mobile EXIF pass reads coordinates, not `takenAt`.
  D55 bundling does not survive a saved draft today (§9.1).
- **Consumers listed** (§2.4): a dozen readers of `iceTypes` beyond the four named, the
  calibration instrument's hard-typed method, `readingUpperCm` on a min-only reading, the photo
  orphan sweep, content purge, data export, flag and moderation targets, notification
  coalescing, bounty fulfillment on thumbs.
- **Shape changes.** One transactional `posts.create`; Post moderation semantics; conditions as a
  reason set separate from blockers; `observed_others` dropped; `sighting` added; no
  `observedFrom` backfill; `where` composes bay + sector; thumbs stay on Reports; five PRs, not
  four, with the plumbing PR ahead of the sheet.
- **Founder calls the same day:** *Confirm & Post* for extracted chips; partial Posts show their
  matching Reports; moderation per Report or per Post; no register note for the eval corpus; a
  week-old Post takes no new Report (D199); the whole corpus replayed on its own deployment, the
  miss list as the coverage check (D200).

## Workstreams

### §1 — Extraction eval and contract *(experiment; gates §5)*

- §1.1 The contract above as a core type + a Zod schema; an `Extractor` interface with one method.
- §1.2 The eval harness under `training_data/google_group/eval/` (gitignored): the recall tier
  scores presence and kind against `classify/labels_all.jsonl`; the **value tier** needs ~150
  reports field-labeled (a Sonnet agent drafts, a human verifies) — labeled here, not assumed.
- §1.3 Run three extractors — Claude-only (Haiku 4.5, then Sonnet 5) and Claude + Jev — and
  record precision/recall per field, latency and cost per report. The harness takes any
  `Extractor`; the title is part of the input. ~~⚠ Fix the prompt-cache boundary first: the
  2026-09-19 mention inventory (Haiku over 2,449 emails) cost $5.68 because the shared prefix
  (system prompt + vocabulary) sat after the per-message text~~ — **misdiagnosed** (build,
  2026-09-21): the inventory's prefix order was right (system block first, `cache_control` set);
  caching never engaged because **Haiku 4.5's minimum cacheable prefix is 4,096 tokens** and the
  prompt was ~800 (every row has `cache_creation_input_tokens: 0`, not just reads). Sonnet 5's
  minimum is 1,024. Caching would have saved ~$1.50 of the $5.68 — 4.37M input tokens were
  per-message body. Corpus-scale passes use the **Batch API** (50% off) instead of chasing the
  cache; the sheet's per-paragraph calls are too short to cache on Haiku. Still confirm
  `cache_read_input_tokens > 0` on the second call whenever a prompt is long enough to qualify.
- §1.4 The go/no-go for ghost-chip extraction is a per-field precision floor — a wrong ghost chip
  is a tap to dismiss, but a wrong *confident* one on thickness is a claim we suggested. Floors are
  set from the first run, not before it.
- §1.5 **The corpus replay** (D200): a replay deployment; `posts.importBackdated` (internal,
  `source: 'imported'`, skips D199, stamps the email date); fake authors; the extraction pipeline
  run over every report-bearing email (1,309) producing Posts + Reports + the **miss list**;
  a `replay-summary.md` under `training_data/` that groups the misses by what they would need
  (a new enum value, a new field, a `where` the union can't say, a kind of report the sheet has
  no door for). The founder reads the miss list, not the UI. Re-run on every contract change; the
  miss count is the coverage metric. Named-landmark mentions from the inventory feed the §Later
  ETL from here.

### §2 — Schema

- §2.1 `posts` table: `authorId`, `title`, `body` (prose), `reportIds[]` (ordered), `photoIds[]`,
  `latestSkateEndTime` (denormalized from its Reports — the D28 sort key; never `createdAt`),
  `moderationStatus`, `idempotencyKey`, `createdAt / updatedAt / editedAt`. Indexes lead with
  `moderationStatus` (the `isDone: false` lesson on the feed index), then `latestSkateEndTime`;
  `by_author`. `reports.postId` (optional; `eq()` reads only — the optional-index trap), backfilled
  one Post per existing report. `reports.putInId` (the tapped A06d point; `point` stays the
  representative coordinate). `photos.reportId` beside the Post link. `accessAlerts.reportId` +
  `idempotencyKey` (today `accessAlerts.create` has neither, so a replayed flush would file a
  corroborable claim twice).
- §2.2 `reports`: `observedFrom` (no backfill — absent means unstated), `suitability`,
  `sighting` (open / skim / frozen / snow_covered; valid only off-ice — the scouting term of the
  minimum set has storage), `skateEndPrecision`, `iceTypes` / `surfaceTags` widened to located
  objects, `snow` object, `iceThickness.readings[].{method, pokeCount, supportable, where}` and
  `iceThickness.scope`. A min-only reading needs no schema change — all three numbers are already
  optional; only `validateReportInput`'s "a range needs both" rule relaxes. `snowCoverCm` kept
  through widen→deploy→backfill→narrow, then dropped; `snow_covered` / `drifted` stay in
  `SURFACE_TAGS` for old rows, leave the sheet, and the Phase 04 `noSnow` filter reads both through
  one accessor.
- §2.3 Enums in `@skating/core`: `OBSERVED_FROM`, `SUITABILITIES`, `SIGHTINGS`,
  `SKATE_END_PRECISIONS`, `SNOW_COVERAGES / SNOW_IMPEDIMENTS / SNOW_DRIFTS`, `THICKNESS_METHODS`
  → `measured | estimated | poke` (no `observed_others` — that is `observedFrom`'s job; "fishing
  holes were 4 inches" is `estimated` + note), `ACCESS_CONDITION_REASONS` as a **separate set**
  from `ACCESS_ALERT_REASONS` (a condition is not a blocker: `accessPoints.ts` puts every live
  alert's target into `blockedIds` and directions demote it), `WHERE_KINDS`. `06-data-model.md`
  register updated (`dataModelRegister.test.ts`).
- §2.4 Validators and every consumer. `posts.create` is **one transactional mutation** taking its
  Reports inline (one Post key, per-Report idempotency keys) — a Post-less Report can never exist
  and "a Post requires a Report" is enforceable. The minimum set (D189) and the freshness window
  (D199) apply on **create only**, version-gated; `update` keeps today's rule so no existing
  notes-only report becomes uneditable. Readers of `iceTypes` / `surfaceTags` as `string[]`, every
  one through a core accessor: `reputation.ts` (`shareIceType`, D50 corroboration),
  `recommended.ts` + `reports.ts` (`black_ice`), `feedFilters.ts` (Phase 04 incl. `noSnow`),
  `feed.ts` chips, `contradictions.ts`, `reports.ts` feed cards / `recentCardsForBodies`, both
  `WaterBodyDetail`, `ReportDetail`, `FeedFilterBar`, the weather reducer, the admin rollups, and
  their tests. Readers of `readings[].method`: `iceCalibration.ts` (hard-typed
  `'measured' | 'estimated'` — D160's instrument counts `measured` only; `poke` is excluded like
  `estimated`), `reputation.ts` (`measured_thickness` boost), `feedFilters.ts` (`readingUpperCm` —
  a min-only reading has no upper bound and must read as *unknown*, not pass), `contentPurge.ts`
  (per-reading note redaction). One-report-per-post assumptions: `listFeed` (paginates reports;
  becomes a Post feed that lists matching Reports under a header), profile history,
  `seasonsForBody`, `notifications.ts` coalescing (`latestReportId` on a multi-body Post: the
  bucket names the Post, the tap target is the Report), `bodySummary.latestReportAt`,
  `attachReportToOpenBounties`, `ratings.ts` (bounty fulfillment flips on a helpful thumb *on the
  Report* — thumbs stay on Reports). Photos: `photoOrphans.ts` and `photoReconcile`'s expiry
  mode scan `reports.photoIds` + `hazards.photoIds` + access only — they learn `posts.photoIds`,
  and one writer (`lib/postPhotos.ts`) keeps `posts.photoIds`, `reports.photoIds` and
  `photos.reportId` from drifting on an edit. Departed-user redaction: `contentPurge.ts`
  `CATEGORIES` gains `posts` (title + body are exactly the typed-text bucket D62 clears at 30 days;
  the cutoff is the Post's `latestSkateEndTime`); `dataExport.ts` enumerates posts;
  `FLAG_TARGET_TYPES` / `TARGET_TABLE` / `resolveFlagTarget` and `MODERATION_TARGET_TYPES` gain
  `post`. Moderation semantics: a Post hidden ⇒ every Report hidden (and the `reportSubAreas`
  mirror — the writer list in `schema.ts` grows by one); one Report hidden ⇒ the Post shows the
  rest with all its prose; zero visible Reports ⇒ the Post is not shown. The same rule for feed
  filters: a Post appears with only its matching Reports under the header and not at all when none
  match, so filters stay per-Report and the `posts` indexes carry no filter columns. A `where: subArea(id)` on a chip is a label
  inside the Report and does **not** change A09 membership (`reportSubAreas` stays track- or
  point-derived); surfacing chip-located reports in a bay feed is a later read enhancement.
  The old web `ReportForm` (a `string[]` writer) keeps working against the widened schema until
  A10-5 — a dual-write validator, budgeted here.

### §3 — Core sheet model

- §3.1 A pure `ReportSheetState` reducer: sections, fill state, collapse summaries, the
  minimum-set check, the three chip states (`ghost` never serializes; `extracted` serializes and
  is marked; `solid`), and "author-touched fields are never overwritten by a later extraction".
- §3.2 `where`: the union, and **new** sector geometry — `compassPointFor` is a bearing-to-label
  lookup with no geometry and is reused only for the label. Wedges are cast from the body's
  **interior point** (never `centroid`, which is Turf `pointOnFeature` and sits on the shoreline),
  clipped to the outline; on a body with sub-areas a sector composes with a bay
  (`where = {subArea?, sector?}`: "north end of Malletts Bay"), which is what keeps a wedge honest
  on a concave or multi-lobed body; scoped to a bay, `sector` also takes `head` / `mouth` from the
  bay's mouth line (D193 amendment) — "the back of the bay" is a direction, not a name. `fast-check` property over real outlines: the sectors
  partition the outline, each non-empty, each inside it.
- §3.3 End-time chips: pin-at-open, half-hour ladder, solar gating, precision stamping, the D199
  window — `fast-check` across DST and midnight and the week boundary.
- §3.4 Passed-hazards: track × footprint bbox → candidates, refined by Turf against the footprint.
  **New**: neither `report_flow` nor `strava_path` has ever had a caller; D12's second bullet is
  built here for the first time.
- §3.5 Photo-window selection and EXIF → path-time placement (pure, given a track). The mobile
  EXIF pass today reads the coordinate only; `takenAt` is read here for the first time.

### §4 — Mobile: the sheet and its doors

- §4.1 The sheet replaces `ReportForm` (Tamagui); sections as collapsible summaries; *How was it?*
  pinned. Same component for create, review and edit (A06f's edit path folds in).
- §4.2 Doors: from a body (chips), from the New Post tab (page), from a finished recording, from
  `UnreportedSkates`, from a parking-lot detection (D20's on-water test at app open, when a skate
  today has no Report), from a saved draft, from **GPX import** (file picker → `pathToBody` →
  one Post if one day, a guided sequence if several), and from **search** (pick one or several
  bodies, no track).
- §4.3 Multi-Report Posts: the sheet stacks one section-set per Report with a body header;
  *add another lake* / *add an earlier visit* (same body, earlier end time).
- §4.4 Suggestions from others' recent reports as collapsed lines (D188).

### §5 — Ghost chips and extraction wiring

- §5.1 The Convex action behind the `Extractor` (Stage A + Stage B, or Stage A alone per the
  eval), behind the contributor + minor gate `reports.create` uses and a per-user meter
  (`lib/apiMeter.ts`); Stage A runs over the full title + body once per completed paragraph with
  a sequence guard (a late result never overrides a newer one or an author-touched field), Stage B
  per unit; evidence spans on long-press of an extracted chip. Stage A's per-body segments fill
  each Report's `note` with that body's own sentences (author-editable) — the body page shows
  prose without the Post.
- §5.2 The opt-out preference (a `NOTIFICATION_PREF_KEYS`-style profile pref), the per-Post
  *Extract from my writing* button, the privacy-policy sentence.
- §5.3 The two tiers: extracted chips pre-selected at or above the field floor, ghosts below;
  gated on §1.4's floors per field.

### §6 — Hazards in the flow

- §6.1 *Mark one here* — the existing `HazardCapture` (on-ice FAB *and* the from-the-couch
  tap-to-place of A05b) launched from the sheet as its third entry point, Report as provenance.
  One component, three doors; nothing new is drawn.
- §6.1a D55 bundling: without a track the candidate window (author's own unattached hazards on
  the body) widens to the whole day when no start time is given, so a morning hazard reaches an
  evening write-up. The ids must ride the offline draft (§9.1).
- §6.2 *You skated past these* tick-through, confirmations `via: 'report_flow'` — the three D52
  verdicts plus *didn't look* (A10-3 delta 4).
- §6.3 Ridge-crossing offer on crossed pressure ridges; photo → hazard pre-location.

### §7 — Access in the flow

- §7.1 The put-in / lot picker over A06d points; snap radius (D198); ~~create-new falls through to
  the A06d put-in flow~~ — there is no such flow (A10-3 delta 5): *somewhere else* is the report's
  `point`, and the moderator's tool is `features/access-point-authoring.md`.
- §7.2 Condition chips → access alerts (D197) with Report provenance; the one-line note.

### §8 — Photos

- §8.1 `expo-media-library` (new direct dependency) time-window query; EXIF on device (the D31/D42
  pass already exists); the path preview; subset selection; tag to Post + Report.
- §8.2 Web: drag-drop with the same window logic from EXIF.
- §8.3 **Video** — second pass: clips from the same window query, poster frame made on device
  (`expo-video-thumbnails`), a per-upload size ceiling, playback via `expo-video` / `<video>`,
  storage on R2 rather than Convex file storage above a threshold; `photos` grows a `kind`
  or a sibling `media` table — decided when the pass is scoped.
- §8.4 **Photos, asked for when they're wanted (both phones, A10-8).** Nothing prompts when the
  sheet opens. The Photos section reads the permission's state without asking
  (`getPermissionsAsync`); the reel loads only when access is already there, and otherwise offers
  *Show photos from your skate*, whose tap is the one prompt. Limited access shows the reel over
  what was shared, with *Choose more* (`presentPermissionsPicker`). The reel moves to SDK 57's
  class-based API (`Query` … `exeForMetadata`, `Asset.getInfo`, `Asset.getLocation`). **Android
  reads no library** (Play's policy, D207): the manifest blocks `READ_MEDIA_IMAGES`,
  `READ_MEDIA_VIDEO`, `READ_MEDIA_AUDIO` and `READ_MEDIA_VISUAL_USER_SELECTED`, the reel is iOS-only,
  and Android's *Add photos* is the system picker. The picker needs no permission on either phone,
  so `pickPhotos` asks for none; on Android it shows Google Photos too. Pure parts in core and
  tested: which state the reel is in, given the permission and the platform.
- §8.5 **The library grid (iOS, A10-8).** A full-screen route opened from the Photos strip
  (*See all*): the library for the window, paged with `Query.offset`/`limit` rather than A10-7's
  first 30, three columns of square thumbnails under a sticky header per local hour. Hours inside
  the skate carry an ice rail; the other Reports' hours are marked with their number (core's
  `timelineModel` spans). The header toggles *the skate* / *the whole day* (`photoWindow` /
  `sameDayWindow`, both A10-1's); before an end time exists it opens on the day. A tap selects, a
  long press previews full size, *Select all from the skate* is one button, and a sticky bar says
  *Add n*. Already-included photos open checked. Time and location are read on *Add*, per chosen
  asset, never for the whole grid. Pure parts in core and tested: grouping by local hour across a
  DST day, marking the window's hours and the other Reports'.
- §8.6 **Google Photos on the web (A10-8).** No stored token, no connection table. *From Google
  Photos* opens a window at once (so no popup blocker intervenes), and a mutation mints an
  `oauthStates` row (`provider: 'google_photos'`) and returns Google's consent URL
  (`access_type=online`, the one scope), whose redirect is the **web app's**
  `/google-photos/callback`. That page runs in the same browser as the Gli session, so it completes
  the pick **as the signed-in person**: an action consumes the state only if that person minted
  it, trades the code for an access token, creates a picker session, stores both in a
  `photoPickerSessions` row keyed by the state, and sends the window to `pickerUri + '/autoclose'`.
  The page that asked polls an action on the session's own `pollingConfig`, with *Waiting for
  Google Photos…* and *Cancel*; it never judges by the window, which Google's pages may sever. On
  `mediaItemsSet` an action lists the photos (their ids and `baseUrl`s kept on the row, so a later
  fetch can only name an item that was picked), and another returns each photo's bytes, sized to
  D31's full edge and never stored. The page runs them through the same `processPhoto` as any
  other photo (the re-encode strips what Google left) and adds them to the Post's pool with
  `takenAtMs` from `createTime`; with no location they are never placed by one of their own, and
  place-mode is how — or, since A10-10 (D478), the report's track, at the file's own capture
  time, else Google's. The session is deleted at Google, and its row here, when the add is done or
  abandoned; a cron sweeps rows past their hour; account deletion drops a departed person's rows.
  Online only, and said so. PRIVACY.md gains the sentence, plus the disclosure Google's
  verification asks for (Limited Use).
- §8.7 **Share to Gli (both phones, A10-8).** `expo-share-intent`: an Android intent filter for
  `image/*` (one or many; no permission), and an iOS Share Extension (configured, untested until
  iOS is set up). A share stages the files and, when the open sheet has something in it, asks
  once: *Add to this report* or *Start a new report*. A new report is a door (`?share=`): one
  Report with the photos on it. The latest capture time is a ghost end-time chip (source `photos`,
  a suggestion, never selected), and a photo on a lake the device knows names the lake, like the
  tab's GPS does. Added to the open sheet, a photo goes to the Report its time says, else the one
  on screen, since the phone has no pool (A10-7 delta 3). Time and location come from the file's
  own EXIF, read on device by a small JPEG reader in core (tested); a file without EXIF, such as a
  HEIC on iOS, arrives with neither.

### §9 — Offline (mobile only)

- §9.1 *Post* enqueues a Post + its Reports + attachments as one unit in the draft queue and
  flushes as one `posts.create`; the flush order is hazards → tracks → reports (`flushService`,
  safety content first) and a Post takes the report slot. D55 bundling must survive the queue —
  today `ReportDraft` carries no hazard ids and `toCreateArgs` never sends `attachHazardIds`; only
  the online path bundles. Fixed here.
- §9.2 The *Waiting to send* screen: signal state, the queue with hazards first, "safe to close".
- §9.3 Extraction offline: prose kept, action runs at flush *only if* the author asked for it
  before posting; nothing is ghost-chipped after the fact.
- §9.4 The D199 window is enforced at flush too: an expired queued item is surfaced, not posted;
  `UnreportedSkates` stops offering a skate older than the window.

### §10 — Web console

- §10.1 A full-screen authoring view: the body map with the path and placed photos, a thumbnail
  rail, the prose page, and every section of the sheet as a panel — the same sheet model, a
  different composition for keyboard and width. Dark-mode language from the Figma file.
- §10.2 Multi-Report Posts as tabs over one map.
- §10.3 State: **TanStack Form** holds the field state, bound to the core reducer's validation
  (§3.1); a small `localStorage` subscription keeps a half-written Post across a refresh. No
  offline queue on web — a Post with no connection fails with a message. No Zustand (one route,
  no cross-route state) and no SQLite; TanStack Store is the primitive under Form and Query,
  not something to adopt.

### §11 — Thumbs stay on Reports

- §11.1 No thumbs on Posts: nothing consumes them — D59 freshness, bounty fulfillment
  (`ratings.ts`) and D50 trust all key on Reports. The Post card shows the sum of its Reports'
  thumbs; a thumb from the card lands on the Report it is under.

### §12 — The reading side

- §12.1 Cards and details show `observedFrom`, suitability and don't-go; the body page shows
  **several** latest Reports, not one; the feed shows Posts.
- §12.2 Aggregates that read `iceTypes` learn about `where` (a "black ice, north end" isn't
  "black ice everywhere").
- §12.3 **The water-body map on feed cards and on the sheet** (Phase 05 decision 6, never built on
  the feed; folded in by founder call 2026-09-20 — named here when A10-1 opened). The card gets the
  body's outline as a small inline map with the Report's put-in and, when a `where` is set, the
  sector highlight from `sectorGeometry.ts`; the sheet's mini-map (§4 / §7) is the same component.
  Lands with A10-2's reading side.

## PR breakdown

Fewest sensible PRs; sub-workstreams are commits.

- **A10-1 — §1 + §2.1–§2.3 + §3.** The eval, the schema (widen half), the core model. Pure and
  testable; no UI. Deploy, backfill Posts and snow, narrow.
- **A10-2 — §2.4 + §7.2 (server) + §9.4 + §12.1.** The plumbing: `posts.create`, every consumer,
  the purge/export/moderation paths, the Post feed and cards, the details, the pre-sheet forms
  held to the create-only rules. What every later PR depends on. *(Built 2026-09-21; the size rule
  split the rest off.)*
- **A10-2b — §9.1–§9.3 + §12.2 + §12.3 + the profile history as Posts.** The offline queue
  reshaped around Posts (D55 ids in the draft, *Waiting to send*), aggregates that learn `where`,
  the water-body silhouette on cards (D203). *(Built 2026-09-21, stacked on #72.)*
- **The replay PR — §1.5.** After the founder's eval review decides the engine: the replay
  deployment, the snapshot import, `posts.importBackdated`, the runner, the miss list.
- **A10-3 — §4.1, §4.3, §4.4 + §6 + §7.** The mobile sheet with the chips, page and
  recording/unreported-skate doors; hazards; access. *(Built 2026-09-21, stacked on `-2b`; the
  search door and D204 / D205 came with it. Device-tested by the founder on the Android preview
  build.)*
- **A10-4 — §5 + §8.1 + the rest of §4.2.** Extracted chips, the camera-roll window, GPX import
  and the parking-lot door (the search door landed in -3); gated on A10-1's eval floors. When it
  lands, §5 wires **both** surfaces — the console shipped first.
- **A10-5 — §10 + §8.2 + D205's comparison.** The web console. Built ahead of A10-4 on a founder
  call (2026-09-22) because §10 is gated on nothing the eval decides, and §8.2's plain attach came
  forward with it so the console has no missing section. *(Built 2026-09-22, stacked on `-3`.)*
  §8.3 (video) is a backlog doc, not a PR.
- **A10-6 — the re-skin (D206).** Both surfaces re-composed: the console as an app surface, the
  phone with sticky tabs, the instrument, the timeline, the weather band, where-mode. *(Built
  2026-09-23, stacked on `-5`.)*
- **A10-7 — photos and tracks.** §8.1 on both surfaces (assignment by time and location, the
  camera-roll reel), place-mode, the `?` menu, photo ↔ hazard, GPX import with a CTA. *(Built
  2026-09-23, stacked on `-6`; Strava import is a founder call.)*
- **A10-8 — §8.4 + §8.5 + §8.6.** The phone's full-screen library grid, the Google Photos
  connection, the picker session on both surfaces; D207. *(Scoped 2026-09-24, off `main`.)*
- **A10-9 — the first verified labels, acted on.** Not scoped ahead: the founder's first ten
  reviews, gone over together; the vocabulary (D208, D209), located sightings (D210), `aboutBody`
  and the observations-only rule (D211), the prompt rules, the corpus parser. *(Built 2026-09-29,
  off `main`.)*

## Budgets

Set to be tested against, and broken with a reason when completeness wins: a quick hazard ≤ 3
taps / 15 s; a track-backed Report ≤ 60 s with nothing typed; a no-track Report ≤ 2 min. The
founder expects roughly half of skates to arrive without a track; the no-track path is a first
path, not a fallback.

## Later

- **Named landmarks** — built 2026-09-29 as D202: OSM/GNIS islands, points, beaches, narrows,
  towns, bridges and reference bays as `bodyLandmarks`, map labels, and `where: point(name)`; the
  sheet offers them and names a tap near one, skaters propose the rest, and extraction maps "off
  Shelburne Point" onto them. Sub-areas by chord shipped as D201 (2026-09-21).
- **Painting** ice, surface or snow onto the body — web-only if ever (terra-draw has no RN
  adapter); the `where` union is the honest 90%.
- **Vision-suggested hazard types** on a photo the skater already called a hazard.
- **Snow texture** as a chip if prose shows it matters.
- **Garmin / Coros / Health adapters** — `ACTIVITY_PROVIDERS` already reserves them.
- **Outbound bridge** — posting a Post to the author's email list on their behalf (Q8's outbound
  half) fits naturally once Posts exist — scoped in
  [`backlog/email-group-bridge.md`](../backlog/email-group-bridge.md).
- **Water-body map in feed cards and the report sheet** (Phase 05 decision 6, never built on the
  feed) — folded into this phase by founder call, 2026-09-20; a workstream to name when A10-1 opens.
- **Subject-line reports** — a title field on the Post is cheap; whether extraction should read it
  is a §1 question.

## Ruled out

- **A wizard.** Order is the enemy of the ADHD requirement and of muscle memory.
- **A part-of-day end time.** It is vaguer than the answer we want and everything downstream
  (freshness sort, weather-since) is better with a half-hour estimate than with "afternoon".
- **Relay as a report kind.** The other person should post; if they can't, *someone told me* is
  provenance the reader can see, not a kind that needs its own decay.
- **Pre-selected suggestions from anyone but the author.** Peer and data suggestions are ghosts
  (D188); only the author's own extracted words arrive selected, through *Confirm & Post*.
- **A multi-body report row.** Everything downstream keys on one body; the Post carries the many.
- **Reading a cloud photo library by date** (A10-8). Google removed the scopes in 2025 and Apple
  never offered one; the providers' pickers are the door (D207).
- **iCloud Photos on web, by any route.** There is no API, and the unofficial ones sign in as the
  user with their Apple credentials. An iPhone's own library already holds iCloud's photos.

## Open at scoping

1. The extraction engine's per-field floors — §1 answers with numbers.
2. `PUT_IN_SNAP_METERS` — 150 m is a guess to be tuned on real tracks.
3. The video pass (§8.3): its storage threshold, and when it is scoped.
4. Google's OAuth verification for the Photos scope (§8.5): when to file it, and whether it has to
   clear before the prod cutover or can follow it with the button hidden.

Settled 2026-09-19 (founder): extracted chips confirm through one *Confirm & Post* screen; a
partial Post in the feed shows its header with only the matching Reports (fallback if it feels
broken: the whole Post when any Report matches); a moderator acts on one Report or on the Post and
visibility follows — a hidden Report leaves, the Post and its prose survive; the eval corpus needs
no register note.
