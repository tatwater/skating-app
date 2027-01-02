# Roadmap

Every phase with its status, what it was, and what it left behind. Each entry links to its phase doc for more detail. Decisions are `D#` in
[`01-decisions.md`](./01-decisions.md). The conventions (phase names, workstreams, statuses) are in
[`README.md`](./README.md).

**Production is live since B07's cutover (2026-12-20 and 2026-12-21).** Until then every 🟢 meant
*on dev*; production was seeded once from dev and deploys from main, so what shipped before it
runs on both.

<!--
ENTRY TEMPLATE — copy this, keep the section names and order, omit a section when it's empty.
`packages/guards/src/roadmapShape.test.ts` checks the heading, the status line, and that every phase
doc has an entry. Write the entry at scoping (⚪), flip it at build start (🟡), close it at merge (🟢);
it's part of the phase's own PR.

## Phase <token> — <title>
<🟢|🟡|⚪|⚫> **<Complete|In progress|Scoped|Withdrawn>** <YYYY-MM-DD> · PR #n · [plan](./<doc>.md) · D# D#

<One paragraph, ~120 words (up to ~180 for a big phase), concise and direct, no direct quotes: what it is, why,
the one or two calls that shaped it, ending with what a skater or operator can now do.>

#### Data runs
- **<YYYY-MM-DD> — <what ran>:** <the numbers>

#### Deferred
- <🟢|⚪|❓> **<item>** — <resolved where / what it waits on → pointer>   (❓ = waits on a founder call, nothing else)

#### Ruled out
- **<item>** — <why>

#### Owed
- <verification, credentials, or follow-through still open>
-->

## Phase 00 — Foundations
🟢 **Complete** 2026-07-12 · PRs #1–#6 · [plan](./phases/00-foundations.md) · D7 D26 D29 D34 D37 D39 D40 D41 D43 D45 D46

The monorepo (Turborepo + pnpm, `apps/mobile` on Expo, `apps/web` on TanStack Start, shared
`packages/*`), Biome + Vitest + CI from day one, Clerk auth wired to Convex on both surfaces with the
16+ age gate and the assumption-of-risk acknowledgment enforced *server-side* — the server contract is
the trust boundary, and the ack is stamped there, never client-supplied. A profile-provisioning gate
admits a signed-in user only once their row records a current ack, with onboarding and re-ack screens
for the other states, sharing one pure `resolveAuthRoute`. Design tokens bridged into Tailwind and
Tamagui with a drift-guard test; Sentry on both apps; AGPL license plus the store exception. The first
deploy took a chain of fixes recorded in the plan doc. *Both apps sign in, render empty Map and
Newsfeed pages, and crash-report.*

#### Owed
- Apple dev-build distribution for the mobile alpha crew

## Phase 01 — Water-body data
🟢 **Complete** 2026-07-13 · PRs #7–#11 · [plan](./phases/01-water-bodies.md) · D5 D6 D14 D48

The OSM ETL (`scripts/etl`) filters water features, maps tags to our `type` enum, simplifies to
~5 m, computes bbox, an on-water point and area, and emits NDJSON keyed by OSM id; an idempotent
`importCanonical` upserts on `source + externalId` and preserves removed state across re-imports.
The `listed` filter-key refactor replaced the Phase 00 `reviewStatus`-only filter, and the two-tier
`listInViewport` made a real corpus queryable at all. A read-only MapLibre map on a self-hosted
Vermont `.pmtiles` basemap confirmed the data, with OSM attribution as a build-time acceptance
criterion. Rivers were deferred — reaches are hard, and pilot skating is still-water. *Vermont's
water bodies render on a map and an admin can remove or restore one.*

#### Data runs
- **2026-07-13 — Vermont OSM import:** 9,967 bodies (PR #9)
- **2026-07-13 — Vermont basemap:** `pmtiles extract` z0–14, ~280 MB, hosted on Convex file storage (PR #11); moved to R2 in Phase 02b

#### Deferred
- 🟢 **Basemap off-ramp to Cloudflare R2** — done in Phase 02b
- 🟢 **Curation / request-intake UX** — Phase 07 and A02
- ⚪ **Rivers as named reaches (D4)** — validate still-water with users first → register. **Demand measured 2026-09-19:** the LLM inventory over three seasons of community email has Connecticut River 61 messages (24 skated), Dead Creek 21, Ompompanoosuc 8, Pemigewasset River 6, plus Magalloway, Waits, Boquet, Chazy, Missisquoi, West River — [`backlog/corpus-catalog-gaps.md`](./backlog/corpus-catalog-gaps.md)

## Phase 02a — Map + reports (the MVP)
🟢 **Complete** 2026-07-16 · PRs #12 #13 #16 · [plan](./phases/02a-map-and-reports.md) · D9 D13 D20 D30 D31 D41 D42 D49

The usable MVP: an interactive MapLibre map with the D49 zoom-scored prominence (a small-but-beloved
water body can show at state zoom while clutter drops), tap-to-detail with deep-linkable drawers, and report
create/read — multi-reading thickness, conditions, a put-in pin, photos with HEIC decode, EXIF strip
and geotag opt-in. Web shipped first to prove the shared backend, then the mobile online loop on
native MapLibre, then the offline draft queue: a buffered `pointInPolygon` GPS→water body resolver and a
checkpointed, idempotent flush state machine in `@skating/core`, backed by an `expo-sqlite` body-polygon
LRU and draft queue. Reports are always public (D13 — a visibility selector shipped and was removed).
*Friends can post and read reports on real water bodies, with or without signal.*

#### Deferred
- 🟢 **User-created water bodies + dedup** — moved to Phase 08, where a GPS path makes them trustworthy
- 🟢 **Offline basemap tiles ("Layer 3")** — deferred to Phase 09a, dropped there, built flag-off in Phase 09b
- 🟢 **Photo-orphan GC** — folded into A03
- ⚪ **Signed-out deep links** — the fast-follow the plan named; both apps are still sign-in gated at the root → register

## Phase 02b — Regional expansion
🟢 **Complete** 2026-07-15 · PR #14 · [plan](./phases/02b-regional-expansion.md)

Data and infra only: the Vermont pilot widened to the Northeast lake-skating states — NY north of the
metro, VT, NH, ME, MA, deliberately not the whole Geofabrik "northeast" dump — via per-state extracts
through the Phase 01 ETL. The multi-state basemap blew past Convex's storage tier, so tiles moved to
Cloudflare R2 (zero egress; an env-var swap for the apps), map bounds widened only after the data
landed, and the corpus size made a water body name-search box near-essential, so it shipped here in both
apps. The `curatedBoost` seed mechanism landed with a flat +0.3 for 21 Vermont bodies. *A skater
anywhere in the five states opens the app and sees their water bodies.*

#### Data runs
- **2026-07-15 — five-state OSM import:** ~116,070 bodies (NY clipped downstate); replaced by the A07a unified corpus in August
- **2026-07-15 — five-state basemap on R2:** 948 MB, z0–14

#### Deferred
- 🟢 **Per-body curation and the bays OSM lacks** — A02 (and "add the bays" turned out unbuildable as asked)

## Phase 03 — Comments + profiles + user-facing safety tools
🟢 **Complete** 2026-07-16 · PRs #15 #17 · [plan](./phases/03-community-and-safety.md) · D13 D21 D25 D32 D50

Threaded comments on reports, public/private profiles searchable by name, block (which is also mute)
and flag for reports, comments, photos and users, and a minimal moderator hide/remove path so flagged
content can come down before the full operator surface existed. The social graph was removed the day
before (D13): no follows, no friends, reports always public, minors read-only. The load-bearing call:
**a block never hides a report** — it hides the person's profile, comments and interaction, but a
safety observation stays on the map with a de-emphasized author line, because an interpersonal block
must never pull ice conditions off the map (D3). *Comments work, profiles respect privacy, users can
block and flag, and content can be taken down fast.*

#### Deferred
- 🟢 **Trust score computation** — rendered `0` here; built in Phase 06
- 🟢 **Full operator surface** — Phase 07

## Phase 04 — Drive-time + dynamic filtering
🟢 **Complete** 2026-07-18 · PR #19 · [plan](./phases/04-drive-time-and-filtering.md) · D11

Reframed at scoping from a hard distance gate to a **soft, quality-weighted signal that behaves
differently per context**: browse is permissive (show all, filters narrow, favorites boosted),
notifications are conservative (favorites on, distance and quality opt-in). Favorites are the
strongest signal and the stand-in for place-based curation — you subscribe to water bodies, not people.
Three drive-time bands are read-time isochrone polygons on `profiles` (30/60 from hosted ORS, 90 a
crow-flies fallback), the feed filter row persists local-first with server LWW sync and includes
unknown values by default so a thickness floor can't hide the 84% of reports without a reading, a
coalescing notification queue drains into an 8pm digest, put-ins derive from report points, and a
mobile offline read-cache keeps recent reports readable on the ice. *Feed, map and notifications
scope by favorites and drive-time; put-ins and directions are on the map.*

#### Deferred
- 🟢 **Push delivery** — flush wrote an in-app row only; transports built in A08
- 🟢 **Notification fan-out scanning every profile on `reports.create`** — moved to a paged job in A01
- 🟢 **"Recommended" filter-breaking posts** — Phase 06, gated on corroboration
- ⚪ **Self-hosted ORS for a true 90-minute band** → [`backlog/self-hosted-ors.md`](./backlog/self-hosted-ors.md)
- ⚪ **Reverse spatial index for fan-out (D172)** — trigger ~1,000 profiles → A08
- 🟢 **`showPutIn` has no client control** — the switch on both report forms, the profile default and `redactPutIn` at the read APIs landed with A10-2 (2026-09-21)

#### Owed
- The recompute for everyone left without drive-time zones since the routing service moved (D514), once on dev and once on production → `docs/deployment-and-release.md`, *Drive-time zones that are missing*
- A phone build, for the phone's Settings to say so when zones couldn't be worked out

## Phase 05 — Newsfeed
🟢 **Complete** 2026-07-17 · PR #18 · [plan](./phases/05-newsfeed.md) · D28

A global cross-body feed, newest skate-*end* time first — a project-wide rename of `skateTime` to
`skateEndTime` ("when the skater left the ice" is the freshest read), with `skateStartTime` stored
optionally and duration derived. Each card carries the body name plus a point-derived town/county and
state label from the report's put-in pin, backed by a new `adminAreas` boundary table resolved at
report create — no per-read geocode, no corpus backfill — which GPS and hazards reuse. Tap a card and
the report opens in a drawer, preserving scroll; photo carousel, empty state, pull-to-refresh. Built
ahead of Phase 04, whose drive-time filters became an additive clause on the same `listFeed`. *Recent
community activity is browsable without going water body by water body.*

#### Deferred
- 🟢 **Water-body map in feed cards (decision 6)** — never built on the feed; folded into A10 (founder call 2026-09-20)

## Phase 06 — Bounties + trust score
🟢 **Complete** 2026-07-22 · PR #22 · [plan](./phases/06-bounties-and-trust.md) · D10 D17 D44 D50

Request-a-report bounties (post, browse on the bounded `by_status_expires` index, fulfill, thumbs)
and the **trust score** that stands in for the removed social graph: boost-only, window-bounded
corroboration plus helpful marks, so nobody is penalized for conditions changing — which protects
honest "don't go" reports (D3). It renders as a cosmetic class chip and avatar ring, never a raw
number, and never weights safety content. Polymorphic thumbs over reports *and* hazards, badges, and
the corroboration-gated "Recommended" feed post that breaks a user's distance/quality/thickness
filters for exceptional corroborated ice — never recency, blocks or moderation. Built after Phase 09a:
safety content before reputation. *A working bounty loop, and reporters accrue a public trust
class from corroboration and helpful marks.*

#### Deferred
- ⚪ **GPS-skate half of bounty eligibility (D44)** — never wired; `fanOutEligibility` reads report authors only; no bounty path reads `gpsActivities.by_water_body` (its one reader is the attachment check in `waterBodies.ts`) → register
- 🟢 **Contradiction signal and weather-aware bounty freshness** — Phase 10
- ⚪ **Server-tracked recommended caps** — trigger: real data showing it feels spammy → [`backlog/low-urgency-items.md`](./backlog/low-urgency-items.md)
- ⚪ **A dedicated bounties geospatial instance** — only past the 200-scan cap → register

## Phase 07 — Operator surface
🟢 **Complete** 2026-07-24 · PRs #24 #25 · [plan](./phases/07-operator-surface.md) · D35 D37 D38 D57

The founder-facing back office: a role-gated `/admin` route tree in the web app organized as work
queues (flags with an `unsafe_false_report` priority lane, user admin with ban/suspend/role, dedup
review with merge, a support inbox), in-context moderation across the app, per-action posting
permissions finer than a ban (D57, appealable), and every mutation audited to `moderationActions`.
Analytics are in-house: `metricSnapshots` daily rollups and forward-only `bountyGateEvents` — charts
never scan the corpus — feeding a **read-only tuning control-room** where every magic number pairs
with the chart that tunes it. The call that shaped it: constants stay in `@skating/core` and edit
means redeploy; only per-row data is editable in-dash. The bounty gate had to *stop throwing* to be
observable. *Operators triage flags and support, moderate in place, and see the numbers behind
every tunable.*

#### Deferred
- 🟢 **`activeBountyPostLimit` lever** — A02
- 🟢 **`weatherSamplePoints` writer** — Phase 10 shipped a reader; A02 shipped the mutation
- ⚪ **The `[LATER]` charts** — trust-class transitions, corroborations per report, archive-vs-re-report, recommended bar, notification delivery, the A02 repeat-flag interval → register

#### Ruled out
- **`appConfig` runtime-override table** — edit-and-redeploy is the review; promote one constant only when a change-without-redeploy need is named

## Phase 08 — Native track capture + Strava push
🟢 **Complete** 2026-07-24 · PR #26 · [plan](./phases/08-native-capture.md) · D14 D36 D58 D59

The phase inverted before it started: Strava's 2024 terms forbid showing one athlete's data to
another, so the "pull tracks from Strava" plan died and became **record in-app, push to Strava** —
first-party data we may aggregate, and *record once, keep your Strava stats* as the adoption lever.
Modeled A→B→C: a native GPS recorder over a durable buffer (A), our own `gpsActivities` store with
resolve-to-body and a decaying aggregate tracks layer under publish-is-consent privacy with put-in-
gated endpoint clipping (B), and Strava `activity:write` via the repo's first HTTP router and OAuth
state nonce (C). User-created bodies finally landed here, **path-only at the trust boundary** — no
freehand drawing, ever — with match-on-create dedup feeding Phase 07's queue. Unified report freshness
(D59) drives path opacity. *A phone-only skater records a skate, sees the path on their report and
the water body, pushes it to Strava, and new water gets a body from the track.*

#### Deferred
- ⚪ **Watch adapters (Garmin / COROS / Polar / Health Connect) + watch-wins ingest** — partner approvals → [`backlog/partnerships.md`](./backlog/partnerships.md)
- ⚪ **HealthKit adapter** — needs no approval; needs an iPhone → [`backlog/low-urgency-items.md`](./backlog/low-urgency-items.md)
- ⚪ **Path-cluster hazard deduction (Q11 / L9)** — volume plus a privacy pass → register

#### Ruled out
- **Pulling GPS from Strava** — L7; cross-user display and ML are forbidden by Strava's terms
- **Whoop as a provider, either direction** — its API returns strain and distance, no route, and has no write endpoint (checked 2026-09-20)
- **k-anonymity for the aggregate layer (D58)** — a public report is meant to be shared; one skater is enough
- **`@mapbox/polyline` transport** — both maps draw GeoJSON directly

#### Owed
- Device verification: Android GPX playback, and an iPhone for background/battery parity
- A real Strava sandbox upload — the callback domain is set and the athlete cap lifted to 10 (both confirmed 2026-09-20); a recorded track and a session remain → register

## Phase 09a — Hazards
🟢 **Complete** 2026-07-21 · PR #20 · [plan](./phases/09a-hazards.md) · D12 D15 D51 D52 D53 D54 D55

Hazard authoring with the geometry matched to the hazard — point-plus-radius by default, polyline for
ridges and cracks, polygon stored and rendered but not yet authorable — over a 16-key taxonomy the
research pass expanded to include the volatile holes and `thawed_rotten`, the top fatality cause.
Rendered fuzzy and advisory, never a surveyed boundary. Per-type decay with a three-tier healing
confirmation where only "fully healed" counts toward removal; recurring features graduate to a
persistent `bodyFeatures` entity; and client-side on-ice alerts that evaluate the phone's own GPS
against cached hazards, so they fire with no signal (D54 Layers 0–1). On-ice hazards auto-bundle into
the skater's later report (D55). Pulled ahead of Phase 06 — safety before reputation. *Hazards draw
with the right shape, age per type, and warn a skater standing near one.*

#### Deferred
- 🟢 **Layer 2 directional on-ice mode** — Phase 09b
- 🟢 **Freeform polygon authoring** — A05b
- 🟢 **Consensus rendering and auto-merge of same-type pins** — A05c
- 🟢 **Weather-driven decay** — Phase 10
- 🟢 **Hazard-tuning admin surface** — Phase 07
- ⚪ **GPS negative evidence (Q11)** — tracks through a hazard nudge confidence, never auto-clear → register

#### Ruled out
- **The Layer-3 offline basemap tile-pack, in this phase** — a native spike needing a device build; on-ice capture degrades correctly without it (findings in the plan doc)

## Phase 09b — On-ice live alerting
🟢 **Complete** 2026-07-22 · PR #21 · [plan](./phases/09b-on-ice-alerting.md) · D54

The D54 Layer 2 fast-follow: an opt-in "on-ice mode" that keeps warning you with the phone in your
pocket — `expo-notifications` (local only) plus session-scoped background location and a
course-over-ground projection giving 30–60 s of warning, the one conscious exception to D12. The
re-alert is gated on an approached set (enter, then leave) rather than plain distance hysteresis,
which spammed. Bundled with the smaller threads Phase 09a logged: `?action=confirm` deep links, the
hazard author line, footprints clipped to the body so what's drawn is what the alert measures,
auto-suggested skate times from the on-ice dwell, and the Layer-3 tile-pack built flag-off. *A
skater in motion gets a directional warning before reaching a confirmed hazard.*

#### Ruled out
- **Keep-awake and magnetometer heading** — course-over-ground, not compass; no wake lock
- **Silent server push to a sleeping phone** — a privacy decision plus iOS throttling; deferred, not designed

#### Owed
- One on-device check of the Layer-3 `file://` pmtiles path
- Real cold-weather battery and course-noise behavior

## Phase 10 — Weather-since strips + weather-driven hazard decay
🟢 **Complete** 2026-07-23 · PR #23 · [plan](./phases/10-weather.md) · D19 D56 D57

A live Open-Meteo fetch (forecast API with `past_days`, on drawer-open, into `weatherCache`) feeding
the plain-text, verdict-free **weather-since strip** on aging reports and hazards, and
**weather-driven hazard decay**: `effectiveAge = elapsed × decayMultiplier(type, weatherSince)`, with
refreeze-healed types accelerating on freezing-degree-hours and `thawed_rotten` *never* accelerating on
cold — the overnight-ice trap. The never-hide invariant (D56): weather can age a hazard but only
elapsed time plus a human confirmation retires one; fail-open when weather is missing. Also the three
tasks that had waited on the fetch — report conditions auto-fill, the corroboration **contradiction
signal** (withholds a boost, never subtracts trust, escalates a pattern to the D57 lever), and
weather-aware bounty freshness. *Aging reports say what the weather has done since; hazards decay
by what actually happened.*

#### Deferred
- 🟢 **Water body depth as a decay input** — the `isShallow` scalar this plan described never existed; A06a built the signal
- 🟢 **Multi-cell giants** — `weatherSamplePoints` reader here, writer in A02
- ⚪ **Decay-magnitude refit** of `HAZARD_DECAY` and `decayMultiplier` — needs a real in-app corpus; `bountyGateEvents` is the input → register (*Calibration owed on a real corpus*)

#### Ruled out
- **The archive API** — ~5 days lagged, so the forecast API's `past_days` was used; A06h later widened this past 92 days (D153)

## Phase A01 — Read-path durability
🟢 **Complete** 2026-07-26 · PR #27 · [plan](./phases/A01-read-path-durability.md)

The crash class: `@convex-dev/geospatial` reads roughly in proportion to `maxResults`, not results,
so a wide sparse viewport hit Convex's 4,096-read cap — and the 256-row clamp meant to contain it had
already been silently dropping water bodies in dense Maine. The fix wasn't expressible in that component
(one point per key), so it was **retired entirely** for an own ladder-grid cell index: one row per
grid cell an object's bbox covers, at a rung no finer than the zoom it first draws at, so a viewport
read is bounded by geometry. Two unscoped finds: `adminAreas` had the same bug with a worse symptom
(Adirondack towns wider than the search box lost their labels), and `reports.create` was scanning every
profile to fan out notifications — now a paged scheduled job. *The map can't crash by panning, and
257 water bodies that were missing are back.*

#### Data runs
- **2026-07-26 — cell backfill:** 116,070 bodies indexed; the off-data pan that crashed costs 22 reads, the heaviest real viewport 1,771, eastern Maine returns 513 where the clamp returned 256 (`waterBodies:viewportReadStats`)
- **2026-09-19 — `viewportReadStats` re-run on the 25k / 1,433-active corpus:** the wider Adirondacks at z11 361 reads / 73 bodies (was 2,531 / 957); eastern Maine at z12 557 / 36 (was 1,771 / 513); the 1° box at z14 still truncates by the rung rule, at 465 reads

#### Deferred
- ⚪ **Reverse spatial index for notification fan-out** — A01 bounded the walk, didn't remove it → A08 (D172)

## Phase A02 — Water body editor + sub-areas
🟢 **Complete** 2026-07-26 · PR #28 · [plan](./phases/A02-body-editor-and-subareas.md) · D60 D61

Named sub-areas (D60): a bay is a region *inside* one polygon, not a water body beside it, so one sheet of
ice keeps one set of reports, hazards, bounties and favorites while carrying the name skaters use.
Labeled on cards and detail surfaces, searchable by alias, drawn from a third ladder-grid table,
targetable by a bounty. And the per-body editor (D61) at `/admin/water/$id` with the camera locked to
the body — including the `weatherSamplePoints` writer Phase 10 shipped a reader for and never a
mutation, auto-flag bundling, and `activeBountyPostLimit`. `MapView` became a shared shell so the
editor and the skater map are one canvas. What the register had asked for — "add the bays OSM lacks"
— was unbuildable (`waterBodies.create` is path-only) and the wrong shape anyway. *Malletts Bay is
a place with a name, and an operator can curate a water body in place.*

#### Data runs
- **2026-07-26 — curation session:** the seeded sub-areas and the bay re-parenting recorded in the plan doc

#### Deferred
- 🟢 **Dillenbeck, Carry and Northwest Bay** — unplaced for want of local knowledge; rows in the lake editor's queue since *Sub-areas by chord* (D201) — a moderator session draws them
- ⚪ **Per-track exclusion from the aggregate layer (D61)** — a second consent flag vs D58 → register

## Phase A03 / A04 — Account lifecycle + storage hygiene
🟢 **Complete** 2026-07-27 · PRs #29 #30 · [plan](./phases/A03-A04-account-lifecycle.md) · D33 D62

Two register entries that were one phase: the crons exist to clean up what the lifecycle creates.
Deletion under D62's three buckets — erase the private (`homeCoord`, isochrones, OAuth tokens),
anonymize the public record, keep-but-sever published GPS tracks under D58's own consent predicate —
plus data export and the hygiene crons (export TTL, orphaned blobs, the finalize sweep). A deletion
request makes you a ghost immediately; only the login waits 30 days, so it's reversible; free text is
cleared at finalize, hazards are never erased (the multi-season record depends on them). Found along
the way: `showPutIn` was bypassed on the report-detail map. The bug worth carrying: **a Convex index
on an optional field is not sparse** — the finalize cron's first tick would have queued every
account. *A user can export or delete their account, and the record stays honest.*

#### Deferred
- ⚪ **Policy wording for deletion/retention (L3)** — mechanism built; copy waits on the legal pass → register

## Phase A05a — Seasons
🟢 **Complete** 2026-07-28 · PR #31 · [plan](./phases/A05a-seasons.md) · D63 D64 D65 D66

Nothing in the app expired before this: freshness was an opacity, not a gate, so a 2024/25 report
still rendered and a ridge from February was still on the map. A season is July 1 → June 30 (D63),
derived and never stored; reports are season-scoped in the feed and water body list, tracks and hazards on
the map, with a deliberate way to browse a past season. Hazards reset on the boundary, and recurrence
is D53's promotion — which makes the pre-first-ice promotion pass a safety task. Suggested crossings
decay the *opposite* way from hazards (D64): faster, needing more corroboration, one "closed" vote
making them visibly disputed. Plus the "never existed" verdict with named confirmers (D65) and a
departed skater's photos split on evidential value (D66). *Last winter's map doesn't masquerade as
this winter's.*

#### Deferred
- ⚪ **A GDPR path for suspended and banned accounts · email-confirmed deletion with Clerk step-up** — Resend is live on dev; build time → register

#### Owed
- Device verification of the native surfaces

## Phase A05b — Hazard authoring UX
🟢 **Complete** 2026-07-29 · PR #32 · [plan](./phases/A05b-hazard-authoring.md) · D67

The last of D51's three primitives: **freeform areas** with real vertex dragging on web (terra-draw)
and close-the-ring on mobile's existing tap-to-place trace — terra-draw ships no React Native adapter,
so the plan's "same lazy chunk on both clients" was unbuildable, and the Phase 09a polyline trace turned
out to be the mobile path already. And **snap-to-shoreline** (D67): two taps near a shore produce the
band of ice along it, straight off `waterBodies.polygon`, with a refused band offering narrowing
rather than a dead end. The pass fixed two pre-existing bugs outside its scope: every admin detail
page was a dead link (a TanStack outlet-less leaf), and favorite paint drifted between water bodies on pan.
*A skater can draw the shape a hazard actually has.*

#### Owed
- Device verification
- Whether 25 m is the right default band half-width for a small pond

## Phase A05c — Hazard identity
🟢 **Complete** 2026-07-31 · PRs #34 #35 · [plan](./phases/A05c-hazard-memory.md) · D77 D78 D79 D80

Two founder asks that were one problem: "which hazards were on this water body in '24/'25?" and "if three
people pin the same ridge, do their confirmations split?" are the same geometric judgment at two time
scales. One `clusterHazards` primitive, two windows (D77): within a season it prevents, pools, renders
as consensus and auto-merges reversibly on the D36 tombstone pattern (D80); across seasons it becomes
recurrence, ranked promotion suggestions, and body-level "ice history" advisories. The three-season
corpus gate was answered rather than waited out — the engine ships now with thin patterns
**admin-only**, the skater-facing advisory dark behind a constant (D78), because the D3 trap is
showing a skater a one-winter coincidence and nothing does. Moderators can author body features
directly (D79); supersession is a backlink, never a hiding mechanism. *Duplicate pins stop splitting
corroboration, and operators watch recurrence form.*

#### Deferred
- ⚪ **Flip `RECURRENCE_ADVISORIES_PUBLIC`** — after operators have read the queue across two rollovers; a judgment, not a date

## Phase A06a — Water body depth
🟢 **Complete** 2026-07-30 · PR #33 · [plan](./phases/A06a-body-depth.md) · D68 D69

The body-level depth D56 was designed around and never got — the `isShallow` scalar Phase 10 described
never existed; the manual `bodyFeature` was wired to nothing. Depth arrives as a provenance-carrying
precedence ladder (D68: operator → state agency → LAGOS-US observed → HydroLAKES → GLOBathy modeled)
because mean and max come from different sources and one `depthSource` couldn't be honest, plus the
shallow decay consumer that makes it mean something (D69: shallowness amplifies the thaw response
only, never the cold one). The data reaches ~7% of the corpus and ~100% of what a skater browses at
regional zoom; the manual flag is permanent infrastructure for the ponds no source reaches. *A
shallow pond's hazards thaw faster in the model, and the drawer says where its depth came from.*

#### Data runs
- **Never run as scoped** — the ETL here was gated on A06c and then **superseded by the A07a-3 campaign** (2026-08-09), which loaded depth for 24.2% of the corpus, 83–90% above 50 acres

#### Deferred
- 🟢 **The ETL run** — via A07a-3
- 🟢 **`state_agency` rung had no producer** — A07a-3 wrote 3,033 measurements
- 🟢 **OSM `depth`/`maxdepth` tags** — rides the water ETL (`--depths`), built in the review pass
- ⚪ **`requiredDepthCredits` never wired into the drawers** — the CC BY credit, deferred on "no depth is loaded"; 17,675 depths are → register
- ❓ **`SHALLOW_MAX_DEPTH_M` 7 or 8** — the FP/FN table is in the plan doc; the call was never made → register

## Phase A06b — The bathymetry layer
🟢 **Complete** 2026-08-01 · PRs #36 #37 · [plan](./phases/A06b-bathymetry-layer.md) · D81 D82 D83 D89

Measured state-agency isobaths as a PMTiles overlay drawn inside the open water body: five sources archived
and normalized, joined at 98%, gated, contoured, tiled on the Phase 02b upload lane, and rendered by
both clients on drawer-open with no toggle (D81 — contours follow the detail view) and no safety copy
at all (D82 — bathymetry is context, not counsel, which dissolved the doc's hardest part). Vermont
publishes soundings, not isobaths, so it was the hardest lane: `gmt surface` with the shoreline as a
depth-0 constraint on an axis-compressed grid, after five interpolators failed on a render. The
finding that governs it: **every input-side quality gate we tried was falsified by a render**, so it
ships with none. A fixed 5 ft ladder (D89) makes ring count read as depth. *Open a water body and see
its basin.*

#### Data runs
- **2026-08-01 — bathymetry archive:** 5 agencies, 298 MB mirrored → 2,437 of 2,491 water bodies joined → 2,042 contoured into 49,742 lines → 15 MB z9–z14 `dev/bathymetry-20260801-2.pmtiles`
- **2026-08-09 — re-keyed under A07a (D95):** 2,298 water bodies → 52,522 lines → 2,287 bodies (+232 net-new)

#### Deferred
- ⚪ **A curving anisotropy axis** — mitigated by capping at each water body's elongation; revisit only when a user complains about a named water body
- ⚪ **Contour crowding on steep beds** — the obvious fix understates depth by omission
- ⚪ **NY has no statewide source** — covered only via Champlain; the PDF digitization path is costed in the plan doc

#### Ruled out
- **Contours from GLOBathy rasters, permanently** — a linear distance-from-shore transform; an authoritative-looking rendering of a guess
- **Reusing a third party's prebuilt Vermont tiles** — every state goes through our own pipeline

## Phase A06c — Expanded water body profiles
🟢 **Complete** 2026-08-10 · PRs #38 #42 · [plan](./phases/A06c-expanded-body-profiles.md) · D70 D71 D74 D76 D85 D86 D90 D138–D142 D184

What A06a's depth numbers were missing — split at kickoff into **A06c-1** (derived numbers: geometry
stats measured on the source geometry, elevation, a 16-bearing wind-fetch profile made honest by wind
*frequency* from NREL's toolkit (D90), a generated caption, profile richness feeding prominence) and
**A06c-2** (reference links generated not stored so they cover the whole corpus (D71), NWS alerts on a
15-minute cron alongside Open-Meteo never blended (D74), the forward forecast the fetch was already
discarding, per-body map summary cards with D86's graded consensus dots, the per-body timeline). Four
of the plan's claims were false and caught by running the code against real water bodies, not fixtures —
including that `waterBodies.centroid` is a point *on the shoreline*, which would have opened Windy
30 km off Champlain. *A water body page says how big, how deep, how exposed, and where else to look.*

#### Data runs
- **2026-08-09 — the campaign passes (A07a-3):** elevation 99.5% · wind roses 11,114 bodies (completed 2026-08-15) · `regionStats` 5 states × 5 metrics
- **2026-08-14 — `backfillCells`:** the A06c §4.2 re-score A06c-1 had held since 2026-08-02 ran under A06d

#### Deferred
- 🟢 **Everything satellite** — A06e, at the founder's ask, so the imagery story lands in one piece (D138)
- ⚪ **`PROFILE_REVEAL_ALL`** — the reveal flag (D142) is still on; flip it to `false` before the season, after the revealed surfaces have been seen once on a device
- ⚪ **Mobile summary cards** — the §5 map cards are web-only since A06c-2; parity wanted (founder, 2026-09-20) → register
- ⚪ **`referenceLinks` holds 0 links on dev** — an operator session → register

## Phase A06d — Water body access points
🟢 **Complete** 2026-08-13 · PR #43 · [plan](./phases/A06d-body-access-points.md) · D72 D73 D87 D88 D143 D144

Parking modeled apart from put-ins so directions stop routing cars to hike-in shorelines (D72,
many-to-many after the amendment — a trailhead lot serves three ponds), named access points from a
second OSM pass over the same extract, and access blockers as decaying community alerts that reuse the
hazard confirm machinery but *not* its weather decay — a locked gate doesn't thaw (D73). Approach
distance is routed via ORS `foot-hiking` with ascent (D87), never summed with drive time, and shown as
a Hike-In chip. The load found `amenity=parking` yields 95,294 lots, 92,384 of them supermarkets and
fire departments, so a water-relevance gate went in. Split out of A06c at scoping because it was the
size of everything else there combined. *A skater can see where to park, how far the walk is, and
whether the gate is locked.*

#### Data runs
- **2026-08-13 — access ETL:** 3,588 put-ins · 11,375 parking areas · 4,209 bodies with access (16.7%), routing 99.4%
- **2026-08-14 — `backfillCells`:** 24,961 bodies re-scored in 84 batches; A06c §4.2's put-in terms fire for the first time
- ⚠ **The parking load cost 104.95 GB of database I/O and disabled the dev deployment** — `listedBodiesNearCoord`'s fixed candidate box read 1,377× the area a 30 m gate needed; fixed with `marginMeters`

#### Deferred
- 🟢 **Trail-connectivity pairing** — shipped inside A06e Workstream 0 (69 pairings; the ~6% yield estimate held) → [`backlog/trail-connectivity-pairing.md`](./backlog/trail-connectivity-pairing.md)
- 🟢 **Route geometry never stored** — recovered in A06e Workstream 0 (262 legs re-routed, 254 recovered)
- ⚪ **The 1,376 unmatched slipways** — an afternoon's sample, not a phase → [`backlog/unmatched-slipways.md`](./backlog/unmatched-slipways.md)
- ⚪ **`matchBathymetryLakes` and `matchAndImportDepths`** (no `marginMeters`) **and `putIns.loadPutInRows`** (uncapped) — the same unbounded-read shape as the parking load, unfixed; `coveringBodyForPoints` was deleted 2026-08-09
- ⚪ **A moved put-in's access alerts** — stop on the old body and never appear on the new one (pinned in the tests); a Move operation is A07c §5.1 → register
- 🟢 **`accessAlerts.create` gains `reportId` + `idempotencyKey`** — the fields landed in A10-1 §2.1; `create` reads them since A10-2 §7.2 (2026-09-21), and `reason` widened to the D197 conditions
- ⚪ **No moderator authoring of put-ins or lots** — the ETL is the only writer and `setPutInAccess` only re-associates; noticed at the A10-3 kickoff (2026-09-21) → [`features/access-point-authoring.md`](./features/access-point-authoring.md)

## Phase A06e — Imagery, scoped to a water body
🟡 **In progress** 2026-08-26 · PRs #44 #45 #46 #47 · [plan](./phases/A06e-satellite-imagery.md) · D75 D84 D146–D151

Not a base map you switch to: a photograph of *this water body*, clipped to its shape and the way in, with a
date on it (D146 — a founder review falsified the map-wide toggle the first scoping specced, and the
doc was rewritten rather than patched); behind it, a season of Sentinel passes to scrub through and
watch the ice arrive, stored as one masked raster PMTiles per pass on our first owned infrastructure
(a Fly granule job → R2, D148). The constraint was never quota but physics (D147): NAIP is mid-summer
aerial and never evidence about ice; 10 m Sentinel can't show a 1–3 m ridge. Ingest is weather-gated and
the archive turns over on a frame, not a date (D149). Workstream 0 recovered the ORS route geometry
A06d never stored and drew the approach on both clients. *A water body can be revealed as a photograph and
its freeze-up scrubbed, on both clients.*

#### Data runs
- **2026-08-21 — Workstream 0:** 262 hike-in legs re-routed, 254 lines recovered; 30 approaches that were never walks (up to 99 km) demoted
- **2026-08-26 — winter 2025-26 season cut:** 14,149 objects in R2, index published; the only season archived
- **2027-01-01 — two infrared pictures and a corrected snow index (D750):** winter 2026-27's 2,112 optical passes re-cut by 2027-01-02, about $2.75; winter 2025-26 still owes its own

#### Deferred
- ⚪ **PR 4 — phenology (derived, dark)** and **PR 5 — the charts and the freeze-up notification** — both want the nine-season backfill, a deliberate separate spend
- 🟢 **Radar geocode terrain-corrected** — 2026-08-25 (`sar-geocode.py` / `sar-deshift.py`), carried by the 2026-08-26 re-cut; ⚪ **pooling both orbit directions** waits on the S1A−S1C re-measure (Q7) → register
- ⚪ **Sub-area fractions have no screen** — measured per bay since the re-cut, read by nothing → register
- ⚪ **Hatch layer + charts (D150)** → PR 5; the `scl` band already shows ESA's per-pass classification, dated
- ⚪ **Mobile has no aerial tier** — no Canvas2D; Skia or an R2 pre-bake → register
- ⚪ **Sub-areas under the reveal are hidden, not flagged** — §1.3 asked for a flag hooked to a toggle → register
- ⚪ **NYSDEC posted-rules scrape** — sized (1,363 `dec.ny.gov/places` pages, no API), not built: parsing risk under D3; operator entry covers the named cases

#### Ruled out
- **Tasked commercial imagery** — ~$200–400 per water body per capture; we buy neither end
- **Skia on mobile, for the Sentinel reveal** — PR 2's baked alpha made the reveal an `ImageSource`; set aside, not rejected, for the aerial tier and the design pass

## Phase A06f — No public access
🟢 **Complete** 2026-08-16 · PRs #44 #56 · [plan](./phases/A06f-no-public-access.md)

The third map state: **on the map, and marked.** `isListed` was binary; `waterBodies.publicAccess`
adds a corroborated community claim — `contentFlags`' existing dedup *is* the vote count — that only a
moderator's ruling turns into a 50% dim and a two-zoom-level demotion, the A06c §4.2 ladder's first and only
penalty, safe because `minVisibleZoom` clamps. `open` is a stored verdict whose whole job is to make
re-reporting cost one sentence. Taken straight into the A06e branch with no plan doc and no D-number;
the doc was written after the fact. Under the same prefix: the 164-function audit that armed eleven
unreachable mutations, the first edit-a-report UI, and the You tab's unreported-skates list. *A water body
you can't legally reach stays visible and says so.*

#### Deferred
- 🟢 **Every re-score passes the verdict** — the six-site trap was folded into `standingOf` (D176, A07b): `scoreFields` takes a required `active`, pinned by `publicAccess.test.ts`
- 🟢 **A mobile report control** — PR #56
- ❓ **Reason-aware `content_flag_resolved` copy for water-body targets** — a founder call → register

## Phase A06g — What nine seasons of imagery might know
⚫ **Withdrawn** 2026-09-16 · [plan](./phases/A06g-imagery-research.md)

Three research lanes that read A06e's archive — single-frame ice identification, corpus shrinking by
observed freeze behavior, and the phenology derivations — none of which can start before the
nine-season backfill exists. Assigned a number at A06e's scoping and never built; withdrawn rather
than renamed, so the number stays vacant and the doc keeps it under `phases/`, unscheduled.

## Phase A06h — The weather panel
🟡 **In progress** 2026-09-12 · PRs #48 #49 #50 #51 #54 · [plan](./phases/A06h-weather-detail.md) · D152–D166

Grew out of a costing question whose answer moved the design: the expensive half wasn't the data but
the **cache key**, which produced one fetch per water body (24,832 keys for 24,948 bodies) against models
that resolve at 3–13 km. Two keys replace it — Tier A for browse, Tier B for a corpus-wide cron on
3,043 cells (D152). Past weather became a durable archive rather than a cache, lazily backfilled 92
days on first open (D153). The drawer got three sub-tabs; the past panel and hourly timeline; a seven-
day planner off the fetch already paid for; and **weather-first discovery** (D159) — filter cells,
then bodies — which makes 25,000 water bodies findable for the first time and turns the Newsfeed into
"Latest". An admin-only ice-thickness instrument ships dark to collect a season of paired
observations (D160). *A skater asks "do I get in the car?" against a water body with a visible history.*

#### Deferred
- ⚪ **Workstream 6 — radar** — MRMS with its Radar Quality Index, drawing where it *can't* see (D156/D157); cut on the Fly→R2 pattern, ~$5/mo
- ⚪ **Multi-season climatology** — unlocked by D153
- ⚪ **Paying Open-Meteo (D158)** — season two, with a written trigger; the `externalApiCalls` meter (PR 1) reads it on `/admin/ice-calibration`
- ⚪ **`rainMm` excludes convective showers · hole 9's offline forecast payload · the NWS zone rung · the D154 Tier-A precompute** → register

#### Ruled out
- **True-sunset digest timing** — sunset runs opposite to the season; 8pm local stays
- **An always-on LibreWXR** — ~$760/yr for what cutting costs ~$5/mo

## Phase A06i — The season watch
🟢 **Complete** 2026-10-11 · PR #85 · [plan](./phases/A06i-season-watch.md) · D212 D213 D214 D290

The daily season checker opened winter-2026-27 on 3 October on one 31 °F night at two summit tarns
and mailed staff that the skating season had begun, without saying which sentinel or what it
measured. It is now an ice watch, said in so many words (D212): four staff emails, never two on one
day — the watch has begun (the sentinels that fired, as a table), time to start the imagery (the
first 20 °F sentinel night), winter region-wide (which lakes froze), the end. Its thresholds and
roster are versioned settings an admin edits on `/admin/seasons`, previewed against every season
back to 2016-17 from stored and archived lows, each season keeping the version that decided it, and
a too-early watch can be reset (D213). Once an admin presses *Start imagery*, Convex polls the
satellite catalog every six hours and cuts each new pass on Fly (D214). Review hardened both jobs
against slow and partial answers: deadlines inside the action limit, lows cut from hourly readings
by the lake's own midnight, and *empty* only on the cutter's record. *An operator can read why the
watch opened, tune it against past winters, and leave the season's imagery to run itself.*

#### Data runs
- **2026-10-09 — on dev:** the legacy winter-2026-27 row stamped (v0) and its opening night filled; the search plan published (50 empty / 50 kept tiles); the history fill started (33 requests, 2016-17 onward)
- **2026-10-11 — lows re-cut:** the 308 stored lows (28 lakes × 11 seasons) backed up, cleared and re-filled from hourly readings — 33 requests, 75 minutes apart; the daily tick: 28 lakes in 10 requests, 2.6 s
- **2026-10-11 — cutter image:** `deployment-01M4PM9DRGFJDYBYFSDDACEYQT` built from this branch (writes the nothing-to-cut record), smoke-tested on `S2A_18TXP_20261008_1_L2A`, pinned as `FLY_IMAGE` on dev

#### Owed
- The first *Start imagery* on dev — every setting is in place; the first real spawn is the token's first use
- The lows re-fill finishes ~2026-10-13 11:00 UTC — its report (timings, failures, Open-Meteo use)
- Matt's thresholds — the reason the settings page exists; the opening triggers are unchanged until then. Winter region-wide is now a window, 10 of the last 14 nights (D290), and the one-night 2026-10-07 winter is decided again under it

## Phase A07a — The unified corpus
🟢 **Complete** 2026-08-09 · PRs #39 #40 #41 · [plan](./phases/A07a-unified-corpus.md) · D92–D105 D109–D137

The corpus was OSM-only, per-state, and a water body split across two features was two rows. A07a merges
OSM + NHD + 3DHP + GNIS into one record per water body with our own minted key (D93), best-of-both per field
(D94), and one admission floor applied *once* to the merged body (D109/D110): 178,095 groups in,
24,958 bodies out. Then the audit and the referee (three open questions settled by measurement; OSM
draws the water bodies because the bake-off was a dead heat), then the enrichment campaign that ran every
loader A06a–A06c had been waiting on. Four findings to carry: a ladder rung with no producer, no
`osm→osm` matching lane, one constant doing two jobs, and *denominators lie by default, and so do
instruments*. Provenance is the default: every loader replays the merge's path. *One record per
water body, with the numbers the profile page needed.*

#### Data runs
- **2026-08-07 — corpus load:** 178,095 merged groups → 24,958 bodies + 120 sub-areas, in the order bodies → sub-areas → prune
- **2026-08-09 — campaign `n7-3-20260809`:** elevation 22.8% → 99.5% (3DEP, 98.2% at 1 m LiDAR) · depth 24.2% (`state_agency` 0 → 3,033) · bathymetry re-key · `regionStats` 24,953 × 5 × 5
- **2026-08-15 — wind:** 47,765 cell-years archived (9,553 cells × 5 winters, 418.4M rows, hash-verified on R2) → 11,114 wind roses at the 250 m gate

#### Deferred
- 🟢 **Corpus by request / lifecycle** — A07b
- 🟢 **Downstate NY purged** — the reload + `pruneNotInCampaign` (2,322) and A07a-2's `pruneOutsideCoverage` (22 rows); Long Island reads 0 on dev; the corpus stops at I-84 by county mask (D111)
- ⚪ **The moderator queues and the approved-unbuilt lanes** — `/admin/water/review`, the `GEOMETRY_OVERRIDES` pool, D103 outlets, D105 variant names, the `externalId` retirement, the regression fixture → register

## Phase A07b — Corpus lifecycle and the request path
🟢 **Complete** 2026-09-16 · PRs #61 #63 · [plan](./phases/A07b-corpus-by-request.md) · D106–D108 D176–D179

Split out of A07a as a product feature, not a data campaign, and widened at kickoff into the whole
lifecycle: the 25,000-body corpus should settle toward the few hundred that are actually reached and
skated. A body has a **standing** — `active` · `dormant` · `removed` · `unlisted` — derived from
four fields by one function (D176). Only `active` is pushed (notifications, discovery, bounties, the
weather registry, enrichment); everything reachable still draws when zoomed in, and the drawer says
why. Evidence re-activates a machine-shelved body, while a person's dormancy, a `none` ruling and a
removal need a person (D177); the prunes demote, never delete (D178). A seed partitions the stored
corpus by evidence of use and a July cron shelves three idle seasons. Then requests (D179): five
kinds by standing — activate, admit, restore, contest access, takedown — asked from the drawer or
by long-press on unheld water, `admit` resolved live against the 3DHP catalog, and a moderator
queue whose approve performs the act. *A skater can vouch a water body into the corpus, and an operator
can stand one down.*

#### Data runs
- **2026-09-17 — standing seed `standing-seed-20260916`:** 24,961 scanned → 23,520 shelved, 1,433 active (1,377 attached · 52 keep-list · 3 curated · 1 by request), 8 already inactive; `regionStats` recomputed. Three matcher defects fixed first; the keep-list gaps are in the plan doc

#### Deferred
- ⚪ **Cap open asks per water body per kind at create** — the sibling set is unbounded by construction, so a decision drains it in scheduled pages snapshotted at decision time (five review passes to get right); a cap of ~100 would delete `closeSiblings` and the snapshot outright. Trigger: the next defect in that code
- ⚪ **The keep list's 23 ambiguous + 27 unmatched names** — hand-set in the Standing card, or a `near` coordinate in the shortlist and a re-run; the seed never re-activates

#### Owed
- Device verification of the request flows (long-press → admit, the drawer's request buttons)

## Phase A07c — Water body corrections
⚪ **Scoped** 2026-09-16 · [plan](./phases/A07c-body-corrections.md) · D180–D183

The skater says *"this is wrong"* — the water body is two polygons, the boat ramp is a private driveway,
the aerial is off, the lot has no toilets — and today only "no public access" has anywhere to go.
One *Report a problem* sheet in the drawer, launched with context from the put-in row, the amenity
line or the imagery control, files a correction into `contentFlags`, where A06f's dedup already
makes the open-row count the corroboration count; a corrections lane on `/admin/flags` groups by
(target, reason) and puts a lever button on every row that has one. Two calls shaped it: a
correction dedups per *reason* (D180; every flag does since D645), and an operator's
outline sets `geometrySource: 'user'` so the campaign import stops overwriting it (D182) — the first
outline writer being a **union** that draws both halves and offers each original as a bay (D183),
because `merge` was built for duplicates and would delete half the water body. Three of the categories
first scoped turned out to be A07b requests and are not re-built. *A skater can say what is wrong
about a water body, and a moderator can fix it in place and have it stay fixed.*

#### Deferred
- ⚪ **Split** — one row that is really two ponds; most "split" reports are a bay that wants a name → D183, a feat if it outgrows PR 2
- ⚪ **Outline editing (§4.3)** — scoped at build; the union is the only outline writer PR 2 commits to

#### Ruled out
- **A separate `corrections` table** — `contentFlags` already carries the dedup, the queue, the purge, the resolution notification and the rollups; a second table would re-implement all five to keep "moderation" and "data" apart, and the lane split does that

#### Owed
- The five founder calls in the plan's *Open questions* before build

## Phase A08 — The notification pipeline
🟢 **Complete** 2026-09-15 · PRs #52 #53 #55 #57 · [plan](./phases/A08-notification-pipeline.md) · D167–D174

The scoping pass found the real problem: **nothing in the app could read a notification** — six types
were being written and had never been seen. So: the inbox first (web `/notifications`, mobile bell and
tab dot), every declared type gets a producer, every actor-triggered type settles 60 s in the queue and
is re-checked at flush so a retracted thumb never sends (D169), `bounty_answered` to the requester
replacing a misdirected type (D170), `activity_detected` from un-prompted skates with a dedup ladder,
a per-user digest zone, and the season-boundary purge. Then the transports (D174): Expo push with
receipt handling, email via Resend with a one-click unsubscribe, and an offline inbox cache. PR 4
fixed the Clerk mirrors that had never refreshed, with change-email and the `user.updated` webhook.
*A skater hears about the things they asked to hear about, on the channel they chose.*

#### Deferred
- ⚪ **Reverse reach index (D172)** — filters candidates, never replaces the polygon test; trigger ~1,000 profiles
- ⚪ **Web push** — no service worker; web is inbox + email

#### Ruled out
- **True-sunset digest timing** — dropped (D173)

#### Owed
- A real change-email run; an install of a preview build from `main` (`a09708e6` was superseded by `c6d59d47` the next day, and both predate A09, A07b and D185)
- The `flush → deliverBatch` smoke on dev — no row carries `pushedAt` / `emailedAt`, no profile an `emailUnsubscribeSecret`
- Prod: the webhook endpoint and secret need their own registration

## Phase A09 — A bay is a place
🟢 **Complete** 2026-09-16 · PRs #58 #59 · [plan](./phases/A09-subareas-as-places.md)

Sub-areas become destinations rather than labels: favoritable, with their own put-ins, lots, bounties,
hazards, reports, wind rose and access section, findable in search and drive time, and borrowing what
they don't store from the parent on demand — derive from the parent and the polygon, store only what
is expensive. A report on a bay is a report *on* the bay and a member of the water body; a put-in hidden on
a bay is a separate `hidden` row, not a status. PR 2 clipped bay max depths from the bathymetry
archive. Greptile's pass on PR 1 found bay-scoped features leaking body-wide, a hidden launch still
drawing, and a cross-page cell dedup gap. *Malletts Bay has its own page, its own depth, and its own
launches.*

#### Data runs
- **2026-09-16 — bay depths:** clipped from the bathymetry archive for every sub-area with coverage (PR #59)

#### Deferred
- ⚪ **Weather shelter index and station-bias study** — scoped at kickoff, post-alpha → [`backlog/weather-shelter-index.md`](./backlog/weather-shelter-index.md), [`backlog/weather-stations.md`](./backlog/weather-stations.md)
- 🟢 **US spellings sweep** — done 2026-09-17 (D185, [`README.md` § Words](./README.md#words))

## Phase A10 — Reporting: one sheet, three doors
🟡 **In progress** 2026-09-21 · PRs #71 #72 #73 #75 #77 #78 #79 #80 #82 · [plan](./phases/A10-reporting-flow.md) · D186–D200 D203 D204 D205 D206 D207 D208 D209 D210 D211 D478

The report form becomes a report sheet: one fixed-order scroll a skater fills by tapping chips,
by writing prose, or by opening it from a track, every section collapsing to a summary. A **Post**
wraps one or more per-body **Reports** and carries the narrative and photos, so a multi-lake day
or a before-and-after-work pair is one post without touching any read keyed on a body. The corpus
drove the vocabulary: half of reports locate something by compass, so chips gain a `where`; pokes,
lower bounds and "supportable" join the thickness methods; snow becomes coverage, impediment and
drifts; 96% of emails never give an end time, so the picker pins the minute the sheet opened and
steps back by half hours. Peers' suggestions are ghost chips that never select themselves; the
author's own prose arrives pre-selected with its evidence, read by a Claude-then-Jev pipeline kept
only where the eval earns it; reports older than a week are refused. On mobile the sheet is the
Reports tab itself, the lake a tappable silhouette for the put-in and the where; a draft is held
until posted (D204); authors edit and delete their own, the history kept for a moderator (D205).
*A skater posts a complete report in under a minute from a track, and the app never loses one for
lack of signal.*

#### Data runs
- **2026-09-19 — corpus re-parse + LLM mention inventory:** 2,472 messages (Dec 2023–Jun 2026), 745 named bodies, Haiku 4.5, $5.68
- **2026-09-19/20 — corpus curatedBoost seed:** 137 boosts on dev (122 bodies + 15 sub-areas, graded 0.1/0.2/0.3), campaigns `a10-corpus-seed-20260919` + `-ambiguous-20260920`; the 76 undrawn bays split 16 destinations / 23 landmarks → [`backlog/corpus-catalog-gaps.md`](./backlog/corpus-catalog-gaps.md)
- **2026-09-21 — NH gaps seed:** 7 boosts on dev (campaign `nh-gaps-20260921`) for the bodies the founder's NH list and a group leader's seasonal journal named that the corpus seed missed; Pemigewasset Lake renamed over NHD's typo; Low Plains named from free text; Eagle Lake + Kinsman Pond join the season watcher as sentinels, Low Plains pinned → [`backlog/corpus-catalog-gaps.md`](./backlog/corpus-catalog-gaps.md), [`backlog/late-season-reveal.md`](./backlog/late-season-reveal.md)
- **2026-09-21 — extraction eval, first run (§1.3):** 147-email stratified sample + 60 negatives × three engines (Claude-only Haiku 0.64¢ / 4.4 s, Sonnet 5 4.22¢ / 37 s, Haiku + Jev 0.49¢ + Jev / 4.6 s); Sonnet-drafted value labels (1,474 values, 712 contested by Haiku); provisional floors from the Jev run on four fields; $8.3 Anthropic, $0.05 Jev (2.0M tokens)
- **2026-09-21 — A10-1 dev backfills:** `reports.backfillA10Shapes` 2 rows, `posts.backfillFromReports` 2 Posts; schema narrowed
- **2026-09-29 — corpus re-parse (A10-9):** every quoted earlier message trimmed — 587 of 2,469 bodies changed, 24 emptied (attribution-only replies, bare "Sent from my iPhone"), forwards that open a body kept; the pre-trim file in `prev/`
- **2026-09-29 — extraction eval, second run (A10-9, partial):** Haiku 4.5 on the sample + negatives $0.69, Haiku + Jev on the sample $0.82, Sonnet 5 on 37 of 110 $1.66 before the Anthropic credit ran out; on the ten verified emails `observedFrom` precision 35% → 67% (Haiku) and 41% → 86% (Haiku + Jev), the season wrap-up no longer a report; the sentence-level gate that followed is unmeasured
- **2026-09-29 — A10-9 dev deploy:** `reports.sightings` widened, `reports.backfillA10Shapes` (2 scanned, 0 carried a sighting), narrowed

#### Deferred
- 🟢 **Named landmarks** (OSM/GNIS islands, points, reference bays, towns, bridges, camps) as labels + `where: point(name)` — built 2026-09-29, merged 2026-10-11 (#83 the table, the ETL, the labels and the moderator's card; #84 the sheet’s chips and tap-to-name, skater proposals and extraction candidates); the moderator's review tools followed in #88 (2026-10-12) → register (*Named landmarks*), D202
- 🟢 **Sub-areas by chord** — two shoreline points + side + arc, on the admin body page; the queue is the `name_bay` request kind → register (*Sub-areas by chord*), D201
- ⚪ **Vision-suggested hazard types** on a photo the skater already tagged — after §1's eval pattern exists
- ⚪ **Painting** ice or snow onto the body — web-only if ever; the `where` union first
- 🟢 **Water-body map in feed cards** (Phase 05 decision 6) — folded in 2026-09-20; a still silhouette drawn from geometry, D203, A10-2b (2026-09-21)
- 🟢 **The offline queue around Posts** (§9.1–§9.2), **aggregates that learn `where`** (§12.2) and **the profile history as Posts** — A10-2b (2026-09-21); §9.3 waits on extraction (A10-4)
- 🟢 **The mobile sheet** (§4.1, §4.3, §4.4, §6, §7 + the search door), held drafts (D204), author edit and delete with history (D205), the weather beside the end time — A10-3 (2026-09-21); GPX import and the parking-lot door stay with A10-4
- 🟢 **The web console** (§10) + the browser's photo half (§8.2) — A10-5 (2026-09-22), ahead of A10-4 on a founder call since §10 is gated on nothing the eval decides; the sheet's model moved from mobile into core (`postSheet`) so the surfaces are two compositions of one model, the old web `ReportForm` is gone, and §5 will wire both surfaces when it lands
- 🟢 **The moderator's revision comparison** (D205) — A10-5 (2026-09-22): a per-field diff in core, a moderator-only read of `contentRevisions`, the history on the report page; claims marked, never ranked (D3), and a skater still sees only *Edited*
- 🟢 **The sheet's re-skin** (D206) — A10-6 (2026-09-23): the web console as an application surface (the Post column, Report tabs in time order, the lake as an instrument with where-mode and put-in mode, the timeline with draggable carets, the weather band, a status bar), the phone with sticky report tabs and one Report at a time, inverted-ink chips and status squares on both, two-pixel radius app-wide by token, a `$mono` font token; the brand typefaces wait for the wider redesign
- 🟢 **Photos that assign themselves, place-mode, the photo ↔ hazard hand-offs, GPX import** — A10-7 (2026-09-23): by capture time within a Report's window, else by location on a lake (placed by it only on the water, D42 amendment); an amber `?` with a menu on the photo for the rest (the lakes, the put-in, the lot, *this is a hazard*, leave it out); pool photos sent to a launch filed as access photos after the Post; the camera-roll reel over the skate's window on the phone (`expo-media-library`); a hazard opened from a photo, and a pin offered the Post's photos within 150 m; a real *Add your track* — a GPX file, parsed on the client and ingested as an activity. Most of §8.1 and the GPX half of §4.2
- 🟢 **Photos, asked for when they're wanted; Google Photos on the web; share to Gli** — A10-8 (2026-09-28, D207): no photo prompt until a tap; Android reads no library (Play's policy, the manifest blocks it) and adds through the system picker, which already shows Google Photos; the iPhone's library as a full-screen grid by local hour for the skate or the day; *From Google Photos* on the web through Google's Photos Picker, one consent per pick and no stored token, completed on a web page as the signed-in person; both phones a share target, landing on a new report or asking once. A10-7's reel, which never ran on a device, rebuilt on SDK 57's API. The rest of §8.1
- 🟡 **Photos placed along the track on both apps, Google Photos picks included** — A10-10 (2026-12-19, D478), built on `photo-track-placement` and flipped 🟢 at its merge: the phone's rule through one core function on both apps, by a capture time with its offset or a zone-less one read in the lake's own zone (founder 2026-12-19), never across a gap past 15 minutes or 100 m, never inside a hidden put-in's trimmed stretch; the track is one the device holds (a recording, or a GPX imported on either app), never sent, kept across a reload on the web; *Take it off the map* on the web, and the author's own placement never moved after → [A10 A10-10](./phases/A10-reporting-flow.md)
- ⚪ **Strava's connect link can be forwarded** — found building A10-8: `/strava/start` binds whichever browser opens it, so a link someone else minted links the opener's Strava to their profile (write access to it). The fix wants a callback where the Gli session is, which the phone's in-app browser lacks; a design call. [A10 A10-8 Owed](./phases/A10-reporting-flow.md)
- ❓ **Strava import** — the connection is write-only by decision (`strava.ts`: no use for reading anyone's activities); pulling an activity would add `activity:read` to the consent and re-connect every linked account. The GPX export covers it today (Strava exports one per activity); a founder call whether the scope is worth it
- ⚪ **The future-skate telemetry is dead on both surfaces** — deleting the two `ReportForm`s (A10-3, A10-5) removed the last caller of `recordClientSignal('report_rejected_future_skate')` (Phase 07-2) and of `hasFutureSkateTimeError`; the sheet refuses a future end time client-side, so the server never sees the case the signal measures and `SKATE_TIME_FUTURE_TOLERANCE_MS` can't be tuned on evidence. A scope call (where a refusal becomes a signal, on both surfaces), not a patch
- ⚪ **Moderator put-in and lot authoring** + the proposal queue over the reports' points → [`features/access-point-authoring.md`](./features/access-point-authoring.md), after A10
- ⚪ **The corpus replay** (§1.5) — after the founder's eval review decides the engine; its own deployment (a project, not a preview — those auto-delete in 5 / 14 days), a dev snapshot, `posts.importBackdated`
- ❓ **Verified precision floors** — the founder's pass through the eval's `review.html` (147 emails, contested values first); A10-4 is gated on `basis: 'verified'`
- ⚪ **A retry on Jev 503 / 529** (7 of 147 calls) and parallel per-unit votes — with A10-4
- ⚪ **Video** — a second pass (§8.3), R2 above a size threshold; a backlog doc when scoped
- ⚪ **Season-one review** — D199's window, D189's set, `PUT_IN_SNAP_METERS`, the extraction floors, snow texture; on `reportTime − skateEndTime` and real tracks
- 🟢 **The first verified labels, acted on** — A10-9 (2026-09-29): `air_pockets` (D208), `large_areas` (D209), located sightings from any vantage (D210), `aboutBody` and the observations-only rule (D211), the prompt rules the ten emails exposed, the corpus parser's quoted-thread trim, a corpus-weighted review order → [A10 A10-9](./phases/A10-reporting-flow.md)
- ⚪ **`aboutBody` reaches a body's page** — the replay collects the facts (D211); a moderator queue decides them: parking and access into A06d's rows (with [`features/access-point-authoring.md`](./features/access-point-authoring.md)), lasting features toward `bodyFeatures`, the lake's character onto the profile; after the replay
- ⚪ **"Holes" in the sheet** — skaters say *holes* at freeze-up; the vocabulary says `open_water` in patches (founder, 2026-09-29: close enough to store, a gap to bridge in the UI); an affordance that maps the one to the other — design
- ⚪ **A where by distance along a track** — "the hump at mile marker 12" on a GPS loop; with a GPX attached (A10-7) extraction could offer a point that far along the path for the author to move; a screenshot of a track is not a track — with A10-4
- ⚪ **Surface through the day** — the spring pattern ("firm until 10am, possibly noon"): what the author found at what hour could be a field; the forecast half never can (D3) — a design call at the season-one review
- ⚪ **Place-name spelling in the body resolver** — "Newberry" for Newbury, found by the founder's review; the resolver's fuzzy match, not extraction — with A10-4
- ⚪ **Reading the corpus's attachments** — 890 of 2,469 emails carry one, 98% images; the GPS-track screenshots and ice photos hold what the words leave out; the review page shows them (A10-9), no engine reads them — after the replay says whether it needs them

#### Ruled out
- **A wizard** — order defeats muscle memory and the bop-around requirement
- **A part-of-day end time** — vaguer than the half-hour estimate every downstream read wants
- **Relay as a report kind** — provenance the reader sees (D191), not a kind with its own decay
- **An Observation layer under the Report, or a vantage per value** — a Report already is one body, one visit, one vantage, one time; the gap was *seen, not skated* for part of a lake, which a located sighting says (D210)
- **An "online" vantage for snowfall read off a weather service** — weather is not an observation (D211), and the app shows the weather
- **ATGATT as a suitability** — the gear rule holds in every condition, so it says nothing about this lake today; the author's prose keeps it

#### Owed
- The §1 extraction eval's value tier (~150 field-labeled reports) before ghost chips are gated
- 🟢 Jev access granted 2026-09-19 (`TYPESAFE_API_KEY` on dev); the harness still takes any engine
- The founder's device pass of the sheet on the Android preview build (every door; offline; the silhouette picker) — and `convex dev --once` before it (`contentRevisions`, `author_delete`)

## Phase B01 — The admin console: one surface, organized by what an operator is doing
🟡 **In progress** 2026-10-14 · [plan](./phases/B01-admin-console.md) · D216 D217 D218 D219 D220 D221 D222 D223 D224 D225 D226 D227 D245 D246 D247 D248 D249 D250 D251 D252 D253 D254 D255 D256 D257 D258 D259 D261 D265 D266 D267 D268 D269 D270 D271 D275 D277 D282 D283 D284 D285 D286 D287 D288 D289 D291 D293 D299 D300 D301 D302 D303 D304 D305 D306 D307 D308 D309 D310 D311 D312 D313 D320 D321 D322 D323 D324 D325 D326 D328 D340 D341 D342 D343 D344 D345 D346 D347 D348 D349 D350 D351 D352 D353 D356 D357 D358 D359 D360 D361 D362 D363 D364 D373 D374 D375 D376 D377 D378 D379 D380 D381 D382 D383 D384 D385 D386 D387 D388 D389 D390 D391 D392 D393 D394 D395 D396 D397 D398 D399 D400 D401 D402 D403 D404 D405 D406 D408 D409 D410 D411 D412 D413 D414 D415 D416 D417 D418 D419 D420 D421 D422 D423 D456 D457 D463 D512

Phase 07 built `/admin` as work queues plus a control room, and every phase since added a page
for its own feature; sixteen nav items later the surface is organized by table, not by task — an
operator reads four pages to learn what needs them and still misses eight queues, fixes a lake in
a 2,900-line editor whose map scrolls away, and watches a corpus campaign through a read-only
history that cannot tell a live run from a dead one. This phase rebuilds the surface around the
operator's tasks as a dense, keyboard-first console in the report console's register: an Overview
that counts every lane, an Inbox where everything a person filed completes in place, a Corpus
backlog of what the machines could not settle, a Body console with the map as the instrument,
Machinery with live runs and triggers, a Season view with statistics and a cost ledger, People,
and Instruments — every existing lever re-homed, none lost. *An operator opens one surface and
knows what needs them, does it where they found it, and watches the machinery work.*

#### Data runs
- **2026-11-23 — the Inbox wave's last rollouts on dev:** #175 at `35944bf6`: `inboxItems:repairAll` examined 41 items and fixed 0; the seed filed 123 of 123 steps (27 open, 14 decided); a merge took 653 ms (100 ms of user code, 318 documents read, 88 written) and its unmerge two pages (54 and 33 ms of user code), the census equal. #176 at `193738b6`: the push to main skipped its full run (its tree matched the green PR head); the deploy added the two stored-files tables' indexes; `photoRollout:countUnstamped` read 0 (dev holds no photos) and 0 of 23 flags were in `reviewing`, the close-out's two narrowings' preconditions; the seed again 123 of 123, the repair 41 examined, 0 fixed. #172's prefs backfill (2026-11-22): 15 of 15 profiles patched
- **2026-11-21 — the Inbox's rollout on dev, at `97ce98dc`:** the deploy added 20 indexes and four tables in 8 s and deleted nothing; `corpusRequests:backfillOrigin` found no candidates (`waterBodyRequests` was empty); `inboxItems:backfill` concluded in under a second with nothing to file; the seed's dry run showed one step unavailable (the contest ask — dev has no body ruled closed), and the apply filed 81 steps in 113 s with none failed, a second apply filing none; after it the lanes read 22 open and 10 decided (Safety 2/0, Access 2/0, Requests 5/2, Places 3/0, Drawn 1/3, Content 5/5, Support 4/0), equal across the stored items, `inbox:lanes` and the Overview's card; all 7 real profiles unchanged, the notification queue empty, no notification added; Open-Meteo calls 0
- **2026-11-21 — the stored facts' rollout on dev, at `907011a8`:** the deploy added four indexes on the two new tables and deleted none, functions ready in under 4 s; `peopleJobs:backfillWithdrawals` concluded in one pass with 0 rows, because dev holds no withdrawn content — the exact Deleted count is still unseen against real data; `landmarks:backfillBodyNames` wrote 10,577 rows in 213 passes over about 3 minutes, 0 capped, 22 with bays, 0 failed, its end told by the chain stopping (the last pass writing nothing further), and a re-run wrote nothing
- **2026-11-17 — the day's rollouts on dev, at `9f850c86`:** the verdicts backfill took 7,951 passes (about 5.5 min) on a dev with no moderated content, its length following the audit log's size; `bodyGeo:candidates` after B01-3q on the 17 largest bodies, 34 calls: p50 612 ms, peak 910 ms, none over 1 s (was 675 / 1,210 ms), 24 still over 500 ms; `townCandidates` 42 calls, p50 25 ms, peak 68 ms; `checkStored` `same` on 42 of the largest bodies; `clerkReconcile:run` dry run 0 banned in Clerk, 0 expected, 0 repairs
- **2026-11-16 — the full town recompute on main, before B01-3p** (`bodyGeo:seedAll` then `bodyGeo:computeAll`, about 34 minutes, 25,371 calls): `bodyGeo:townCandidates` peaked at 1,466 ms (three calls over 500 ms; median 44 ms, p99 89 ms), `bodyGeo:candidates` at 1,345 ms, none failing; `waterBodies:reviewQueueCounts` at 1.1–1.4 s on every load. A second run that night (31 min 47 s, none failed or parked): `candidates` peak 1,113 ms (p50 249 ms), `townCandidates` 1,102 ms (p99 66 ms), `seedAll` pages 1,337 ms (p99 1,120 ms)
- **2026-11-15 — the People reads in rounds (B01-4c), on dev before and after its deploy** (the median of three, server time, a fresh identity each run): Decisions at 50 rows 361 → 81 ms, the same rows in the same order; a staffer's week 63 → 57 ms, their season 70 → 52 ms; a queue lane 42 → 49 ms and History 103 → 116 ms, both within run-to-run noise (the lane is empty on dev; History is not that build's); the person page 71 ms (no figure from before)

#### Deferred
- 🟢 **Which season statistics the nightly rollup carries** (D220) — all of the plan's §10 tiers 1 and 2, picked 2026-10-12; tier 3 is PostHog's when it lands
- ⚪ **A hosted ETL runner** (GitHub Actions or a Fly machine over the R2 archives) — D218 builds the run vocabulary for it; its own decision when the laptop stops being the runner
- ⚪ **Invoice entries for Anthropic and Zed** in the cost ledger (D219) — the table is shaped for them; typed in when the bills come (B01-8f: invoice-only providers, D361; typed on the page from 8f-2)
- ⚪ **Client-side usage statistics** (sessions, map and lake views, search) — no instrumentation exists (D29); a product question first

#### Ruled out
- **Polygon editing and splitting a body** — D221; imported outlines are trusted, merge and sub-areas are the levers; trigger: a lake they cannot express
- **Mute or a shadow state** — D222; restricting actions or sign-in is enough
- **Computing season statistics at read time** — D220; nightly is cheaper and current enough
- **A second admin app** — D37 stands

#### Owed
- The viewer's menu (B01-2c): the circle at the rail's foot opens their page in People (same tab), the theme (the skater menu's one choice and cookie, its picker now in the kit) and Sign out (the skater menu's draft guard, then Clerk; a failure is a toast). The guard, for both menus, now asks the other tabs before it discards a report one of them holds unsent. No board draws it open, so every choice is the build's. No `convex/` change, nothing to run on dev. Owed: the founder's look and copy pass; `AuthGate`'s push to `/sign-in` keeps Back on gated paths (a shared seam); the Body map built twice on a light OS (body territory); a session that ends on its own drops an unsent edit, and two sign-outs skip the guard (Phase B04's running list) → the plan's *The viewer's menu (B01-2c)*
- The record's rules closed as classes (B01-4h, D271): on dev, `convex dev --once` only (no schema change, no backfill); its web half — the record pane's Undo through each decision's `endActionId` and `undo` — landed in B01-4j → the plan's *B01-4h*
- The People rules (B01-4f) on dev: the rows backfill once, alone, to date each suspended or banned person's row by the write that set their terms (the after-merge procedure's step 6, quoted below); not run by the build → the plan's *B01-4f*
- ~~Static wireframes per mode (`skating-mockups/admin-console/`, dark, 1440 × 900) reviewed before React~~ — superseded by the V5 boards in Paper, each reviewed before its build (§12.7)
- ~~The dev inbox seed (§8 §2)~~ — done in #170 (D287); 133 steps since the close-out added photos (29 open, Content 7; 15 decided), 123 on dev until it is re-applied
- ~~`planConventions.test.ts` accepts the `B` era~~ (done in this phase's first commit)
- The Post-restore chooser on mobile — the server refuses an empty Post restore and takes chosen Reports (2026-11-13); the web chooser is `components/moderation/RestorePost`, the phone has none yet (and no restore of a Post today)
- The People server's after-merge procedure on dev (the phase doc's "the backfills, and the one procedure that runs them" holds the table, the check's shape and the run design): (1) `convex dev --once`. (2) `convex run peopleJobs:backfillRows '{}'` — it runs the five People backfills in turn (rows, flag subjects, undo chains, the content record — which ends by giving withdrawn content its erasure clocks — and the withdrawal rows the Deleted list reads). Estimate: unmeasured. (3) `convex run peopleJobs:preparation '{}'` until it returns `ready: true`. (4) For each job in its `rerun`: `convex run <job> '{"alone":true}'` (a new run, which supersedes any older one), then step 3 again. (5) For each id `backfillRows` logs as an overwritten tombstone: `convex run peopleJobs:restoreTombstoneStatus '{"userId":"<id>"}'`. (6) Only if steps 2–5 ran before the People follow-up (B01-4b) or the status-terms rule (B01-4f) was deployed: `convex run peopleJobs:backfillRows '{"alone":true}'` once, which stamps each staffer's tenure, and when each suspended or banned person's terms were set, on their row, then step 3 again.
- D258's after-merge step on dev: `convex dev --once` (new tables, fields, indexes and the two retry crons; widen-only, nothing to backfill). Still owed from the recurring-jobs audit (§12.8 "B01-1d"): the live imagery pump's in-flight slots, the hazard-recurrence rollover's day chain, the hazard-weather list read's weight, the Bodies library queue on `lib/attempts`, and a parked map card drawn as stale on the clients
- The Overview's season row and Each day's new rows (B01-2b, D275): *Overnight Lows at the Sentinels* on Home (moderators read it; one constant keeps it to admins); Each day gains bounties posted and fulfilled, contributors split returning and new, and the board's vantage line under Reports. After merge on dev: `convex dev --once`; `analyticsRollup:backfill '{"days":48}'` (every day from 1 October, for the two bounty rollups); then `seasonReach:start '{}'` (first-timers). Owed: the hazards row's confirmed split waits on a founder call on what "confirmed" counts (a pin's own confirmations or its cluster's, D80); places added waits on an index (landmarks can't be told from a load without one); weather calls and imagery go to the Machinery pages → the plan's *B01-2b*
- D248's two backfills on dev, once #108 is deployed (`convex dev --once`): `authorDeletions:backfillFromAudit` and `authorDeletions:backfillCommentDeletions`. Until they run, a moderator can still restore a Report or Comment its author deleted before the stamp existed
- D248's verdict record on dev, after the next PR deploys: `authorDeletions:backfillFromAudit` again (it now also withdraws a member hidden after its Post was deleted), then the record's backfill — since B01-4d the People procedure's fourth backfill (`peopleJobs:backfillVerdicts`, which replays the record and then starts `erasure:backfillClocks`) — in that order, so no clock runs before the verdict that holds it exists
- The People record sheet (boards 8.7–8.9): built — its server (B01-4d) and the web sheet (B01-4e: the three lists, the item pane, each lever drawn only from the server's `can`, the Post's chooser; the person page reads `recordPresence`, the counts only with the sheet open). Open for the founder: whether a row's age reads "209 d" (as built) or the board's "7 mo" (one line, `RECORD_WORDS.rowAge`); the Deleted count is a floor past a few heavy items (a stored withdrawal row would make it exact); ~~nothing refuses a moderator acting on their own record~~ (D269, #137); *Kept* is told by when a decision came, not a stored fact; its cross-links (Pe25, board 8.10): built on `b01/people-record-links`, not yet merged — an *Opens* block per item (its lake in Body, its Report or hazard in the app while shown, a comment's Report and author, an alert's put-in or lot, one Inbox link for open flags), Back reopening the sheet on the same item; on dev after merge, `convex dev --once` only (no schema change, no backfill) → the plan's *B01-4d*, *B01-4e*, *What the build found (Pe25)*
- Retraction screens (D248, server built; only a hazard's take-back on the web reaches it, D516) — **Phase B04** ([plan](./phases/B04-skater-contributions.md)) owns them: a request's *Withdraw*, a flag's and a no-public-access report's *Withdraw*, an alert author's *Retract*, a hazard's *Withdraw*, and the delete confirmations' 30 days
- The phone's "It's open" for an alert's author on their own pinned alert (D248) — built in `AccessSection` on the shared rule, not yet on a device (no RN render harness); its pass rides **Phase B04**'s EAS preview pass (§8.4)
- Telling people about the 30 days (D248): the app's delete confirmations, and the privacy policy (the legal checklist)
- What the Bodies and People parts still owe, in one register (2026-11-17): every item with its status, kind, size and what it needs; the founder's calls of that day; what is blocked and on what → the plan's *What B01 still owes (the register, 2026-11-17)*
- The verdicts backfill's page sizing, before it runs on a large audit log: it walks the whole moderation audit table 4 rows a pass, so its length follows the log's size (7,951 passes on dev, which holds no moderated content) → the plan's register, Sh8
- The stored facts (B01-4m, B01-3u, D282): an exact Deleted count from a stored row per withdrawal (`contentWithdrawals`, `held` kept beside every verdict write; exact to 500, then a floor) and a stored short list of a body's bay and landmark names (`bodyNameLists`, bounded at 256 KiB at the write), which lets History check the landmark undo's duplicate rule from a list; ~~*Kept* read from the decision's stored `keptOnRecord`~~ (done in B01-4l). Widen-only, no narrow step. After merge on dev: `convex dev --once`; `convex run peopleJobs:preparation '{}'` (expect `rerun: ["peopleJobs:backfillWithdrawals"]`); `convex run peopleJobs:backfillWithdrawals '{"alone":true}'`; `peopleJobs:preparation` again until `ready: true`; then `convex run landmarks:backfillBodyNames '{}'` (self-chaining, each pass bounded by bytes; Convex's logs don't record return values, so its end is told by the chain stopping — no further `landmarks:backfillBodyNames` call in the logs and none scheduled — with no `landmarks.backfillBodyNames: <id> failed` line, and by a re-run whose passes write nothing). A fresh deployment runs the People procedure above (now five backfills). → the plan's *The two stored facts built (B01-4m, B01-3u, D282)*
- ~~The Inbox (§8 §2)~~ — closed (2026-11-23): every lane decides in the Inbox; `/admin/flags`, `/admin/water/requests` and `/admin/support` redirect there. PRs #170 (its server and the dev seed), #171 (the frame, the embedded map, the Access and flag handlers), #172 (requests, place asks and drawn bodies, telling askers), #173 (merge into another body and the unmerge), #175 (support), #176 (photo moderation) and the close-out PR (the two narrowings, the old pages' components deleted, the register). Still owed from it: the founder's `SUPPORT_FROM_EMAIL` on dev, the device pass on the next preview build, the seed re-applied on dev with its photos and a photo takedown checked end to end there, the copy pass and the board-versus-build look → the plan's *The Inbox wave: what needs you* and the register's *The Inbox wave's rows* (In1–In31)
- What B01 has open after the Inbox (§8): task modes and the map's editing tools (§3's remainder, the wave after the Inbox: the map's tools are B01-6, the next row; task modes stay their own wave, still owed, D304); Corpus (§4, its tasks designed as B01-7); Reports (boards 3.1–3.6); Machinery (§5, designed 2026-11-27 as B01-8, below); Season (§6); Instruments and the close (§8: Tuning and calibration, the operational-health charts, the §1 table all 🟢, this entry closed)
- The wave after the Inbox (founder, 2026-11-17): task modes, the map's editing tools, and editing a known feature's shape — designed 2026-11-25 as B01-6 (D299: drawing and placing only, hazards marked only from the skater apps, a landmark drawn as a bay retired), two PRs on branch `b01-6-map-tools` — B01-6a (the frame's map tool, bays drawn in Shape, the Inbox's and Places' hand-offs, *Mark a hazard* out) built 2026-11-25, needing `convex dev --once` on dev; still in B01 but not yet: merge into another body and lot editing and removal from the console → the plan's *The map's tools (B01-6, the design)* and *Merge into, and lot editing and removal*
- The Corpus tasks (§8 §4, B01-7; designed and built as "B01-6" and renamed 2026-11-26, the governor's ruling awaiting the founder's confirmation, because the map's tools merged first as B01-6 in #182; the branch's commit subjects still say B01-6a) — designed and its forks ruled 2026-11-24 (D300–D309), the founder's next answers 2026-11-25 (D309 confirmed, D302 amended again, D310, D311) and a second batch that day (D312; fork 19 amended). **B01-7a is built on `phase-b01-corpus` (2026-11-25, through `231d561ef`): 24,979 lines over 272 files outside `plans/`, at the floor of its brief's ~25,000–28,000, every gate green (types 18/18, lint, 18/18 test tasks: convex 4,706, web 7,962, core 3,879; the web unit suite also under GMT-14 and GMT+11). Its PR is about to open. The founder's two calls of 2026-11-25 are built: the task list at the boards' 420 with the lanes kept at 236 (Co5), and Class conflicts' aerial, nearest neighbor's distance and bearing and rows' consequence line (Co6); with them, the console map's unmasked summer aerial, switched by any console staffer on every Body console tab, and a staff-only Google Maps row in the Links tab (D312).** The task lanes join Corpus's sidebar one at a time, each whole (its read, writes, *done*, undo and its old page's retirement), no placeholder entries; *Pre-Season Pass* replaces "pre-ice pass" in every visible word; the pass group comes first in the sidebar from July, dressed as the bracketed card until its last decision, then collapses to one plain line at the sidebar's foot whose decisions stay open to undo, back at the top when a pass opens or reopens (D302, amended); a settled question holds until its evidence changes (D306). Built whole at its measured ~97,000–101,000 lines, in four PRs (D300, amended): B01-7a the task frame, Name conflicts and Class conflicts, the refusals stored for the next campaign, and that campaign's complete record — scope, heartbeat, a run row for every pass, `absorbedFeatures` (D310) (one PR, measured above); B01-7b Duplicates, Orphan bays and Contested as water (D307; `/admin/water/review` and the `/admin/water` index retired); B01-7c Chord re-fits, Place names and the email mention counts, counts only (D308; `/admin/water/place-names` retired); B01-7d the Pre-Season Pass — Recurrence, Promotion candidates, Known features inside the pass (D309, confirmed; `/admin/features` and `/admin/recurrence` retired), which must merge before 1 July 2027. After 7a merges, on dev, in order: `convex dev --once` from main; `corpusTaskJobs:backfill`; the founder's pre-campaign steps (copy `.scratch/merge/` aside; a snapshot export of dev, a must because corpus decisions made on dev carry to prod, D311, whose carry and actor mapping are owed in the deferred register beside the prod cutover; no Class conflict settled); the full campaign (D310); then the campaign's run record read back. Then the founder rules Contested as water's shape from its real rows (before 7b). 🟡 **B01-7b built 2026-11-28, PR #198** on `phase-b01-corpus-7b` (7a merged as #184): Duplicates as pairs fed by both systems (D320) and Orphan bays' *Make a bay*, *Demote to landmark* (on a lake it only touches too, D329), *Fold into existing bay* (D323) and *Not a bay*, each fold a merge with its child undone as one unmerge (D321, D322); `/admin/water` and `/admin/water/review` retired to the Duplicates lane with no Contested lane — the name rule now settles a refusal it made itself where NHD and 3DHP agree on still water, 20 dissents to 2 (D330), and those two say so on their Names tab; a survivor's own campaign line takes its tombstone's ids (Divol Pond, D331); the campaign ends on a prominence pass that keeps the queues' rank true (D332). ~25,000 lines outside `plans/` as one PR (about half tests and stories); after merge, on dev, in order: deploy, `repairMergedAway`, the re-merge and re-load, the partner backfill, the task backfill and the bay measures → the plan's *What the build found (B01-7b)*. 🟡 **B01-7c built 2026-11-29, PR #200** on `phase-b01-corpus-7c` (7b merged as #198): Chord re-fits as a task on each chord bay a moved shore re-derived, the outline the campaign didn't keep recorded beside it and a bay kept as drawn holding until its lake's shore moves again (D324); Place names served from their own table in the frame's shapes, with their own verbs and undos; the email mention counts stored by spelling, parent, state and winter, loaded by hand, counts only, tied to a body only when unambiguous, drawn as Name conflicts' totals and *Suggested* (no strip by winter, FQ3 (b)) and as Place names' per-spelling counts (D325); both Body console hand-offs live links (FQ4 (a), D326); `/admin/water/place-names` retired; every clip of a bay against its lake narrowed to the bay's window (~19×), and a campaign line whose lake has more than 16 chord bays to re-fit refused before any write until the step-wise job exists (Co26). ~19,900 lines outside `plans/` as one PR (about half tests and stories); after merge, on dev, in order: deploy (never mid-campaign), the task backfill, the repair dry run, the founder's mention load dry then applied → the plan's *What the build found (B01-7c)*. 🟡 **B01-7d built 2026-11-29, PR #205** on `phase-b01-corpus-7d` (7c merged as #200): the Pre-Season Pass as a stored record per season that alone gates the yearly recurrence run, so a merge or a recompute can no longer skip a year (the register's bug, closed with a regression test and a model-based property), the run's last step opening the pass from the patterns seen in two or more winters and last winter's ranked pins, each task following its pattern or pin wherever that changes; Recurrence, Promotion candidates (with *Leave hidden*) and Known features (served from its own table, with *Reactivate*) inside the pass group, its seasonal states from one UTC rule shared with the cron; hazard *Unmerge* on the Hazards tab, with a re-merge as its undo; every visible *pre-ice* word renamed; `/admin/features` and `/admin/recurrence` retired; a pass still open at the next July ends and says what it left (D328; D327 proposed); four builders, then the seams closed, a known feature's member links moved into a paged job (the governor's ruling), D3's banned phrases made one list that every string and rendered state is scanned against, and the finished line reading *0 tasks* where nothing was decided (the governor's ruling, awaiting the founder); before the PR, Promotion's decided tabs counted exactly from an index carrying the decision, a Known features row offering no verb, *Unsuppress*'s receipt offering Undo and *Reopen* refused on a removed lake. ~27,000 lines outside `plans/` as one PR (about half tests and stories); three founder questions open (Recurrence's list width, the strip's window, the finished line's short form); owed rows Co32–Co37; after merge, on dev, in order: deploy (never mid-campaign), the repair's dry run, `corpusPasses:startNow` dry then applied for 2026 (dev's pass opens with nothing to decide and collapses to the sidebar's foot) → the plan's *B01-7d — The Pre-Season Pass* and its *What the build found (B01-7d)*. What the builds left owed is the register's Co7–Co31 (among them the nearest named body that doesn't touch, and the aerial's slow cold view). Waiting on the founder, apart from these: People's trust panel (the register's Pe29). The cross-lake list of the season's automatic hazard merges (Co2, board *Corpus · Hazard merges*): built on `b01/corpus-hazard-merges`, not yet merged — a *Hazard merges* lane under *All season*, newest first by winter and state, each merge's two pins with their own types and its map, *Unmerge* in two presses with an optional reason and Undo; the merge now records its overlap and lake; on dev after merge, `convex dev --once` only (one new index on `moderationActions`, no backfill); what the board draws that it doesn't is Co43 → the plan's *The Corpus tasks (B01-7, the design)*, its *What the build found (B01-7a)*, *After merge, on dev* and *What the build found (Co2)*
- Boards to mock in Paper before they are built: none left of this set. The record sheet's cross-links were mocked and built on `b01/people-record-links`; the town-pin control, History filters and lot editing and removal were mocked and are built on branch `b01/body-pins-lots-history` (the plan's *Pins, lots and History filters*)
- Pins, lots and History filters on dev, after merge: `convex dev --once` (two new indexes, `moderationActions.by_target_time` and `auditBodyLinks.by_body_actor_time`, and a link's optional `actor` and `targetType`; widen-only), then `convex run auditLinks:backfillActors '{}'` once (it pages itself, 200 links a page). A person's History reads the new index from the first deploy; a body's *Who* finds no one on a link written before the backfill
- A body's follow-ups on branch `b01/body-followups` (the plan's *A body's follow-ups*): its History holds its hazards', patterns', Reports', posts', comments', photos' and access alerts' rows (Bo44); the Hazards tab shows staff the pins taken down (Bo45); History reads each audit row once and pages by what its rows weigh, on a body and a person (Bo46); Hazard Merges names the hazard's town (Co43). It merged #275's Privacy *Held back* (Ma284, D463), whose dev steps had not run, so both sets run together after this PR. After merge, on dev, from the repo root of main, with the founder told and no campaign running, in order: (1) `pnpm convex-dev --once` — functions, one new index, `hazards.by_water_body_moderation_first_reported`, and #275's two new tables, `erasureHolds` and `erasureHoldBackfill` (all widen only); (2) `pnpm --filter @skating/convex exec convex run auditLinks:backfillContent '{}'`, once — it pages itself one kind at a time and logs its totals at the end (rows, links written, linked already, no body to link, linked short); until it has run, a body's History holds those rows from the deploy on; (3) `pnpm --filter @skating/convex exec convex run erasureHolds:backfill '{}'`, once — it chains itself, 64 rows and 4 MiB a pass; (4) `pnpm --filter @skating/convex exec convex run erasureHolds:status '{}'`, repeated until it reads `done: true`; until then Privacy's *Held back* reads *Not counted yet*, never a short number. Nothing else: Bo45, Bo46 and Co43 store nothing and need no backfill. A fresh prod needs step (3) once after its first deploy, and reads *Not counted yet* until it ends; (2) is not needed there, since a fresh deployment's links are written as its rows are → the plan's *A body's follow-ups* and its Privacy (6.11)
- Machinery (§8 §5, B01-8) — designed 2026-11-27 from the founder's rulings of 2026-11-26 and 2026-11-27 (D340–D346), on branch `phase-b01-machinery`; B01-8a built there (2026-11-27) and merged as #189. Six sequential PRs off main, each rebased just before it opens, each dev deploy asked of the founder one at a time (the Corpus wave's 7b–7d run alongside), and only the founder presses a real trigger on dev (D340): **B01-8a** the Machinery frame and watching the corpus campaign — the run logger's lines in a capped table, a row for the campaign from `run-corpus.sh`, beats from every silent pass, one stall rule in core (late at 2×, stalled at 10×), *Mark failed* and *Wait 30 minutes* stored with their undos, *Stop* built and not drawn (D341, D342), ~15,000–20,000 lines as one PR; then the cron backbone and Imagery (one run record for every cron, the cutter's log from both the cutter and the pump, D343, D344), Weather (drawn as the code runs, failures by cause, D345, D346), the rest of Corpus and Enrichment (`/admin/imports` retired), Health, the Cost Ledger; the batch ~90,000–120,000 lines. Notifications, Rollovers, Analytics and Retention are not in it. The founder runs the next corpus campaign only after 8a is merged, deployed and pulled, to watch it there. He ruled the three forks on 2026-11-27: *Stop* stays hidden; *Mark failed* schedules the weather-cell reconcile when the run changed bodies; campaigns from before 8a are backfilled as reconstructed rows. B01-8b is two PRs (the governor, fork 4): **B01-8b-1**, the cron backbone (every cron through one recorder, the five most frequent recorded sparsely, D347), built on `phase-b01-machinery-8b` (2026-11-27) and merged as #190, changing no page; its after-merge steps on dev are the founder's, in the plan's *What B01-8b-1's build found*; then **B01-8b-2**, Imagery (the page, the attempts and the cutter's log, D348), built and integrated on `phase-b01-machinery-8b2` (2026-11-28) and merged as #191; its after-merge steps on dev (the deploy, then the cutter image pinned by an executor after telling the founder, the `logs/` lifecycle rule (in place since 2026-11-28 as `expire-cutter-logs-30d`, set with wrangler), the founder's first presses) are in the plan's *What B01-8b-2's build found*. B01-8c (Weather) is two PRs: **B01-8c-1**, the weather jobs' reporting (a chained run recorded as one run with its counts and failures by cause, D349; the gap repair now also re-fetches a partially filled past day, the founder's fork 2) and the four weather crons at fixed UTC times (D350), changing no page, built and integrated on `phase-b01-machinery-8c` (2026-11-28) and merged as #192; its after-merge steps on dev (the deploy after 10:00 UTC once the gate, the meter and the walk's last run are read, then the first runs read before anything is pressed) are the founder's, in the plan's *What B01-8c-1's build found*; then **B01-8c-2**, the page, its *Run now* and *Repair gaps now*, the Open-Meteo meter's move, the Overview tracking the weather crons, and Machinery's reads on a ten-minute clock with today's meter paced to a minute (the free plan), built and integrated on `phase-b01-machinery-8c2` (2026-11-28), rebased onto main after #192's squash, *Run now* refused within half an hour of a cron's fixed time (Ma51), and merged as #193; its after-merge steps on dev (the deploy, the read-only checks, the cutter image rebuilt and re-pinned by an executor after telling the founder, the founder's first presses) are in the plan's *What B01-8c-2's build found*. B01-8d (the rest of Corpus, then Enrichment) is two PRs (the governor), its forks ruled by the founder on 2026-11-28: **B01-8d-1**, Corpus finished — *Your machine* (the commands that finish a stopped campaign, from its recorded flags), *Afterwards on Convex* as three status lines with commands to copy and no button (fork 2 (c): the console presses none of the steps after a load, D353), a diagnosis prompt on the run logs, and one table naming a page for every run kind — built and integrated on `phase-b01-machinery-8d` (2026-11-28), with no schema change, and carrying the governor's weather fix (a weather run in which nothing succeeded and a call failed reads failed), rebased onto main after #188's squash (its three aerial run kinds named in the kind table) and open as PR #194; its after-merge steps on dev (the deploy, then read-only checks) are in the plan's *What B01-8d-1's build found*; then **B01-8d-2**, Enrichment (coverage from the Bodies library's stored counts, filled through the drift repair, the depth ladder with each run's moves, fork 3 (b)) and `/admin/imports` retired into Corpus and Enrichment with a redirect for printed URLs (fork 1 (a)), its decisions (D351, D352) minted with it, built and integrated on `phase-b01-machinery-8d2` (2026-11-28); its after-merge steps on dev (the deploy, the listing backfill dry then real, four days of watching the usage page, the founder pulling on the laptop before the next depth load) and the open call on the drift repair's own daily cost are in the plan's *What B01-8d-2's build found*. B01-8e (Health) is two PRs, its forks ruled by the founder on 2026-11-28: **B01-8e-1**, the rule, the record and the reads — one state rule in core for every Machinery reading (red: stalled, three failures in a row, or parked work; amber: late, retrying, or retried within a day; D356), every one of the 53 crons in a family that is a Machinery page, built or to come, with four new future pages (Privacy, Lists, People, Geometry) owed a mock (D357), a heartbeat's failures in a row, a once-a-day rollup of failures and late spells inside the existing prune tick, heartbeat-only reads paced to ten minutes with a stated cost for everything new (D358), ORS metered, *Run now* for the five parked-work retries and the metrics rollup under `machinery.crons`, the Imagery, Weather and Overview cards reading the one rule — built and integrated on `phase-b01-machinery-8e1` (2026-11-29), fork 10 ruled (c) (a good tick resets the streak unless the job held back), the old card states retired, the laptop campaign kept on the Overview card; its after-merge steps on dev (the deploy, not on a Saturday or a Wednesday before 05:00 UTC, then the usage page a day later) are in the plan's *What B01-8e-1's build found*; then **B01-8e-2**, the page — the five sections, the runs drawer with *Run now* for the six, the Health lane and the rail's badge carrying one needs-a-hand count, the status bar's lamp, `/admin/machinery` and the Overview landing on Health, the summary read once per console tab — built and integrated on `phase-b01-machinery-8e2` (2026-11-29; the seams also make Health tell the truth for two jobs: a Clerk lock the reconcile repaired is done work, and the Inbox drift repair's parked rows are still retrying), one count from one function on the rail, the lane, the page and the Overview (a failed enrichment run counted, carried by the summary), the sidebar and Health's meters paced to ten minutes, fork 11 built as (a) pending the founder's ruling, and open as PR #204; its after-merge steps on dev (the deploy when no campaign or import runs, the founder's walkthrough, the usage page a day later) are in the plan's *What B01-8e-2's build found*. B01-8f (the Cost Ledger) is two PRs, its rulings given by the founder on 2026-11-29: **B01-8f-1**, the record, the meters and the reads — invoices typed as a provider, a month and an amount (no link or file), spread over the months a bill covers (D361, D363), prices and free-tier limits as typed versions each in its own period, nothing seeded (D362), integer cents and micro-dollars priced at read with an invoice replacing an estimate and a month rollup inside the six-hourly metrics tick (D360), Resend, Fly per day and R2 metered (R2 inert until the founder's read-only Cloudflare token is set), dollars never reaching a moderator, D227 amended so authors are named to every admin — built and integrated on `phase-b01-ledger-8f1` (2026-11-29), the ledger's versions bounded as a table, a season over 500 invoices said rather than silently short, a moderator's view of a staffer's decisions cleared of ledger rows, and R2's live call unverified until the token exists; its after-merge steps on dev (the deploy when no campaign or import runs, the month and Fly backfills, the founder's R2 token) are in the plan's *What B01-8f-1's build found*; then **B01-8f-2**, the page, the Overview's cost block and Health's dollars — designed for the page on 2026-11-29 after 8e-2 merged (#204): the ledger with its invoices, rates and histories, an empty ledger reading as nothing entered yet, columns only for providers with spend, dollars withheld from anyone without `machinery.read` and read-only for an admin without ledger editing, and every drawn limit (Weather, Health, the Overview) read from the founder's typed rows through one paced `ledger.totals` read a tab, now carrying today's limits — built and integrated on `phase-b01-ledger-8f2` (2026-11-29): one dollar formatter, one limit rule and one gate on every surface (a property test proves the ledger, Health, Weather and the Overview draw a limit alike), the page driving the real sheets with Back that never reopens a closed pane, a landed write or undo waking the paced reads so it shows at once, and the Overview's *By month* stacked by group from a split the server now returns; the two forks built as recommended (the 7,000 stays an undrawn server guard; one limit per meter) pending the founder; its after-merge steps on dev (the deploy when no campaign or import runs, ledger editing seeded, his first invoice, price and limit, the R2 token) are in the plan's *What B01-8f-2's build found*. With it, every page of the Machinery row is built (Corpus, Imagery, Weather, Enrichment, Health, Cost ledger); what B01 still has open is Reports, Season, the task modes, Instruments and the close, and the registers' follow-ups. B01-8g (the cron-family pages) is designed 2026-12-01 from the founder's rulings of 2026-11-30 (D375–D380): one scaffold for every family page over Health's summary, a tick a run only when it changed something, totals over the last 30 days; **B01-8g-1**, Retention — no cron pressed by hand, *Account deletions* naming who is waiting while their account exists, each deletion's chain recorded with no identity past finalization, the five daily sweeps at fixed UTC times, the six one-page prunes continuing themselves with a give-up rule, and the photo walks' self-retried rows read as retrying — seamed on `b01-8g1-retention`, two PRs: **B01-8g-1a**, the record (the reports, the continuations, the six chains and a cut-off pass caught by the next tick, the six-hourly prunes at fixed times, the deletion records, the rollup's `work`, the four reads; no page), integrated on `b01-8g1a-record` (2026-12-01) and merged as #224, then **B01-8g-1b**, the page — the scaffold every family page after it takes (head, a list in the board's groups with a week of bars, the detail's stats, sections, runs and bar) and Retention on it (the ruler, *Account deletions* by handle while an account exists, every cron *Runs on schedule only*, one kit line shared with Weather), its lane and Health's and the Overview's links, Health's old `?job=` links sent to it — integrated on `b01-8g1b-page` (2026-12-02), drawn from a local backend's real reads; both PRs' after-merge steps on dev are in the plan's *What B01-8g-1's build found*; **B01-8g-2**, Notifications, on the same scaffold, its rulings given by the founder on 2026-12-02 (D386–D391), two PRs: **B01-8g-2a**, the record — the flush, the retry and the skate prompt reporting what they changed in counts and kinds only, each flush or retry run following its messages through Expo's tickets, Resend and the receipts and closing as unreported when they never come, a day counter one row per UTC day and writer summed on read (a tick no longer contends with its deliveries' records, measured on a local backend), every staff email recorded, *Send a test to me* and the page's reads, nothing linked yet — integrated on `b01-8g2a-record` (2026-12-02); its after-merge steps on dev (the deploy with the founder's go-ahead, the run and day rows and the usage page a day later) are in the plan's *What B01-8g-2a's build found*; then **B01-8g-2b**, the page — the head from the day counter and one bounded queue read (*today* the UTC day, said once), the cron strip, the flush's ticks followed through Expo, Resend and the receipts with nothing about a person, *To staff*, and *Send a test to me* limited to a minute per presser (the founder's ruling, D389 amended; D397), its lane and Health's and the Overview's links, Health's old `?job=` links sent to it — integrated on `b01-8g2b-page` (2026-12-02) and merged as #229; its after-merge steps on dev (the deploy with the founder's go-ahead, his look and first presses, the usage check a day later) are in the plan's *What B01-8g-2b's build found*. **B01-8h**, Analytics, on the same scaffold, its rulings given by the founder on 2026-12-02 and 2026-12-03 (D398–D405), two PRs: **B01-8h-1a**, the record — the six-hourly rollup recorded in full as a run that owes its links, each link its own transaction reporting through a small record, an R2 reading refused by Cloudflare leaving the run OK with an amber line, the links split by scan so each stays under half a transaction with every scan at its cap (the proof found the old day, activity and operational chunks refused there: today's rollup carried that failure at volume), the coverage sweep's run opened on its last page, the two daily prunes at 06:50 and 06:55 UTC paging under the range limit and owing one pass at a time, every metric's home in core and the page's reads, nothing linked — integrated on `b01-8h1a-record` (2026-12-03); its after-merge steps on dev (the deploy with the founder's go-ahead, no backfill, the first rollup's run and links, the first prunes, the usage page a day later) are in the plan's *What B01-8h-1a's build found*; then **B01-8h-1b**, the page — *What we track* as a freshness table, the rollup's last run part by part (a failed part of ours amber with its class, an R2 reading refused as the service's, a capped part *partial*, parts that never reported back an amber count), *Run now* through Health's press, the four other crons on schedule only, *By hand* as commands to copy, days said once as UTC days, a record of mixed counts never summed into one number (D406), its lane and Health's and the Overview's links, Health's old `?job=` links sent to it — integrated on `b01-8h1b-page` (2026-12-03), its reads proven on a local backend; its after-merge steps on dev (the deploy of #230 and this page with the founder's go-ahead, his look, the first rollup run read back) are in the plan's *What B01-8h-1b's build found*. Dev's measured Convex cost (≈15 GB a month of database I/O from the crons, chiefly the drift repairs) is a costed follow-up the founder deferred until the Cost Ledger holds real expenses (Ma91). Work that reports back to a run (the rollup's links, delivery batches and receipt checks) writes only its own row since 2026-12-05, one fold a lane adding it to the run, which ended the records' write conflicts dev showed every rollup tick, and a cron's reschedule no longer reads as a late spell (D407; the plan's *What dev showed after 8h-1, and what changed*). **B01-8h-2**, Rollovers, on the same scaffold, its rulings given by the founder on 2026-12-02 and 2026-12-05 (D408–D419), two PRs: **B01-8h-2a**, the record — the standing walk beating once a minute and keeping its going-dormant list whole in pages, *Dry run now* walking the whole corpus as the July pass does and counting what it read so the page can warn with it, a killed walk's next try listing what it made dormant and its dead row closed, a failed July walk waiting for next July with no press, every page and the daily retry under half a transaction at their caps (today's page read ~11–12 MiB), the two checks at 03:00 and 03:05 UTC, the reads and the two presses, nothing linked — finished on `b01-8h2a-record` (2026-12-05), its dry run and a killed-and-restarted July pass proven over 25,000 bodies on a local backend; its after-merge steps on dev (the deploy with the founder's go-ahead, no backfill, then one dry run by his press) are in the plan's *What B01-8h-2a's build found*; then **B01-8h-2b**, the page — the head (today's checks, this or last July, the advisories), the two job rows with the countdown in UTC days, the expected time from the last measured walk and a live bar while a walk runs, *By season* (this July, the coming July's preview, the past, the dry runs and seeds by hand), a season's detail with the standing split, the whole going-dormant list in pages read only when opened, the recurrence run linking to Corpus and the gates, *Dry run now* behind a confirm that warns it is expensive from the last measure and *Resume the pass* only for a stopped pass, every state from one rule the press reads (D420), a season's days UTC and a run's the viewer's (D421), its lane and Health's and the Overview's links, Health's old `?job=` links sent to it — integrated on `b01-8h2b-page` (2026-12-05), stacked on #233, its reads proven on a local backend, board 6.7 not redrawn and the first dry run on dev the founder's own press (D423); its after-merge steps on dev are in the plan's *What B01-8h-2b's build found*. **B01-8i**, the four last cron-family pages on the same scaffold (Privacy, Lists, People, Geometry, boards 6.11–6.14), built from the owed pages' specs as the founder accepted them on 2026-12-11, two PRs: **B01-8i-1**, the record, then **B01-8i-2**, the pages on it — the 18 crons reporting what they changed, a run only when a row changed, their days kept by a day counter one row a cron because the drains tick every few minutes, a rolled-up day saying which families it counted so the days before read as missing history (D456), Privacy in counts and kinds only, people named only on People's suspension resets, Lists with no press, a retry with nothing parked off with Health's reason on every family (Geometry's also while it runs), every finished Clerk check a run, a sparse cron's quiet last tick read as within the hour, every family's page now built — integrated on `b01/machinery-owed-pages` (2026-12-11), its codegen run against dev on 2026-12-12 and matching, then split onto `b01/machinery-record` and `b01/machinery-pages`; its after-merge steps on dev (the deploy, widen-only, nothing to backfill) are in the plan's *B01-8i — Machinery's four last pages*. The wave's follow-ups are the register Ma1–Ma110, Ma120–Ma188 and Ma202–Ma212 and Ma222–Ma265 and Ma284–Ma289 → the plan's *Machinery (B01-8, the design)*, its *Briefs (B01-8a)*, *What B01-8b-1's build found*, *What B01-8b-2's build found*, *B01-8c — The design*, *What B01-8c-1's build found*, *What B01-8c-2's build found*, *B01-8d — The design*, *What B01-8d-1's build found*, *What B01-8d-2's build found*, *B01-8e — The design*, *What B01-8e-1's build found*, *What B01-8e-2's build found*, *B01-8f — The design*, *What B01-8f-1's build found*, *B01-8f-2 — the page, as ruled*, *What B01-8f-2's build found*, *B01-8g — The design*, *What B01-8g-1's build found*, *B01-8g-2 — Notifications*, *B01-8h — Analytics*, *B01-8h-2 — Rollovers*, *B01-8i — Machinery's four last pages* and *Machinery follow-ups*
- ~~A hazard whose footprint can't be drawn: a pin at its reported point labeled "Shape unknown" (founder, 2026-11-17)~~ — done in B01-3t; what the map draws for a hazard with no usable coordinate at all waits on a founder call → the plan's *A hazard's shape unknown, and the record's Kept*
- The Bodies list (B01-3, the first of four Bodies page PRs) needs the library backfills on dev — `bodyLibrary:backfillAll`, then `bodyLibrary:backfillChangedAt` — before it shows real rows; its server requests (a search across standings, askers and intake reasons on the preview's asks, each town's state, rows by id, a rejected body's row and facts) landed in B01-3c → the plan's *The Bodies list*
- B01-3c's after-merge steps on dev: `adminAreas:backfillOutlines` (town lines); optionally `bodyGeo:seedAll` then `bodyGeo:computeAll` (47 min measured) to fill each town's state and boundary at once, else the drift repair fills them over its two-week sweep; the coverage loader passes `--searched` on its next run → the plan's *The Bodies reads the pages asked for*
- The Bodies reads' last owed items (B01-3n): `dailyHazards` says whether each hazard is still active and the strip marks on that word; *Opened recently* names an id it can't list and why; the skater recurrence read is bounded (past 500 active pins created this season every advisory stands down); Shape's touching read in the four-answers table; the lake drawer's moderator card opens the Body console. After merge on dev: `convex dev --once` (no schema or backfill). Owed: Hazards' patterns-waiting row in the four-answers table; the unbounded per-body hazard reads the sweep listed → the plan's *B01-3n*
- The strip's last day, pinned (B01-3s): the Hazards view's rendered property held the old next-day exception for an archived hazard first reported on the season's last day; the test now expects the read's word, CI's seed and counterexample are pinned, and the model property's generators aim at each edge of a winter. A test fix; nothing to deploy → the plan's *B01-3s*
- The Bodies writes (B01-3d): aliases and class (the import now stores class claims; every body imported before reads *not recorded* until its next campaign), the depth source, a feature's shape, the imagery pass override — built; the survey filing waits on the founder → the plan's *The Bodies writes*. The skater apps honoring the pass overrides (web and phone, its own PR) and showing that a search matched an alias are owed to **Phase B04** ([plan](./phases/B04-skater-contributions.md), the running list, 2026-11-15)
- History's rounds (B01-3i): a page of History in a handful of rounds, its refusal checks reserved in page order → the plan's *A page of History in a handful of rounds*
- Aliases in skater search and the text caps (B01-3h): every search finds a moderator's alias; names, URLs and catalog ids capped at their writers; the landmark undo's full rule where one landmark is in view; a stored list of a body's names is owed → the plan's *B01-3h*
- The Bodies reads made right (B01-3b) need their jobs on dev after deploy: `bodyGeo:seedAll` then `bodyGeo:computeAll` (until a body's facts are computed, its touching bodies and places read *not computed*), `auditLinks:backfill` (until it finishes, History holds only the rows linked so far), `waterBodies:retargetMergedAsks`, `bodyLibrary:requeueCapped` → the plan's *The Bodies reads made right*
- B01-3g's after-merge steps on dev (D266): `convex dev --once`; `bodyGeo:seedAll` then `bodyGeo:computeAll` (one chain; until a body is recomputed its places read *not computed*), its cost measured; verify the straddlers carry their towns; then the founder's removals with their notes and the two pins (South Pond, Hatchet Pond); the pin's console control, ownership data, and the boundary-following shore caveat → the plan's *The region rule (B01-3g)*
- ~~The Body console's three PRs (the frame and Shape; Names, Places, Access and Water; Imagery, Hazards, Standing and Links), after the list — the founder's call on sizes, 2026-11-14~~ — built: #119, #120, #121
- The Body console follow-up (B01-3e, D265): a pressed save reaches its own body and every result names it; #122's reads and #126's writes on the pages → the plan's *The Body console follow-up*
- The Body console's second follow-up (B01-3k, with B01-3l): the latest press wins on every control that writes on press; the Bodies library on the narrow rule and `lib/loadAhead`; a dry run's row says it wrote nothing. After merge on dev: `convex dev --once` (an index and an optional field on `adminAreas`); the `scripts/admin-areas` fetch again and each state's load, so boundaries gain `fullName`; then `bodyGeo:seedAll` and `bodyGeo:computeAll` (about 32 minutes). Owed: the Body console on the narrow rule, Shape's extras and Hazards' patterns-waiting rows in the four-answers table → the plan's *B01-3k* and *B01-3l*
- Late answers never buried (B01-3m, D268): every admin refusal is one toast naming its subject, held until dismissed, wherever the operator is — never also printed in place — from one dock at the app's root; one write helper reads a refusal's words; the Legacy pages' net; the county that tells same-kind namesakes apart. After merge on dev: `convex dev --once`, then `bodyGeo:seedAll` and `bodyGeo:computeAll` (about 32 minutes). Owed: a Legacy toast naming its subject; the founder's copy pass on the refusal words → the plan's *Late answers are never buried*
- The geometry facts' reads, bounded (B01-3p): `townCandidates` reads a column of cells a call in waves (2,000 calls a page → one a column), `candidates` ships summaries and the action reads only the outlines it tests, the intake counts read at most 306 bodies at once and say "50+" past that, `seedAll`'s pages are 100 bodies read together, each town name is asked once a run, a namesake still loading holds its label's tells back, one copy of the town-and-state label. After merge on dev: `convex dev --once` only (no schema change, no recompute); `bodyGeo:checkStored` on a handful of the largest bodies should read `same` for each; the three reads' times read back. Read back on dev: `checkStored` `same` on 17 bodies; `townCandidates` peak 61 ms, `reviewQueueCounts` peak 269 ms. Owed: `bodiesCoveringBox`'s cell walk, `seedAll`'s page time, an exact intake count and the namesakes from a light row (both schema) → the plan's *B01-3p*
- Every town page advances or is done (B01-3q, Greptile on #143 after merge): the page holds its first cell's reads before its other columns spend (`ReadBudget.reserveFirst`), and a budget too small for them is `CannotAdvance` on the first call; `bodiesCoveringBox` hydrates its ranked candidates in waves (the same reads and bodies, the skater map's cover included); the worst-case fixture built without the old walk's reads. After merge on dev: `convex dev --once` only; `bodyGeo:checkStored` on the largest bodies still reads `same`, and `candidates`' times read back against B01-3p's. Read back on dev (2026-11-17): `checkStored` `same` on 42 bodies, `candidates` none over 1 s (the data run above). Owed: `candidates`' cell walk before hydration (24 of 34 calls still over 500 ms) → the plan's *B01-3q*
- The neighbor search reads shape rows (B01-3v, D359): `bodyGeo.candidates` reads each ranked body's `waterBodyShapes` row (about a kilobyte) instead of the whole body, a body with no row yet read whole so the answer never depends on the backfill; one writer beside the cell rows and on a rename, a suite-wide audit, the drift repair mending rows. On a local backend (3,000 bodies): 672 → 26 KB a call, a full recompute's candidate reads 2.02 GB → 79 MB, facts identical. After merge on dev: deploy (schema widened), `bodyGeo:backfillShapes` dry, real, then again as a no-op, each after the last has logged its total; `bodyGeo.candidates` on the usage page. Owed: marking only the bodies near a changed admin boundary rather than the whole corpus — built in B01-3w → the plan's *B01-3v*
- Marks by place (B01-3w, D364): a boundary change marks only the bodies it can reach (near its old and new boxes, its namesakes' and its pinned bodies), and a body's candidate change only the searches that can read it (capped searches on rank, every search on listing and outline, holders on a rename or unlisting); one paged walker drains a queue writers only insert into; a pin index; `marksV` and a backfill for rows from before. On a local backend (2,352 bodies): one state's boundary load 2,352 bodies and 38.1 MB → 588 and 6.0 MB; a score shift that left 16 capped hubs silently wrong now marks 18 capped bodies; an unchanged import marks nothing; facts equal a fresh recompute. After merge on dev: deploy (two tables, a field), `bodyGeo:backfillGeoMarks` dry, real, again as a no-op, each after the last has logged — before any boundary load; `computeAll`; `checkStored` on Lake Winnipesaukee and a few crowded lakes reads `same`. Owed: a scan whose row budget binds before a cell's take; an unlisted body's neighbors → the plan's *B01-3w*
- The skater map reads tiles (B01-3x, D381–D385): both skater maps subscribe to shared, auth-free tiles of half-kilobyte map rows (`mapTiles.mapTile`, the cell grid at `zoom − 2`) and fetch each outline once per `(id, stamp, lod)` (coarse to z10, full from z11), kept on the device; the favorites their own small read; one writer for the map rows and outlines from the shape writer, nine map-field writers that bypassed it now routed, every body write found by the compiler (`mapRowWriters`); a report no longer re-runs any map. `listInViewport` — auth-free, whole bodies with moderator ids and notes — is deleted, and the map reads are pinned to a field allow-list. On a local backend with the real corpus: a dense tile 0.05–0.39 MB cold against 1.3–2.8 MB a pan before, no tile truncated; in a real browser, the same lakes, labels and dims as main in every view checked. Web and mobile land together. After merge on dev: deploy, `bodyGeo:backfillMapRows` dry then real then again (before any shape or cell backfill); `cachedResult` on a second session; the next campaign's slowest import batch. Owed: the founder's Android device pass gates the merge → the plan's *The skater map reads tiles*
- The neighbor search's own index (D392–D396): a zoom-free table of every listed body at its size rung, carrying its box, written from the shape writer; the search reads it a column at a time, paged and never truncated, prunes exactly, tests the nearest 32 and is capped only when more bodies than that come within 30 m; a score, standing, boost or zoom change marks no one; the mark walker halves a failing page, parks it on Health, lets later walks pass and retries it daily. Behind a gate until the backfill and the audit read clean. After merge on dev: deploy, `geoIndex:backfillGeoCells` dry with `checkBoxes`, real, again; the audit's three passes at 0; `geoCensus:run`; `geoIndex:setGeoIndexReady`; `seedAll` over the shape rows and `computeAll`. Owed: T against the census (the founder's call); the places layer on a backend; the narrow → the plan's *The neighbor search's own index*
- The Body console's owed web items (B01-3o): the console on the one narrow rule (one pane at a time — the body, then the map or the tab; focus by the shared `usePaneFocus`; the map mounted once and kept), checked at 360 px with every tab; Hazards' patterns-waiting count through `readState`; a removal's note sent from Standing and the old editor; every console text field capped at the server's cap from core's `textCaps`, held by a guard; the old editor's *Make official* promotes in place, on every stored launch (each now carries its id; a live cluster says it is one), by one rule with the Access tab; the map framed only in a real box, once per body; a failed archive read said outside its group. After merge on dev: `convex dev --once` (four convex files take their caps from core; nothing to backfill). Owed: Hazards' archive read only on open, bounded and paged (sized at about 450–550 lines, held for a call); People's reason dialog's cap → the plan's *B01-3o*
- The landmark id total (B01-3j, with B01-3e): after deploy, the landmark load re-run on dev so the 18 stitched waterways #131's count cap skipped load whole → the plan's *B01-3j*
- The People pages (B01-4, the page) read the People server's follow-up (B01-4b) only where it was already in their types: the server now supplies staff rows' last-seen, role-since and decisions this week, the oldest open flag or ticket per row, `{ actionId, undoNeedsReason }` from each write, and the capped flags beside them (`decisions.capped`, `staff.lastSeenCapped`, `staff.roleSinceCapped`) — the lever facts (`ledger.since`, `rightsSince`, the bounty season line, explicit `can` entries, a profile-opens flag, and their capped flags) are drawn since B01-4j — the page drawing them is a web pass owed (its `lanesFor` already reads core's `peopleLanesFor`, and the status note's who-and-when line already tells a capped start from an unrecorded one); the People kit candidates (`SearchLane`, `LeverRow`, and the record sheet's `RecordRow`, `LifeList`, `LabelRows`) await a kit pass → the plan's *The People pages*
- The People pages draw what the server sends (B01-4i): the list passes `endCursor`, so its pages stay stitched through joins and leaves (a page past the cap split where the server says; a search's re-read unbounded); *Open about this person* names the body a flag is on, shows an appeal's words bounded with *Show all*, and says when labels ran short; the staff strip names who undid a staffer's decisions; the record sheet's kit candidates have tests; the record sheet's lists' `endCursor` landed in B01-4j → the plan's *B01-4i*
- The People part's owed items (B01-4j): a People backfill pass writes its progress to its own table (`peopleJobProgress`), so no People read re-runs pass by pass; the record sheet's lists take `endCursor` and stitch their pages through the People list's one chain hook; the record pane's Undo from the item's own read; a write that can't be undone offers no Undo and looks nothing up; the lever facts drawn; a Post's chosen Reports keep their rows; a profile's moderator tools say *Nothing changed* and refuse in a toast; RestorePost by real names. After merge on dev: `convex dev --once` (the new table; a backfill in flight carries across, nothing to run), then verify with one backfill alone — the Overview and the People list re-run at its start and end, not every pass (the plan's steps). Left: the import progress re-running the Overview, the lake moderator card's refusals → the plan's *B01-4j*
- A hazard's shape unknown and the record's Kept (B01-3t, B01-4l): a hazard or known feature whose shape the console map can't draw is a pin at about where it was reported, "Shape unknown", at its field's own fade, by one rule the map, the rows and the glyph ask; the record sheet's *Kept* comes from the decision's stored `keptOnRecord`, and the life line's today station from the item's stored status. After merge on dev: `convex dev --once` (the three record reads return `kept`; no schema change, no backfill). Owed: a hazard with no usable coordinate (a founder call); the skater map's drop of an undrawable hazard (Phase B04's running list) → the plan's *A hazard's shape unknown, and the record's Kept*
- Clerk's ban lock reconciled daily (B01-4k, D277): on dev, `convex dev --once`, then — before the next 10:20 UTC tick — one dry run (`convex run clerkReconcile:run '{"dryRun":true}'`), its checked counts read back against the People *Banned* lane and Clerk's banned users, before the cron's first real run; a non-zero repair count on Machinery means one of the two sync gaps happened. Dry run on dev (2026-11-17): 0 banned in Clerk, 0 expected, 0 repairs; the first real run, due 2026-11-18 10:20 UTC, is still to confirm → the plan's *B01-4k*

## Phase B03 — The skater web app
🟢 **Complete** 2026-11-24 · PRs #95–#104, #180, #181 · [plan](./phases/B03-skater-web.md) · D237 D238 D239 D240 D241 D242 D243 D244 D294 D295 D296 D297 D298

The skater-facing web app rebuilt on the kit and the tokens: the seven route pages of *Gli · Web app ·
Review 3* (157 boards) — Explore with the lake sidebar and the re-skinned map, Latest, the New report sheet
opening over any page, Profile, Settings, a custom Clerk sign-in over the regional map, and the phone pass.
Every path the outside world already links to keeps working; new views are search params validated on a
skater layout route, so nothing opens over `/admin`. State follows the four-homes rule with Zustand alone;
the report draft's photos move to IndexedDB so a reload loses nothing but what a browser cannot keep.
PostHog extends the merged D235 (deduped pageviews, masked usernames, a wider taxonomy); Sentry gains
route-level boundaries. Built by one governor and parallel agents in their own worktrees, four PRs. *A
skater explores lakes, reads peers' reports, and posts their own from a browser that matches the boards.*
Reopened 2026-11-24 for two more PRs, on web and phone: an 18+ minimum, a five-step onboarding whose terms
are read to the end and recorded in place of the old acknowledgment, and seven Know Before You Go
questions asked again each season, all kept in a record that outlives a deleted account by six years;
then conduct rules written into the terms.

#### Data runs
- **2026-11-07 — the phase's two backfills on dev:** `posts:backfillSearchText` and `gpsActivities:backfillGpxProvider`, run against the deployment the app drives; neither needs a re-run
- **2026-11-08 — the geocoder on dev:** the Geoapify account exists and `GEOAPIFY_API_KEY` is set on the dev deployment (founder); the geocoder functions are live, so the typed home address resolves instead of answering `off`
- **2026-11-09 — dev deployed from main `29812ae9`:** `hazards:refileToFootprintBody` is live, and nothing merged through #104 touches `convex/`
- **2026-11-09 — the filled depth bands archive:** `dev/bathymetry-20261109.pmtiles`, the lines and `bathymetry_bands` in one archive; `VITE_BATHYMETRY_PMTILES_URL` points at it in both local checkouts and on Vercel (Preview and Production), `EXPO_PUBLIC_BATHYMETRY_PMTILES_URL` in EAS; the bucket's CORS answers localhost and the production domain

#### Deferred
- 🟢 **The map palette redesign** — PR #102. The water and shore were Phase 01's `#3a6ea5` in *both* modes,
  neither a token. The founder's three calls (2026-11-09): a listed body is drawn in the bathymetric ramp,
  not in ice — band 0 for the water, band 0's index line for the shore, so opening a lake reveals the deeper
  bands rather than repainting it; the map's land is a token (`map-earth`) halfway in lightness between the
  skater field and band 0, because Protomaps' `white` earth is `#ffffff`, the field exactly; and no alpha in
  the water, which the first call settles. Ice is left to the track, the put-ins, the walk in and the
  suggested crossing. **Open:** light has no headroom — water fill 1.11:1 on the land, a mark's halo over
  water 1.11:1 — because light's band 0 sits a hair under the field. Renders in
  `skating-b03-map-palette/.claude/map-palette-v2/` → B03 §2
- ❓ **Session replay** — off at launch (the D235 test keeps it so); waits on the L12 legal pass → the plan's §4.2 posture
- ⚪ **Garmin connection** — shown disabled, "Coming soon" (the D24 amendment); GPX import takes its place
- ⚪ **The GPX trust downgrade** — imported GPX ships *fully trusted*, a deliberate temporary D24 exception for the early testers (founder, 2026-11-07, D239); revert to seed-and-author-only once Garmin or another native import path lands → the plan's §6 Q5
- ⚪ **The slow-pan region video** behind the sign-in screens — static per-theme PNGs ship; a React video library later
- 🟢 **Filled depth bands: the upload** — uploaded 2026-11-09 (the data run above); the pipeline (`build-bands`, `scripts/bathymetry/BANDS.md`: layer `bathymetry_bands` beside the lines) and the web render (a fill under the lines, a legend at each band's real depths) shipped in #98. Founder's data calls, recorded: band edges land only on contours a lake really has (accepted — Mascoma has no 5–10 ft band); unmeasured coves on fitted lakes ship unclipped, with the `lane` provenance flag on every band for a later treatment → B03 §2
- ⚪ **A where drawn as an area** (board 5.13.1) — needs a `Where` geometry shape on both surfaces first → B03 §5
- ⚪ **A cover photo on a Post** — no model field holds one → B03 §4
- ⚪ **Towns on search hits** — naming each hit's town is a boundary read per keystroke; hits name the lake's type and state instead → B03 §1
- ⚪ **The phone Latest's quick-filter chips and a sideways-scrolling Recommended** — not built in the phone pass → B03 §1.7
- ⚪ **The weather sentence in the phone instrument strip** — not built in the phone pass → B03 §1.7
- ⚪ **The "Weather from here" ring label** on the map's weather sample rings — not built → B03 §2
- 🟢 **The phone placing mode** — a full-screen map for marking a spot, a put-in, a lot or a photo at phone width; built in the phone round → B03 §8.10
- ⚪ **A console view of the consent records** — only a CLI lookup by account or email in the onboarding build (D297) → B03 §9.14
- ⚪ **A legal hold on one record's purge**, and a minimum reading time before the terms' box unlocks → B03 §9.14 — the support conversation's hold (B06, D458) doesn't carry over as a skip: `consent.purgeDue` schedules its next page only after a full page that deleted something, so a page of held records would stall it; its fix is to take a held record out of `by_purge` (its `purgeAt` cleared while held), not to skip it
- ⚪ **An in-app Privacy Notice page** — the link opens the repository's file → B03 §9.14
- ⚪ **The phone's profile-photo step and the phone re-skin of the onboarding** — no avatar upload exists on mobile; the screens ship on the existing tokens (D298) → B03 §9.14
- ⚪ **Product analytics on the phone** — the onboarding's events are web-only, as all product analytics are (`PRIVACY.md`) → B03 §9.14
- ⚪ **Boards for the undrawn states** — the receipt with no questions due or no copy sent, the Home step's location and address states, the two not-saved toasts and the *Your home wasn't cleared* toast, the terms' still-connecting line; built from drafted copy → B03 §9.14
- ❓ **The month list's plate at 96%** — the kit's `--plate-solid` lets a form under a Select show at 4% (Settings too); whether the token should be fully opaque is a design call → B03 §9.17

- ⚪ **Parking lots' photos on the web** — the server stores them and the web asks only for launches' → B03 §8.10
- ⚪ **A photo's taken-at time in the viewer** — the photo reads don't send it, and showing it is a privacy call → B03 §8.10
- 🟢 **A pin off the lake is refused** — a hazard is on the water and a put-in is on the shore; parking can be anywhere (D508) → B03 §8.10
- 🟢 **Imported launches stand where people get on** — on the shore, or on the pier or beach that reaches it; private ones and floats come off (D509) → A06d §2.2
- ⚪ **One draft open in two tabs** — the last tab to write keeps its words and the other's are lost → B03 §8.10
- ⚪ **Filters for Explore on a phone** — the list of lakes in view came off phones for them (founder, 2026-12-25); the design is theirs → B03 §8.10

#### Owed
- The founder's device and browser pass of the new app (desktop browsers and the Pixel)
- The phone round on a real iPhone and the Pixel: the keyboard, autofill, swipe-back, the photo viewer's gestures, and signing in with Google and Apple (B03 §8.10)
- The pool-reassign path can still place a pool photo by location regardless of its day when a lake outline loads late (noted in the PhotoSorter fix commit)
- ~~The avatar-remove default image: store nothing when Clerk's `has_image` is false, in the webhook and the token claim both~~ — done in the console fixes after #181: `storableAvatarUrl` refuses Clerk's generated silhouette (`isGeneratedAvatar`, read from the URL itself, so the webhook and the token claim both pass through it); a stored one clears on the person's next open. After merge on dev: `convex dev --once`
- A check that the Clerk `convex` JWT template carries `picture` and `updated_at`
- Mobile's hazards empty state still has the pre-D237 wording (web's was fixed in close-out)
- The onboarding addition (B03 §9, D294–D298), after merge: `convex dev --once` on dev **before the device pass or any use of the app against dev** — both apps' root gates now query `consent.watchAnchor` (two tables, five optional profile fields, two crons; widen-only); `CLERK_SECRET_KEY` and the Resend keys confirmed on dev (names only); one real acceptance on dev checked end to end — the record's IP against the session in Clerk, whether the web's server-side handshake ever becomes the session's latest activity, the emailed copy received → B03 §9.16
- The Android pass on a fresh EAS `preview` build (a pre-merge build cannot onboard: `upsertFromClerk` is gone): a new account through all five steps, an existing account through terms and questions, a canceled deletion set up again with Public profile off; the founder's browser pass, desk and 390 → B03 §9.16
- The founder's copy pass over the onboarding's drafted lines, all in core's `onboardingCopy`: the receipt when no copy went and its *Continue*, the taken handle, the full-screen reader's *Back to the terms*, the Home step's location and address lines, the two not-saved toasts and the *Your home wasn't cleared* toast, the terms' still-connecting line, the refusal toasts, the date of birth's `invalid` line, the delete screens' six-year sentence; the phone's *Pick a month* / *Cancel*; the copy email's intro → B03 §9.9
- Counsel (L1, L3): the clickwrap as built (read to the end, the version, the stamps, the emailed copy); a privacy notice agreed to in the terms' line, and whether a notice change should ever re-ask; the Know Before You Go record; the six years and tolling; IP as evidence; keeping the record through a deletion request (D297)

## Phase B04 — Your contributions: find them, correct them, take them back
⚪ **Scoped** 2026-11-13 · [plan](./phases/B04-skater-contributions.md)

D248 gave the server rules for what a skater can take back — a hazard no other skater has vouched for,
a request or flag no moderator has decided, an access alert no moderator has pinned — but no client
reaches them (only a hazard's, on the web, since D516), and the only way to find a hazard you posted is to remember its lake. This phase gives a
skater's own profile a list of what they shared that can still be acted on, puts the same actions where
each item is shown, and adds what the server lacks: moving a hazard and changing its type under the
withdrawal's gate (earlier doubts about the old spot stop counting; a hazard never becomes a crossing),
the owner-only reads, and flag ids for the person who filed them. Server, then web, then the phone app.
*A skater finds a hazard they posted, moves it to where it really is, and withdraws a request they no
longer need.*

#### Owed
- `b01-1b-retention` (D248's server) merged to main before B04-1 cuts its branch; that branch's Owed row *Retraction screens* is this phase
- The founder's answers to the plan's §9 questions, and the boards in its §5 before B04-3
- The founder's sequencing (2026-11-13): B01 is the focus; the boards and B04's design and build passes wait, designed and built in tandem later. Until then the plan is the running list of skater-side changes the console build finds (its *The running list*)

## Phase B05 — The summer aerial: our own NAIP archive of the region
🟡 **In progress** 2026-11-25 · PRs #188, #210, #211, #217, #220 · [plan](./phases/B05-summer-aerial.md) · D314 D315 D316 D317 D318 D319 D354 D365 D366 D367 D368 D369 D370

The console's summer aerial asks a USGS service to render every view on demand, so a first look
takes up to 45 seconds and its flight date often never arrives. The founder chose to own the imagery:
one raster archive of all seven states, NY to RI, cut from NAIP's own files on Fly and stored in R2
to z18, seamless across state lines. Each quarter-quad gets the frame his rule picks — leaf-on,
newest, a 0.3 m frame over a newer 0.6 m one within two years, clouds and autumn-colored September
flights struck by his rule, frame by frame — and a date
index means the map always says when the imagery under the view was flown. It is for console staff
only. One entry point builds it whole, by stage or for the cells that changed; a July check stores
any newer summer flights for Machinery to show, never spending on its own. B05-1 (the pipeline) and
B05-3 (Machinery watching a build) are merged, and so is B05-2 (the console's swap, #211,
2026-11-30). The region is built and verified (2026-11-30), and the console's swap is proven on it. *Then an operator opens
the aerial on any lake and it is there in a second, with the months it was flown.*

#### Data runs
- **2026-11-25 — the first catalog walk (`naip-20261125`, a dry run, no rows):** 69,207 items over the seven states → 9,168 quarter-quads, every one with a pick; 28,568 frames; 1,764 work tiles; 140 partial picks; 60 cloud candidates, two struck by the founder's review
- **2026-11-26 — the pilot (`naip-pilot-20261126`, `champlain-nhma-me-ny`, on Fly and R2, its rows on a throwaway local backend):** 65 cells, 28 work tiles, 209 cells cut; 149,698 tiles in a 4.08 GB archive, verified and looked at; 256 s a work tile on `performance-4x` (a `shared-cpu-4x` throttles), 9 minutes wall; the assembler at 47.5 MB/s; the date index 808 B gzipped; a first view in about a second. Re-extrapolated for the region: ~260 GB, ~$3.90 a month, a full run ~7–9 h and ~$37 ($28–48)
- **2026-11-27 — the first foliage review (`naip-20261127`, the 2026-11-26 walk, a dry run, no rows):** 18,939 frames from 1 September scored, 8,947 turned at 0.6; proposed 524 entries (16 flight days, 508 frames); applied, 1,074 of 9,168 cells change (ME 456, NY 423, VT 186, NH 9), 264 from 0.3 m to 0.6 m, 3.2 years older on average; all cells covered; 80 + 6 cells named off-season
- **2026-11-28 — the foliage rule (`naip-20261127`, the same walk, a dry run, no rows):** the wider green measure, reproducing the analyst's scores exactly; 18,939 frames scored, 6,109 turned at 0.6 (8,947 under the first measure); the founder's rule strikes 436 frames and keeps 163 turned picks (113 for a replacement two or more years older, 45 coarser and older, 5 coarser); applied, 211 of 9,168 cells change (ME 100, NY 75, VT 36), 52 from 0.3 m to 0.6 m, 3.3 years older on average; all cells covered; 43 cells named off-season by the run, 86 in the review file
- **2026-11-30 — the full region (`naip-20261130`, on Fly and R2, its rows on dev):** 7 h 24 min end to end — select 3 s, tiles 5 h 27 min (one round, a peak of 25 Machines, one spawn reported failed that started anyway), assemble 1 h 37 min at 44.2 MB/s with a 1,429 MB peak, verify 19 min, passed; `dev/naip/naip-summer-20261130.pmtiles`, 223,798,036,199 bytes, 8,780,822 tiles, 9,168 cells dated from 140 flights (2015-08-17 to 2025-09-20), 43 off-season; ~449 GB stored with the build prefix, ~$6.70 a month; the first-hours checks H1–H8 all quiet. A first launch stopped by a Ctrl-C left its select row open and the script ran on to tiles: fixed by D369
- **2026-11-30 — the region (`naip-20261130`, `naip-summer-20261130` on R2):** verified — 223.8 GB, tile zooms 7–17, 8,780,822 tiles, 9,168 cells dated over 140 flights (17 Aug 2015 – 20 Sep 2025), the date index 25 KB gzipped; 149 partial cells, 43 off-season (6 with no leaf-on flight, 37 all turned); read by the console on `localhost:3000` across the five corpus states and the Connecticut and Rhode Island lines, a first tile in 0.5–1.1 s (#211's proofs, the plan's "What the build found (B05-2)")

#### Deferred
- ⚪ **Color matching across flights** — the low-zoom quilt is accepted in v1 → the plan's §1.3
- ⚪ **A console *Rebuild* that launches the build** — Convex can start Fly Machines, but the build's orchestration stays on the laptop until B01's hosted-runner decision → the plan's §3.2
- ⚪ **The July check and its offer on Machinery** — split from B05-2 at its scoping (2026-11-29) into its own PR, B05-4: the record (`aerialOffers`), the Convex job and the notice on B05-3's *Summer aerial* entry, built before July 2027 → the plan's §10.21; the deferred register's *Machinery: the summer aerial's offer*
- 🟢 **The October-cell fallbacks in Maine and New York** — revisited 2026-11-27 once the pilot showed September in color too: D319, turned flights struck by his review of flight days, the six October cells keep 2 October 2023 → the plan's §2.1.4, §5.5

#### Ruled out
- **A summer aerial for skaters, region-wide or clipped to one lake** — D316: console staff only, not for now, revisited only on the founder's word
- **z19** — finer than every source; the head maps overzoom instead
- **Canada** — NAIP stops 0–7 km past the border
- **A prod copy** — prod points at dev's dated object at the cutover

#### Owed
- B05-1 merged as PR #188. **The founder's foliage review is done, by rule** (2026-11-28, D354): the rule's 436 strikes are committed as `NAIP_FOLIAGE_STRIKES`, with the review file `scripts/aerial/review/naip-20261127-foliage.json` (the kept turned picks and the known off-season cells). What remains, in order:
  1. **Merge the foliage rule's follow-up** — merged as #195 (this list, the measure, `spawn.sh`'s assembler on `performance-2x`, G-10); read its applied run's cloud sheet (new picks are not cloud-reviewed)
  2. **Rebuild the worker image from main** and pin it by its digest (`scripts/aerial/README.md`'s gated step 1: the pilot's image predates the worker's and the assembler's review fixes)
  3. **The run-kind widen's deploy to dev** (`convex dev --once` from main), when no corpus campaign is running, so the run's rows can be written
  4. **B05-3, Machinery watching the build** (scoped 2026-11-29, the plan's §11; built and integrated 2026-11-29 on `b05-machinery-aerial`, merged as #210): the build drawn whole on its own Machinery entry, *Summer aerial* (the founder, 2026-11-29: *"B for now, maybe C eventually"*), from its stage rows by campaign id, a quiet gap per stage so a dead one reads late then stalled, the Fly Machines as the laptop counts them (with the count's own time), the first hours' checks (H1–H8) and the commands to carry on; the assemble's *about … to go* kept by the founder's ruling (2026-11-29, *"A"*); proved end to end from the stages' own writes to the page's model; D365–D366 minted. After merge, in order (the plan's §11.12): the founder-announced `pnpm convex-dev --once` from main with no campaign running (carrying `importRuns.listedIn`'s `'aerial'`, and step 3's widen); then step 2's image rebuild from main before any build (the assembler changed again); the run waits for both
  5. ✅ **Done 2026-11-30** (Data runs, above; D369 is its follow-up) — **The full region run, the founder's explicit go/no-go** on the pilot's numbers (~7–9 h on 25 `performance-4x` Machines and the assembler on a `performance-2x`, ~$37 all told, ~260 GB at ~$3.90 a month, the plan's §6.1), built on the walk the foliage list was made from: `naip-20261127`'s `inventory/` copied into the new campaign before it starts — the select stage refuses any other walk, since a frame it adds was never weighed (`scripts/aerial/README.md`'s full-region step has the commands)
  6. **B05-2, the app's swap** — merged as #211 (2026-11-30); the Mascoma/Groton check and the seven-state sweep on the full archive (the plan's §10.18) done the same day, landing with the follow-up that fixes #213's Bathy test on main. Owed: `VITE_NAIP_PMTILES_URL` on Vercel Production (and Preview) and in both local web checkouts (until then the row is absent), the production deployment checked at once (§10.19 step 5), and `NAIP_MANIFEST_URL` on Convex dev
- G-6 answered at build start: `skating-imagery`, whose public host already serves the winter archive and which the app's staged R2 token writes — no new credential
- **An attempt left open, and refused everywhere** (#217; the founder's two rulings of 2026-11-30, D370; the plan's §11.3 and *What the follow-up found*): a stage row left open that a later success of its stage outlived is *abandoned* and no longer holds the build — the killed select of the full run's first launch no longer reads the verified build as stalled — and a refused build reads *refused* in the sidebar and Health as on its page. Owed after merge: the founder-announced `pnpm convex-dev --once` from main, no campaign running (functions only, no schema change)
- **The loose ends: checks failed everywhere, and the campaign row's close** (#220; D370 and D369's amendment extended; the plan's *What the loose ends found*): a build whose verify's checks failed reads *checks failed* in the sidebar, Health and its *Stages* row, as its page's badge does (the server's tail had been reading rows without their notes); `run-corpus.sh`'s campaign row is opened and closed outside the terminal's process group, bounded, so a second Ctrl-C or a signal during the open can't leave it open. Owed after merge: the founder-announced `pnpm convex-dev --once` from main, no campaign running (functions only, no schema change)
- **B05-2 scoped** (2026-11-29, the plan's §10.8–§10.21): the console's maps read the archive as one PMTiles source with the date index's credit over the view, the rack's winter row renamed *Winter satellite*, a blank URL hiding the row, and the whole USGS path deleted (~1,700–2,500 lines added, ~4,000 deleted, web only); built and proven on the pilot now, opened at once (the governor, at the integration) and merged once the full archive verifies, with `VITE_NAIP_PMTILES_URL` set on Vercel Production before the merge; the old lake editor loses its aerial (the founder's rule on retiring pages); the July check moves to B05-4; one founder question (F-13, how a date range sits under the switch). **Built and integrated** (2026-11-29, X, N and D, independently reviewed; merged with #210): the date line always one line under the switch (the founder's amended F-13), the rack 10.5rem only while it holds *Winter satellite* or *Summer aerial* (the governor), the USGS path deleted with a guard; D367–D368 minted (proposed as D366–D367)

## Phase B06 — One support lane: email in, replies threaded, and a Feedback button
🟢 **Complete** 2026-12-16 · PRs #247, #249–#252, #255, #257–#259, #263, #264, #269, #270, #273 · [plan](./phases/B06-support-email-and-feedback.md) · D428 D429 D430 D431 D432 D433 D434 D435 D436 D437 D438 D439 D440 D441 D449 D450 D453 D454 D455 D458

Every way of reaching the people who run Gli lands in the Inbox's Support lane, so no question sits
in a personal mailbox. Email to the support address arrives through Resend Inbound as a signed
webhook, is fetched as plain text, and becomes a ticket even when the sender has no account; a
sender's address is treated as a hint and never as an identity. Staff replies carry a per-ticket
reply address, so the person's answer joins the same ticket instead of opening another. A Feedback
button in the skater web app files into the same lane through the existing ticket path. An
auto-reply or a bounce never opens a ticket, Gli never answers an email by itself, and every conversation is
cleared out at the July season switchover unless an admin keeps it for a legal reason, which no erase
takes while the hold stands. *A skater, or anyone, writes in by email or from the app, and any staff
member answers from one place.*

#### Deferred
- ⚪ **A staff reply's own id from the provider's `email.sent` event** — recorded, it would let a tokenless answer to a staff reply join by its chain; the per-ticket reply address already threads every answer to a staff reply, so it waits until real mail shows answers arriving without their token
- ⚪ **An escalation for a delete that keeps failing** — in the three photo and image sweeps a night of only failed deletes records no run, and its count rides the chain to a later one; nothing yet says a file has failed for days (the plan's §12.4)
- ⚪ **The image cleaner's owed edges** — EXIF resolution given on one axis only, PNG XMP carried in `tEXt`/`zTXt`, a color space named in EXIF, a deflate stream's second-level table, and the thin margin under the 2 s budget on Convex's own hardware; none lets a hidden detail through, each waits for a file that shows it (the plan's §12.4)
- ⚪ **A failed staff broadcast loses that day's image alert** — the throttle is spent in the transaction that schedules the send, so a send that fails stays quiet until the next day; true of all four image alerts, and worth a retry only if a lost alert is ever seen
- ⚪ **The console images' smaller limits** — the together-budget is per message rather than per page; turning an image draws it about three times but counts it once; the stored size is trusted (the decoded size is never compared); a device that sends key repeats without `repeat` can step twice; four `TicketImages` stories fail in Firefox and WebKit, where CI runs Chromium only
- ⚪ **Two flaky stories** — `kit/lanes.stories.tsx` (*Done*, *Pass Done At Bottom*) and `skater/lake/WeatherAccess.stories.tsx` (*Weather*) fail now and then on a cold run and pass on a rerun; not B06's code, recorded so a red run isn't read as this phase's
- ⚪ **The erase confirm's count is a snapshot; its conditions are re-checked** — the press checks again whether what it takes is open or a kept appeal and refuses a change it wasn't told yes to, but a conversation the address opened between the confirm and the press joins an address press's set, so the done toast can name more than the confirm did; worth a recount only if an admin is ever surprised by it (D453)
- ⚪ **A reply claimed before an Erase can't be recalled** — a reply already handed to the provider when the press lands goes out; only one still settling is stopped (D453)
- ⚪ **Health doesn't flag a stopped erase the daily run finished** — the clear counts it as finished and logs it, and Health stays ok; a stray that finishes means a chain died, which nothing yet surfaces as its own signal (D453)
- ⚪ **A dead address chain's address isn't recorded** — the daily finish takes only the conversations the press marked; the address's unmarked tail stays as ordinary conversations and its ticketless ledger rows wait for the 30-day purge, until an admin presses again (D453)
- ⚪ **A bounced reply's row can't say which reply bounced** — the bounce finds its ticket by the shared reply token and our replies don't keep their sent `Message-ID`, so a late bounce of an earlier reply is said against the newer one; recording the id would settle it (D454, and the `email.sent` row above)
- ⚪ **A bounce from before the stamp has no row line** — tickets bounced before `lastBounceAt` existed say "Replied"; no backfill, since a bounce that old is in its thread (D454)
- 🟢 **A faster test harness for the Convex shard** — done with D619 (2026-12-31): the harness's index reads pass over a row that can't match, and the suite runs in five shards
- ⚪ **A legal hold on an emailed conversation the account never went by** — the account erase stamps only the held conversations its doors reach; one from an address no consent record or mirrored address named stays `held` after the deletion, and its lift puts it back under the usual rules rather than erasing it at once (D458)
- ⚪ **A sign-in Convex refuses on the phone, seen on a device** — the screen and the gate are built and tested, but no Android build has shown it yet (the founder, 2026-12-16: not Android yet)
- ⚪ **The Retention ruler's support row on a phone** — "Resolved support tickets" overflows the Phone story's row (328 px of 297); "Tickets resolved before 1 June" fits, and the wording is on the founder's list

#### Owed
- The inbound webhook endpoint and its secret per deployment, and `SUPPORT_INBOUND_EMAIL` (the plan's §9.3)
- One real support reply sent end to end (backlog row In1)
- The founder's read of the privacy notice's support paragraphs, landed and re-pinned in B06-7b (the plan's §10.4, "As landed"), before production receives mail
- A legal read of the legal hold's six-year keep of its record and of the privacy notice's sentences about it, before production receives mail (D458)
- The founder's pass on the sign-in failure screen's draft words (`SIGN_IN_FAILED_COPY` in core)

## Phase B07 — The web launch: production, kept apart from dev, without paying twice
🟢 **Complete** 2026-12-21 · PRs #279–#291, #299–#302, #306–#308, #310, #314 · [plan](./phases/B07-web-launch.md) · D464 D465 D466 D467 D468 D469 D470 D471 D472 D473 D474 D475 D476 D477 D481 D482 D483 D487 D489

The web app opens to the public at `skate.report` on its own production backend, with the phone app
deferred to early 2027. Production was seeded once from a filtered dev snapshot, proven first on
two throwaway cloud deployments, and every table carries a ruling: carried, seeded once, rebuilt,
or left. Only the founder's profile carried. Production alone fetches, cuts imagery and curates
the corpus, and dev is refreshed from it by a staff button, whose page says how to renew its token.
Each deployment states its tier, dev shows an amber banner, and production deploys only from an
approved workflow, backend before website. Per-person limits and a ceiling per shared provider
cover open sign-up; consent comes after sign-in, with PostHog off until yes. More ways in arrived
(Google, Apple, passkeys, a phone number), a name in two parts, and Strava by invitation. *Anyone
can sign up at the public address, and the founder keeps building on dev without risking what they
see.*

#### Data runs
- **2026-12-15 — the seed rehearsal, on two throwaway cloud deployments:** dev's export took two minutes; the filtered seed added 595,684 documents, the full import 1,703,784 in 443 s; a refresh of 63 tables matched its source in ids, content and table numbers (the plan's §2.2)
- **2026-12-17 — the filter in the repo (B07-1b), on throwaway local backends from fixtures:** the seed imported and `verify` found all 153 tables equal; the refresh's 63 tables equal on a second backend; at 113 MB the seed took 3 s (212 MB) and the refresh 14 s (758 MB) (the plan's §2.2)
- **2026-12-17 — the limiter (B07-2), on a throwaway local backend:** at the report limit, a post that can't file a hazard was refused before any write in 41–91 ms reading 2 documents, and a full ten-Report post in 265 ms with all 154 tables unchanged; of two ten-Report posts sent at once with room for one, one landed (the plan's §6.1)
- **2026-12-20 and 2026-12-21 — the cutover:** production seeded from dev's snapshot, verified, and first deployed, the index build on the weather archive (about 135,000 rows) waited out; the Inbox backfill on production ran every phase, `failed: 0`; dev's first refresh from production finished; production deployed main at `32ff1b39d` on 2026-12-21 (the plan's §3.8)

#### Deferred
- ⚪ **The phone app's launch** — early 2027; Phase B02 keeps that scope (its plan is unpushed)
- 🟢 **The founder's home page design** — B07-3 shipped a placeholder; every signed-out page has its own look now, built 2026-12-30 (D537). Not yet tried on a real phone
- ⚪ **More for the signed-out pages** — other lakes, one per visitor and only those with depth contours; the last report's age and the hazard count under the lake's name; a slow flyover (the founder, 2026-12-29: after launch)
- ⚪ **The lawyer's review** of the notice and terms — no longer gates the web launch (D468); Ma174 rides with it. The privacy notice's *We never read activities or data from Strava*, left as it is on 2026-12-21, joins the lines that want the lawyer's read (the register's *A lawyer*). So does a record the notice doesn't mention, left out of it on 2026-12-22: the time a person last used *Sign out everywhere else*, kept so their other devices can check at once (D500; in the export, erased with the account)
- ⚪ **The Inbox seed's clear leaves rows behind** — `inboxSeed:clear` left `bodyWeatherCells` rows for the sample lakes it deleted, and a put-in naming a deleted sample bay in `subAreaId`; deleted and unset by hand on dev before the snapshot (the runbook's step 2.3). The clear should remove both itself, before the next refresh re-files the seed
- ⚪ **Map labels on pull request previews and Storybook** — the tile bucket's CORS allows only the real sites and `http://localhost:3000`, so a preview's address and Storybook's draw the map without lettering (the runbook's step 5.4)
- ⚪ **The phone's map lettering and both apps' map icons** still come from Protomaps' GitHub Pages (`apps/mobile/src/lib/waterMap.ts`, `SPRITE_BASE`), a site we don't control; the web's lettering moved to our own storage (D483)

#### Owed
- ~~`support@skate.report` receiving mail on production, checked (the runbook's step 5.3) before sign-up opens after step 5.5~~ — done: an inbound message made a ticket there, 2026-12-21
- Google's verification of production's Photos client: `skate.report` in Search Console, the branding page, and a screen recording made by the founder himself (`docs/google-oauth-verification.md`); the pick itself was proven on production 2026-12-21
- ~~The repository settings in the plan's §9, applied by the founder from `docs/deploy-settings.md`~~ — done 2026-12-19, and read back 2026-12-22 (the plan's §9)
- ~~Production's next imagery cut, which proves the cutter's own new R2 key (the runbook's step 5.8; every key that sat in dev's Convex is revoked or deleted)~~ — done: the cutter wrote its nothing-to-cut records to production's bucket on 2026-12-21 and 2026-12-22 (UTC), after the old token's deletion (the plan's §3.8)
- A production PostHog project at the cutover, wherever Vercel Production's `VITE_POSTHOG_KEY` is set, with its two Convex names (`POSTHOG_PERSONS_KEY`, `POSTHOG_PROJECT_ID`) on production, and the founder checking by eye that its client IP storage is off (the plan's §3.1)
- One real account erasure seen to land in PostHog: every test stubs the request (the plan's §7.2)
- B07-6 (PR #289): the loaders' targets proven and pinned (the plan's §3.7, D473); first runs on dev of `call` and one loader, which no test makes against the real CLI (`confirm-target` has run on dev), and `confirm-target` with no deployment chosen run again with the second part's fix
- B07-6's second part (PR #290): the console's commands on their own deployment's console, the aerial's `--prod` and its imagery held to its deployment (the plan's §3.7, D474); a dev aerial build after the handover with dev's own `R2_BUCKET` and `FLY_APP`, and the consoles seen on dev and, after the cutover, on production
- B07-7 (PR #291): the ways in on the web, Google, Apple, passkeys and a phone number added in Settings (the plan's §8.1, D475); production's Clerk set to the runbook's step 1.1 list and its provider check passed for Google and Apple, dev's Clerk matched to it, and each trip, a passkey and a texted code walked on dev, which no test can do against the clerk-js Clerk's CDN serves
- B07-8 (PR #301): a person's name as a given and a family name on both apps' Account step, `displayName` the two joined by the server, and changed only by staff on the person's request (the plan's §8.2, D476); `profileNameBackfill:backfill` run on dev after the merge and at the cutover's step 4.5 and `countUnfinished` read at `unfinished: 0`, the two fields seen on a phone, then the remaining first-name helpers
- B07-9 (PR #301): Google and Apple connected and disconnected from Settings (the plan's §8.3, D477); each connect, disconnect and refusal walked on dev with both providers, Apple hiding the email among them, and what Clerk does with a connected provider's address read on the dashboard
- The founder's own checks, each a row in the register's *A founder task*: the Apple relay by a friend's real sign-up, the sign-up challenge from a VPN or Tor, the refresh's staff-id masking, and Strava's capacity form at ten athletes

## Phase B08 — Every email in one voice: the HUD library, our own sign-in codes, and reports shared to the groups
🟢 **Complete** 2026-12-17 · PRs #253, #254, #256, #261, #272, #274, #305, #311, #315, #321 · [plan](./phases/B08-email-redesign.md) · D442 D443 D444 D445 D446 D447 D448 D451 D452 D459 D460 D461 D462 D479 D484 D486 D490 D500

Every email Gli sends moves onto one library in the HUD style the founder designed in Paper, with a
dark mode and a REF that is a real row in a send log, so a support conversation can find the exact
email someone got. Sign-in, sign-up and account emails leave Clerk's sender for ours. A new bounty
also reaches skaters whose home is within their digest drive time. A skater can share a post to
the Google Group of each of its lakes' states: it waits ten minutes so it can be pulled back, goes
out under their name with replies to the address they use in the group, and staff can turn sharing
off for one person. Gli joins the four groups as one address and keeps their mail in a private
archive that nothing reads yet, counted by day on Machinery › Notifications. *Every email looks
like Gli, and a skater's report can reach the group they already read.*

#### Deferred
- ⚪ **Sharing to groups on the phone** — the web has it; the phone doesn't yet → [`phase-B04`](./phases/B04-skater-contributions.md)
- 🟢 **Six more of Clerk's emails ours** — B08-4 (PR #305, 2026-12-21, D479, D484): passkey added and removed, the two Strict enumeration notices, the invitation and a sign-in from a new device, from our sender with a REF each, Clerk's links exactly as given; the sign-in code before its *valid for* line, and its note no longer says the code is the only way in → [B08 §18](./phases/B08-email-redesign.md)
- 🟢 **Sign out everywhere else** — PR #311 (2026-12-21, D486): Settings › Account on the web says how many other places are signed in and signs every one out, keeping this one; the new-device email names it → [B08 §19](./phases/B08-email-redesign.md)
- ⚪ **Each device listed, and the phone's own control** — a per-device list (browser, rough place, last active, sign out one) and the phone app's *Sign out everywhere else* → [`phase-B04`](./phases/B04-skater-contributions.md)'s running list
- 🟢 **Confirm it's you, ours** — PR #315 (2026-12-21, D490): every Settings change Clerk guards asks in our dialog, passkey first where there is one, then an emailed or texted code; Clerk's card can't open on the web, and a guard holds it. With it, the code step's buttons stack, a row's Remove and Disconnect match their neighbors, and the sign-up notice routes under Clerk's real slug → [B08 §20](./phases/B08-email-redesign.md)
- 🟢 **Signed out from elsewhere, told at once** — PR #321 (2026-12-22, D500): a website tab signed out by *Sign out everywhere else* asks Clerk right away and lands on sign-in with one toast saying why; *Confirm it's you* puts its submit right under the code, as the sign-in card does; a sign-in by an emailed code sends no new-device email → [B08 §20, §21](./phases/B08-email-redesign.md)
- ⚪ **Confirm it's you on the phone** — the phone app makes no guarded call yet; the day it does, it needs its own screen → [`phase-B04`](./phases/B04-skater-contributions.md)'s running list
- ⚪ **An invitation's link lands on Clerk's Account Portal** — our sign-up page takes no invitation ticket (`signUp.ticket()`); a landing of our own is unscoped → [B08 §18](./phases/B08-email-redesign.md)

#### Owed
- Gli's member address (`gli@post.skate.report`) approved by ADKNordicSkating; the NH, VT and ME groups approved it 2026-12-16
- Clerk's per-template switches on dev, after a second account proves the path (the next dev sign-in gets both emails)
- Sentry's missing report of the dev crash: a content blocker, or no DSN on Vercel
- The four groups' owners asked how their lists treat a post's Reply-To, before a real group gets a share (phase §10)
- ~~B08-4's five templates, per Clerk instance: each triggered once with Clerk's delivery on and seen arriving as ours (every slug is confirmed; the phase's §18 says which have been seen to arrive), then "Delivered by Clerk" off for that one; and *Sign in from new device* turned on with Clerk's delivery off once it is deployed there, then proven by a sign-in on a new browser (phase §18, §19)~~ — all six seen to arrive by 2026-12-23, each on one instance (the table in the phase's §18)
- What that leaves: an invitation sent from production seen to arrive as ours (only dev's has been), and Clerk's delivery of *Sign in from new device* confirmed off on production (dev's reads off, 2026-12-23)
- *Sign out everywhere else* walked on dev with two browsers and the phone app signed in: the count, the confirm, the toast, and the other browser and the phone signed out within about a minute; it is unproven against real Clerk until then (D486)
- A browser signed out from elsewhere, walked with two devices (D500; on production since 2026-12-23, still not walked): the open one leaves within seconds with its toast, a locked one when it is next opened, and an ordinary *Sign out* with a second tab open says nothing
- *Confirm it's you* walked on dev on a session past its window (D490): a passkey added, renamed and removed (with that same passkey), *Sign out everywhere else*, a phone number added and removed; each in our dialog, never Clerk's card. ~~Then the sign-up notice under its real slug seen to arrive twice, ours and Clerk's, before Clerk's delivery of it goes off~~ — that part done on production, 2026-12-23

## Phase B09 — The Garmin connection: a skate from the watch becomes an invitation to report
🟡 **In progress** 2026-12-21 · PRs #317 #318 #319 #320 #323 #324 #325 #328 · [plan](./phases/B09-garmin-connection.md) · D491 D492 D493 D494 D495 D496 D497 D498 D499 D501

A skater the founder has invited connects Garmin Connect from Settings on the web. Each activity
Garmin sends is kept only when it was on or adjacent to a listed lake inside the season window, whatever
the watch called it; everything else is dropped on arrival. A skate with enough of its track on the
ice is held with a time on each point; one that only passed a lake keeps no points at all. Either
becomes an invitation by email, in the bell and as a push, with one reminder that evening; the
report sheet opens with the lake, the day and any track filled in, and the skater's photos placed
along it. Nothing is published unless they post, and posting from a watch skate has a switch of its
own. A skate can be posted from for 7 days; dismissing only quiets it; anything unposted goes after
14 days, or at once on a disconnect. A shown Garmin skate carries the device credit beside its
author's name, drawn inside any map image that leaves the app. Everything of Garmin's sits in
one directory behind an interface any watch maker can use.

#### Owed
- B09-5 (the Garmin adapter, #324) released to production and switched on, then the first real sign-in, skate and disconnect; dev can't sign in to Garmin → [plan §25](./phases/B09-garmin-connection.md), `docs/deployment-and-release.md` *Switching Garmin on*
- The founder's word that Garmin is content, before anyone but his testers is invited or posting opens for anyone (no date set: it may come early)
- B09-2 (the invitation, the device credit and the marks, D496–D499; #318) merged and switched off: one invitation, its evening reminder and its push seen to arrive for a real held skate, on production once Garmin is on → [plan §21](./phases/B09-garmin-connection.md)
- B09-3 (the web's screens: Settings' Garmin Connect, the callback, Which lake?'s watch card, the sheet from a held skate, the report map's key, the console's invitation row; #319) merged and switched off: walked by eye against a real maker sign-in, on production once Garmin is on → [plan §22](./phases/B09-garmin-connection.md)
- B09-4 (the phone's half: the device credit, the held skates, the push's buttons, the skate door, the Settings row, the Tracks credit; #320) merged and switched off, not yet seen on a device: a pass on a preview build → [plan §23](./phases/B09-garmin-connection.md)
- B09-7 (*Quick start* for everyone, and connecting a watch from the report sheet, #325): *Connect* pressed in the sheet and followed through a real maker sign-in, then the draft found again from *New report* → [plan §26](./phases/B09-garmin-connection.md)

## Phase B10 — Lake cams: see the lake before you drive to it
🟡 **In progress** 2027-01-01 · [plan](./phases/B10-lake-cams.md) · D731 D732 D733 D734 D735 D736 D737 D738 D739 D740 D741 D752

Public cameras that look at a lake, shown on the lake's page in our own viewer and marked on the map with
the way each one points. Live video plays in YouTube's own player. Still pictures come from USGS, Vermont's
road cameras and the owners' own sites, and we keep only the newest. Anything with no explicit "no" from
its owner is shown, and comes down when its owner asks; one we may not show opens its owner's site. Every
picture carries its age, turns amber at six hours and red at a day, and comes off at three days. The app
never reads a picture for ice. Staff add cameras by hand, and one is marked on the map only once its place
is checked. A checker watches each one, and a camera that goes dark stays listed, marked off. Skaters can
suggest one. At launch 34 show in full, 9 are links and 13 are marked off. The phase closes when the
website has it. Built so far: the foundation, the checker, what skaters see and ask, and the console's
screens: a lake's cameras, *Place cameras*, the Inbox and Machinery's *Lake cams*. A skater can suggest
a camera, and staff add it from the Inbox. Nothing shows until cameras are loaded.

#### Deferred
- ⚪ **Lake cams on the phone** — waits on the mobile build, which comes much later (founder, 2027-01-01); the boards and notes are kept → [plan §9](./phases/B10-lake-cams.md)
- ⚪ **Browsing by camera** — waits on the Explore that filters the map → [plan §8.2](./phases/B10-lake-cams.md)
- ⚪ **Windy's webcams** — waits on a free key, to count how many listed lakes it covers → [plan §14.2](./phases/B10-lake-cams.md)
- ⚪ **New York and Massachusetts road cameras** — separate state systems; waits on reading their terms → [plan §14.2](./phases/B10-lake-cams.md)

#### Owed
- The founder: checking our first guess at each camera's pin and direction, once the console can → [plan §4](./phases/B10-lake-cams.md)
- Production's YouTube key seen by name before the checker reaches it; the founder says both are set, and dev's was seen → [plan §10.1](./phases/B10-lake-cams.md)
- The founder: the letters to Point Bay Marina and Hero's Welcome → [plan §14.3](./phases/B10-lake-cams.md)
- The lawyer's answer to L21's question, asked in one batch with the others; not a gate → [`08`](./08-legal-feasibility-checklist.md)
- YouTube's lines in the terms and the privacy notice, approved as written by the founder (2027-01-01), merged with the first YouTube camera; everyone accepts the terms once more → [plan §14.1](./phases/B10-lake-cams.md)

## Deferred register

Everything deliberately not done, in one place, with what it waits on — grouped by the blocker, since
that is what decides when a row moves. When an item ships, mark it 🟢 with a pointer rather than
deleting the row; when a blocker clears, it moves into a phase. Verify against code before trusting a
row — the 2026-09-20 audit found four rows that had quietly shipped, one 🟢 that hadn't, and thirty
live items no row named. `03-tech-stack-options.md` § *Deferred tech* mirrors the stack-shaped rows
here and defers to this table. The long-form register this table replaced is archived in
[`backlog/deferred-register-archive.md`](./backlog/deferred-register-archive.md).

### A founder task

| Item | Status | Blocked on | Where |
| --- | --- | --- | --- |
| **The prod cutover** — moved into B07 on 2026-12-17: production is seeded once from a filtered dev snapshot (D464) instead of rebuilt by the old corpus runbook, so the loaders, the coverage run, the standing seed and most backfills drop. The ordered runbook, with the founder's items (the production Clerk instance, `gliapp.co` and the tiles' domain, every `05` § 2a variable, his own Google Cloud project), is B07 §3; the rewrite of `docs/deployment-and-release.md` is B07-5. **Done 2026-12-20 and 2026-12-21**: seeded, verified, deployed, and dev refreshed from it | 🟢 | done in B07's cutover | [`phases/B07-web-launch.md`](./phases/B07-web-launch.md) §3, §3.8 · `05` § 4 |
| **Dev's corpus decisions carried to prod** (D311) — the founder, 2026-11-25: corpus work done on dev, even for testing, is not to be done again on prod. Designed and ruled in B07 on 2026-12-17 (D464, amending D311): every table carries a ruling, the carry is the filtered snapshot seed, only the founder's dev profile carries, and every other staff id in a carried row is re-pointed to his. The audit rows carry for corpus and ledger targets; put-ins, lots and known features carry, while access alerts and recurrence decisions stay. Carried by the seed at the cutover (2026-12-20); production writes the corpus from then on, and dev takes it by refresh | 🟢 | done in B07's cutover | D311, D464, [`phases/B07-web-launch.md`](./phases/B07-web-launch.md) §2.1, §2.4, §3 |
| **Strava's deauthorization webhook, subscribed on production** (D487) — **live since 2026-12-21**: the secret set, the one-time subscribe run, one subscription pointing at production with a matching secret, and a real removal from the founder's own Strava cleared his connection within minutes with no push; connecting again worked. Unknown still: whether a removal frees a place in Strava's own count of ten | 🟢 | done on 2026-12-21 | [`backlog/partnerships.md`](./backlog/partnerships.md) *Strava's deauthorization webhook* · `05` § 2a |
| **Apple's hidden address, by a real sign-up** — a friend's real sign-up with Apple choosing *Hide My Email* on production, then a code asked for at that hidden address (the runbook's step 5.5); never a made-up account on production | ⚪ | a friend willing to sign up | `docs/deployment-and-release.md` step 5.5 |
| **The sign-up challenge, seen once** — a sign-up from a commercial VPN or Tor Browser in a clean profile, the challenge shown and passed, and `protect.sign_up.challenged` in Clerk's logs; owed, not a gate | ⚪ | a VPN, or Tor Browser (free) | `docs/deployment-and-release.md` step 5.5 · B07 §8.1 |
| **The refresh's staff-id masking, proven** — `REFRESH_STAFF_IDS` set to the founder's id alone, one refresh, and its raw public log read for the id in full and in part before the rest are set | ⚪ | a staff member having drawn a body on production | `docs/deploy-settings.md` 5.3 |
| **Strava's capacity form** — submitted once ten athletes are connected: the form denies an app below Strava's limit of ten. The description and the shot list are drafted | ⚪ | the tenth connected athlete | [`backlog/partnerships.md`](./backlog/partnerships.md) *Strava: by invitation* |
| **The iOS build / TestFlight and the Play track** — and every native surface's first iOS look (recorder background/battery, on-ice background location, APNs end-to-end, Layer-3, A05a/A05b), the HealthKit adapter (needs no approval, only the build), the store listing (which also waits on the name, Q15, and L4's exception text) | ⚪ | an iPhone (Apple is enrolled, APNs key on EAS, no iOS build has ever been made); a Play account (none yet) — with the prod cutover | [`backlog/ios-distribution.md`](./backlog/ios-distribution.md), `05` |
| **Data credits the apps don't render** — `requiredDepthCredits` (HydroLAKES, LAGOS-US CC BY 4.0) has no consumer; the OSM credit isn't linked to openstreetmap.org/copyright; `copernicusCredit` lacks ESA's "Contains modified"; the courtesy rows `04` § Attribution marks rendered (NREL on the wind rose, 3DEP, NHD/GNIS/TIGER, Natural Earth) aren't; the phone's Strava button is still hand-rolled text (the web's is ours around Strava's unaltered wordmark, D489). Strava's revoke is no longer missing: since D482 a disconnect and an account erasure revoke at Strava's `/oauth/revoke`, which replaces `/oauth/deauthorize`. One About § Data surface closes most of it | ⚪ | nothing; an afternoon | A06a, `04` § Attribution |
| **Weather sample grid on Lake Memphremagog and Connecticut River Reservoir** — `suggestSamplePoints` at 11 km, or bays drawn; Champlain is answered by sub-areas | ⚪ | an operator call in `/admin/water/$id`; one fetch + one row per point | A02, A06h |
| **Reference links and the outreach pass** — `referenceLinks` is built and holds 0 links on dev; A06c Appendix B(a)'s community list is both the outreach list and the natural source; Appendix A's ice-science reading pass has no owner | ⚪ | an operator session; "when it's time to pitch publicly"; nothing | A06c § 2.7, Appendix A/B |
| **The A06c hand shortlist** (`destinations.json`) — never applied; the A10 corpus seed ran a different input (the LLM mention inventory, `build-input`). Founder call 2026-09-20: the corpus input is the living set; fold the six atlas-only names (Dunmore, Bomoseen, First Connecticut, Great Pond ME, Schroon, Quabbin) into it as a third source at a low grade (`sources: ['atlas']`, ~0.1 — listed for scenery is not skated), look at why the mention pass missed the five community names (Curtis Pond, Ossipee, China Lake, Quinsigamond, Mirror Lake NY — a name variant, most likely) before boosting them, apply once, and retire `destinations.json` as the CLI's default input | ⚪ | nothing; an afternoon | `scripts/seed-destinations`, A06c § 4, A10 *Data runs* |

### A lawyer

| Item | Status | Blocked on | Where |
| --- | --- | --- | --- |
| **Legal engagement** — ToS, privacy, risk-ack enforceability, the minor-data posture (whether minors ever post waits on this too), deletion wording, the AGPL store exception, takedown wording, email compliance (L19: CAN-SPAM class, a postal address), L16's "ask" if the lawyer wants it and the one question on lake cameras (L21) (Q10 / L1–L4, L11, L16, L19, L21). Every mechanism is built; only copy waits. The interim `PRIVACY.md` / `TERMS.md` were refreshed to what's built on 2026-09-20. The notice's *We never read activities or data from Strava* (left as it is, 2026-12-21) joins the lines that want this read, and so does a record it doesn't mention (left out, 2026-12-22): the time a person last used *Sign out everywhere else*, kept so their other devices can check at once, in the export and erased with the account | ⚪ | a lawyer; one engagement clears most of it | [`08`](./08-legal-feasibility-checklist.md), `PRIVACY.md`, `TERMS.md` |
| **The privacy policy and the delete confirmations, for D248 — must land before the store launch (Phase B02).** Once the next B01 PR lands, the policy and the in-app delete confirmation have to say: content a person deletes is kept 30 days and then erased; content under a moderator's verdict is kept as evidence until the verdict is reversed; the verdict record outlives the content; and what a data export contains in each case (deleted-but-not-yet-erased content, content held under a verdict, erased content) | ⚪ | the next B01 PR (D248 Parts B–D); a lawyer for the wording | [`08`](./08-legal-feasibility-checklist.md) L1 · L3, D248, `PRIVACY.md` |
| **Forum / Facebook / Google-Group ingestion** (Q8 / L5 — feasibility, then consent, then ToS; D21's classifier rides it) · **AI summarization beyond weather facts** (Q9 / L6; A10's author-side extraction is a recorded carve-out) · **PostHog session replay** (L12 — the rest of PostHog landed in D235; replay is disabled at init) · **ODbL share-alike** (L10 — only if the extract is ever published) | ⚪ | legal, per item | `08`, [`backlog/posthog.md`](./backlog/posthog.md) |

### An external partner

| Item | Status | Blocked on | Where |
| --- | --- | --- | --- |
| **GPS-provider partner applications — Garmin / COROS / Polar** — Garmin accepted 2026-12-20; ahead of any Garmin build, account deletion erases a Garmin-delivered track even on a report that stays and Strava push refuses one (D485), and the terms and the privacy notice of 2026-12-21 say what Garmin will do | 🟡 | founder: COROS and Polar, none submitted (2026-09-17); Garmin's next step is the build, then advance notice to Garmin, with mockups, before its first screen | [`backlog/partnerships.md`](./backlog/partnerships.md) *Founder rulings, 2026-12-21* · `08` L8 |
| **Watch capture adapters + the watch-wins ingest path (L8)** — a provider-aware ingest (`ingestTrack` is `native`-only), the server webhook, per-provider ToS/brand at landing; for Garmin, the invitation's 14-day expiry and per-point times held until posting (D478 changes); Health Connect after the Play account and its health-data review; the first look at A08 §2.4a's dedup thresholds against real dual-source rows | ⚪ | one partner approval, or the Play account | `backlog/partnerships.md`, A08 |
| **Removing the Strava gate** (D481) — the invitation gate comes out once Strava raises Gli's cap; the steps are written | ⚪ | Strava's review of the capacity form, which waits on ten athletes | [`backlog/partnerships.md`](./backlog/partnerships.md) *Removing the Strava gate* |
| **Planet** (PlanetScope, ~3 m near-daily) | ⚪ | real use of the Copernicus link **and** a freeze event the 5-day revisit missed — the first is unmeasurable until analytics exist (L12) | `05`, D75 |

### A device, a build, or a session

| Item | Status | Blocked on | Where |
| --- | --- | --- | --- |
| **Device verification, Android** (emulator or the Pixel) — 02a §6.2 offline draft flush (no dev report has ever carried an `idempotencyKey`) · Phase 08 recorder via GPX playback: record → buffer → stop → resolve → render, and the aggregate tracks layer (L14) · 09b on-ice mode: the emulator functional test (notification 30–60 s out, tap deep-links) · the Layer-3 `file://` pmtiles check (`EXPO_PUBLIC_OFFLINE_BASEMAP`; needs a build with the var set, and a sized-down archive — flag-on today fetches the 458 MB region file) · A05a season filter and past-season browse · A05b freeform area + snapped band, either client (no polygon hazard has ever been created on dev) · A05c one-tap nudge + the operator recurrence queue · A06e approach line (web first) and the imagery dock / framing · A06f `PublicAccessSection` · A06h weather filter row + map dim · A07b request flows (never in a build; `waterBodyRequests` is empty) · A09 bay view · the 2026-09-28 dependency PR (#81) (Expo SDK 57 patches, MapLibre 11.4, `@clerk/expo` 4 with its autolinked Clerk Android SDK): email-code and Google sign-in, sign-up, change-email, and the map — it compiles and bundles locally, and has never run | ⚪ | a preview rebuild from `main` — the newest, `c6d59d47` (2026-09-16), predates A09, A07b and D185 — and a founder session; the real-ice half (cold battery, pocketed course noise, `minSpeedMps` / `sampleStepMeters` / accuracy tuning) waits for first ice | the phases' *Owed* lines; `08` L14 |
| **End-to-end runs never performed on dev** — `flush → deliverBatch` (a thumb for push, a bounty for email and the first real `/unsubscribe`; no row carries `pushedAt` / `emailedAt`) · a real change-email through the Clerk webhook · an account deletion watched through D62 (no profile has ever carried `deletionRequestedAt`) · the A06f moderator ruling (the seeded Tomhannock flag is gone; re-file first) · a Strava sandbox upload (needs a recorded track; the callback domain is set and the athlete cap is 10 — both confirmed on the dashboard 2026-09-20) | ⚪ | a session each from a second account (`sarah` exists on dev); a disposable account for the deletion | A08 *Deferred* 1–3, A03/A04, A06f, Phase 08, `05` |
| **End-to-end tests** — Playwright (web), Maestro (the preview APK), and the RN render-test harness (`@testing-library/react-native` installed, unused; zero `.test.tsx` on mobile); the on-ice flow "via Maestro" 09a promised. **The sheet is rewritten on both surfaces now** (A10-3, A10-5), so *post a two-lake Post* is the first flow worth a Playwright pass | ⚪ | flows stabilizing after the alpha | [`backlog/e2e-tests.md`](./backlog/e2e-tests.md) |
| **Named landmarks, seen** — the where picker on the Android preview (the chips, search, a tap within 150 m taking a landmark, *Name this spot*) · `/admin/water/place-names` never rendered in a browser (237 names on dev, all open) · #88's review tools never rendered with a request in them — dev has no open `name_landmark` ask, and seeding one is the founder's OK | ⚪ | a preview build carrying #84; a seeded request | D202, #88 |

### The season

| Item | Status | Blocked on | Where |
| --- | --- | --- | --- |
| **Before first ice** — `PROFILE_REVEAL_ALL` → `false` (after the revealed profile surfaces have been seen once on a device: the A06c §5 cards, the D86 mark and its text alternative — `qualityMarkLabel` is rendered nowhere — the empty-section placeholders) · the promotion pass on `/admin/recurrence` (A05a §3: a safety task) · the D185 preview rebuild before any bounty is canceled | ⚪ | a device walk-through with the flag on; first ice is the deadline, not the trigger | A06c, A05a |
| `RECURRENCE_ADVISORIES_PUBLIC` → `true` | ⚪ | two rollovers of operator reading | A05c |
| **A06h's first real season** — the gate, the Tier-B sweep, the digests, the spread and the cold chain have only run on out-of-season primes; then the `weatherDays` season rollup before the close (D153); re-assess D166's dim and the *Latest* ordering after it | ⚪ | a regional freeze (~mid-November), then the A05a close | A06h |
| **Winter 2026-27 live imagery ingest** — re-bake masks against the seeded corpus, then a recurring `select-granules` → fan-out → `build-index` through the season | ⚪ | the season-open watcher's verdict (cron from 1 Oct); every cut is an operator run by design | A06e §3.3, `scripts/imagery/README.md` |
| **First winter of real hazards** — the 25 m shore-band default (`SHORE_BAND_DEFAULT_HALF_WIDTH_M`) · the unmerge-rate chart vs `AUTOMERGE_MIN_FOOTPRINT_IOU` · `RECURRENCE_MATCH_METERS = 80` · a distinct-author minimum if single-reporter patterns appear · a dismissed duplicate pair still draws as one consensus outline | ⚪ | real hazard rows on real ice; watch `/admin/tuning` | A05b, A05c |
| **Multi-season weather climatology · paying Open-Meteo (D158)** | ⚪ | D153 unlocked the archive leg; season two — the `externalApiCalls` meter on `/admin/ice-calibration` reads the trigger | A06h |
| **Annual corpus refresh, first occurrence** — re-run from step 2 on the next 3DHP staged release (`THREE_DHP_RELEASES` add-never-replace), read the 3DHP-vs-NHD divergence monitor ("the year the share drops, D92 becomes a three-way question"), re-check `GEOMETRY_OVERRIDES`, re-stamp elevation where geometry moved, take `flowline` while the 11.9 GB is coming down | ⚪ | the next 3DHP release (~Oct, federal FY) | `scripts/etl/README.md` § annual refresh, D102 |

### Nothing — buildable now

| Item | Status | Blocked on | Where |
| --- | --- | --- | --- |
| **Corpus: enrichment gaps** — the plan's Corpus task for bodies awaiting elevation, wind or depth (today a column on the old Standing page); its *done* is an enrichment run, so it lands with Machinery's run triggers, and the Overview's *Awaiting enrichment* stays unrecorded until then. Deferred from Corpus's first wave by the founder (D303) | ⚪ | the Machinery mode (B01 §8 §5) | B01 §5.3, D303 |
| **Machinery: the summer aerial's offer** — Phase B05's July check stores a *newer suitable flight available* record (`aerialOffers`: the cells, their flight dates, what the live layer was built from, the command to run) and its run row, and tells no one (the founder, 2026-11-25: no interim surface); Machinery's *Summer aerial* entry (B05-3, F-12 (b)) draws the open offer and runs the check on demand | ⚪ | B05-4, split from B05-2 (2026-11-29), after B05-3 merges | B05 §3.3, §10.21, D314 |
| **Corpus: the script-filed bay asks** — the `name_bay` asks `corpusRequests.seedBayRequests` files with `origin: 'seed'` (D289's amendment) are no Inbox items and are decided only in the old editor's bay queue and the Bodies preview's asks; a Corpus lane is to take them. Deferred from Corpus's first wave by the founder (D303) | ⚪ | a later Corpus lane; the old editor's bay queue holds them until then (In27) | B01 §5.3, D289, D303 |
| **The yearly recurrence pass can skip itself** — `maybeRunRollover` treats any `hazardRecurrence` row stamped with this season as "already run", and `enqueueBody` (the body-merge hook in `waterBodies.ts`, and "recompute now") stamps one; a merge or a recompute on 1–7 July before the pass starts makes every remaining tick in the window a no-op, and the pass waits a year. Gate on a run record (or the queue's own completion) rather than any computed row; a `convex-test` for a merge on 2 July. Found 2026-10-18 | 🟢 | done in B01-7d, PR #205 (GR33): the season's `corpusPasses` row alone gates the rollover; a merge or *Recompute* on 2 July no longer skips the year (a regression test and a model-based property over every interleaving) | `convex/recurrence.ts` `maybeRunRollover` / `enqueueBody`, A05c, B01 *The Corpus tasks (B01-7, the design)* |
| **`centroid` → `representativePoint` stage 2** — the 85-site code sweep, make it required, drop `centroid` and the `interiorPoint ?? representativePoint ?? centroid` chains · **the `waterBodies.ts` split** (6,289 lines, 58 exports; loaders call by string path) | ⚪ | nothing, and it shouldn't linger; the split wants its own PR with nothing else in flight | [`features/representative-point-rename.md`](./features/representative-point-rename.md), A07a-3 audit |
| **`matchBathymetryLakes` and `matchAndImportDepths`** — `listedBodiesNearCoord` with no `marginMeters`; `putIns.loadPutInRows` uncapped `.collect()` | ⚪ | nothing; the A06d fix pattern applies (`coveringBodyForPoints` was deleted 2026-08-09) | A06d |
| **Clerk custom flows onto the current API** — sign-in and sign-up still take `useSignIn` / `useSignUp` from `@clerk/expo/legacy` (the package moved on 2026-09-28, below); the method-based flows (`signIn.emailCode`, `finalize()`) are the rewrite, and the vehicle the Gli identifiers ride | ⚪ | nothing; a device session to prove it | [`backlog/gli-identifiers.md`](./backlog/gli-identifiers.md) |
| **Gli internal identifiers** — `scheme`, `slug`, `@skating/*`, the remote | ⚪ | the Clerk flow rewrite above; the scheme wants a dual-scheme period (Strava callback + installed deep links) | `backlog/gli-identifiers.md` |
| **Convex branch coverage back to 85%** — the threshold was re-baselined to 81.8 when Vitest 5's AST-aware v8 coverage started counting every `?.`, `??` and default parameter as a branch (the same code measured 86.36% → 81.88%); D40's ratchet wants the old bar back by covering those branches, not by measuring differently | ⚪ | nothing; tests for the newly counted branches, `analytics.ts` and `admin.ts` lowest | `packages/convex/vitest.config.ts` |
| **Convex never typechecks on push** — `convex dev` skips its typecheck silently: there is no `convex/tsconfig.json`, and it looks for `node_modules/typescript/bin/tsc` from `packages/convex`, where the hoisted linker never puts it. CI's `check-types` is the only gate on Convex types | ⚪ | nothing; a committed `convex/tsconfig.json` and a reachable `tsc`, or a decision that CI is enough | the 2026-09-28 dependency PR (#81) |
| **`showPutIn` has no client control** — the per-report put-in opt-out (Phase 04) and the put-in-gated path clipping that hangs off it (D58; `listTracksForBody` clips only when `showPutIn === false`) can be set by no screen, so a published path always renders whole, launch and driveway included. **Built 2026-09-20** on the founder's local branch `phase-a10-reporting-flow-2` (the switch on both report forms, `profiles.showPutInDefault`, `redactPutIn` at `reports.get` / `listByWaterBody` / profile history, a `draftStore` migration) — lands as the first commits of A10-2, before the offline-queue reshape touches `draftStore.ts`; then flip this row and fix `PRIVACY.md`'s "paths are shown whole" sentence | 🟢 | landed with A10-2 (2026-09-21); PRIVACY.md's sentence rewritten | Phase 04, Phase 08, A10 |
| **GPS-skate half of bounty eligibility (D44)** — `fanOutEligibility` reads report authors only; no bounty path reads `gpsActivities.by_water_body` (its one reader is the attachment check in `waterBodies.ts`); the roadmap said this lit up with Phase 08 | ⚪ | nothing; one query | Phase 06 |
| **Mobile summary cards** — the A06c §5 map cards (name, recent report count, the D86 dots, top hazard types) are web-only; mobile draws name labels; the logic is in `core/bodySummary.ts` | ⚪ | nothing; a mobile symbol layer over the same `summary` field (founder: parity, 2026-09-20) | A06c §5 |
| **Sub-areas under the imagery reveal** — hidden today with no flag; §1.3 asked for one, hooked to a UI toggle; outline vs hatched/shaded TBD | ⚪ | nothing; a design detail | A06e §1.3 |
| **Tier-A weather precompute (D154)** — favorited / reported / hazard / bounty / tracked bodies get a complete `weatherHours` timeline ahead of first open; D153's lazy backfill made it latency, not data | ⚪ | nothing; size the job off the query (dev has 14 favorites) | A06h D154 |
| **NWS alerts by area** — a lake is shown the alerts whose own outline or zones it is in, read at the page from zone shapes the poll fetches as alerts name them; replaces the planned `waterBodies.nwsZoneIds` stamp (D510) | 🟢 | built 2026-12-27; an alert it cannot place is still shown to the whole state | A06c §2.5, D510 |
| **A06h loose ends** — the bay wind lane reads the bay's own `fetchProfileM` (A09 writes it; `getWeatherDaysForBody`'s bay branch still draws flat) · the mobile tab-switch jolt · the four fossil fields on `weatherForecastCache` · the season checker's Open-Meteo fetch is unmetered | ⚪ | nothing | A06h, A09 |
| **The app opens without signal, and the lake you're on is all there** — from the code, a cold start offline draws nothing (`profiles.current` never answers); and the lake a skater is on should show everything cached about it with no network calls, rescue numbers included (founder, 2026-12-22) | ⚪ | the mobile redesign, then the founder's two-minute check on a current build | [`features/mobile-opens-offline.md`](./features/mobile-opens-offline.md) |
| **Emergency screen** — 911 first for anyone who can't get off the ice alone, your position to read out, and five state numbers below it (founder, 2026-12-22) | ⚪ | the row above; a person opening the five agency pages; a dispatcher reading the words | [`features/emergency-contacts.md`](./features/emergency-contacts.md) |
| **Shore access from land records** — public land on a shore as a suggested put-in, lakes that may have no way in sent to the moderators, and a line beside the shore that says which is which (founder, 2027-01-01: written down for later) | ⚪ | the founder's word; PAD-US's terms read first | [`features/shore-access-from-land-records.md`](./features/shore-access-from-land-records.md) |
| **Pre-skate check** — a short list to read before leaving home, never ticked off (founder, 2026-12-22: wait for now) | ⚪ | the founder's word | [`features/pre-skate-check.md`](./features/pre-skate-check.md) |
| **Bigger touch targets on the report form** — its chips are 26 and 32 dp tall, Android suggests 48; small for cold hands (founder, 2026-12-22: in the redesign) | ⚪ | the mobile redesign | `apps/mobile/src/components/sheet/SheetChip.tsx` |
| **Black outlines in dark mode on the phone** — outlined buttons and some dividers draw black, because the Tamagui config lacks the hyphenated color names; seen in a browser render only | ⚪ | the mobile redesign, or a look on a device | `apps/mobile/tamagui.config.ts` |
| **On-ice path debts** — a durable per-body hazard cache for a cold start with no signal (and A06h hole 9, the forecast payload in the offline body cache) · carry the server's `provisional` into `hazardProximity` / `hazardProjection` (the passage-marker threshold already diverges) · ~~D55 bundling for an offline-drafted report~~ (built, A10-2b §9.1) | ⚪ | nothing | A05c §9.5 / §19, 09a, A06h, A10 |
| **A07a approved, unbuilt** — D103 known outlets from 3DHP `landscape` (no `bodyFeatures.source`, no outlet type; inlets need the `network` layer measured first) · D105 GNIS variant names (`nameClaims` / `searchText` now exist, so it is an ETL change) · retire `externalId` in the tile stamp and `bathymetryCoverage` for `waterBodyKey` · the regression corpus fixture | ⚪ | outlets: a founder choice on who owns a seeded row; variants: nothing; `externalId`: the next re-tile; the fixture: "when it is wanted" | A07a D103 D105, A06b |
| **A07a moderator queues** — `/admin/water/review` (2,010 rows: duplicate-candidate incl. the 283 IoU 0.30–0.49 pairs, same-source-duplicate, bay-without-parent, class-dissent, class-conflict, name-conflict) · `way/522157160` · the 8 previous-campaign sub-areas · the `GEOMETRY_OVERRIDES` pool (one entry; 140 two-metric disagreements unworked) · the A10 seed's 9 same-name-within-25 km pairs (Moore Reservoir ×2, Melvin Bay body + sub-area, …) — and a decided row only leaves the queue at the next campaign (`mergeFields` is the sole writer of `reviewReason`) | ⚪ | a moderator with hours; the decision writes are built in B01-7a and B01-7b (a settled reason the next campaign honors), and `/admin/water/review` retired in B01-7b — its reasons are the Corpus lanes' (Name conflicts, Class conflicts, Duplicates, Orphan bays; the two contested bodies on their Names tab, Co22) | A07a, B01 *The Corpus tasks (B01-7, the design)* |
| **The re-cut season's unanalyzed questions** — A06g Lane 1's close-or-keep test (the SAR wind join) · a single-season Lane 3 pilot (Deduction 2 on Mascoma's log) · Q4, can SAR date freeze-up · pool both radar orbit directions (Q7 — re-measure the S1A−S1C offset on the denoised 2025-26 manifests) | ⚪ | nothing — an afternoon over the re-cut season and `weatherCache` | A06g, A06e Q4 Q7 |
| **Winter 2025-26 cut again** — its snow index (NDSI) is wrong in every cut, and it has no false color or shortwave (D750) | ⚪ | nothing; a few dollars, before phenology (A06e PR 4) or A06g reads NDSI | `scripts/imagery`, D750 |
| **NISAR on one lake** — NASA's free L-band radar against a lake with known freeze dates, to see if it shows anything Sentinel-1 doesn't | ⚪ | nothing; an afternoon | `research/imagery-and-weather-vendors.md` § 17, A06g |
| **App-wide season-turnover audit** — what hard-cuts at July 1 that a skater would notice | ⚪ | nothing; a small task with no owner | A06e (Resolved 2026-08-21) |
| **Link out to the Nordic Skater guides** — `nordicskaters.squarespace.com`, `lakeice.squarespace.com`; the stated substitute for in-app guides, in neither app | ⚪ | nothing; where it lives is a design call (About, the drawer's reference links, the report form) | `00` § What this app is not |
| **Account-lifecycle gaps A05a's walkthrough logged** — a GDPR path for suspended (`requireSelfService`) and banned (operator export + `finalizeNow` from `/admin/users`, a contact address) accounts · email-confirmed deletion with Clerk step-up (48 h single-use token; reverification-only when Resend is absent) | ⚪ | build time; Resend is live on dev since 2026-09-11 | A05a § Deferred 1–2 |
| **GPX import** — a file picker on both surfaces, a GPX parser in `@skating/core`, the recorder's `pathToBody` + dedup path, an `imported` provider value; pitched as live in `00` and listed as a source in `06` | ⚪ | nothing (founder 2026-09-17: "soon enough"); clean under L7 | [`backlog/low-urgency-items.md`](./backlog/low-urgency-items.md), Phase 08 |
| **"Water body", not "lake"** — `docs/` (~280 lines, 11 files) and code comments (~1,800) are mechanical; ~70 user-visible strings ("Search lakes by name…", "Lakes in view", "Lake not found") want a copy decision; identifiers incl. the stored `lakePond` value are a D185-style rename | ⚪ | a founder call on the user-visible strings only | [`README.md` § Words](./README.md#words) |
| Server-tracked recommended caps · a CI GPS replay rig · first-class avatar upload | ⚪ | a trigger each; none urgent | `backlog/low-urgency-items.md` |
| The 1,376 unmatched slipways | ⚪ | an afternoon | [`backlog/unmatched-slipways.md`](./backlog/unmatched-slipways.md) |
| **A weather line for wind over light snow** — the weather panel's computed summaries gain one for strong wind over a small snowfall (the corpus: "a half-inch of snow, which is blowing away in the howling winds"); a confidence cue about the snow, never a reading that the ice is clear (D3) | ⚪ | nothing | A06h, A10-9 |
| **#88's skipped review items** — a save that races a colleague's decline still says *answered* · a locked confirm doesn't say why · `LandmarkTool`'s `run()` closes the dialog on a failed answer · the mover is read from audit metadata, not a stored field | ⚪ | nothing | D202, #88 |

### A decision

| Item | Status | Blocked on | Where |
| --- | --- | --- | --- |
| **Silent background push to a sleeping phone (D54)** — the token/sender stack exists (A08, D174); this is a decision, not a build | ⚪ | a privacy decision + iOS throttling | 09b |
| **A06e PR 4 (the nine-season backfill + phenology, dark) + PR 5 (charts, the hatch layer, the freeze-up notification)** — Lake Stewards of Maine ice-out data: validate freely, ask before republishing | ⚪ | a founder go on the costed backfill — ~$13–31 Fly once + ~$2.55/mo R2 (A06e §3.5 / imagery README trap 5), optical-only or with S1 (Q6); PR 5 then wants a season of the series | A06e |
| **A06g Lane 2 (never-freezing bodies) · Lane 3 climatology** | ⚪ | the same backfill | A06g (withdrawn; the doc stays) |
| **Mobile aerial (Tier 1 NAIP) reveal** — mobile has no Canvas2D; web's aerial never shipped there, though the A06e entry says "both clients" | ⚪ | a choice: Skia, or pre-baking NAIP with alpha into R2 (~40 GB, ~$0.60/mo, ~1M cold USGS renders) — the second also answers the courtesy/latency trigger | A06e, A06h |
| **Sub-area ice fractions on a screen** — measured per bay since the 2026-08-26 re-cut, read by nothing | ⚪ | a design call: the A09 bay page or the scrubber caption | A06e Q7 |
| **A06h Workstream 6 — radar** — credit lines per source (L13: RainViewer mandatory + re-read past ~1,000 users; IEM proxied); L15 flips if the cutter vendors LibreWXR code; `isSweepSeasonOpen` is the gate to reuse | ⚪ | nothing; next in A06h | A06h |
| **Archive `rainMm` excludes convective showers** — the D56 decay input under-counts liquid in shoulder seasons; the planner already derives `liquidMm` | ⚪ | a decay-model decision: derive at the fetch with a `HOURLY_ROW_VERSION` bump, or pay +8 % for `showers` | A06h |
| **Wind-hole alert banner (D145)** · `WIND_HOLE_MIN_HOURS` is a rate, not an episode length | ⚪ | a written trigger — season conditions + `strongWindHours` + no report already documenting it; a D56-lane weather signal | D145, A07a-3 |
| **Depth: `SHALLOW_MAX_DEPTH_M` 7 → 8** — 7 m maximizes accuracy (177 FP / 196 FN), 8 m cuts misses to 106 for +120 false positives; D69's own "lean generous" argues 8 | ❓ | a founder call; the table is in A06a | A06a D69 |
| **Reason-aware `content_flag_resolved` copy for water-body targets** ("…your access report on Tomhannock — public access confirmed") | ❓ | a founder call on the copy | A06f, A08 §2.3 |
| **A notification to the requester when a corpus request is decided (D179)** — today the drawer reads the moderator's note back | ⚪ | a judgment: a new type costs a pref key on every profile (D16/D168); no trigger named | A07b, A08 |
| **Clerk `user.deleted` for a live account** — start the D62 deletion request, or stay a logged no-op | ❓ | a founder policy call | A08 Deferred #6, `http.ts` |
| **Signed-out deep links** — public bodies / reports / hazards render for a signed-out viewer behind a blocking risk-ack modal; today `authZoneTarget` admits only `/about` and the auth pages | ⚪ | a product call (alpha-acceptable today) plus the ack-modal design; touches the L-gate on the risk ack | Phase 02a § deep links |
| **Drive-time bands from the access point, not the shoreline** — bodies still band on `centroid`; A09 already bands a bay from its best put-in (`subAreaDriveCoord`), so the mechanism exists | ⚪ | a founder call that the one-band error is worth the per-read put-in lookup (D72's amendment said not yet) | A06d, A09 |
| **Donations (Q14 / L18)** — the vehicle (link-out leaning); nothing in-app until chosen; Open-Meteo's non-commercial definition checked before it goes live (L13) | ⚪ | a founder call; the Q14 checks | `02` § Q14, `08` L13/L18 |
| **Self-hosted ORS — a true 90-min band** | ⚪ | a cost/ops call, ~$15–50/mo (Fly ~$46 at 8 GB, D148); accuracy is the only trigger — quota can't bite at one call per home change | [`backlog/self-hosted-ors.md`](./backlog/self-hosted-ors.md) |

### Design

| Item | Status | Blocked on | Where |
| --- | --- | --- | --- |
| **The design pass** — FUI on both apps via Figma → SVG; the a11y floor (dynamic type, a screen-reader pass); the *Explore* rename if it's real (both apps still say *Map*); Skia re-entry if the pass asks for effects RN can't draw; the Q17 anchor UX | ⚪ | the founder's design time | `00` § Look and feel, `03` § Considered (Skia) |
| **Sub-areas by chord** (D201) — the tool shipped 2026-09-21 (PR #76): two shoreline points, a side, a sagitta; the polygon derived on the server, the mouth stored beside it; the queue is a sixth request kind, `name_bay`, on the lake editor and `/admin/water/requests`. **Owed: the moderator session** — the 16 destination bays are filed by `pnpm --filter @skating/seed-destinations seed-bay-requests <bays.json> --requester=<profileId> --apply` after merge (the dev rows were removed with the smoke test; the seed is not held to the ten-open-bay-asks budget a skater has), then drawn: Northwest, Button, Dog Cove, Wolfeboro, Keeler, Maquam, Dillenbeck, Carry, Stevenson, St. Albans, Holcomb, City, Silver, Fishers, Huddle, Herrick | ⚪ | a moderator session on dev | D201, [`backlog/corpus-catalog-gaps.md`](./backlog/corpus-catalog-gaps.md) § 1 |
| **Labels, contours and markers on zoom, without a selection** — today a lake's detail layers draw only once it is focused; zooming to a lake and seeing none of it is odd. One idea: when the camera settles at the zoom a tap would frame, with the lake mostly in view, select it in the URL and open the drawer at its lowest detent (founder, 2026-09-29: might feel smooth, might feel weird) | ⚪ | design | D202 (landmark labels are selected-body only, for now) |
| **Location anchor (Q17) + a hosted geocoder** — Here / Home / Somewhere; Explore recenters, Latest re-weights, drive-time bands recompute per anchor (the D18 cache, one more entry); Home settable from an address | ⚪ | the design pass (where it lives; session vs setting; notifications stay on Home); the geocoder — Geoapify, as the typed home address uses (B03 §11) | [`backlog/location-anchor.md`](./backlog/location-anchor.md), `04` § Geocoding |
| **`aboutBody` → a body's page, "holes" in the sheet, a where by distance along a track** — the A10-9 review's three design rows (D211; founder 2026-09-29) | ⚪ | the replay (facts); design (holes); A10-4 (track distance) | A10 § Deferred |
| **Outbound email-group bridge** — a skater's report posted to their state's group, under their name | 🟢 | **shipped in B08, PR #272 (D446, D451, D461)**: a skater shares a whole post to its states' groups, ten minutes later, from Gli's member address under their name | [`phase-B08`](./phases/B08-email-redesign.md) §8 |
| **Two-way email-group bridge** — replies on the list become in-app comments on the post, and in-app comments go back to the list as "Name via Gli"; list replies already reach the `post.` inbox | ⚪ | the outbound bridge (the row above), then design: threading a reply to its post, quoted-text cutting, a replier who isn't on Gli, loop safety, and whether it crosses Q8 / L5 | [`backlog/email-group-bridge.md`](./backlog/email-group-bridge.md) § Later, Q8 |
| **React Email in every sender** — every sender on `packages/email` | 🟢 | **shipped in B08, PRs #253, #254 (D443)**: every sender on the HUD library, each send in the send log with its REF | [`phase-B08`](./phases/B08-email-redesign.md) §2, §5 |
| **A known feature's name** — board 4.10 titles each feature (*Mascoma River inlet*), but `bodyFeatures` stores no name; B01-7d titles a card by its sub-area's or lake's name (GR44). A name would be set at promotion and editable, and shown to skaters with the feature | ⚪ | design, and the founder's call on whether skaters see it | B01 *B01-7d — The Pre-Season Pass*, GR44 |
| **Hazard follow-ons needing design** — redraw an existing footprint ("it's in the wrong place", A05c §13a: replace/average/vote, grow-now/shrink-with-evidence, an edit log, the auto-merge interaction) · ridge crossings authored and drawn as a set of one ridge · inbox grouping across notification types | ⚪ | design | A05c, A05a, A08 |
| **A weather-turned notification** — "the weather turned on the pond you skated last weekend", pitched in `00` § Hear about what matters; no type, no plan | ⚪ | never scoped | `00`; A06h, A08 |
| **Group-skate organizing** | ⚪ | not wanted yet — a founder wish, no trigger | `00` § What this app is not |
| **Rivers as named reaches (D4)** — demand measured 2026-09-19: Connecticut River 61 messages (24 skated), Dead Creek 21, Ompompanoosuc 8, Pemigewasset 6, and eight more creeks and rivers the community names | ⚪ | a reach model beyond D4's one sentence and a flowline lane (3DHP `flowline` rides the annual refresh) — demand is no longer the question | [`backlog/corpus-catalog-gaps.md`](./backlog/corpus-catalog-gaps.md) § 2 |
| **Expansion beyond the five states** — Québec (Q16 / L17: Environment Canada alerts, Canadian hydrography + boundaries, French copy, a separate privacy pass — Law 25, PIPEDA; 13 Québec bodies already named in the corpus) · Alaska scoped by populated area; D120/D122 vetoes kept for it | ⚪ | a demand signal mid-season; after the alpha | `02` § Q16, `08` L17, D120 |
| **PostHog** — product analytics + flags | 🟢 | **wired on web 2026-11-07, PR #91 (D235)**: ten typed product events, Clerk-`userId`-only identity, autocapture with people's names masked, direct ingestion, and a flags harness. **Errors are Sentry's alone** — PostHog's exception capture is pinned off, because it would never pass through `redactSentryEvent`; so are performance capture, surveys, product tours, conversations, web experiments and heatmaps, since in this SDK an absent option means "ask the dashboard". Neither `PROFILE_REVEAL_ALL` nor `RECURRENCE_ADVISORIES_PUBLIC` converted — both are the wrong shape for a browser flag, reasons in D235 — so the harness ships empty. Session replay stays in the legal row (L12), pinned off at init. Mobile is not instrumented | [`backlog/posthog.md`](./backlog/posthog.md), D235 |
| **Phase 07 `[LATER]` charts** — trust-class transitions · corroborations per report · archive-vs-re-report (D15) · recommended bar per day · notification opt-in/delivery · the A02 repeat-flag interval | ⚪ | traffic; none of the inputs exist yet | Phase 07 § Analytics spec |

### A data run

| Item | Status | Blocked on | Where |
| --- | --- | --- | --- |
| **A07b residuals** — the keep list's 23 ambiguous + 27 unmatched names (a `near` coordinate per NH duplicate, a hand list for the Standing card) · the A10 seed's 10 genuine-gap candidates through the request lane · 23 name aliases for the seed matcher · the cap on open asks per body per kind · the local-archive resolver lane (only the live 3DHP query exists) · auto-elevation on activation · the attachment × transition matrix · a You-tab list of one's own asks (`listMine` has no surface) · a request-admitted body is never re-imported | ⚪ | a data run; the next defect in `closeSiblings`; a service outage; nothing; nothing; a user asking; the set growing large | A07b, `backlog/corpus-catalog-gaps.md` § 2–3 |
| **Bathymetry** — a curving anisotropy axis · contour crowding · the D98 body-probe recalibration (`probeCoverage` exists, the gate still probes the hull) · NY statewide contours (no NY entry in `verify`) · MA + NY depth sources (1,489 bodies ≥ 10 ha with no source point) | ⚪ | a user complaint about a named water body; a founder-re-approved keep-rate; a NY source — the NYSDEC map count is research first | A06b, A07a |
| **Known defects awaiting A07c** — `merge` tombstones half a causeway-split body · no per-body imagery suppression · a moved put-in's access alerts stop on the old body and never appear on the new one (pinned in `accessAlerts.test.ts`) | ⚪ | A07c's five founder calls | A07c § Audit, A06d |
| **The first complete landmark load** — every row on dev is still the 2026-09-29 campaign: no `landmarkSourceBaselines` bar yet (the first complete load sets it and retires nothing), every river mouth still on its positional `#in0` id (the next five-state run rewrites them to `#in@lat,lng`); dry-run and read `dropped` first. The first `run-corpus.sh` campaign that runs the landmark stage end to end | ⚪ | an operator session (~8 min body export, then the five-state pass) | D202, [`scripts/etl` § The landmark pass](../scripts/etl/README.md) |
| **Refresh the staff excerpt's top-level-domain list** — recurring, every few months or when a new ending is in the news: fetch IANA's root-zone list and run `pnpm --filter @skating/core run tlds:generate <file>` (the module's header has the steps). An ending newer than the list is not recognized, so a link on it reaches a staff mailbox unreplaced until the list is refreshed. First built from version 2026121400 | ⚪ | a calendar, nothing else | `core/src/supportEmail/topLevelDomains.ts`, D441, B06 §12.4 |
| Trail-connectivity widening beyond A06e §0 | ⚪ | the launch side is the ceiling | [`backlog/trail-connectivity-pairing.md`](./backlog/trail-connectivity-pairing.md) |

### Volume, calibration

| Item | Status | Blocked on | Where |
| --- | --- | --- | --- |
| Reverse spatial index for notification fan-out (D172) | ⚪ | ~1,000 profiles | A08 |
| **Web push** | ⚪ | a real ask from a web-first user; the work is a service worker + VAPID + a `web` token kind | [`backlog/web-push.md`](./backlog/web-push.md) |
| **GPS-path hazard deduction (Q11 / L9) · pressure-ridge / clearest-side crowd intelligence** | ⚪ | path volume + an L14 privacy pass | Phase 08, 09a |
| **Calibration owed on a real corpus** — `HAZARD_DECAY` / `decayMultiplier` magnitudes · a continuous depth curve in place of the shallow boolean (A06a) · trust-class thresholds 15/60/150 (`backfillReputation` replays a change) | ⚪ | a real in-app corpus; `bountyGateEvents` is the input | Phase 10, A06a, Phase 06 |
| **Trust-weighted hazard votes (D50 amendment, 2026-09-20)** — a trusted skater's confirmation counts up to ~1.5×, a removal up to ~1.25×; never visibility or ranking; the numbers are to be played with | ⚪ | a data trigger — one trusted local whose vote should carry more, seen in the confirmation history | D50, Phase 06, 09a |
| **A bounties cell index** (the A01 ladder-grid pattern — the "geospatial instance" the old row named was retired in A01) | ⚪ | past the 200-scan cap | Phase 06 |
| **D36's staged half** — the re-ETL overlap scan (an OSM/NHD import that lands on a user body: flag, or auto-merge user→official at high confidence) · community "same place?" confirmations | ⚪ | user-created body volume; `importCanonical` matches by catalog id only | D36, Phase 07 |
| **Moderation levers deferred with a trigger** — a per-track exclusion from the aggregate layer (D61; a second consent flag vs D58) | ⚪ | a real track that is bad on the map but fine as a report | A02 Decision 8 |
| **Weather shelter index + the station-bias study** — per-sector exposure over TOPEX × canopy, validated by a winter of station observations against the model; Synoptic/MesoWest terms read before registering | ⚪ | post-alpha; a full winter of data | [`backlog/weather-shelter-index.md`](./backlog/weather-shelter-index.md), [`backlog/weather-stations.md`](./backlog/weather-stations.md) |

### Done — kept as pointers

| Item | Status | Blocked on | Where |
| --- | --- | --- | --- |
| Phase renumbering — scheme, tree, PR-title/body pass with the banner | 🟢 | done 2026-09-17 (#60, #62, #64, #65 + `gh pr edit`) | [`README.md` § Reading old history](./README.md#reading-old-history) |
| US spellings sweep | 🟢 | done 2026-09-17, one PR (D185); the preview-APK rebuild it owes is in *Before first ice* | [`README.md` § Words](./README.md#words) |
| Downstate NY purged — the A07a reload + `pruneNotInCampaign` (2,322) and A07a-2's `pruneOutsideCoverage` (the 22 dedup-flagged rows); Long Island reads 0 on dev; the line is a county mask (D111) | 🟢 | done 2026-08-08 | A07a |
| Radar terrain correction — `sar-geocode.py` / `sar-deshift.py`, carried by the 2026-08-26 re-cut | 🟢 | done 2026-08-25 | A06e |
| Feed-card water-body map (Phase 05 decision 6) | 🟢 | folded into A10 (founder call 2026-09-20) | A10 |
| Named landmarks — `bodyLandmarks` from OSM + GNIS named by the corpus (23,989 on dev), labels on the focused lake by size or prominence, the lake editor's card, the sheet's chips and tap-to-name, skater proposals (`name_landmark`), extraction candidates; the corpus's 237 unplaced names as a moderator queue (`/admin/water/place-names`, campaign `landmark-names-20260929`) | 🟢 | built 2026-09-29, merged 2026-10-11 (#83, #84) | D202 |
| Landmark proposal review — a possible-duplicate badge (a landmark or another proposal by the name elsewhere on the lake, *Same place* answers with the landmark), the pair drawn on the lake editor's map, one preview map beside the request queue for every kind, a Google Maps link-out per spot; and a lit landmark chip pressed on a tap drops the name, never the tap | 🟢 | done 2026-10-12 (#88) | D202 |
| `@clerk/clerk-expo` → `@clerk/expo` 4 — the package move; the flows kept on `@clerk/expo/legacy` (the rewrite is its own row above) | 🟢 | done 2026-09-28 (#81) | `apps/mobile` |
| Thin-ice warning — a report at 2″ or less, or with a spot that didn't hold, says so on its page, its card and in the group email, with the long text a tap away; thin throughout is held to experienced skaters and pushes only to people who asked for it. To look at again in January: the *2–3″* button starts at 2″, so ordinary early-season reports carry it. The founder's pass over its wording is still to come | 🟢 | built 2026-12-22, merged 2026-12-23 | D502 |
| Accident reports — *Someone went through the ice* on a report and its pin, one alert per accident five minutes after posting, a strip above Latest, *What happened* in the group email, and a moderator's levers (rescue words, the strip, how everyone is). Who helped can be added any time. Taken as recommended, to look at after a season: names always show, nearby alerts start on, two lakes in the strip for 72 hours. Not yet walked on a phone, and the founder's pass over its wording is still to come. An idea only: raising money for the crews that come | 🟢 | built 2026-12-22, merged 2026-12-23 | D503 |
| Thirteen fixes to reporting a skate, from a usability session on 2026-12-28 and 29 — a hazard told by a report carries the day it was seen and fades from then, its author can take it back, fractions of an inch are read, the day moves the start, the calendar and *Post* agree on the week, parking lot conditions are shown, and gestures that begin on a map mark reach the map. Not yet tried on a real phone. What it left is on B04's running list | 🟢 | built 2026-12-29 | D515, D516, D517, [`phase-B03`](./phases/B03-skater-web.md) §8.12 |
| What those thirteen left, second round — a report's hazards follow its day when it's corrected, and an answer that one is gone no longer makes it look freshly seen; *3-4* and *4+* are read as thicknesses; the parking lot is kept; a private put-in no longer sends which launch it was; the lake a GPS track is on can't be changed, and lakes say their towns; the phone reads fractions and ranges and moves the start with the day. Not yet tried in a signed-in app or on a phone. *Remove track* is the row below | 🟢 | built 2026-12-29 | D518, D519, D520, D521, D522, [`phase-B03`](./phases/B03-skater-web.md) §8.13 |
| What stood in the way of a correction, third round — a wrong GPX file can be taken off its report without starting again; times stay as they were given, and one that can't be says why; a thickness is kept as it was typed and meant, in the draft too; an answer we set looks it, and its reason is true; the report's and the hazard form's maps move from whatever is drawn over them, and a double tap on a hazard can't open its neighbor. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-30 | D523, D524, D525, D526, [`phase-B03`](./phases/B03-skater-web.md) §8.14 |
| Which hazard is which — two of different kinds, or that someone said are different, each keep a mark and a page; the lake's list and the hazard's page say the same of who marked it, who confirmed it and when it was last seen; an answer about a lead drawn in the same report files no second one; a report names its hazards, and *Edit* adds one or takes one back; a hazard posted on its own can say when it was seen. Web and server; the phone's share is on B04's running list. Not yet tried in a signed-in app | 🟢 | built 2026-12-30 | D527, D528, D529, D530, D531, [`phase-B03`](./phases/B03-skater-web.md) §8.15 |
| The map tools — a tap on the lake is the spot tapped at any zoom, and a part of it is asked for by name; *south end* and *west side* shade the right place; a hazard's points can be dragged, added, taken out and stepped back, by finger, mouse or keyboard; an area closes only when told to; a stretch of shore can be short; sizes in words, a scale, place names and *Your location* on the maps things are placed on; a crossing goes on its ridge and is asked for after one is posted; a bay's page marks its bay. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-30 | D532, D533, D534, D535, D536, [`phase-B03`](./phases/B03-skater-web.md) §8.16 |
| What the report says, kept true and kept whole — looked-up weather and what was found at the launch follow a corrected day; the report names the launch; a thickness someone else gave is said to be theirs; the line for the next skater is never cut; a lake is found by its town; *Change lake* keeps the answers, and a track or photos that start their own report can be put back; an accident report says where and with what gear; the evening's end times include the morning. Web and server; the phone's share is on B04's running list. Not yet tried in a signed-in app | 🟢 | built 2026-12-30 | D538, D539, D540, D541, D542, [`phase-B03`](./phases/B03-skater-web.md) §8.17 |
| A posted hazard can be moved — whoever posted it can move or redraw it for a day, until anyone else has had a say, and it stays as old as it was; a moderator sees what it was before; a crossing is tied to its ridge, leaves the map with it, and goes along when it moves. Web and server; the phone's share is on B04's running list. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-30 | D543, D544, D545, D546, D547, [`phase-B03`](./phases/B03-skater-web.md) §8.18 |
| Which hazard is which, what the first left — a report's answer never counts for somebody else's hazard unless they say it's the same one, and the report asks; a hazard's mark is on its hazard at every zoom, and several in one place are one mark that asks which; the list, the page and the map say when a hazard was seen, and by whom, in one sentence; *Edit* is true about what leaving it undoes, and who sees a hazard is said before it's posted. Web and server; the phone's share is on B04's running list. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-30 | D548, D549, [`phase-B03`](./phases/B03-skater-web.md) §8.19 |
| What a look at the sheet and the map tools in a browser turned up — a zoom button takes every press; a stretch of shore ends where it was marked and goes out as far as it says; a part of a lake is called what's shaded, and placed readings stay on the map; one skate is less than a day, and times that can't stand say so; removing something names exactly what goes; "now" is now; a question nobody answered is stored unanswered; a GPS file lands anywhere on its panel; the phone and the website round where someone is to the same 100 m. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-30 | D553, D554, D555, D556, D557, [`phase-B03`](./phases/B03-skater-web.md) §8.20 |
| Units — one setting that shows every measurement in inches and miles or in centimeters and kilometers, and takes a thickness typed in either; shown as typed to whoever reads in that unit, and otherwise rounded to a step a person can picture, never across the thin-ice line; pushes in the reader's own, emails and the staff console in US units. Web, phone and server. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-30 | D558, D559, D560, D561, D562, [`phase-B03`](./phases/B03-skater-web.md) §8.21 |
| What moving a hazard left open — the spot where someone went through can be moved for a day by the person who reported it, and nothing is sent; a hazard's page says when its author moved it; a hazard others were folded into is drawn from every one of them, however deep, and marks that can't be drawn as one stay two; a crossing somebody says looks dicey says so, and never that it's healing; a button pressed twice to confirm stays under the finger; a stretch of shore opens as one again; a drawing stays when its kind changes; a map opened from a bay's page shows the bay. Web and server; the phone's share is on B04's running list. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-30 | D563, D564, D565, D566, D567, [`phase-B03`](./phases/B03-skater-web.md) §8.22 |
| What the checks still found on the report sheet — deleting a report says what stays on the lake's page, and its author can take back what they said about getting on; a photo from another lake always starts its own report; the weather on the report is the weather the sheet showed; exactly 2″ is asked what its warning will say; a town finds its lakes; a start that moves says so, and *Started* and *How long* keep to themselves; words on chips and questions are true of what was said; and on a phone nothing sits under the zoom buttons. Web and server. Owed: one function run on dev, in the plan. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-30 | D568, D569, D570, D571, D572, [`phase-B03`](./phases/B03-skater-web.md) §8.23 |
| Telling lakes of one name apart in a search — a lake's row says where it is and how big ("Lincoln, ME · 715 acres"): one town or two, else the county or two, else the states; what it is shows only where there's room. The same words on the search plate, its recents, the phone app's search and the report sheet. Web, server and phone app. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-30 | D573, [`phase-B03`](./phases/B03-skater-web.md) §8.24 |
| A county typed with a lake's name finds it — "Long Pond Kennebec" lists the Long Ponds of Kennebec County, under one in a town of that name; a county alone finds nothing, as a state alone. Core and the server; the library rows carry their counties after one run on dev (`bodyLibrary:backfillAll`) and the drift repair on production. Not yet tried on a deployment | 🟢 | built 2026-12-31 | D574, [`phase-B03`](./phases/B03-skater-web.md) §8.24 |
| A search lists inactive lakes under the active ones — the active lakes and bays, then the inactive ones under *Inactive lakes*: a group on the web's search plate, a labeled list in the report sheet's search, a labeled line in the phone app's map search; a row under the label no longer starts "Inactive ·". And a county typed beside a name reaches the inactive lakes there, as it did the active ones. Core, server, web and phone app. Not yet tried in a signed-in app, on a phone or on a deployment | 🟢 | built 2026-12-31 | D575, [`phase-B03`](./phases/B03-skater-web.md) §8.24 |
| Every lake and bay a search finds shows its shape — the web's search plate asks for the outlines of the hits it shows, in one more read cut from each lake's stored outline, and draws them at nearly the row's height (44 × 40, from 36 × 26; the row is no taller). A slot shows the kit's skeleton while its shape is fetched, and a pin is left only where there is none. Server and web. Not yet tried in a signed-in app or on a deployment | 🟢 | built 2026-12-31 | D576, [`phase-B03`](./phases/B03-skater-web.md) §8.24 |
| The report's map and the hazard form's, edge to edge — each fills its pane with the lake's name over it; it can't be zoomed or dragged off its lake; the buttons are where the main map has them, and one shows the whole lake; *Your location* is offered only to someone who may be there. A hazard takes photos from Google Photos, and its optional questions are open from the start. Web. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-31 | D600, [`phase-B03`](./phases/B03-skater-web.md) §8.25 |
| What two checks in a browser still found about hazards — a number on the map says *here* only of hazards that are; two of a kind are told apart everywhere they're listed; what a report said of somebody else's hazard is on the report, in *Edit* and in the delete question; marking open water shows the hazards that are up; *Is that the one you mean?* comes into view; a crossing in doubt looks it; the line that holds a hazard up says what was really said; and buttons stay under the finger. A big lake's launches are six and a search. Web and server, with some words on the phone app. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-31 | D601, D602, D603, D604, D610, [`phase-B03`](./phases/B03-skater-web.md) §8.26 |
| What people trying the sheet still ran into — a town typed finds the lakes in it whoever has reported there; the weather since a report counts only nights that have come; other skaters' ice is dated by the reader's day, and every answer reads in its own words; deleting a report says so and leaves its page; walking in is a note and not a warning; *When*'s answers each have their own *Reset*; photos dropped anywhere are taken; a lake's page shows what a report was called; an email to one person is in their units; the season's first skate counts a report that carries its track. Web and server, with the words on the phone app too. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-31 | D605, D606, D607, D608, D609, D611, [`phase-B03`](./phases/B03-skater-web.md) §8.27 |
| What two more checks in a browser still found about hazards — no press in a report moves the hazards it asks about, or the lots and launches, and an answer can be taken back; a ridge stays up while somebody's answer is on the crossing its author marked on it; a report says when its author has answered about a hazard again, and shows a moved hazard where it is now; a stretch of shore is said by how much of it and how far out; the hazards you flagged somewhere say what's been said of each since; *Remove point* stays by its point. Web and server, with some words on the phone app. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-31 | D612, D613, D614, D615, D616, [`phase-B03`](./phases/B03-skater-web.md) §8.28 |
| A browser that can't draw a map — the report and hazard sheets stay up and say what can still be done without it, where they threw the whole page away; a report posts without its map, and a hazard says it can't; the note says how to get the map back, and Sentry gets the browser's own reason. Web. Not yet tried by the tester who met it | 🟢 | built 2026-12-31 | D507, [`phase-B03`](./phases/B03-skater-web.md) §8.29 |
| A map that loses its graphics while it's up — it comes back by itself where it was, a half-drawn hazard with it, where it went blank and stayed that way or came back empty; if it can't, a note says the map stopped, with what can still be done and *Try again*; Sentry hears which. Web, the console's maps too, without the note | 🟢 | built 2026-12-31 | D507, [`phase-B03`](./phases/B03-skater-web.md) §8.31 |
| What the check after that still found about hazards — nothing that comes in moves the hazards a report asks about; the rest of the lake's can be shown, and the list says its order; *Yes, that one* can be taken back; the handle that moves a line keeps off its points; what a press opens comes into view; the lake stays in view as its map is zoomed or made smaller. Web, with some words in core. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-31 | D617, D618, [`phase-B03`](./phases/B03-skater-web.md) §8.32 |
| What you found getting on, in your own words — the line for the next skater is there once a launch or lot is chosen, and goes up by itself as a plain note when no chip fits; a problem that's none of the listed ones is *Something else* and has to say what; no problem is picked for you. Web, server and phone app. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-31 | D620, [`phase-B03`](./phases/B03-skater-web.md) §8.33 |
| Open water on a side of a big lake that never reached the map — 58 sides of 28 real lakes, Winnipesaukee, Moosehead and George among them, made no hazard when a report said they were open, and nothing said so; now they do. Four sides of Champlain and three of Lac Saint-François still don't, which is on the running list. Found by CI's random lakes. Core. Not yet tried on a deployment | 🟢 | built 2026-12-31 | D3, D210, [`phase-B03`](./phases/B03-skater-web.md) §8.34 |
| Latest scrolls as one page — one scroll bar, at the window's edge, moved by a wheel anywhere; the filters and the right column stay in view; nothing moves sideways but a row of photos; a report slides in and out, and nothing waits for it; a question on any card fits under the top bar, dims the whole window once and closes wherever you press outside it; a double press is one press. Web, the console's sheets and questions too. Not yet tried on a real phone, in Safari or in Firefox | 🟢 | built 2027-01-01 | D640, D641, D642, [`phase-B03`](./phases/B03-skater-web.md) §8.42 |
| Many lakes in one post — the limit of ten reports is said before the eleventh; a look from the shore is asked when they looked, and readers see when it was seen; every lake's tab counts the answers it still needs, and the line beside *Post* goes to the first; the row of lakes says how many there are, lists them all and takes the arrow keys; a lake's exact name comes first in a search; and a dozen small slips in the sheet. Web, with the search's order and some words in core and on the server. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-31 | D621, D622, [`phase-B03`](./phases/B03-skater-web.md) §8.35 |
| Where a hazard is, and who saw it last — "by" a place is kept for within about 500 ft of it, edge to edge, and past that a hazard says how far and which way, from its middle where a place is big; and one that somebody else saw says so, where it said nobody else had confirmed it. Web, with the second in the phone app too; nothing stored changed. Not yet tried in a signed-in app or on a phone | 🟢 | built 2027-01-01 | D680, D681, [`phase-B03`](./phases/B03-skater-web.md) §8.43 |
| What was left of the hazards after that — a track coming in or going, or a hazard begun and left, moves none of the ones a report asks about; deleting your own on a phone goes back one page; an edit put back has nothing to save; a report shows what its author wrote on its hazards, and tells them when they moved one and then took it off. Web, with a comparison and some words in core, and one optional field on the server. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-31 | D623, D624, [`phase-B03`](./phases/B03-skater-web.md) §8.36 |
| A report and its lake — a report lists every hazard its author marked there that day, names who else marked the same one, says how many more its lake has and when somebody went through the ice there lately; its lake's name and a row of links lead on to the lake; cards name the hazards too; *held* says whom and on what day; *Conflicting reports* and the ice words say what they mean; water seen open is *Open water*. Web, phone and server, with one optional field. Not yet tried on a real phone, or in a browser with its server | 🟢 | built 2027-01-01 | D655, D656, D657, D658, D659, D660, D661, [`phase-B03`](./phases/B03-skater-web.md) §8.44 |
| A lake too long for "the east side" — over 20 km the report sheet asks for a bay, a landmark or a spot on the map, not an end or a side; for open water and skim ice off a landmark the skater marks the water and how far it reaches; what they can't place they say in words; and the sheet says which answers go on the map and which don't. Web and phone, with the rules in core and one optional field on the server. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-31 | D625, [`phase-B03`](./phases/B03-skater-web.md) §8.37 |
| Latest's filter groups — under a filter a report can leave unanswered, Latest comes in groups: what gives the detail, then what doesn't; a thickness has one between for some readings under it, with both figures on the card; what's left out is counted, and a line says where a *Don't go* or thin ice is; a drive time with no home leaves nothing out and says why; *Today* and *Yesterday* are days on the reader's own calendar. Web, server and phone app, one optional field. Not yet tried on a real phone | 🟢 | built 2027-01-01 | D675, D676, D677, D678, [`phase-B03`](./phases/B03-skater-web.md) §8.45 |
| A flag is never lost, and a refusal says why — flagging something again for another reason is kept, a dangerously false report's email to staff included, and new words for the same reason are added to the note; the Inbox counts people, not flags; what the server won't take is said in its own words, never as the connection; a flag's note stops at its limit; *Not helpful* isn't offered on somebody you blocked. Web and server, two optional fields. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-31 | D645, D646, D647, [`phase-B03`](./phases/B03-skater-web.md) §8.38 |
| Photo flags, and taking a flag back — one photo can be flagged from where it's open, and "Not their photo" is a reason for it; *Flag* shows what you've sent, to take back until a moderator decides; adding to a flag counts the room that's left; signed out, a report's link names its lake and nothing else; a person is flagged with the same form; blocking says what it does and what they'll see, and their page has *Unblock*. Web and server, one new flag reason. Sending and taking back not yet tried in a signed-in app, and none of it on a real phone | 🟢 | built 2027-01-01 | D670, D671, D672, D673, D674, [`phase-B03`](./phases/B03-skater-web.md) §8.46 |
| Many lakes, the second pass — a post holds twenty reports; the next lake starts with how the last was seen and its day; a card says how thick the ice was found and how few times; somebody who only looked says *Don't go* or nothing of who it's for, and isn't asked how it was; a bay picked in the search is where the report's map opens and what its lists begin with; a lot with no name is told by where it is. Web and server, a little in the phone app, nothing stored changed. Not yet tried in a signed-in app or on a phone | 🟢 | built 2026-12-31 | D626, D627, D628, D629, D630, [`phase-B03`](./phases/B03-skater-web.md) §8.39 |
| Moderators and writers know what happened to hidden content — hiding something where it stands says so, with an Undo, and closes the flags on it; its writer is told, never why or by whom; a complaint shows a report's title and hazards; staff learn only that a flag about them waits. Web, server and phone app. Not yet tried on a real phone | 🟢 | built 2027-01-01 | D685, D686, D687, D688, D689, [`phase-B03`](./phases/B03-skater-web.md) §8.47 |
| A report's map: marks on their spots, and photos that open — going by key to a hazard the map doesn't show moves the map, where it used to slide every mark off its place; a report's numbered photos open from their pins and wear the same numbers in the report; a hazard opened from a report or the lake's own list is shown if it's off the map; the depth key hides no hazard, and on a phone is in the row along the map's foot; on a phone every lake opens at half height. Web only. Not yet tried on a real phone | 🟢 | built 2027-01-01 | D650, D651, D652, [`phase-B03`](./phases/B03-skater-web.md) §8.40 |
| A report's map over Latest — a report opened from Latest has its map as a picture: the lake, every hazard known there, the report's track with its credit, its photos by number, and where the ice was measured, which the map over the lake has too; a photo in the viewer says what it was taken near; pressing the picture opens the full map, and Back returns; who wrote a report, their title and their words come before the rest, and the ways on to its lake are at its foot; a phone's full map has no words over it, and the card says what's known of hazards. The maps are the web's; where a report's weather came from, behind an (i), is in the phone app too. Not yet tried on a real phone | 🟢 | built 2027-01-01 | D690, D691, D692, D693, [`phase-B03`](./phases/B03-skater-web.md) §8.48 |
| Ratings, comments and a flag's note behave — pressing a rating again takes it back, with its count, its points and a notice not sent yet; deleting a comment is asked in its own words and a deleted one says who deleted it; the second press of a delete has ten seconds, the console's too; what's half written in a comment, a reply, an edit or a flag is kept, and Esc leaves the words and not the report; the boxes grow, and say when a paste didn't fit. Web and server, one optional field. Not yet tried in a signed-in app or on a phone | 🟢 | built 2027-01-01 | D665, D666, D667, D668, D669, [`phase-B03`](./phases/B03-skater-web.md) §8.41 |
| Open water on the whole lake — *Where was the open water?* takes *The whole lake* for an answer, from anybody who wasn't on the ice, and a reader sees *Open water, the whole lake* wherever the report says what was seen; open water with no place still says only that. Web, phone and server, nothing stored changed. Not yet tried in a signed-in app or on a phone | 🟢 | built 2027-01-01 | D695, [`phase-B03`](./phases/B03-skater-web.md) §8.49 |
| No signal is said where people look — the offline notice has its own strip under the top bar, so an open report no longer covers it; a comment, a flag, a rating or a hazard's answer that's waiting says so, and that Gli has to stay open for it; it goes out as the person who sent it, however long the signal was gone; the browser asks before a reload or a closed tab loses one; a flag or a comment's delete on its way has *Close*, not *Cancel*; when whoever was signed in leaves, the page loads afresh, so nothing of theirs goes out as the next person; *Sign out* asks first with something unsent; an edit's form closed while it waits says that Gli will still try to send it. Web only. Not yet tried on a real phone | 🟢 | built 2027-01-01 | D700, [`phase-B03`](./phases/B03-skater-web.md) §8.50 |
| Report sheet leftovers — somebody who only looked isn't offered *Great*, *Good* or *Fair*, nor asked if they stepped on thin ice; the weather on the form and on the report is the same hour as it turned out; every list a bay puts in order says so; a hazard drawn with the form, moved and then taken off leaves its author the same line; the count at the head of a desk's tabs is two short lines; and a dozen small slips in the sheet. Web, core and the server, a little in the phone app, nothing stored changed. Not yet tried in a signed-in app or on a phone | 🟢 | built 2027-01-01 | D703, [`phase-B03`](./phases/B03-skater-web.md) §8.51 |
| Cards and Latest — a card with the thin-ice warning shows the range of everything its author found; on a phone a card uses the width it has; a page of Latest with very large posts loads in parts, and a post that can't be read keeps its place with *Try again*; a thickness is said one way on the card, the report, under a filter, in the warning and in the group's email; a card's title and words open its report; and a phone's little map opens on the bay they found the lake by. Web, server, email and a little in the phone app, nothing stored changed. Not yet tried in a signed-in app or on a phone | 🟢 | built 2027-01-01 | D704, D705, D715, D716, [`phase-B03`](./phases/B03-skater-web.md) §8.52 |
| Moderators read the whole report — what's typed in a report's main box is shown wherever staff judge the report and on its writer's own copy, and a post of several reports says which words are whose; news of a comment waits for its report to be back; a hidden hazard's page tells staff who hid it. Web, server and phone app. Not yet tried on a real phone | 🟢 | built 2027-01-01 | D706, D707, D708, [`phase-B03`](./phases/B03-skater-web.md) §8.53 |
| Finding a lake, and seeing its name — "Ft Pond" finds Fort Pond, and "Fort" a "Ft."; on a phone each result in the sheet's search has its name on a line of its own, so two bays of one lake can be told apart, and the sheet says the bay that was picked; a lake's name on the map moves for a hazard's mark instead of going missing; an ordinary post no longer says the server hasn't responded. Web, core and server, a little in the phone app, nothing stored changed. Not yet tried in a signed-in app or on a phone | 🟢 | built 2027-01-01 | D712, D713, D714, [`phase-B03`](./phases/B03-skater-web.md) §8.54 |
| A block tells nobody — "Blocked" on somebody's reports is for whoever blocked them, and a confirmer across a block is counted on a hazard's page without a name; staff still see who. Web and server, with the phone app following. Not yet tried on a real phone | 🟢 | built 2027-01-01 | D719, [`phase-B03`](./phases/B03-skater-web.md) §8.55 |
| Hide at once — something with hundreds of flags is hidden the moment a moderator presses it, and its flags close behind it, 25 at a time; *Restore* and *Undo* work meanwhile, and each sender is told once. And a spot changed to *The whole lake* in an edit takes its mark off the map, and the email to the skating groups warns for thin ice its author marked on the map, as the report's page does. Server, web and email, nothing to run. Not yet tried on a real deployment | 🟢 | built 2027-01-01 | D717, D718, D695, [`phase-B03`](./phases/B03-skater-web.md) §8.49, §8.56 |
| Saying where — the report sheet asks for the place first on every lake and how much of it last, and a thickness for its spot and no amount; *Skip* takes back what was just pressed, so open water nobody meant stays off the map; one place pressed after another says so, with both a press away; a card can have the last one's place in a press; a marked spot is said to be one; a bay that's picked comes into view. Web, core and the phone app, nothing stored changed. Not yet tried in a signed-in app or on a phone | 🟢 | built 2027-01-01 | D720, D721, D722, D723, [`phase-B03`](./phases/B03-skater-web.md) §8.57 |
| "By a skater", and a thumbs-down that isn't counted — a hazard whose reporter isn't named says it's by a skater, across a block, after a deletion and signed out alike; *Not helpful* across a block is the person's own and in nobody's count; staff read whose hazard it is on a report whoever they've blocked; the phone shows no number beside *Not helpful*; and the words on deleting an account say how reports, comments and hazards read after it. Web, phone app and server, one optional field and nothing to run. Not yet tried on a real phone | 🟢 | built 2027-01-01 | D730, [`phase-B03`](./phases/B03-skater-web.md) §8.59 |
| Photos near a hidden launch — when somebody hides where they got on, a photo the app placed within 150 m of there, of the lot they picked, or of either end of the track, is still in the report but has no spot on the map for other people, in the app and in the group email, and with no launch or track known no photo the app placed has one; a spot they picked on the map stays, and so does everything for them and for staff. A photo that carries its own location is on the map at the one spot it has, the track's or its own, or off it, and nobody can move it. With the switch off, the form keeps their line about a spot they placed on the report, and doesn't send it to the lake's page; turned off later, a line filed from this version on comes off and stays on the report. Web, phone app and server; four optional fields and one on the send, nothing to run. Not yet tried on a phone | 🟢 | built 2027-01-01 | D746, [`phase-B03`](./phases/B03-skater-web.md) §8.60 |
| Saying where, again — one more place left empty isn't sent, counted or stored, so "Smooth, north end" is never followed by all of the lake; from off the ice a thickness never says it held anyone; *Done* goes on to the next card, whose question, *Skip* and *Done* stay on the screen; the questions read as a person would ask them; and a place said anywhere on the sheet can be had again in a press. Web, core, server and the phone app, nothing stored changes shape. Not yet tried in a signed-in app or on a phone | 🟢 | built 2027-01-01 | D724, D728, D729, [`phase-B03`](./phases/B03-skater-web.md) §8.61 |
| Getting there — one report's line about the launch is said once under all it found; a put-in placed by hand takes a line in the skater's own words, kept on the report; a launch nobody named goes by the landmark it stands at or its side of the lake in words; the report offers "Lot plowed" as a plain note, and "Gate locked", "Not plowed" and "Lot full", which work as they do on the lake's page; it also offers the spots the map marks from reports and a lot right at the shore; and the map's "Tap again" is only where a press does something. Web, phone app and server, one optional field and one new value, nothing to run. Not yet tried on a real phone | 🟢 | built 2027-01-01 | D742 D743 D744 D745, [`phase-B03`](./phases/B03-skater-web.md) §8.62 |
| A spot that's never lost — told of a spot that didn't hold, pressing the button and giving the place is enough for its warning to go out; on the ice a spot with its place and no answer holds *Post* and says so; the map goes to whichever question is still open; a question's head covers none of its answers; what's asked about thin ice somebody was told of is about whoever was out there. Web and the phone app, nothing on the server and nothing to run. Not yet tried on a real phone | 🟢 | built 2027-01-01 | D748, D749, [`phase-B03`](./phases/B03-skater-web.md) §8.63 |
| New terms say what changed — somebody who agreed to an earlier version reads, above the terms, that they've changed and a line for each version since theirs; anybody we don't know agreed before sees the page as it was. Web and the phone app, nothing stored changes. Not yet tried on a real phone | 🟢 | built 2027-01-01 | D753, [`phase-B03`](./phases/B03-skater-web.md) §8.64 |
| Back keeps your place — a report's card over the map is where it was read to, and on a phone as high, when somebody comes back from a hazard; a hazard opened from a report says "Back to the report" and goes there; *Edit report* over Latest closes and saves to the same report over the same list, and *New report* closes to the page it was opened over; and a Latest card's small map shades the part of the lake its words name, a bay by its name. Web and one read on the server, nothing stored and nothing to run. Not yet tried on a real phone | 🟢 | built 2027-01-01 | D754, [`phase-B03`](./phases/B03-skater-web.md) §8.66 |
| Getting there, again — every launch and lot has one name, said the same on the map, in the list and in the report: the bay it's in, else a landmark, the town or its side of the lake, and two of one name told apart by what's there and never by a number; an answer to a finding leaves it where it was and shows as pressed; mud, a lot not plowed and a full one ask "Still true / Not any more"; "Somewhere else" is always offered on a phone; and a put-in from reports says so under a mouse. Web, phone app and server, nothing stored changed. Not yet tried on a real phone | 🟢 | built 2027-01-01 | D756 D757 D758, [`phase-B03`](./phases/B03-skater-web.md) §8.65 |
| What an answer is about — *Everywhere I tested* goes with the last of the readings it was said of, so a report never says it of one given afterwards, and the server drops it where nothing there was the author's own test; a measurement with a place and no number says it isn't on the report; a new card, and what a press moved, come into view; *Done* and *Skip* leave the sheet at what was answered, and *Skip* never goes round to one that was. Web, core and the phone app, nothing stored changes shape and nothing to run. Not yet tried on a real phone | 🟢 | built 2027-01-01 | D765, D766, [`phase-B03`](./phases/B03-skater-web.md) §8.68 |
| What's known, in a bay and in the report form — a hazard or a weak spot with any of it in a bay is in that bay's list, its count and its line for none, so a ridge across the mouth is never missing; the report form says no hazard is known only where the lake's page would, with an accident another report tells of and the spots that are weak every season in its words; and what hasn't been read, as on a phone with no signal, is never said to be none. Web, phone app and server, nothing stored changed and nothing to run. Not yet tried on a real phone | 🟢 | built 2027-01-02 | D760, [`phase-B03`](./phases/B03-skater-web.md) §8.69 |
| What's found at a hidden launch — a finding at a launch or lot a moderator has hidden is for whoever wrote it and staff, who are told so, and for nobody else to read or answer; and the question before one is taken back says what becomes of the line written with it. Web, phone app and server, nothing stored changed. Not yet tried in a signed-in app or on a real phone | 🟢 | built 2027-01-01 | D770, [`phase-B03`](./phases/B03-skater-web.md) §8.70 |
| A hidden launch, a lot and an edit — when somebody hides where they got on, a photo the app placed has its spot for other people only once the report says where that was, and a lot by itself isn't enough; and an edit that leaves it hidden never gives others a photo's spot they weren't sent. Server, one optional field on a photo and nothing to run. Not yet tried in a signed-in app | 🟢 | built 2027-01-02 | D762, [`phase-B03`](./phases/B03-skater-web.md) §8.72 |
| Every launch has a name of its own — no two launches or lots on a lake are called the same, and what nothing near tells apart is counted from a place with a name ("Second launch west of Treasure Island"); a lake's page and the report's form say how many launches they leave out and where those are, and keep the ones of most use; a name that stands for several docks says how many; and five small faults of the marks and the answers. Web, phone app, server and the staff console's map, nothing stored changed. Not yet tried on a real phone | 🟢 | built 2027-01-02 | D775, D776, D777, [`phase-B03`](./phases/B03-skater-web.md) §8.73 |
| The map gets to the lake, and its depths are there — a lake chosen in search is always framed, past a click, a tap or what's left of a scroll, and again where it's already open, and a real drag or zoom still takes the map; and depth contours and bands draw from zoom 9, where big lakes open. Web, and the phone app's contours; no tiles built, nothing stored and nothing to run. Lake Champlain opened wider than the contour tiles went, until the row below. Not yet tried in a signed-in app or on a real phone | 🟢 | built 2027-01-02 | D780 D781 D782, [`phase-B03`](./phases/B03-skater-web.md) §8.74 |
| The report sheet after the demo — three questions at the top that never fold, *How did you see it?* first, and a report from the ice needs all three to post from the website, which says so beforehand; *When* comes before *Thickness*; the accident's row asks "Did someone fall through the ice?" and sits before *Hazards*; opened before sunrise, the sheet shows yesterday; a taller description, even space around its photos, a crosshair where a click on the map places something, and the put-in switch only where there's a place for it to be about. Website only, at both widths; the phone app posts as before and follows later. Nothing stored changed. Not yet tried in a signed-in app or on a real phone | 🟢 | built 2027-01-02 | D783, D784, D785, D786, D787, [`phase-B03`](./phases/B03-skater-web.md) §8.75 |
| Launches on islands no road leads to — the import takes off a launch on a lake island with no road, path, bridge or causeway to shore, or only a ferry across that lake: 41 today. Sea islands, and islands we can't be sure of, keep theirs, and so does anything a person added or changed. Import and server. Takes effect when the put-ins are next loaded, on dev and then production; not loaded yet | 🟢 | built 2027-01-02 | D788 D789, [`phase-B03`](./phases/B03-skater-web.md) §8.76 |
| Champlain opens with its depths — the eleven biggest lakes have contour tiles from zoom 6, with fewer lines the farther out, and zoom 9 to 14 is byte for byte as it was. A new archive, uploaded beside the old one as `dev/bathymetry-20270102.pmtiles`; each app shows it once its archive setting names it and it's built again. Web, and the phone app's lines; nothing stored. Not yet tried in the phone app or on a real phone | 🟢 | built 2027-01-02 | D790, [`phase-B03`](./phases/B03-skater-web.md) §8.77 |

**Ruled out, project-wide** (the per-phase reasons are in the entries above): pulling GPS from
Strava (L7) · k-anonymity contributor gating (D58) · Fitbit as a provider (reopened 2026-12-20,
through Health Connect on the Android app only: [`backlog/partnerships.md`](./backlog/partnerships.md#founder-rulings-2026-12-20)) · Whoop as a provider in
either direction (no route data, no write API — checked 2026-09-20) · the `appConfig`
runtime-tuning seam · encoded-polyline transport · contours from GLOBathy rasters · true-sunset digest
timing (D173) · tasked commercial imagery · an always-on radar server · a social graph (D13) ·
anonymous posting · in-app safety guides (we link out) · an AI ice forecast or a "safe" badge (D3) ·
depth-derived freeze-up prediction (D69) · nearby-hazard push (D171) · a visible freshness meter (D3,
Phase 08).
