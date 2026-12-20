# Decisions log (ADR-style)

Running log of decisions we've made and *why*, so future-us knows the rationale.
Format: what we decided, the reasoning, and the date.

---

## D1 — Map-first, mobile-primary + web-secondary
**Decided.** Mobile (Expo/React Native) is the primary surface for field
reporting; web (TanStack Start) is secondary for planning/long-form.
**Why:** The core behavior (report live / just-finished, from the ice) is mobile.
Web serves the "big screen + keyboard" planning use case.

## D2 — Convex as the app database
**Decided.** Convex for reactive data (feeds, notifications, reports) and
file storage (photos).
**Why:** Real-time reactivity fits live reports/feeds; TS-native; batteries
included (files, geo). Not a geospatial DB for polygons — see D5.
**Amended 2026-07-26 (A01):** the geospatial *component* is no longer part of this — spatial queries
run on plain Convex tables + indexes. The batteries-included argument held for everything except
geo, where the component's read profile (∝ requested results, not returned ones) turned a wide
viewport into a crash. See D5.

## D3 — Safety-first, non-authoritative framing (product-defining)
**Decided.** The app never asserts ice is safe/good. Reports are named-peer
observations at a specific time+place. We only *contextualize* aging reports
(e.g. weather since the report). "Don't do it" reports are first-class.
**Why:** Ethics + liability. Preserves the community's existing safety culture.

## D4 — Reports attach to water bodies, with in-polygon hazard geometry
**Decided.** Reports are tied to a whole water-body polygon (OSM/NHD), *and*
users can draw points/lines/shaded areas *within* the polygon to mark specific
hazards. Water bodies/ponds are thought of as whole units; rivers as segments.
**Why:** Matches how skaters actually think ("the north half of the water body was
skateable") while still capturing localized danger.

## D5 — Geo stack: renderer + tiles + routing + data are separate concerns
**Decided (direction).** Mapbox/MapLibre render + geocode + isochrones; water-body
polygons come from OSM/USGS NHD (offline ETL into Convex); spatial logic via
Turf.js over our own index. No runtime PostGIS at our scale.
**Why:** Map SDKs don't provide queryable water-body *records*; we own the data
and the spatial queries.
**Amended 2026-07-26 (A01):** "spatial logic via the Convex geospatial component" became **our own
ladder-grid index** — one row per grid cell an object's bbox covers, in plain Convex tables
(`waterBodyCells` / `adminAreaCells`), with Turf.js still doing the precise refine. The component
indexed a single *point* per row and read roughly ∝ the results you asked for rather than the ones
it returned, so a wide sparse viewport blew Convex's 4,096-read cap — a crash that took two patches
before the mechanism itself was replaced. Owning the index means the read bound follows from
geometry. See [`phases/A01-read-path-durability.md`](./phases/A01-read-path-durability.md).

## D6 — Renderer: MapLibre GL (locked)
**Decided.** MapLibre GL is the renderer (web + React Native via `@rnmapbox/maps`),
with Protomaps (`.pmtiles`) tiles, **hosted OpenRouteService** isochrones, and
hosted geocoding. Full locked stack + cost rationale in `03-tech-stack-options.md`.
**Why:** BSD/open, no per-use renderer billing, no contributor token, and full
custom style JSON for the icy/FUI look. Mapbox is easier DX but proprietary,
billed per-use, and needs a token per contributor.
**Note:** we favor *hosted* free tiers over self-hosted infra for the surrounding
services — tiles are a static file, isochrones are rare + cached (see D35).

## D7 — Styling: Tailwind+shadcn on web, Tamagui on mobile, shared tokens
**Decided.** Web = Tailwind + shadcn. Mobile = Tamagui (no NativeWind — redundant
with Tamagui). Share a plain-TS design-token package consumed by both; share
Convex client, types, validators, and logic — **not** UI components.
**Why:** Cross-platform sharing is logic/data/tokens, not UI. Each surface uses
its native idiom.

## D8 — Expo for the mobile app
**Decided.** Expo (with EAS dev builds — needed for native map modules).
**Why:** Maps, background sync, push, and OTA updates are all much easier.

## D9 — Offline capture + later sync
**Decided.** Reports (incl. photos) can be drafted offline and upload when signal
returns; prompt the user to report once back in coverage.
**Why:** People skate in areas with no cell signal; live-while-skating often can't.

## D10 — Reward system is honesty-oriented, never rewards going out
**Decided (principle).** Rewards go to *honest reporting* — including "don't do
it" — with bonuses for photo evidence and "helpful" thumbs from requesters.
Never reward the act of skating/going onto ice.
**Why:** A reward for going out would incentivize skating marginal ice — unsafe.
**Resolved (see D17):** points are cosmetic/reputational only in v1.

## D11 — Home address is private; town optionally public
**Decided.** Home address is used only to compute drive-time filtering; stored as
a coordinate, visible to no one else. Users may optionally show their **town** on
their (public) profile. **Reports are always public** (D13) — there is no per-report
privacy level; the profile-privacy switch controls personal discoverability, not reports.
**Why:** Address is sensitive PII (where you live + when you're away).

## D12 — Location model: opportunistic + post-hoc, never live GPS
**Decided.** No continuous background/live GPS tracking, ever — leave that to
other apps/devices. Instead:
- **On app-open, grab the user's current location** (opening the app implies
  intent to report at/near their spot). If that location is near known hazards,
  prompt to confirm them then.
- **After a Strava (or other GPS provider) activity uploads,** use its path *post-hoc* to check whether it
  passed near/over/around known hazards and prompt accordingly.
**Why:** Preserves battery (cold + wind drains phones fast) and avoids creepy
always-on tracking, while still enabling hazard confirmation.

## D13 — Reports are always public; profiles are public or private (no social graph)
**Decided (2026-07-15, revised twice — see "Evolution" below).**
- **No follow/friend graph.** No follow, no mutual "friends," no follower-approval. A report is a
  report regardless of who made it, so there is no social layer to build.
- **Reports are ALWAYS public.** There is no per-report privacy level — no `just_me`, no
  `friends`/`followers`. Every report contributes to the shared map/newsfeed everyone in range
  sees; that *is* the app. If you don't want to share an observation with the community, don't
  post it (keep a private log in Strava/notes instead — a solo private log here would just recreate
  the anti-commons dynamic we rejected with the follow graph, for negligible benefit).
  - Reads are gated only by **moderation** (`moderationStatus`, D32) and **blocks** (below) — not
    by any visibility level.
- **Profile visibility (`public` / `private`).** This is the *only* privacy switch, and it governs
  **personal discoverability**, not reports:
  - **Public profile:** searchable by name; a browsable page showing name, photo, **town/state**,
    **bio**, **#reports / #comments**, **reputation score/class** (D50), and the user's full public
    report history.
  - **Private profile:** **name + photo only** — no bio/stats/history, and **not searchable**.
  - **A private profile's reports are still public and name-attributed** (D3): "private profile"
    means *you're not a browsable/searchable personage*, not that your activity is hidden. It is
    deliberately **not** a spot-secrecy valve.
  - **Minors (<18) are forced private** (see D41).
- **Blocks still exist** (D32): a block hides two users' content/profiles from each other — pure
  "stop showing me this person," no follow state to unwind.
**Why:** The app is a planning/reporting **commons**, not a social network. Flattening to
"public-or-don't-post" keeps the shared map maximally populated and the model dead simple. The one
real benefit of a social layer — knowing *whose* reports to trust — is served by an asymmetric,
public **trust score** (D50), not by friending or private tiers.
**Evolution.**
- *v1 (superseded):* a follow primitive (mutual = "friends"), 4 report levels
  (*Just me / Friends / Followers / Public*), follower-approval — with a "followers" tier as a
  spot-secrecy valve. Removed 2026-07-15: the secrecy valve is a net negative for a safety commons.
- *interim (superseded same day):* dropped to 2 report levels (`just_me` / `public`). Then removed
  `just_me` too — a private-only report is a thin use case that still withholds from the commons;
  "public or don't post" is cleaner. Reports now carry **no visibility field**; the `follows` table,
  `requireFollowApproval`, and the report `visibility` enum are all gone (see `06-data-model.md`).

## D14 — User-created (unmapped) locations allowed
**Decided.** Users can drop a pin / draw a water body not present in OSM/NHD.
**Why:** OSM/NHD miss small ponds, flooded fields, specific put-ins.
**Follow-up (must address before too long):** deduplication of user-created
locations that overlap each other or official polygons. Kept simple for now.
### Amendment + build (2026-07-24, Phase 08) — path-only; "draw" is gone
**Shipped**, and narrower than written above: a user-created body comes **only from a recorded GPS
path**, never a drawn shape. `waterBodies.create` takes a `gpsActivities` **`activityId`** and derives
the polygon server-side (`core/pathToBody.ts`), so *no freehand drawing, ever* is a **server contract**
rather than a UI convention. **Why the narrowing:** no path ⇒ no proof the person was there and no
scale/shape/location frame of reference — a hand-drawn blob is a claim, a skated track is evidence.
The follow-up dedup question above is answered by **D36**, also built this phase (match-on-create
scoring feeds the Phase 07 merge queue, which until now had nothing flowing into it).

## D15 — Hazard lifecycle (Waze-style time-decay + confirmation)
**Decided (defaults, tweakable).**
- **< 24h** since last confirmation → *fresh* (full strength on map).
- **24–72h** → *aging* (visibly lighter).
- **> 72h** → *stale* (heavily faded; hidden by default behind a "show older" toggle).
- A **"still there" confirmation resets the clock** to fresh.
- **"Gone" reports** (small threshold, e.g. 2 independent; later reputation-weighted — *the D50
  amendment of 2026-09-20 gives that its bounds*)
  **archive** the hazard (not hard-delete, so it can resurface if re-reported).
- Confirmation is **opportunistic** (per D12): on app-open near the hazard, when
  drafting a report on that water body, or via post-hoc Strava-path proximity.
**Why:** Mirrors Waze's proven model; ice changes fast so decay must be visible.

## D16 — Notifications are per-type toggleable
**Decided.** Every notification type (Strava/GPS provider ice-skate detected, bounty request on
a water body you skated, hazard-confirmation request, report you made was rated helpful, …) is
individually mutable in user settings.
**Why:** Avoid notification fatigue as the community grows.

## D17 — Reward points are cosmetic/reputational only (v1)
**Decided.** Points/badges are status only — no unlocks, no economy. Bonuses for
photo evidence + "helpful" thumbs from requesters. Never rewards going onto ice.
**Why:** Avoids building a real economy and avoids unsafe incentives.
**See D50** for the **trust score** — the reputation signal (corroboration + helpful marks)
that also stands in for the removed social graph (D13). It is subject to the same rule as
points: reputational/cosmetic only, never a safety weight.

## D18 — Real drive-time filtering via cached per-user isochrone
**Decided.** Filter by **actual drive time** from home, not straight-line radius.
Architecture that makes this cheap:
- Compute **one isochrone polygon per user** ("area reachable within N min drive
  from home") and **cache it** on the user record.
- Recompute only when the user changes **home** or **drive-time preference** —
  rarely. Not per report, not per map pan.
- Filtering = **point-in-polygon** (Turf.js) against the cached isochrone — same
  cost as a radius test.
- **Radius kept only as a defensive fallback** if routing is ever unavailable.
**Routing provider:** **hosted OpenRouteService** (free tier) preferred — calls
are rare + cached, so free-tier limits are ample and we avoid running a routing
server. Self-hosted Valhalla only if we ever outgrow ORS (see D35).
**Known v1 approximation:** we test the water body's location against the
isochrone, not the exact parking/put-in (often unknown yet). Refine with put-in
points later.
**Why:** Drive time is the right mental model ("how far am I willing to drive")
and the per-user-cached design removes the performance concern.

## D19 — "Weather since report" is descriptive, not predictive
**Decided.** For each aging report, show what the weather has *done* since the
skate time — peak temp, hours at/near freezing, hours of sun, total precipitation,
wind — from Open-Meteo history. Users draw their own conclusions.
**Why:** Supports judgment (D3) without asserting anything about current ice.
See `phases/10-weather.md` § 2 for the exact variable mapping (`04-integrations.md` § Weather for the sources).

## D20 — Map default framing: home when browsing, water body when on the ice
**Decided.** On app-open, after grabbing location (D12):
- If the user's location is **on/at a body of water** — inside its polygon or
  within a small shore buffer (~200m, to cover the parking/put-in) — **fit the map
  to that water body** (fill the screen with it) and surface its report/hazard
  prompt. This is the "I'm here to report" case.
- Otherwise, **center on home** (the planning/browsing case).
- If ambiguously near several, pick the **containing or nearest** water body.
- This sets only the **initial** framing; once the user pans/zooms, don't fight them.
**Why:** Opening the app while standing on Lake Morey should show Lake Morey, not
your house — matches the live-reporting intent behind grabbing location on open.

## D21 — Comments/conversations are v1 and nestable
**Decided.** Reports have threaded `comments` (nestable via `parentCommentId`; UI
caps depth). Comment **visibility inherits the parent report** (never wider).
**Why:** The email forums are fundamentally conversational (follow-ups, "how was
parking?"); the newsfeed references conversations.
**Ingestion nuance (Q8):** email replies must be classified **comment vs. new
report** (people reply to a report with their own report). Proposed: an **AI
classifier** over forum/email content routes each message. That AI runs on
email/forum data (not Strava), so it's **outside Strava's AI terms** — but the
ingestion itself remains legal-gated (Q8).

## D22 — Ice thickness captured as structured multi-readings
**Decided.** Optional `iceThickness.readings[]`: each a single value **or** range,
tagged **measured vs. estimated** (estimated = lower-trust), optionally located
within the polygon. Supports multiple test spots with different values.
**Why:** Real observations vary across a water body; a single number would lie.
Framed as one person's spot readings, never authoritative (D3).

## D23 — Report ice rating: keep BOTH coarse + tags
**Decided.** A coarse overall `skateQuality` (great/good/fair/poor, shown at the
top level) **and** detailed `iceTypes` / `surfaceTags`. Both optional.
**Why:** Quick-scan summary + drill-down detail. Neither is a safety verdict (D3).

## D24 — Trusted skated extent from GPS only; provider-agnostic activities
**Decided.** No manual "shade what you skated" UX. The **trusted** skated extent
comes only from a real GPS track on a linked activity. The architecture is
**provider-agnostic**: `activityConnections` + `gpsActivities` carry a `provider`
field and all six providers (Strava, Garmin, COROS, Polar, Apple HealthKit, Google
Health Connect) are v1-scoped.
- **Apply for ALL approvals in Phase 00** — Garmin/COROS/Polar partner reviews have
  weeks of lead time; don't let them gate later work.
- **Ship order within the GPS phase (fast-follow, not simultaneous):**
  **Strava + Apple HealthKit first** (covers most of the US alpha — Strava carries
  the write-ups/photos, HealthKit covers Apple Watch), **Garmin next** (watch GPS,
  and our fallback for map display — see below), then **COROS / Polar / Google
  Health Connect** as fast-follow.
- **Cross-user map display is ToS-gated (see D35 / `04-integrations.md`):** Strava's
  2024 terms restrict showing one user's Strava data to *other* users. We'll display
  a Strava-sourced GPS path publicly **only if the terms allow**; if not, we source
  the same path from a provider whose terms permit it (Garmin/COROS/Polar/on-device)
  and encourage users to connect that too. **Native reports never require a GPS
  path**, so we're never blocked from shipping.
- **Fitbit is not a v1 provider** (Health Connect doesn't reliably expose Fitbit GPS
  routes; many Fitbit users sync to Strava anyway) — logged as a possible future add.
**Why:** Only device-recorded GPS can be trusted for *where* someone actually
skated; hand-drawn areas can't. Multiple providers widen who can contribute.
**Why (also, D4 reconciliation):** the "north half was good" nuance is captured by
the GPS path (where they went) + the report's overall description, not a drawn area.

### Amendment (2026-07-24, Phase 08) — the flow inverted: we record, then push
The **core claim above survives unchanged** (trusted extent = a real GPS track; no hand-drawn areas;
provider-agnostic storage), but the *plumbing* is now the opposite direction, because the **L7 read
of Strava's post-Nov-2024 terms** killed the pull model:
- **The "cross-user map display is ToS-gated / we'll display a Strava path publicly if the terms
  allow" bullet is RESOLVED — they don't allow it.** Strava data provided by a user may only be shown
  *to that user*, publicly-viewable or not, plus a blanket AI/ML ban. So **Strava *pull* is shelved
  indefinitely**: it can never legally feed the water body map, a heatmap, or a path on a public report.
- **The first A-input is our own `native` recorder**, not a provider. A track we record is
  first-party Developer Application Data, so aggregating it, drawing it on public reports, and later
  heatmapping it are all legal with **none** of Strava's restrictions. The binding privacy constraint
  moved from Strava to **us** (→ **D58**, L14).
- **Strava's role flips to *push* only** (`activity:write` — the user's own skate to their own
  account). It's the adoption lever ("record once, keep your Strava stats"), not a data source.
- **The remaining five providers stay deferred adapters**, unchanged in intent: each is an incremental
  A-input into the same normalized `gpsActivities` shape (L8 per-provider ToS at integration time).
  **The "apply for Garmin/COROS/Polar partner programs now" instruction still stands** — approvals
  take weeks and would otherwise gate the fast-follow.
- **Fitbit remains a non-provider.** Unchanged.
See [`phases/08-native-capture.md`](./phases/08-native-capture.md) and L7 in
[`08-legal-feasibility-checklist.md`](./08-legal-feasibility-checklist.md) for the full read.

### Amendment (2026-11-06, B01 skater web) — Garmin is designed in, disabled at launch; GPX takes its place
The founder wants a Garmin skate as a starting point for a new report, and considers it an important feature, but it
will not ship with the MVP: the adapter still waits on its partner application and terms review. So the design shows
Garmin **disabled, marked "Coming soon"**, on New report's Which Lake? view and in Settings › Reports and tracks, and
**GPX import** is the working way in until then. Connected accounts at launch means Strava alone, through its push
(`activity:write`) as above. Strava and Garmin appear with their official marks, not lettered tiles.

### Amendment (2026-12-20, founder) — Fitbit reopened through Health Connect; no activity-type filter; the ship order superseded
The founder's rulings of 2026-12-20 on watch imports, recorded with the checks that led to them in
[`backlog/partnerships.md`](./backlog/partnerships.md#founder-rulings-2026-12-20). The text above and
its earlier amendments stay as the record of what was decided then; this amends them.
- **Fitbit and Pixel Watch are reopened as a provider, through Health Connect on the Android app
  only.** This reverses the "Fitbit is not a v1 provider" bullet and the 2026-07-24 amendment's
  "Fitbit remains a non-provider". The Google Health API, the Fitbit Web API's successor, is ruled
  out: its restricted scopes need a paid third-party security assessment every year. Health
  Connect's approval prompt for each route is accepted, because nothing from a watch is published
  until the skater completes a report by hand.
- **Activities are not filtered by the provider's activity type.** Any activity whose track is on a
  known lake in the winter months counts, whatever it was recorded as. Many Garmin devices have no
  ice-skating activity, so people record a run or a cross-country ski and relabel it later. The
  winter months are the season window: an activity counts from when the sentinels trigger the
  imagery until we end our season (A06i's season watch; which fields mark those two moments is
  in the backlog note's *Open design points*). The window decides only which activities we keep,
  never anything about the ice (D3).
- **A delivered skate may start a report from a notification**, as well as from New report's Which
  Lake? card (the 2026-11-06 amendment).
- **The ship order above is superseded as a plan** by the backlog note's build order, which is still
  a proposal for the founder. The Garmin application is ruled to go in after the cutover, once
  `skate.report` serves production; today the address serves the dev site, titled "[Dev] Gli" and
  hidden from search.

**Why:** in the founder's words, what matters is that someone was on the ice and saw things worth
reporting. The September reason for leaving Fitbit out had no source, and Google's own pages, checked
2026-12-19, no longer support it: the Google Health app writes exercise routes to Health Connect.

## D25 — Units, edits, comment depth (housekeeping)
**Decided.** (a) Store **metric internally, display imperial** (US crowd).
(b) Report edits are **last-write-wins** with `updatedAt` — no version history in v1.
(c) **Cap comment nesting at 2–3 levels** in the UI (data model allows deeper).
**Why:** Simplest choices that fit the audience and v1 scope.

## D26 — Auth: Clerk
**Decided.** Use **Clerk** for auth (not Convex Auth), across Expo + web, wired to
Convex.
**Why:** Batteries-included UI, social login, works on both surfaces, generous free
tier — fastest path to a friends alpha.
**Implementation note (identity split).** Clerk owns the auth user; we own a **`profiles`**
table (renamed from the data model's `users`) that mirrors it, tied by
`profiles.clerkUserId` = Clerk `identity.subject`. Every other entity references a user by
their `profiles._id`, never a Clerk id. `convex/auth.config.ts` registers Clerk as the
Convex identity provider (needs the `CLERK_JWT_ISSUER_DOMAIN` deployment env var + a Clerk
JWT template named `convex`); `convex/profiles.ts` provisions the row (`upsertFromClerk`,
idempotent, enforces the 16+ gate and username uniqueness). The security boundary is the
Convex function (D37), which resolves the caller's profile and gates on `status`/`role`
server-side — not the deployment.

## D27 — Web hosting: Vercel
**Decided.** Deploy the TanStack Start web app on **Vercel**.
**Why:** Founder preference; first-class deploy target for the web stack.

## D28 — App navigation: Map + Newsfeed as co-primary pages
**Decided.** Two top-level pages — **Map** (default, spatial) and **Newsfeed**
(chronological, cross-water-body, in-range, temporary radius expansion) — plus
create/detail/profile flows. Route structure documented in `00-vision.md`.
**Why:** Newsfeed serves the "where's the community been lately?" browse/inspiration
need that body-by-body tapping doesn't.
**Web refinement (D47):** on web these two stay top-level, but **Report and Bounties are
folded into them** (report surfaced on both; bounties on Map) rather than getting their
own top-level routes — see D47. Mobile keeps its five tabs.

## D29 — Observability: Sentry (errors/crash) + PostHog (analytics/flags)
**Decided.** **Sentry** for crash/error/performance monitoring from day one
(mature Expo/React Native + web support, symbolication, generous free tier).
**PostHog** for product analytics, feature flags, and session replay — added when
we want usage insight (also OSS, generous free tier). They overlap only partially:
Sentry owns native crash quality; PostHog owns product analytics.
**Why:** A field app used cold/offline needs early crash visibility. Both are
open-source with free tiers, matching the project's ethos and cost posture (D35).
**Session-replay gating (minors + location — resolves review item #1):** PostHog
**session replay ships OFF** initially, and is **never recorded for minors** by
construction. Mechanics:
- Everyone is 16+ (D41), so the population is 16+; the sensitive slice is **under-18
  (`isMinor`) users** plus the fact that this is a *location* app.
- Initialize PostHog **with recording disabled** (`disable_session_recording: true`);
  analytics *events* (counts) are fine for everyone. Only **`startSessionRecording()`
  after the user resolves AND `isMinor === false`** — so a minor's session is never
  captured even if replay is later enabled. This is a few lines, gated on the Convex
  user record; the only nuance is that PostHog usually inits at boot before the user
  loads, so start recording *after* auth resolves, not at init.
- When replay is eventually turned on for adults, run it with input/text **masking**
  on (`maskAllInputs`, mask location UI) so coordinates/PII don't leak into replays.
- Update this notice/PRIVACY.md before enabling replay in production.

## D30 — Offline capture & sync mechanics (Expo)
**Decided.** Implement D9 with a small, purpose-built draft queue — **not** a full
offline-first replication engine (WatermelonDB/PowerSync/Replicache are overkill;
our offline surface is only the user's *own* unsent drafts).
- Persist draft reports to **expo-sqlite** (or MMKV); persist captured photos as
  files via **expo-file-system**.
- Detect reconnect (NetInfo / `expo-network`); on reconnect, flush the queue:
  upload photos to Convex storage → call the create mutation.
- Each queued draft carries an **idempotency key** so retries never double-post.
- Prompt the user to submit pending drafts once back in coverage (D12).
**Why:** Convex has no durable offline mutation queue out of the box; a narrow
queue is simpler, debuggable, and battery-cheap.

## D31 — Image optimization on upload (client-side)
**Decided.** Resize/compress photos **on-device before upload**, not after. Convex
file storage has no built-in transforms — so we do it client-side:
- Mobile: **`expo-image-manipulator`** — downscale to ~2048px long edge, JPEG
  ~q0.7, plus a ~400px **thumbnail**.
- Web: canvas / `browser-image-compression`, same targets.
- Store both the optimized full image and the thumbnail in Convex storage.
**Why:** Smaller uploads sync faster/cheaper over weak field signal (battery +
D9), cut Convex storage cost, and need no extra service. Revisit Cloudflare Images
only if we later need on-the-fly variants.

## D32 — Content moderation, abuse reporting & safety enforcement
**Decided.** As a public user-generated-content app, we build basic safety tools:
**block/mute** other users, **flag/report** a report, comment, photo, or user for abuse,
and a lightweight **takedown/hide** path for moderators (founder initially). A dangerously
false "the ice is great!" report is a *safety* issue, not just spam — flagging must be
prominent.
**Why:** Required for any public community; interacts directly with the safety-first
principle (D3). Data model adds `blocks` + `contentFlags` and moderation status
on user-generated content.
**Note (no social graph, D13):** with follows removed, a **block** is pure "hide this
person's content/profile from me and mine from them" — there is no friendship/follow state
to also tear down. Block/mute ship in **Phase 03** alongside comments + flagging.

## D33 — Account lifecycle: deletion, retention, export
> **Amended by [D62](#d62--account-deletion-a-30-day-grace-window-and-three-buckets-rather-than-two-a03-amends-d33) (2026-07-27, A03).** The *decision* below stands; its **premise** does not.
> "There's no private content to selectively remove" was true before Phase 04 added `homeCoord` +
> isochrones and Phase 08 added raw GPS paths + OAuth tokens. Deletion now uses **three buckets**
> (erase private / anonymize the public record / keep-but-sever published tracks), runs after a
> **30-day grace window**, and the export **embeds photo bytes** rather than the URLs implied here —
> a URL into our storage dies at the moment an export-then-delete needs it.

**Decided.** Users can **delete their account** and **export their data**. On
deletion we **anonymize** their past reports/comments (author replaced with a
"deleted user" tombstone) rather than hard-deleting the content, preserving the
community's historical ice record. Since **all reports are public** (D13), there's no
private content to selectively remove — every report is anonymized-not-erased uniformly.
Full policy wording waits on legal (Q10), but the product behavior is decided now.
**Why:** Privacy/PII obligations (D11) and user trust; but community value lives in
the report history, so anonymize-don't-erase is the default.
**Export format:** a **JSON bundle** of the user's own data (profile, reports,
comments, hazards created, connections metadata — *not* secrets/tokens) plus
their uploaded **photo files**. JSON is the right call: machine-readable, matches the
TS stack, trivially generated from Convex, and easy to extend — no need for a
heavier/standardized format at this scale.

## D34 — Accessibility & theming (high-contrast + dark mode)
**Decided.** Two first-class themes: a **high-contrast / bright outdoor** mode for
readability in glare on sunny ice days, and a **dark mode** for evening planning at
home. Meet baseline accessibility (WCAG AA contrast, dynamic type, screen-reader
labels) — the FUI aesthetic (00-vision) must never cost legibility.
**Why:** The core use happens outdoors in bright sun with cold hands; readability
is a safety feature, not a nicety.

### D34 amendment — the theme is a *preference*, not just an OS reading
**Decided.** Three stored values — `system` (the default), `light`, `dark` — resolved
against the OS only while the preference is `system`. An explicit choice outranks the
OS from then on, and **`system` stays selectable** so the choice is reversible.
- **One source of truth per app.** The union, the type guard, the `system → light →
  dark` cycle, and the resolution rule live in `@skating/design` (`themes.ts`), so the
  two surfaces cannot drift into `'auto'` vs `'system'`. Mobile reads it through
  `ThemePreferenceProvider`; nothing else may call `useColorScheme()` directly — the
  map did, and would have kept following the OS while the rest of the app followed the
  user.
- **Persistence:** web is `next-themes`' `localStorage['theme']`; mobile is a row in
  the existing `skating-prefs.db`, read **synchronously** so a dark-mode user never
  gets a white first frame.
- **Web's toggle cycles three states** rather than flipping two. The two-state version
  started at `system` and had no way back to it, so "follow my OS" was a setting you
  could only lose. Mobile shows the same three flat on the You page.
- **Clerk** takes its palette as a prop, not from CSS, so `<ClerkProvider>` is given an
  `appearance` built from our tokens. Driven by `appearance.variables`, **not**
  `@clerk/themes`, which depends on `@clerk/shared@^3` and would reintroduce the exact
  version conflict `apps/web`'s local `^4` pin exists to prevent.
- **Known divergence:** `app.config.ts` keeps `userInterfaceStyle: 'automatic'`, so the
  native splash screen and OS-drawn pickers still follow the device even when the app
  is overridden. Forcing that to a fixed style would break the *other* two thirds of
  users to fix a frame of splash for the few who override.
**Why:** Following the OS is right for almost everyone and wrong for the people who
care most — and an override you can't undo is a worse trap than no override at all.

## D35 — Cost posture / hosting philosophy
**Decided.** Prefer **Vercel-hostable + hosted free-tier** services over
self-hosted infra. Accept a small paid bill for convenience: the target is to stay
**under ~$100/mo at ~1000 active users / ~600 reports+comments per month**, which
the current stack does comfortably. Concrete consequences:
- **Hosted OpenRouteService** for isochrones instead of self-hosted Valhalla (D18) —
  no routing server to run; calls are cached per user so free-tier limits are ample.
- **Protomaps** kept (it's a *static `.pmtiles` file* on a CDN/R2, not a server —
  low-ops **and** unmetered, so it beats metered tile APIs at our scale).
- Avoid standing up multiple self-hosted services just to stay free; if free-tier
  juggling gets burdensome, pay for the turnkey option instead.
- **Later:** a "Buy me a coffee"-style optional contribution, never paywalled
  features (the vehicle is Q14; `00-vision` § What this app is not).
**Why:** Founder-funded passion project; developer time is the scarce resource, so
trade a few dollars for less ops toil.

## D36 — Water-body dedup: match-on-create + soft-tombstone merge (resolves Q12)
**Decided.** Dedup of user-created locations (D14) is mostly *prevention* at
creation time, with a light merge path for the rest. **The cheapest dedup is the
one that never creates the duplicate.**
- **Match on create:** before writing a new `waterBodies` row, prefilter nearby
  candidates (bbox + geospatial-nearest on `centroid`) and score with Turf.js —
  `booleanPointInPolygon` for a dropped point, **IoU** (`area(intersect)/area(union)`)
  for a drawn polygon, plus normalized **name similarity** as a booster. Show
  ranked matches ("attach here?"); creating new requires an explicit "None of these."
- **Thresholds (tunable):** point-in-polygon → strong; polygon IoU ≥ 0.5 →
  suspected, ≥ 0.9 → near-certain; centroid < ~75m (small/point bodies) → suspected;
  name similarity ≥ 0.8 bumps a tier.
- **Classify on create:** stamp `dedupStatus`; overlaps with official OSM/NHD prefer
  attaching to the official body.
- **Merge = re-point + tombstone:** pick a survivor (official `source` beats user;
  else more reports / earlier / better geometry), **re-point child `reports` /
  `hazards` / `bounties`** to it, then soft-tombstone the loser
  (`dedupStatus: merged`, `mergedIntoId` → survivor). Never hard-delete — reuses the
  archive/anonymize pattern from D15/D33 so old refs resolve and bad merges reverse.
- **Rivers are reaches, not areas (D4):** compare linear bodies by buffered-line
  overlap / Hausdorff distance along the reach, **not** IoU.
- **Re-ETL overlap:** when a later OSM/NHD import overlaps a user body, run the same
  scan — flag, or auto-merge user→official at high confidence (official survives).
- **Staged rollout:** v1 = match-on-create + a **moderator review queue** (reuses the
  D32 moderator role) with a manual merge button. Later = auto-merge only very-high-
  confidence pairs + community "same place?" confirmations (Waze-style, cf. D15).
**Why:** No clustering infra needed at our scale; the UX prevents most dups and the
merge reuses patterns already in the plan (soft tombstones, moderator queue,
reputation-weighted confirmations).
### Build note (2026-07-24, Phase 08) — the producer finally exists
Match-on-create shipped: `waterBodies.findMatchCandidates` (bbox + geospatial-nearest prefilter →
`core/dedup.ts` scoring over the *existing* `geometry.ts` primitives — no new geodesy) stamps
`dedupStatus` / `duplicateCandidateIds`, and creating new requires an explicit `confirmedNew`. This
is what the **Phase 07 merge queue** has been waiting for — it shipped in 07-1 with nothing flowing into
it. **One schema amendment:** `DEDUP_STATUSES` gained **`near_certain`**; the thresholds above always
described three tiers but the enum had two, so the top tier had nowhere to go. `listDedupCandidates`
surfaces both, near-certain first, and a flagged body stays **listed** (D3 — hiding it would pull
every report and hazard filed against it off the map on a machine's guess). The **re-ETL overlap scan**
and **auto-merge + community confirmations** remain deferred, as staged above.

## D37 — Admin/moderator surface: gated `/admin` in the web app (not a separate app)
> **Amended by [D429](#d429--moderators-read-and-answer-support-with-everything-that-rides-on-the-read-b06-amends-d37) (2026-12-14, B06).** Support is no longer admin-only: moderators
> read and answer the Support lane, with everything that rides on its read (People's *Appeals open*
> lane, appeal text, the Overview's and Metrics' support counts). Role-granting and the tuning
> surface stay admin, and so does the verb that erases a support conversation.

**Decided.** The operator experience (moderation + app administration + support) is a
**role-gated `/admin` route tree inside the existing TanStack Start web app** (D1/D27),
**not** a second application.
**Why:**
- The web surface exists precisely for the keyboard/big-screen tasks (D1); moderation
  (reading flag context, comparing duplicate polygons on a map, writing ban reasons) is
  exactly that. It's the web app's natural second job.
- **Zero new infra**, which is the cost posture (D35): a separate app duplicates the
  Vercel project, Clerk config, CI, and Convex wiring to serve *one* operator (founder)
  at launch. Not justified.
- **The security boundary is the Convex function, not the deployment.** Every admin
  capability is a Convex function that hard-checks the caller's `role` server-side; a
  separate frontend adds no real isolation. Never trust the client for authorization.
- Operators need the same context members see (report, thread, map) **plus** extra
  actions — sharing the app reuses those components instead of rebuilding them.
**Role model.** Expand `users.role` from `member | moderator` to
**`member | moderator | admin`**. **Moderator = the full content + community-safety
toolkit:** flags, takedowns, water-body merges/rejections, `curatedBoost`, `bodyFeatures`
promote/demote, per-action posting restrictions (D57), **and ban/suspend/unban**. **Admin
⊇ moderator**, and the admin-only line is drawn at exactly three things: **role-granting,
support/PII (the support inbox), and the constants/tuning control-room** (editing the
magic-number levers). *(Refined 2026-07-23: the original split reserved bans and curation
for admin; in practice a moderator handling a hateful account needs to suspend it without
escalating, so those moved to moderator — while role-granting, PII, and the tuning
surface stay admin so volunteer/external moderators never get the keys to the app's
identity, private data, or safety constants.)* Role-granting is admin-only and audited.
**Model additions (see `06-data-model.md`):**
- **Ban/suspend state on `users`:** `status` gains `suspended | banned`
  (+ `statusReason`, `suspendedUntil`, `moderatedByUserId`). Source of truth in Convex
  (every function gates on `status`); **also lock the account in Clerk** so no new
  session issues (belt + suspenders). A ban preserves the account for appeal/reversal —
  distinct from D33 deletion, which scrubs PII.
- **`moderationActions` audit log** (who/what/why/when) — essential for multiple mods,
  appeals, and reversals; mirrors the never-hard-delete/reversible ethos (D15/D33).
- **User-created water-body review:** `waterBodies` gains a `reviewStatus`
  (`pending | approved | rejected`) for `source: user` bodies — distinct from
  `dedupStatus` (D36 handles *duplicates*, not *approval*). Default **auto-visible +
  review-after** (a skater on unmapped ice shouldn't wait on a human — cf. the
  don't-block-shipping instinct in D24); mods can reject/merge later.
- **`supportTickets`** — a lightweight in-app table + admin inbox, not Zendesk (D35);
  auto-captures context (userId, app version, device, recent Sentry event) an email can't.
**Surface = work queues, not pages:** flag queue (with **`unsafe_false_report` pinned to
a priority lane** — a dangerously false "ice is great" report is a *safety* incident per
D3, not FIFO spam), water-body review queue (D36 merge + user-body approve/reject on a
map), user admin (search/history/ban/suspend/role), support inbox, and a dashboard
(open/safety-flag counts, pending bodies, recent actions; later links to PostHog/Sentry
per D29).
**Scope.** Lands in **Phase 07** (the operator/moderation phase — the founder-facing back
office; see `07-roadmap.md`).

## D38 — Transactional email: Resend + React Email
> **Amended by [D436](#d436--the-support-lanes-staff-email-is-hourly-at-most-and-goes-to-every-staff-member-b06-amends-d38) (2026-12-14, B06).** Support no longer emails the founder on every
> new ticket: the Support lane emails every active moderator and admin at most once an hour, and
> safety tickets at once. The "generous free tier" reasoning below is history: Gli's Resend team has
> been on Pro since 2026-12-14.

**Decided.** **Resend** is the transactional email provider; email templates are authored
with **React Email** (`react-email` ≥ 6, which ships the components itself — every
`@react-email/*` component package was deprecated in 2026; `@react-email/render` stays the
renderer. Amended 2026-09-18, PR #68). Sent from **Convex actions** (Node
runtime) via the Resend SDK/API; API key lives in Convex env vars (never client-side).
**First use — operator alerts (D37):** email the founder on every **new
`supportTickets` row**, and on any **safety-priority** item (`unsafe_false_report` flags,
`category: safety` tickets). Without this, tickets pile up unseen — email is the founder's
actual inbox of record. Alert emails deep-link into the `/admin` queue.
**Why:**
- Resend is developer-first with a **generous free tier** (fits D35's cost posture) and
  is the natural pairing with React Email (same authors).
- **React Email** = author templates as React/TSX with a live preview — same idiom as the
  rest of the TS stack (D7), and templates can share the design-token package.
- Convex actions already hold the other server secrets (D24/integrations); email send is
  just another server-side action.
**Boundaries.** Resend is for **app transactional/operator** mail. **Clerk still owns auth
emails** (verification, magic links, password reset — D26); we don't duplicate those.
User-facing product email arrived in **A08 PR 3** (D174): the digest-class types over Resend
with a one-click unsubscribe; the inbox (D167) stays the primary channel and mail is a transport
over the same rows. *(This paragraph said "stays deferred" until 2026-09-20.)* The operator half
was wired alongside the D37 admin surface in **Phase 07**.

## D39 — Monorepo tooling: Turborepo
**Decided.** The monorepo is a **Turborepo** workspace (pnpm workspaces underneath),
with the shared `packages/*` (design tokens, Convex client, types/validators, logic)
and the two `apps/*` (Expo mobile, TanStack Start web) as workspace packages.
**Why:** Turbo's task graph + remote/local caching makes `lint`/`typecheck`/`test`/
`build` fast and incremental across packages, and it's the idiomatic choice for a
TS monorepo sharing logic/tokens across surfaces (D7). No custom build orchestration
to hand-roll.
**Consequences:** one root `turbo.json` defines the pipeline; CI (D40) runs Turbo
tasks and reuses the cache; each package owns its own `package.json` scripts.
*(Amended by D236, 2026-11-07: `packages/guards/turbo.json` overrides `test` to
`"cache": false` — a test that reads the whole repo cannot be hashed, so it must not be
cached. It joins `packages/convex/turbo.json`, which already overrode this task's outputs.)*

## D40 — Testing & CI: Vitest everywhere, layered strategy
**Decided.** **Vitest** is the test runner across the whole monorepo, with as much
coverage of *both apps' logic* as we can get. The strategy is layered so effort lands
where bugs are most costly (spatial math, visibility, safety):
- **Unit / logic (the bulk):** Vitest over the shared `packages/*` — visibility
  resolution (D13), dedup scoring/IoU (D36), isochrone point-in-polygon (D18),
  hazard-freshness derivation (D15), unit conversion (D25), the "weather-since"
  reducer (D19). Pure functions, no I/O — fast and deterministic.
- **Property-based tests (`fast-check`)** for the gnarly invariants where
  example-based tests miss edge cases: visibility resolution (never wider than the
  report's setting; blocks always win), dedup IoU thresholds, point-in-polygon near
  boundaries. High value given these are *correctness- and safety-sensitive*.
- **Convex functions:** **`convex-test`** (Vitest-based) to exercise queries/mutations
  against an in-memory Convex — auth gating (every admin fn checks `role`, D37),
  idempotent offline sync (D30), re-point-on-merge (D36).
- **Web components:** Vitest + `@testing-library/react` + jsdom for the shadcn/Tailwind UI.
- **Mobile:** Vitest for all RN *logic/hooks* (the shared logic already lives in
  `packages/*`, so most of it is covered there); component-level RN testing via
  `@testing-library/react-native`.
- **End-to-end (added as flows stabilize):** **Playwright** for web; **Maestro** for
  the Expo app (lighter than Detox, great for the offline-capture → sync flow, D9/D30).
**CI (GitHub Actions):** on every PR run **`pnpm lint`** (Biome, D46), **`pnpm
check-types`** and **`pnpm test`** (both via Turbo, so they cache — D39; the one
exception is `@skating/guards#test`, uncached by D236), publish
**coverage** (uploaded as an artifact now; Codecov later) with a ratcheting threshold
on `packages/*` (start realistic, only ever raise it), and gate merges on green. Add an
EAS build + `expo-doctor` check and a Convex deploy-preview later. Type-check counts
as a test tier — strict TS is the cheapest bug filter we have.
**Realized (Phase 00):** `@skating/core` is the first package — pure logic (units,
visibility resolution, hazard freshness, weather-since) at **100% coverage** with
example + `fast-check` property tests; the CI workflow (`.github/workflows/ci.yml`)
runs the three checks on Node 22.
**Why:** A field safety app that runs cold/offline can't lean on manual QA; the
spatial + visibility + safety logic is exactly what property tests and `convex-test`
are good at. Vitest keeps one runner/config idiom across the stack (matches D7).

## D41 — Minimum age 16; minors get private profiles and are read-only (interim)
> **Amended by [D294](#d294--the-minimum-age-is-18-nobody-under-18-holds-an-account-amends-d41) (2026-11-22).** The minimum is **18**, so no new account is a
> minor. The under-18 mechanics below stand in the code, unreachable by a signup.

**Decided (mechanics revised 2026-07-15 alongside the D13 "reports are always public" simplification).**
- **Minimum age is 16.** Under-16 accounts are not permitted. **We collect the user's
  date of birth at signup** and *derive* the age gate (≥16) and minor status (<18) from
  it (age math in `@skating/core`; stored as `profiles.dateOfBirth`). 16 lets the
  occasional independent teen skater participate without pulling us into full
  child-directed-service obligations; the realistic user base is overwhelmingly adults.
- **Minors (<18) cannot post public reports — and since all reports are public (D13), minors are
  effectively read-only** (they can read reports and plan; they can't create reports). Enforced at
  the trust boundary: `reports.create` rejects a minor author (server derives minor status from the
  stored DOB), and the client hides the create surface for minors. At 18 posting simply becomes
  available. **This is an interim guardrail (like the age gate + risk ack), not a settled policy —
  it is explicitly revisitable at the Q10 legal review (L2).**
- **Minors' profiles are forced private** (name + photo only, not searchable — D13). Adults default
  public and may switch to private; a former-minor's private profile is **never auto-widened** at 18.
- **Mental model:** "everyone's reports are public and help the community; under-18 users read and
  plan but don't broadcast their location until 18; whether your *profile* is searchable is a
  separate adult choice." **New features must honor existing settings** — never silently widen exposure.
**Why:** The *product* risk of a minor's past-tense report is low (no live GPS — D12; no follow/DM —
D13). But this is a **location** app that *knows* who is a minor, and publicly broadcasting a known
minor's whereabouts is exactly what child-safety regimes (UK AADC, state privacy laws — L2/Q10) scrutinize.
Read-only-until-18 costs almost nothing (tiny population; core value is *reading*) and removes that risk
category by construction. It's a **one-line flip** if the Q10 lawyer greenlights minor posting.
**Note (supersedes the old mechanics):** earlier iterations derived a *default report visibility* from a
persisted "locked profile" flag, then from age. With reports now always public (D13), there is **no report
visibility to derive** — the age check simply gates *whether a minor may post at all*. `requireFollowApproval`,
`deriveDefaultVisibility`, and `maxVisibilityForProfile` are all retired.
**Updated (2026-07-10):** originally this stored *no* birthdate — a bare self-attested
16+ flag plus an `isMinor` boolean — to minimize PII (D11). Changed to store DOB because
the boolean model made the **minor→adult transition undetectable**: `isMinor` could only
flip via manual re-attestation, so protections were sticky-forever and the 18th birthday
was a non-event. Deriving age from a stored DOB makes that transition automatic
(recomputed at read time, like suspension lapse) — at 18 the public options simply become
*available* to choose; nothing already set is silently widened. This is a deliberate,
bounded relaxation of D11's minimization in exchange for correct lifecycle handling: DOB
is treated as sensitive PII (**scrubbed on deletion, D33**), and the precise compliance
posture around collecting minors' birthdates is flagged for the ToS/legal review (Q10).
**Implementation status (Phase 00, 2026-07-11):**
- **Done — server gate:** `convex/profiles.upsertFromClerk` takes `dateOfBirth` and enforces
  the hard 16+ minimum server-side (`meetsMinimumAge`, `@skating/core`); minor status is
  derived, so it self-corrects at 18 with no job. `parseDateOfBirth` (mobile) now rejects
  implausibly ancient years (< 1900) so junk dates can't sail past the gate as "very old".
- **Done (status corrected 2026-09-20 — shipped in PR #5, 2026-07-12):** the mobile client calls
  `upsertFromClerk` from `apps/mobile/app/onboarding.tsx` with DOB + the acknowledgment, so the
  age gate runs through the enforced mutation path; the mirrors are refreshed by `syncFromClerk`
  and the A08 `user.updated` webhook.
- **Done — timezone birthday boundary (was review finding 4):** the signup gate
  (`meetsMinimumAge`) previously compared a **UTC-midnight DOB** against the **current
  instant**, so a user already 16 on their *local* calendar in a timezone ahead of UTC was
  briefly rejected until UTC caught up. Fixed in `@skating/core` by evaluating the gate at
  `now + MAX_UTC_OFFSET_AHEAD_MS` (UTC+14, the widest real offset) — a fixed cushion, so it
  stays deterministic and client/server still agree (both pass `Date.now()`). `isMinor` is
  deliberately left on plain-UTC semantics: the protections it drives persist past 18
  regardless (a birthday never widens anything already set), so its sub-day boundary skew
  removes no protection early and is immaterial.

## D42 — Photo EXIF stripping + opt-in geotag placement
**Decided.** **Strip all EXIF on upload by default**, with **two fields deliberately
preserved when the user opts in**: capture **timestamp** and **GPS lat/lng**. Tying a
photo to *when* during a session and *where on the water body* it was taken is genuinely
useful (which end of the water body had the pressure ridge). But location is sensitive, so
it's the user's call:
- **Per-user default + per-photo override:** a `placeOnMap` choice. If on, the photo
  is pinned at its coordinate within the water body on the map. If off, the photo is
  **attached to the report only** — no spatial pin — and we **don't retain the coord**.
- **Everything else in EXIF is stripped unconditionally** (device, lens, orientation
  beyond what's needed to render upright, thumbnails-with-metadata, etc.).
- Stripping happens **client-side during the D31 resize/compress pass** — one
  on-device step, before the bytes ever leave the phone.
**Why:** Privacy-by-default (00-vision) means we don't ship hidden geodata; but
opt-in geotagging unlocks real value (spatial photo placement, and a corroborating
signal for hazard location). Doing it during the existing D31 optimization pass costs
nothing extra.

### D42 amendment — a location on the lake pre-answers the opt-in (A10-7, 2026-09-23)
A photo whose EXIF coordinate lies **on the water** — inside the lake's outline and at least
50 m from every shore, an island's included (`onWater`) — is placed there by itself when it lands
on a Report; one with no usable location on a Report opened from a recording is placed where the
track was when the shutter fired, under the same test. The lake's bounding box (plus 250 m) only
says *which* Report a photo is about; it never places one, because a box also holds the islands,
the coves and the houses around them (PR #79 review). The opt-in stays the author's:
every placed photo shows its mark, one tap un-places it, and the coordinate is sent only while it
is placed. What changed is the default for the one case that reveals nothing — a point on the
water is not a home — because the founder found that asking for a tap per photo is how photos end
up unplaced (the same finding as D188's extracted chips). A coordinate **off** the lake is never
placed by the app: it stays the author's to place by hand (place-mode), or to leave. The capture
**timestamp** is now also read on device, to put a photo on the Report whose skate window it fell
in; it is never sent. D478 (A10-10) brings the track's placement to the web and says which times
may place a photo along a track, in which zone, and across which gaps.

## D43 — License: AGPL-3.0 + an App Store / Play distribution exception
**Decided.** Keep the repo under **AGPL-3.0** (it's the right copyleft for a hosted
service — it closes the SaaS loophole so nobody can run a closed fork of *this
service*; our server logic is the in-repo Convex functions). **But** (A)GPL's
anti-further-restriction terms conflict with the Apple App Store and Google Play
distribution terms (the documented VLC / GNU Go removals). Since **we are the sole
copyright holder**, we resolve it the standard way: **add a GPLv3 §7 "additional
permission"** (an *App Store exception*) that lets recipients who obtain the app
through Apple's App Store or Google Play comply with those stores' terms
notwithstanding the license's usage/DRM/device-limit restrictions.
- Full exception text lives in **`LICENSE-EXCEPTIONS.md`** (repo root), referenced
  from `README.md` and from each app's about screen.
- This is an *added permission*, not a relicense — the code stays AGPL-3.0; store
  users simply get extra latitude. Being the sole author makes this unambiguous.
- **Final wording is still legal-gated (Q10)** — the drafted exception is a solid,
  conventional template, but a lawyer confirms before any public/store launch.
**Why:** We want AGPL's copyleft *and* to ship on both stores. The §7 additional
permission is exactly the mechanism the GPL provides for this, and it's how projects
in this spot have historically resolved it (relicense-with-exception by the copyright
holder). Dual-licensing (proprietary store binary) was considered and rejected as
heavier for no added benefit at our scale.

## D44 — Every ice skate resolves to a water-body ID (findable by water body, not just by area)
**Decided.** A detected GPS activity (`gpsActivities`, D24) is **resolved to the
`waterBodyId` it took place on** at ingest time (spatial match of the trusted path
against `waterBodies` polygons — bbox prefilter → Turf.js, the D5/D36 machinery). We
store the resolved `waterBodyId` on the activity (and, when a skate genuinely spans
connected bodies, an optional `waterBodyIds[]` with the primary broken out).
**Why:** Users must be able to find *"skates on Lake Morey"* **by the water body's identity
(its ID/name), not by drawing a geospatial box**. "A 5-mile skate somewhere around
here" is useless; "5 miles on Lake Morey specifically" is the whole point. Resolving
once at ingest makes every downstream query (a water body's skate history, bounty
eligibility, hazard-path proximity) a cheap indexed lookup instead of a repeated
geometry scan.
**Consequences (see `06-data-model.md`):** `gpsActivities` gains `waterBodyId?` (+
optional `waterBodyIds?`); indexed by `waterBodyId`. Bounty eligibility (D-bounties)
and the per-body feed query off it. If the path matches no known body, we fall back
to the D14/D36 create-or-attach flow (offer to create/attach a water body).

## D45 — In-app assumption-of-risk acknowledgment at signup (interim, pre-legal)
> **Amended by [D295](#d295--the-terms-of-use-are-read-to-the-end-and-their-acceptance-recorded-it-replaces-the-risk-acknowledgment-amends-d45) (2026-11-24).** The acknowledgment retires: a skater reads
> the Terms of Use to the end and their acceptance is recorded instead. Built in B03 §9; until that
> build's last stage lands, the mechanics below are still the code.

**Decided.** Because this is a *safety* app, signup includes a short, blocking
**assumption-of-risk + non-authoritative acknowledgment** ("reports are peers'
observations, never a safety guarantee; you alone decide whether to step on ice") and
links to the privacy notice (`PRIVACY.md`) + interim terms (`TERMS.md`), recorded with
a timestamp + version on the user record (`riskAckVersion`/`riskAckAt`, D-data-model).
This is the **interim** safety/legal guardrail for the friends alpha; the full
ToS/assumption-of-risk/disclaimer review remains **Q10** before any broad launch.
**Why:** Reinforces D3 at the one moment we have the user's full attention, and gives
us a recorded acknowledgment now without waiting on the full legal pass. Cheap,
honest, and directly on-mission.
**Implementation status (Phase 00, 2026-07-11):**
- **Done — server contract (the trust boundary, D37):** `RISK_ACK_VERSION` is single-
  sourced in `@skating/core`; `convex/profiles.upsertFromClerk` **requires a *current*
  acknowledgment** (rejects stale/missing) and records `riskAckVersion`/`riskAckAt` on the
  profile, preserving the original acceptance time on a same-version app-launch re-sync
  (only re-stamped when the user accepts a bumped version). So a profile **cannot exist
  without a recorded, current acceptance** — regardless of what any client does.
- **Done — mobile UI:** the sign-up screen shows the blocking acknowledgment + collects DOB.
- **Done (status corrected 2026-09-20 — shipped in PR #5, 2026-07-12):** the mobile client
  calls `upsertFromClerk` from the onboarding screen, passing DOB + the acknowledgment through
  the enforced mutation path; `unsafeMetadata` is client-side staging only, read by nothing
  server-side. *(This bullet said "⏳ Still to come" until the audit.)*

## D46 — Lint + format: Biome (repo-wide)
**Decided.** **Biome** is the single lint + format tool for the whole repo (one
`biome.json` at root; `preset: recommended` rules + formatter: 2-space, 100 cols,
single quotes, semicolons-as-needed). Run at the **root** (`pnpm lint` = `biome check
.`, `pnpm format` = `biome check --write .`), not as a per-package Turbo task — Biome
is fast enough repo-wide that per-package caching isn't worth the config. It respects
`.gitignore` (`vcs.useIgnoreFile`) and skips unknown file types.
**Why:** One fast Rust tool replaces ESLint + Prettier, near-zero config, matches the
low-ops posture (D35) and the TS-everywhere idiom (D7). Formatting and linting share
one pass, so "lint" also enforces formatting — no drift.
**Boundary:** app-specific ESLint configs (e.g. `eslint-config-expo` for RN-specific
rules) can be added **scoped to an app** later if a framework needs plugin rules Biome
doesn't cover; Biome stays the repo-wide baseline.

## D47 — Web navigation: Map + Newsfeed top-level; Report & Bounties folded in
**Decided (web surface).** The web app keeps **two top-level pages — Map (default) and
Newsfeed** (D28) — but does **not** give Report or Bounties their own top-level routes:
- **Create-a-report** is surfaced *in place* on **both** Map and Newsfeed (the two lenses
  a planner is already looking at), not on a separate `/report/new` page.
- **Bounties** are surfaced *in place* on **Map** only (they're inherently spatial —
  "someone wants a report on this water body"). *(Tentative — revisit if bounties want
  their own browse surface as the feature grows.)*
- **Profiles are their own pages** (`/u/:username`), including the current user's own —
  the one place that genuinely warrants a dedicated route.
- **Detail *child* routes are expected** — `/report/:id`, `/bounties/:id` (and
  `/water/:id`) for full detail views — but there are **no top-level `/report` or
  `/bounties` browse pages**: `/` (Map) and `/feed` are expected to cover the browse +
  create need, with these child routes reached from there. Built as the in-place content
  proves it needs a dedicated view; deferred until we know how complex each gets. *(Built as map
  drawers: `/report/:id` and `/water/:id` in Phase 02a, `/hazard/:id` in 09a, `/bounty/:id` in
  Phase 06 — D42's drawer, not a dedicated page, turned out to be the view.)*
**Why:** The founder wants the web surface information-dense and powerful (FUI, 00-vision):
fold the *actions* (report) and *spatial asks* (bounties) into the pages the user is
already reading, and spend dedicated routes only where identity or depth demands them.
**Scope note:** this refines the **web** route list only. **Mobile's shipped 5-tab
structure** (Map · Newsfeed · ＋Report · Bounties · You) is **unchanged**; whether mobile
later adopts the same fold is left open, not decided here.

## D48 — Water-body removal: reversible soft-delist (curation + landowner takedown)
**Decided.** Admins can **remove a water body from the map** — but never a hard delete.
It's a **reversible soft-delist**, consistent with the never-destroy ethos everywhere
else (hazard archive D15, account anonymize D33, merge tombstone D36).
**Two motivations, one mechanism:**
- **Curation** — unskateable / inaccessible junk cluttering the map (the alpine tarn or
  backyard pond nobody can get to).
- **Landowner takedown** — "don't send people to my private pond." Partly
  good-citizenship, partly **trespass-risk mitigation**, which is on-mission for a safety
  app (D3).
**Mechanics:**
- Removal flips the derived geospatial filter key **`listed`** to `false`, dropping the
  body off the map immediately with **no new query machinery**.
- Record *why* on the document: `removedAt`, `removedByUserId`,
  `removalReason: enum(landowner_request | unskateable | junk | duplicate | other)`.
  **Restore** clears them.
- Every remove/restore writes a **`moderationActions`** audit row (reuse the existing
  `remove` / `restore` actions + `targetType: waterbody`, D37).
- **Re-ETL safety:** the idempotent `importCanonical` upsert (keyed on `source +
  externalId`) **must preserve a removed state** — a later re-import must NOT resurrect a
  removed body, above all a landowner takedown.
**The `listed` key (also resolves a Phase-00 latent bug).** This introduces a derived boolean
`listed`, replacing the old `reviewStatus`-only filter on `waterBodies.listInViewport`. It was a
geospatial filter key originally; **since A01 it governs whether the body is spatially indexed at
all**, so an unlisted body is unreachable from the map rather than fetched and dropped. `listed` is
**true** for canonical (`osm`/`nhd`) bodies and for auto-visible/approved user bodies; **false** for
`rejected`, `merged`, or `removed`.
The old `reviewStatus === 'approved'` filter (Phase 00 scaffold) would have (a) **hidden
every canonical body** — they carry no `reviewStatus` — which is the exact opposite of
Phase 01's goal, and (b) contradicted D37's "**user bodies are auto-visible,
review-after**" by hiding freshly-created `pending` bodies. `listed` fixes both.
**Scope.** A **minimal admin `remove`/`restore` mutation lands in Phase 01** — data hygiene
for curating the fresh OSM import the moment we look at it, and cheap given `listed`
already exists. The **takedown *request* intake** (a form → a work queue an admin triages)
rides with the **Phase 07** operator surface (D37), not hand-rolled now. *(Shipped as the
`takedown` request kind in A07b, D179 — Phase 07 built the queue, A07b the intake.)*
**Deferred edges (logged, not built):** (a) a landowner's pond **re-created as a user body**
(D14) — teaching dedup to honor a suppression list is future hardening *(D176 answered most of
it: a removed body keeps its cell rows at the dormant rung, so match-on-create finds it; the
explicit suppression list stays an L11 hardening item)*; (b) the exact
takedown **wording/obligation** is **legal-gated (Q10)** — we ship the mechanism now,
settle the policy later.
**Why:** A map that can't be curated fills with unskateable clutter, and a safety app that
can direct people onto private land needs a takedown lever. This is the display-side
complement to the storage decision: **store every water body** (discovery needs bodies to exist
before anyone reports on them — D14/D28), but **control what displays** (soft-delist +
zoom-based rendering), rather than under-populating the data.

## D49 — Zoom-scored display prominence (the zoom-based rendering D48 gestured at)
**Decided (mechanism); built in Phase 02a, not Phase 01.** D48 said clutter is a *display*
problem solved by "zoom-based rendering." This decision names that mechanism: which bodies
*draw at a given zoom* is a derived **display score**, separate from whether a body is
allowed on the map at all.
**Decoupled from `listed` (D48).** `listed` is the binary "may this body appear on the map,
ever" gate — Lake Morey is always `listed: true`. The zoom at which it actually **draws** is
a distinct display-tier concept layered on top. Do **not** overload `listed` with prominence.
**Score shape (when built):**
```
score = w_area · normalize(log(area))   // log — pond→Champlain spans orders of magnitude
      + w_pop  · normalize(popularity)   // reports + distinct skaters, trailing & decayed
      + curatedBoost                      // admin bump for known destinations
→ minVisibleZoom(score)                   // higher score ⇒ draws at a lower (wider) zoom
```
- **Popularity is a boost, not a gate.** A pure popularity gate is rich-get-richer (popular
  water bodies draw more → get more reports → score higher), which buries obscure-but-good spots and
  fights the discovery mission (D14/D28). Area guarantees a discoverability *floor* at the
  appropriate zoom; popularity only promotes.
- **`curatedBoost` is the cold-start answer.** In Phase 01 there is zero popularity signal (no
  reports/skates/users), so "we know Lake Morey matters before we have data" is expressed as a
  manual admin boost — the same curation muscle as the D48 remove/restore surface.
**Phase 01 scope:** build **none** of the scoring. Phase 01 only populates `surfaceAreaSqM` (the
raw material) and uses a soft viewport cap with truncation logging (see D5). The stored
`displayScore` and threshold curve are optional Convex fields added in Phase 02a — free to defer
(optional fields need no migration). See `phases/01-water-bodies.md` and Phase 02a in the roadmap.
**Why:** area alone would let Champlain dominate and would drop a small-but-beloved water body like
Morey from the state view; a score that combines area with (later) popularity and an
admin-curated boost keeps the map legible at every zoom without under-populating the data.

**Amended 2026-07-23 (Phase 07 decision 1; recorded 2026-09-20).** The "D49-style tuning surface"
every later decision points at (D52–D57, D69 and the phase docs that cite them as *admin-tunable*
or *admin-editable in Phase 07*) shipped **read-only**: constants stay in `@skating/core`,
`/admin/tuning` shows each live value beside the chart that tunes it, and edit means redeploy —
the redeploy is the review. Only per-row data is editable in-dash (`curatedBoost`,
`weatherSamplePoints`, `canPost*`, `activeBountyPostLimit`, ban / suspend / role, `bodyFeatures`).
Re-affirmed in D59 and at A06c's scoping. Every "admin-tunable" sentence downstream of D49 reads
under this amendment; none is rewritten.

## D50 — Trust score (reputation signal; the asymmetric stand-in for the removed social graph)
**Decided (2026-07-15); built in Phase 06 with bounties.** When the follow/friend graph was
removed (D13), the one benefit worth keeping was **trust** — in a safety-critical, perishable-
information domain, a reporter's track record is real signal. We capture that as a public,
**asymmetric reputation ("trust") score** rather than a symmetric social graph: nobody follows
anybody; the score is earned from the community's reaction to your reports.
**Two positive signals raise a reporter's trust score:**
- **(a) Corroboration within a similar timeframe.** An *independent* report on the **same water
  body within a tunable time window** that **agrees** with yours (similar `skateQuality` /
  `iceTypes` / hazards) raises the trust of both reporters. **Timeframe is essential:** ice changes
  fast, so a *later* report describing *different* conditions is **not** counter-evidence — it just
  means conditions moved on. Corroboration is therefore **boost-only**: divergence never lowers a
  score, so **nobody is punished for conditions changing** (protects the D3 "don't do it" and
  honest-negative reports too).
- **(b) Helpful marks.** Users mark a report **useful/helpful** (`reportRatings`, extending D17's
  requester-thumbs to *any* viewer). Helpful thumbs add to the reporter's score.
**Hard constraints (inherit D17 + D3):**
- **Reputational/cosmetic only.** The trust score is status (points/badges) — it **never** weights
  a report's safety, **never** gates visibility or ranking of *safety* content, and **never** makes
  the app assert ice is safe (D3). A high-trust "ice is great" is still just one peer's observation.
- **Boost-only, no punishment.** No downvote-to-zero dynamics; `unhelpful` marks and non-
  corroboration inform moderation/quality signals, not a public penalty score.
- **Cold-start safe.** With no reports yet, everyone starts flat; the score accrues as the community
  reacts, exactly like the D49 popularity term.
**Why:** This recovers the *"whose judgment do I trust"* value of a social layer without its walled-
garden downsides (D13) — it's public, earned, and one-directional. It also composes cleanly with the
existing model: `reportRatings` (D17) already exists, and corroboration is derivable from `reports`
on the same body within a window (no new social edges). See **Phase 06** (`07-roadmap.md`) and the
`reportRatings` / `pointEvents` notes in `06-data-model.md`.

**Amended 2026-09-20 (founder call) — trust may weight a hazard vote, bounded and asymmetric.**
D15 and D54 promised "reputation-weighted" confirm and removal thresholds "later (D50)", which
this decision's hard constraints appeared to forbid. The founder's reading: the constraints stand —
trust **never gates visibility or ranking** of safety content — but a trusted skater's *vote* may
count for more, with the lift capped and the removal side held lower than the confirmation side:
a confirmation up to **~1.5×**, a removal (or `never_existed`) up to **~1.25×** — half the lift,
because archiving a hazard is the direction a false "all clear" comes from (D3). The numbers are
to be played with once real confirmation history exists (register: *Trust-weighted hazard votes*).
Hazard creation still awards no points, so D55's no-double-count rule holds by construction.

## D51 — Hazard authoring: geometry-per-type, dual paths, both platforms
**Decided (2026-07-18; built in Phase 09a).** The hazard-drawing UX is designed around the fact that
most people **cannot** hand-draw an accurately shaped/sized blob on a phone map from what they see on
the ice. So we never make freeform polygons the default — we **match the drawing primitive to each
hazard's real-world shape**, which happens to also be what a human can produce accurately:
- **Point + adjustable radius** (tap once, drag a circle) — the default for *blob* hazards:
  `open_water`/`lead`, `thin_ice`, `overflow_slush`, `drilled_hole`, `shell_area`,
  `inlet_outlet_current`/`spring`. One tap + one drag; no shape skill.
- **Polyline** (tap a few points along it) — for *linear* hazards: `pressure_ridge`, `wet_crack`, and
  linear leads. Ridges/cracks *are* linear, so the easy input is also the correct shape.
- **Freeform polygon** — an **opt-in, de-emphasized "advanced"** affordance, not offered by default.
  Self-selects to the confident without gating anyone out of the easy primitives.
**Build staging (2026-07-21, founder call at Phase 09a kickoff).** All three `geometryKind` values ship in
the schema and all three **render** in v1, but *authoring* lands in two steps inside the same PR:
1. **Point + radius** first, so the whole pipeline (create → decay → confirm → alert → offline queue) is
   provably green end-to-end against the simplest primitive.
2. **Polyline** immediately after, as its own commit. It is *not* cut: `pressure_ridge` is the
   **second-most-reported hazard type** in the corpus (116 occurrences) and is genuinely linear, so
   representing it as a blob would undercut this decision's entire thesis. Tap-to-add-vertex + undo +
   Done + a `bufferMeters` stepper — no vertex dragging, which is what makes it cheap.
3. **Freeform polygon authoring is deferred** past Phase 09a (schema + render only). It is the expensive
   one precisely because it needs vertex dragging and self-intersection handling, and it is the
   primitive this decision already calls opt-in/advanced. *(Built in A05b, D67: a vertex editor on
   web, close-the-ring on mobile.)*
**Photos are plural (2026-07-21).** Hazards carry `photoIds: ref(photos)[]`, not a single `photoId` —
the research found photos load-bearing (~40% of corpus posts carry them; "folded ridges are hard to see"
is a recurring cause of death), and a ridge or a lead often needs two angles to read. This reuses the
existing multi-photo report pipeline (upload → EXIF strip → partial-failure resume) rather than building
a parallel single-photo path.
**Honest rendering (D3).** Hazards always render with a soft buffer/halo + advisory copy ("open water
reported *around here*"), never a crisp surveyed boundary — imprecision becomes the honest message, not
a bug. A `confidence` notion (below, D54) drives how strongly it draws.
**Two authoring paths, both platforms:** (a) **standalone** — a fast "flag a hazard" flow with no full
report, and (b) **in-report** — drawn as part of a report submission (`reports.hazardIdsCreated[]`).
Both **web and mobile** can author (some skaters report from home off photos/memory), though mobile is
GPS-anchored and optimized for on-ice capture.
**Who:** minors treated the same as everywhere for now — folded into the eventual uniform 16+ pass with
legal (D41); a `TODO(16+)` marker on the create gate is the single place that pass will touch.
**Deferred, designed-for (post-density / Phase 08+):** non-destructive **consensus rendering** (cluster
same-type hazards in the same place into one footprint while keeping the underlying rows so each ages
and confirms independently — never average-and-overwrite, which would break lifecycle and let a wrong
report drag a correct one off-target — *built in A05c, D80, with reversible auto-merge*), and **GPS
negative-evidence** (Q11; *still in the register*): recent tracks crossing
*through* a reported hazard nudge its *confidence/lifecycle* down (human still confirms removal) — it
must **never** auto-move, shrink, or clear a safety hazard, because a false "all clear" is the worst
outcome (D3).
**Why:** For a safety feature you want to *keep* low-confidence reports (a roughly-placed open-water
warning beats none), so the goal is making imprecise input safe and useful, not filtering to only
precise inputters. Primitive-per-type dissolves most of the accuracy risk by construction.

## D52 — Per-type hazard decay + three-tier "healing" confirmation
**Decided (2026-07-18; built in Phase 09a).** Extends **D15** (which set one global 24/72h decay as a
tweakable default). Different hazards stop being trustworthy at very different rates, governed by
whether the hazard **heals** (refreezes/fills) or is **structural** (persists, often grows). Decay is
therefore **per hazard type**, grouped into tiers (all **tunable defaults**, admin-editable in Phase 07
per D49):
**Constants are stored in HOURS** (admin-tunable integers, Phase 07), converted to ms only at the
comparison boundary (`hoursToMs` helper) — so tuning is human-legible and the math stays trivial. Full
calibrated table + evidence in [`research/hazard-decay-calibration-and-behavior.md`](../plans/research/hazard-decay-calibration-and-behavior.md).
- **Tier A — Volatile** (`open_water`/`lead`, `thin_ice`, `overflow_slush`, and the new volatile holes
  `drain_hole` / `wind_hole` / `slush_hole`): **fresh <24h / aging 24–72h / stale >72h** (the D15
  default). A cold snap can flip these in a day; refreeze is often overnight.
  - **Very-volatile sub-case (fresh <12h / aging <36h):** `thawed_rotten` and the `ridge_crossing`
    passage marker — same-day information only.
- **Tier B — Semi-persistent** (`wet_crack`, `drilled_hole`, `shell_area`): **<3d / 3–7d / >7d**.
  Re-skins/consolidates but the weak spot lingers.
- **Tier C — Structural** (`pressure_ridge`, `ice_heave`/`buckling`): **<7d / 7–21d / >21d**. Don't
  heal within a season; often grow. **A ridge rarely reaches "fully healed & safe"** — it heals to
  *ice sharks* (a line of refrozen blocks = trip/sail hazard), which is a `healing_unsafe` outcome,
  not removal.
- **Tier D — Effectively permanent** (`inlet_outlet_current`/`spring`, and the new persistent natural
  holes `gas_hole` / `reef_hole`): **<14d / 14–45d / >45d** — and strong candidates to graduate into
  **known seasonal body attributes** (D53) so they don't need re-marking at all.

**Decay = confidence, not safety (invariant, D3).** Decay fades a pin toward "*unverified — may have
changed*," **never** toward "clear/safe." A refrozen lead *is* thin ice; a thawed sheet with a cold
overnight skin *is* still rotten. `hazardDecay.ts` and the copy helpers enforce this in one place —
a stale `open_water` pin reads "*was open, may now be thinly skinned*," and a stale pin still renders
(faded, behind the "show older" toggle), it does not disappear.
**Three-tier confirmation (replaces the binary still-there/gone in D15).** When a skater views a hazard
along their route, "gone" is split so a healing-but-still-dangerous spot doesn't get cleared:
- **"Still here"** → resets `lastConfirmedAt` to fresh (a confirmation).
- **"Healing but unsafe"** → the hazard **stays on the map** (it helps future skaters read the healing
  ice) but is annotated as healing; does **not** count toward removal. A refrozen lead *is* thin ice —
  "healed" never means "safe."
- **"Fully healed & safe"** → the only verdict that accelerates decay / counts toward removal. At the
  removal threshold (**2 independent, tunable, no reputation yet — D54**) the hazard `archive`s (not
  deleted — can resurface on re-report, D15).
**Copy rule (D3):** a decaying/aging open-water hazard must never read as "all clear" — the honest
interpretation is "was open, may now be thinly skinned."
**Weather-driven dynamic decay (built in Phase 10, PR #23, 2026-07-23; corrected 2026-07-21 by the
hazard-research pass).** Phase 10's Open-Meteo "weather-since" data feeds a per-type decay multiplier:
`effectiveAge = elapsed × decayMultiplier(type, weatherSince)`, quantified against lakeice's growth
model (~1" ice per **15 freezing-degree-days**, Ashton 1989) and the fact that **thawing runs ~30%
faster than growth**. Refreeze-healed types (open_water/thin_ice/drilled_hole/overflow/drain_hole/
wind_hole) **accelerate** toward stale with freezing-degree-hours and **decelerate** under warm/sun/rain
(a thaw can even re-escalate a fading thin-ice hazard). **Three counter-intuitive sign-flips the naïve
"colder → safer" multiplier gets dangerously wrong (all found in the research pass):**
1. **Thawed/rotten ice must NOT heal on cold.** A thawed sheet grows a deceptive hard skin overnight and
   collapses when it warms midday (the "overnight-ice trap" — implicated in the 2013 fatalities). So
   `thawed_rotten`'s cold-weather multiplier is **≥1 (never <1)**; only sustained hard freeze *of the
   whole column* clears it, which the model can't assert — a human must.
2. **Ridges escalate in thaws, they don't just persist.** Contrary to the old "structural =
   weather-insensitive (×1)" line, a pressure ridge can **melt into open water in a 2-day windy warm
   spell** (lakeice). So `pressure_ridge`/`ice_heave` get a **thaw multiplier ≥1** (warmth makes them
   *worse*, not stale-in-place). Springs/current/gas_hole remain ≈×1 (genuinely weather-insensitive).
3. **Snow lowers confidence, never heals.** Snow insulates (slows refreeze), hides folded ridges/gas
   holes, and enables under-ice erosion. Snowfall-since-report **reduces** confidence and flags
   "possibly snow-hidden now"; it must never accelerate healing.
Also feeds Phase 10: a **season/solar term** (late-season sun weakens ice even when cold — ~600 W/m²
early March vs ~70 late November) and a body-level **shallow/pond** signal (shallow water melts from the
bottom first). Same D3 caveat throughout — accelerated decay ≠ "safe."
**Why:** A single global rate faded persistent ridges too fast and kept volatile open water too long;
per-type decay + a healing tier matches how the ice actually behaves. The 2026-07-21 research pass
(corpus + lakeice.info) confirmed the tier shape, expanded the type taxonomy (holes, thawed/rotten,
ridge-crossing passage marker), and corrected the weather signs above.

## D53 — Known seasonal body attributes (persistent, not user-re-marked)
**Decided (2026-07-18; schema in Phase 09a, admin surface in Phase 07).** Some "hazards" are really
**permanent features of a water body**, present every season regardless of cold, and it's wrong to make
users re-mark them or let them decay: **springs / inlet-outlet current, constrictions and bridges/
narrows between larger areas** (moving water under a constriction is *always* weaker), and **pressure
ridges that reform in the same place annually**. The 2026-07-21 hazard research adds three more
persistent natural sources from lakeice.info: **`gas_hole`** (marsh-gas deltas/river mouths — deroof
every season), **`reef_hole`** (thin ice over the same shallow/reef yearly), and **`delta` /
`shallow_early_thaw`** zones (shallow water melts from the bottom first, goes out well before deep
ice). These graduate into a first-class **`bodyFeatures`**
entity attached to the water body — always-shown with distinct "known seasonal hazard" styling, no
time-decay, no confirmation loop. **Promotion** (a recurring hazard → a body feature) and **demotion**
are **admin actions** (Phase 07 surface, D37/D49). v1 ships the schema + rendering; population is
admin/seed-driven.
**Why:** Re-marking a spring every visit is busywork and a false-negative risk (an un-re-marked spring
looks "gone"); modeling permanent risk as a durable body attribute is both truer and safer (D3).

## D54 — On-ice hazard alerting: client-side proximity evaluation
**Decided (2026-07-18; Layers 0–1 in Phase 09a, Layer 2 deferred).** New hazards must reach skaters
**already on that ice** without holding everyone's live location server-side (D12: no live GPS). The
architecture inverts the naïve "server pushes to nearby phones": **the server only syncs hazard *data*
to devices that care about that water body; each phone decides for itself** whether its own on-device GPS
warrants an alert. This is D12-clean (positions never leave the device), needs no server fan-out, keeps
the griefing blast radius naturally local, and — because hazards are already cached on-device — **works
with no cell signal** (the alert is computed and fired locally). Layers:
- **Layer 0 — silent data sync (Phase 09a v1).** A device with a water body cached / subscribed gets new
  hazards automatically (Convex reactivity while open; on next foreground otherwise). No notification.
  True background sync to a *closed* app (silent push) is a nice-to-have deferred to the offline commits.
- **Layer 1 — on-ice proximity alert + confirm-gate (Phase 09a v1).** A co-located skater's client
  evaluates its own recent GPS against each cached hazard's buffer. The **gate and the confirmation
  mechanism are one and the same**: an **unconfirmed** hazard (confirmCount = 0) surfaces as the *soft*
  prompt "Reported hazard nearby — can you confirm?" (which *collects* the confirmation the lifecycle
  needs); once it crosses the **confirm threshold (1 independent, tunable, reporter's own excluded)** it
  **promotes** to the full "⚠ hazard ahead" alert for subsequent co-located skaters. So a troll's fake
  pin reaches only people physically on that same ice, and only as a soft "can you confirm?" — never a
  mass push. Layer 1 alerts are **client-local**, not server `notifications` rows (no new
  `notifications.type` needed in v1; existing `hazard_confirmation` covers the confirm-ask surface).
- **Layer 2 — directional "hazard ahead," 30–60s out, once per approach (deferred; opt-in "on-ice live
  mode" — a conscious, safety-justified exception to D12).** Needs continuous live position + heading
  during an active skate. All client-side (project path forward from heading+speed, test intersection
  with cached hazard buffers, fire at time-to-encounter ∈ [30s,60s]; per-session lap-dedup so laps don't
  re-alert), so it stays private and offline-capable. **Server-push-to-a-sleeping-phone** (reaching a
  skater whose app is fully closed) lives here too — the only variant that needs live location uploaded,
  hence the latest/biggest privacy call. Decide mechanics at build.
**Admin-tunable (Phase 07).** Confirm threshold (1 now) and removal threshold (2 "fully healed" now) are
count/score constants with **no reputation yet**; both must be easily adjustable in `/admin` (D49-style
tuning surface — *read-only as shipped, D49 amendment*), and reputation-weighting integrates later
(*the shape is now the D50 amendment of 2026-09-20: ≤1.5× confirmations, ≤1.25× removals*).
**Why:** Honors D12 and privacy, removes the scary server fan-out, and the on-device cache turns the
"they'll have no signal" problem into a non-issue for already-cached hazards.

### Amendment (2026-07-21, Phase 09a kickoff) — Layer 1 ships **foreground-only**; the watcher moves to Layer 2

**The gap found at kickoff.** Layer 1 as written above assumes a phone that can evaluate its own GPS
while you skate. The mobile app cannot do that today, and the distance is larger than the plan implied:
- **`expo-notifications` is not installed anywhere in the repo.** There are *zero* local or push
  notifications on device — Phase 04's notification work is server-side coalescing into in-app
  `notifications` rows only (`packages/convex/convex/notifications.ts` says push delivery is deferred).
- **`expo-location` is configured when-in-use only** (`apps/mobile/app.config.ts`) — no background
  modes, no `UIBackgroundModes`, no `locationAlwaysAndWhenInUse`, no `expo-task-manager`.
- **There is no GPS *watcher* anywhere** — all four call sites are one-shot `getCurrentPositionAsync`.
- The app uses **CNG/prebuild** (no committed `ios/`/`android/`), so adding any native module requires
  cutting a fresh dev-client build.

**Decided.** Phase 09a v1 ships **Layer 1 foreground-only, with no new native dependencies**: while the map
is foregrounded and GPS resolves to a body, a `watchPositionAsync` watcher feeds the pure
`hazardProximity.evaluateOnIceAlert`, and hits surface as **in-app top banners** — not OS notifications.
This needs no notification permission, no background permission, and no new dev-client build, and it
makes the whole alerting path unit-testable today.

**Consequence, stated honestly:** a foreground-only banner fires when you pull the phone out of your
pocket, not while you are skating. That is a real limitation, not a hidden one — which is exactly why
Layer 2 is a near-term commitment rather than an open-ended "someday" (founder call: *"I'm okay
deferring so long as Layer 2 comes soon."*).

**Layer 2 spec — captured now so nothing is re-derived.** An opt-in **"on-ice mode"** the skater arms
when they start (not an always-on background permission), which adds, in one bundle:
- `expo-notifications` + a local-notification path (no server push, no token registration — the alert is
  computed and fired entirely on-device, so D12 still holds).
- Background/foreground-service location for the duration of the session only — *no keep-awake, per the
  2026-07-21 amendment below* — with an obvious persistent "on-ice mode is on" affordance and a one-tap off.
- **Directional projection** — path forward from heading + speed, intersect cached hazard buffers, fire
  at time-to-encounter ∈ [30s, 60s], per-session lap-dedup (the original Layer 2 content above).
- **Server-push-to-a-sleeping-phone** stays separate and later — it is the only variant needing live
  location *uploaded*, and remains the biggest privacy call in the product.
Everything Layer 2 needs from the client is already built by v1: the pure proximity evaluator, the
per-session `alerted` set, the cached hazards, and the `skating://hazard/<id>?action=confirm` deep link
(added in v1 specifically so the notification tap has somewhere to land).

**Invariant that ships with the feature — silence is not an all-clear.** A proximity system that has
only ever been quiet is the most dangerous signal we could emit, and it gets *more* dangerous with
foreground-only coverage. So the copy layer states it outright wherever alerting is surfaced or
configured: **no alert does not mean the ice is clear** (D3). This is not optional polish; it is the
reason foreground-only is acceptable to ship at all.

### Amendment (2026-07-21, Phase 09b; recorded 2026-09-20) — the Layer 2 founder calls

Five calls made at the 09b build, recorded in its plan doc and never promoted here: **no keep-awake,
ever** — the screen sleeps at its normal pace and the OS's own location indicator is the "on-ice mode
is on" affordance; heading is **course-over-ground** from the fix history, not the magnetometer; the
re-alert cadence is a **user setting** on the dock, not a constant; notifications are **local only**
(no server push — the D12 line holds); and the re-alert is gated on an *approached* set (enter, then
leave) rather than distance hysteresis, which spammed. `app.config.ts` carries the first as a comment.

## D55 — On-ice hazards auto-bundle into the skater's later report
**Decided (2026-07-21, founder call at Phase 09a kickoff).** A hazard flagged from the ice is a standalone
row (`originReportId: undefined`). When that same skater later writes a report for that same body, the
report form **offers to bundle their own unattached hazards into it** — pre-checked, itemized, one tap to
drop any:
> *You flagged 3 hazards on Shelburne Pond today. Include them in this report?* ☑ Open water ☑ Pressure
> ridge ☑ Thin ice

On submit, the accepted hazards get `originReportId` patched and land in `reports.hazardIdsCreated[]`.
**Candidate window:** the author's own hazards, on that body, not already attached, created inside the
report's skate window (`skateStartTime`→`skateEndTime`) or — when no start time was given — within ~24h
before `skateEndTime`. Tunable alongside the other Phase 07 constants.
**Rules.** Always **visible and dismissible**, never silent: attaching changes how the hazard is
attributed and how it presents in the feed, so it is a shown choice, not a background merge. Gated on
ownership + same body + not-already-attached, and idempotent. Must not double-count toward D50 points
once reputation lands. Works offline — the draft holds local hazard ids and resolves them at flush
*(built 2026-09-21, A10-2b §9.1: a Report draft carries `hazardRefs` — a server id for a hazard
picked from the server's list, the queue's local id for one captured on the ice — the bundle prompt
offers the phone's queued hazards beside the server's, and the flush resolves a local ref through
the hazard queue, which keeps a flushed hazard's row with its server id while a draft points at it;
a ref that cannot resolve is dropped and never blocks the Post)*. **Amended 2026-09-23 (founder, A10-3):**
a checked hazard is never dropped — one still queued holds the Post until it sends, one the server
refused parks the Post with a sentence saying which, and only one the author deleted from the queue is
left out (A10-3 delta 12).
**Why:** On the ice you want the fastest possible capture (two taps, no typing, no report); at home you
want a coherent story. Bundling gets both without asking the skater to re-enter anything, and it turns
the standalone quick-flag path (D51) from a parallel silo into the front half of the report flow.
**Not this:** auto-attaching *other people's* hazards, or attaching silently — both would misattribute
observations, and mis-sourced safety content is a D3 problem.

## D56 — Weather-driven dynamic hazard decay + the expanded weather-since variable set
**Decided (2026-07-22; built in Phase 10).** Extends **D52**. Phase 10's Open-Meteo "weather-since" pull
(D19) modulates hazard freshness instead of relying on elapsed time alone:
`effectiveAge = elapsed × decayMultiplier(type, weatherSince)`, then `deriveHazardFreshness` runs on
`effectiveAge`. Pure logic in `@skating/core`, property-tested (D40), admin-tunable in Phase 07 (D49) like
the D52 tiers.

**Variable set (supersedes the original strip's five vars).** The descriptive strip (peak temp · hours
near/above freezing · sun · precip · wind) misses what the model needs. Added:
- **Derived integrals (model-internal):** `freezingDegreeHours` / `thawDegreeHours` (magnitude, not
  hour-counts — the ~1″/15-FDD backbone; thaw ~30% faster), `longestFreezeRunHours` (a *sustained*
  freeze, the `thawed_rotten` gate), `freezeThawCycles`.
- **Raw variables:** overnight low (`minTempC`), **rain vs snow split** (opposite signs), **shortwave
  radiation** (insolation — subsumes the season/solar-term multiplier), clear-night cloud cover
  (radiational cooling), wind gusts / wind-run. Out of scope: dew point / freezing-rain glaze.

**The three sign-flips (locked in D52 §5), plus two Phase-10 invariants:**
1. `thawed_rotten` cold multiplier **≥1** (a cold skin over rotten ice is not healing — the "overnight-ice
   trap"); 2. `pressure_ridge`/`ice_heave` thaw multiplier **≥1** (ridges escalate in thaws, springs/
   gas/reef holes ≈×1); 3. snow **lowers confidence, never accelerates decay**.
- **Never-hide invariant (answer to the founder's Q2, reinforces D3):** weather can **age** a hazard
  (fresh→aging) but the cold-acceleration direction is **bounded so weather alone can never push a hazard
  past `aging` into hidden/`stale`** — only elapsed time + a human `fully_healed` confirmation fully
  retires a pin. A refrozen lead is still thin ice.
- **Fail-open:** missing/failed weather ⇒ `multiplier = 1` (plain `elapsed`); weather trouble can never
  make a hazard less visible.

**Sampling.** Body **centroid by default** (nearly every body < one Open-Meteo grid cell; town/county is
the wrong abstraction and buys no sub-grid signal), with an optional `weatherSamplePoints[]` escape hatch
for the few genuinely multi-cell bodies (Champlain/Winnipesaukee); a hazard/report picks its nearest
sample point. **Cron:** only the decay precompute needs one — it sweeps **bodies with ≥1 active hazard**
(not the full corpus) at a fixed hourly tick, skipping hazards refreshed within an admin-tunable
`weatherRefreshMinIntervalHours` (Convex crons can't retune their interval at runtime, so the config gates
work inside a fixed tick), and stores the **time-independent `decayMultiplier`** (not a frozen freshness
bucket, which would drift between ticks — online `toView()` recomputes the live bucket). The strip itself
**fetches on drawer-open** via the action (a query can't fetch, so a read-only strip would never fill on
the hazard-free bodies the cron skips), sharing the same `weatherCache`. This precompute
is what makes weather-adjusted freshness available to the **offline on-ice alert** (D54) — a phone on the
ice can't fetch Open-Meteo, so the server bakes the adjusted freshness into the synced hazard payload.

**Also in Phase 10 scope (all waiting on the fetch):** report **conditions auto-fill** (the stubbed
`openmeteo` source — weather *at* the skate time; user entries win); the Phase-06 **corroboration
contradiction *signal*** (weather-since lets a disagreeing later report count as a contradiction *only when
the weather doesn't explain the change* — and even then it **never subtracts trust**: it withholds the
boost, discloses a "conflicting reports" indicator, and escalates *on pattern* to the D57 posting-permission
lever, so honest "the ice changed" reports stay unpenalized — D50/D3/D57); and the Phase-06 **decay-based
bounty-freshness score** (recency × thumbs × trust × weather-since replaces the hard `FRESH_REPORT_HOURS`
cutoff). Both fetch-dependent report-create tasks run as a **scheduled post-insert action** (a mutation
can't fetch — the `isochrones.ts` pattern), so they're eventually-consistent.

**Why:** A single global clock faded persistent ridges too fast and kept volatile open water too long;
weather-modulated decay matches how the ice actually behaves — while the never-hide bound + fail-open keep
it firmly on the safe side of D3 (accelerated decay ≠ "safe").

## D57 — Granular posting permissions (a moderation lever finer than suspend/ban)
**Decided (2026-07-22; fields + enforcement in Phase 10, admin surface in Phase 07).** Adds per-action
posting rights on `profiles` — **`canPostReports`** and **`canPostHazards`** — **default ON for every
adult** (minors are already read-only, D41), revocable **individually** as a moderation action. A user who
abuses one surface loses *that* surface, not the whole app: proportionate, **appealable, and reversible**
without the collateral of a full `status: banned` (D37). Optional booleans ⇒ **migration-free** (absent =
full adult posting rights).

- **Enforcement (Phase 10):** `reports.create` / `hazards.create` gate on the respective permission
  server-side, the same way every function already gates on `status` (D37). The revocation/restore mutation
  writes a `moderationActions` audit row.
- **What feeds it (Phase 10; D56/D50):** the corroboration **contradiction signal** — repeated
  weather-unexplained, *never-corroborated* contradictions auto-file a `/admin` flag; a **human, not the
  system**, decides whether to restrict a right. Trust stays **boost-only** (D50); this lever — not point
  subtraction — is how deliberate false-reporting is actually deterred (a boost-only score can't bite a bad
  actor, and a point penalty is too harsh for an honest "the ice changed" report).
- **Admin tooling (Phase 07):** restrict/restore each right; an **appeals / reinstatement** workflow; and a
  **contributor-trust panel** showing the private, non-scoring **contradiction counter** *alongside* a
  **good-vs-bad reports trend over time** — deliberately **tenure-aware**, so a 10-year contributor and a
  1-month account with the *same* raw contradiction count are clearly distinguishable at a glance (a raw
  count alone hides who's actually trustworthy).

**Why:** whole-app suspend/ban (D37) is too blunt for "posted a bad hazard" — un-appealable in practice
and it drives good-faith users off. A per-action, reversible right matches the offense to the consequence
and keeps the door open for reinstatement, while still giving moderators a real deterrent. Pairs with D56's
contradiction signal and D50's boost-only trust.

**Extending the lever (2026-07-23; first extension shipped 2026-07-24).** The per-capability pattern
generalizes, but the *shape* of each lever must match the abuse it answers — never blanket symmetry:
- **`canPostComments` — ✅ BUILT in Phase 07** *(status corrected 2026-07-24; the "planned" wording below
  described it before it landed. It's on `profiles`, flipped by `moderation.setPostingPermission`, and
  enforced by `assertCanPostComments` in `comments.create`.)* Comments are free-text user content
  (D21) — the classic harassment/spam surface — so a **boolean** revocation fits, exactly like reports and
  hazards. Its distinct payoff: mute a toxic commenter *while preserving their safety contributions* (a bad
  commenter can still be a useful ice reporter), which neither `block` (interpersonal mute, D32) nor a
  whole-app `status` (D37) can express. Enforcement point would be `comments.create` (an `assertCanPostComments`
  mirroring the existing gates); minors are already read-only there. Optional boolean ⇒ migration-free.
- **Bounties: no `canPostBounties` boolean — prefer a nullable `activeBountyPostLimit`, and defer it.** Bounty
  abuse is *volumetric*, not content: a bounty carries no free-text payload, is hard-capped at
  `MAX_OPEN_BOUNTIES_PER_DAY = 3`, expires, and rewards the *fulfilling report author* (no self-dealing
  incentive to spam). The fitting lever is therefore a per-user override of that rolling cap
  (`activeBountyPostLimit ?? 3`; `0` ⇒ effectively can't post), which **subsumes** a boolean and allows a
  graduated response. Since the existing cap already does ~all of the work, this is a **noted seam, deferred**
  until a real spammer earns it — not built speculatively. *(Status corrected 2026-09-20: ✅ built in
  A02, PR #28 — the trigger was overridden at kickoff because 07-2's cap-hit-rate metric already
  existed to judge it; a sibling mutation in `moderation.ts`, the effective limit read by `BountyForm`
  on both clients.)*
- **Shape guardrail:** keep the per-capability-boolean form (plus that one bounty int); do **not** graduate to a
  `postingRestrictions` object/framework for 3–4 fields — that would break the clean `assertCanPost*` pattern
  and is the actual over-engineering risk here.

## D58 — Aggregate-track privacy: publish-is-consent, not k-anonymity (Phase 08)
**Decided (2026-07-24).** With the L7 pivot, cross-user track display is sourced from **our own
native-recorded tracks** (not Strava data), so *our* privacy design — not an upstream ToS — is what
protects skaters (promotes **L14**; see `phases/08-native-capture.md`). The model:
- **Publish-is-consent, no k-anonymity.** A public report is *meant* to be shared, so a single
  skater's public path may render — there is **no contributor-count threshold** gating a cell.
  (Rejected the k-anon design: it would leave the alpha's map empty, and the paths are already public
  on their reports.) The aggregate is built **only** from tracks linked to a **visible, non-minor
  report** — publishing the report *is* the consent. No separate `sharedToAggregate` flag.
- **Minors excluded by construction.** Minors are read-only (D41) and can't post reports, so their
  tracks never link to a public report and never aggregate. (A minor *may* still use the recorder for
  personal use + their own Strava push — their own data, no public surface.)
- **Put-in-gated endpoint clipping.** The report's existing `showPutIn?` opt-out doubles as the
  clipping consent: **put-in shared (`showPutIn !== false`) ⇒ full path** (the put-in is a declared
  public-access point we *want* to surface); **put-in withheld ⇒ clip the first/last ~150 m** before
  the track enters any aggregate, so a skate-from-the-backyard start/stop can't reveal a residence.
  The report's *own* detail view still shows the skater's full path (their choice).
- **Global opt-out** — a per-user `profiles.excludeTracksFromAggregate?` (person-level, so a later
  opt-out retroactively drops all their tracks). Recording / Strava push are unaffected.
- **Paths decay with their report** — opacity fades via D59 (never fully vanishes: a D3 min-opacity
  floor, so a stale path never reads as "all clear").
**Why:** the binding constraint moved from Strava to us; this model matches the app's ethos (public
reports are a safety commons), populates the map from day one, and rests protection on minor-exclusion
+ put-in-gated clipping + publish-consent + opt-out rather than a threshold that would render nothing
at alpha scale. **Deferred:** the crowd-intelligence *derivations* over the aggregate (pressure-ridge /
clearest-side, path-cluster hazard deduction L9/Q11) — legal now (our data) but need volume + a
calibration/privacy pass before they render.

**Amended 2026-11-07 (founder call, B03) — a thickness reading keeps its coordinate when the put-in
is withheld.** The put-in opt-out (`showPutIn === false`) withholds the report's launch point from
other skaters (`redactPutIn` serves the body's anchor in its place) and clips the track's ends; it
does **not** redact the `coord` on an ice-thickness reading. A B03 security pass flagged that as a
possible gap; it is intended. A reading's coordinate is a fact about the ice, placed by the skater
on purpose, and *"that information is too useful to everyone else to hide; if the user didn't want
to share, they wouldn't include it."* The opt-out is about where the skater came from, not about
what they measured.

## D59 — Unified report freshness: the report is the unit of decay (Phase 08)
**Decided (2026-07-24).** A GPS path has **no independent freshness** — it is a report's trusted
extent (`reports.activityId → gpsActivities.path`), so its on-map opacity must be a pure function of
the *report's* freshness. Rather than keep parallel copies of the "recency × usefulness ×
weather-since" math, extract a shared primitive:
- **One `core/reportFreshness`** blending `skateEndTime` recency, `netThumbs` (ratings), corroboration
  count (`pointEvents.by_ref`), and `weatherExplainsIceChange` (weather). **Report-aging display and
  path-opacity consume the identical value** → they *cannot* diverge (path opacity = that value +
  a D3 min-opacity floor).
- **Bounties refactor onto the shared *primitives*, not the whole formula.** `bountyFreshWindowHours`
  keeps its genuinely-different policy (trust-window boost up to `BOUNTY_FRESH_MAX_MULTIPLIER = 3`, **no**
  corroboration, weather hard-collapse, D56 reopen thresholds) but calls the shared recency/thumbs/
  weather helpers instead of a private copy. Bounty answers a *different* question than "how faded is
  this path," so identical-formula unification is wrong; sharing the drift-prone primitives is right.
  **Hard gate: every existing Phase 06 bounty test stays green, untouched** — if the extraction can't
  preserve behavior exactly, stop and reassess (do not edit tests to fit); fallback is to unify only
  report+path and leave bounties' private copy.
- **One tunable decay-rate constant** in `reputationConfig.ts`, surfaced as a read-only `ConstantCard`
  in `admin.tuning.tsx` (edit-and-redeploy, Phase 07 posture — no runtime `appConfig` table).
**Why:** "one copy of the math" for the part that would actually drift (the shared primitives), with
each consumer keeping the policy its question demands — the report↔path pair provably can't diverge
because they're one number, and bounties stop carrying a duplicate of the blend.

## D60 — A bay is a named sub-area of one polygon, not a water body (A02)
**Decided (2026-07-26).** The community corpus names big water bodies by *arm*, not by water body — Malletts Bay
under ten spellings, the northeast arm of Champlain as "the Inland Sea" (S2). Every name the Phase-02b
seed failed to match turned out to be a region **inside** an existing polygon. So:
- **New table `waterBodySubAreas`**, one row per named region, always inside a parent body. Reports,
  hazards and bounties keep belonging to the **parent**; the sub-area is the finer name they carry,
  denormalized flat onto each row (`subAreaId` / `subAreaName`) at create. This is the **D4 model**,
  deferred since Phase 01 for rivers-as-named-reaches, instantiated for water bodies where the evidence is
  overwhelming. *Rejected:* minting each bay as its own body — that splits one sheet of ice's reports,
  hazards, bounties, favorites and aggregate tracks across a dozen rows and hands the D36 dedup queue
  a permanent stream of parent-vs-child overlap pairs it has no verdict for.
- **Moderators draw them, and this does not breach the path-only doctrine.** That doctrine exists
  because a client-supplied *body* has no proof of presence and no frame of reference. A sub-area has
  neither problem: its geometry is **clipped to an already-trusted official polygon**, its author is
  role-gated, and every write is audited. No body is ever minted from a drawn shape.
- **Clip, don't reject.** A drawn shape is intersected with the parent and the *clipped* result stored,
  so a stored sub-area is inside its parent **by construction** rather than by assertion — and that
  survives the parent changing shape (a canonical re-import re-clips; a bay that no longer fits is
  delisted with a log, never dropped). The write refuses only when too little of the draw survives:
  **0.6** for an interactive trace, **0.35** for a box-seeded row, measured (see the A02 doc).
  *Note the inversion from Phase 09b:* the hazard clip fails **open**, because hiding a real hazard is
  the direction safety never fails; this one fails **closed**, because failing open would store an
  unconstrained client shape and retire the argument above.
- **A point in two overlapping bays takes the smallest containing one.** Most specific name wins, and
  it's **order-independent** — the answer is a property of the geometry, not of which row an index
  reached first. (First-match would have been A01's whole correction series happening again.)
- **A sub-area is visible only while its parent is.** Cell rows exist on the conjunction, so a
  landowner takedown takes the water body's bays with it; a merge repoints them to the survivor.
- **Full citizens:** labeled (feed card, report detail, hazard lines, through one composition helper),
  searchable by alias, rendered on both clients off their own ladder-grid cell table, and targetable by
  a bounty — narrowed at `attachReportToOpenBounties` and at a sub-area-scoped freshness index, since
  fulfillment begins at auto-attach and an unnarrowed one makes the targeting cosmetic.
- **Deliberately not targeted:** favorites and drive-time. Isochrone bands cache per user against a
  body centroid (D18), and a sub-area centroid sits minutes from its parent's — a multiplied cache for
  a difference below the model's own resolution.
**Why:** the corpus was never asking for more bodies; it was asking for names inside one body. This
gives a skater the name they already use, on their own report, without fragmenting the ice.

## D61 — The operator surface is a per-body editor, on the same canvas as the map (A02)
**Decided (2026-07-26).** `/admin` was entirely tables and the map lived only in the skater tree, so
curating a water body meant holding it in your head across a queue row, a CSV and an internal mutation.
- **`/admin/water/$id`** — one canvas whose **camera is locked to the body** (`maxBounds` = its bbox
  plus a proportional margin, `minZoom` = the zoom that fits it), carrying every per-body lever:
  prominence with a live zoom preview, sub-area draw/rename/delist, put-ins, weather sample points,
  hazards, aggregate tracks, and this body's review/dedup actions. The lock is the *feature* — the
  server clips a drawn bay to *this* parent regardless, so without it a mistaken pan is silent
  confusion rather than a caught error.
- **One shared map shell**, not a second canvas (founder call over the build's recommendation):
  `lib/mapCanvas.ts` owns creation, theme, bounds, controls, viewport reporting and teardown; callers
  register their own layers. The seam is deliberately low — drawn higher it becomes a shell with a
  dozen conditional props, which is two components wearing one name. **The price is that a bug in the
  shell is now a bug on both maps, so the shell has its own suite** (`lib/mapCanvas.test.tsx`) rather
  than resting on the pure-helper tests the refactor never touched. The review pass that established
  that also found what the absence had already cost: `initialCenter` was an array literal in the
  effect's dependency list, so the editor re-created its canvas on every parent render and could draw
  exactly one shape per page load. Two maps sharing one shell is the right call *and* it moves the
  lifecycle from "read carefully" to "tested".
- **terra-draw, lazy and admin-only** (MIT, first-class MapLibre adapter, own 270 kB chunk). A skater
  never draws anything, so the engine never enters their bundle. **Paste-GeoJSON sits beside it
  permanently** — the way a shape traced elsewhere gets in, and the break-glass path if the import
  fails.
- **Aggregate tracks stay view-only.** The lever on a bad track is hiding the report it belongs to;
  D58's argument — that a second consent flag would let the two disagree and ask people to consent
  twice to one thing — stands unamended. An explicit per-activity exclusion is deferred with a written
  trigger: a real track that is bad on the map but fine as a report.
- **`waterBodies.listCurated`** off a new `by_curated_boost` index. This is the piece whose absence
  was the actual bug: `curatedBoost` was editable per body with no index and no list, so nothing
  anywhere answered "which bodies have I curated?" — which is why five bad matches went unnoticed.
**Why:** the founder *is* the operator, so the tools they use daily are the cheapest way to make what
alpha skaters see materially better. One map, one session, every lever.

## D62 — Account deletion: a 30-day grace window, and three buckets rather than two (A03, amends D33)
> **Amended by [D434](#d434--support-is-cleared-at-the-july-switchover-b06-amends-d62) (2026-12-14, B06).** Support tickets are no longer kept until the
> account is deleted: resolved tickets are erased at the July switchover (an appeal held while its
> suspension or ban stands), and deletion still erases them when it completes.
>
> **Amended by [D297](#d297--the-consent-record-sealed-severed-from-the-account-at-deletion-kept-six-years-then-purged-amends-d62) (2026-11-24).** The record of a skater's terms acceptances and
> Know Before You Go completions outlives the account: severed at finalization, purged six years later.

**Decided (2026-07-27).** D33 settled *that* users can delete and export, and that public content is
**anonymized rather than erased**. Both still hold. What D33 could not have known is what the app would
later store, so this amends its mechanics.

**D33's premise no longer holds.** It reasoned: *"Since all reports are public (D13), there's no private
content to selectively remove."* **Phase 04** then added `homeCoord` + `cachedIsochrones` (a home address
and three polygons derived from it) and **Phase 08** added `gpsActivities.path` (raw GPS traces) plus
`activityConnections` (live OAuth tokens). Anonymize-don't-erase is right for the community ice record
and wrong for a private location trace, so the rule is no longer uniform.

- **A 30-day grace window, finalized by cron** — not immediate. Reversible-by-default is the posture
  every other destructive path here already takes (D15 hazard archive, D36 merge tombstone, D53
  demotion). During the window the account is **fully functional and Clerk is untouched**: banning
  Clerk on request would lock the user out of the very sign-in they need to undo. Canceling is an
  **explicit button**, never an implicit side effect of signing in.
- **Three buckets, not two.** *Erase* the private artifacts (OAuth tokens, notifications + queue,
  favorites, blocks, support tickets, home location + isochrones, unattached photos). *Anonymize* the
  public ice record (reports, comments, hazards, ratings, bounties, flags, point events — author
  pointer → tombstone, content untouched). And **keep-but-sever** published GPS tracks.
- **The GPS rule is D58's own predicate, reused: a `gpsActivities` row is kept iff it is linked to a
  visible report.** An unlinked activity is a recording the person never published — private, no
  community value, erased. A linked one is *publish-is-consent* (D58 gate 1) and is already drawn on the
  water body. Provider handles (`providerActivityId`, `photoUrls`) are scrubbed; the path stays.
- **Finalize must NOT set `excludeTracksFromAggregate`.** Stated as a prohibition because the mistake
  is attractive: flipping it on looks like the cautious privacy choice, and would silently delete the
  contribution this decision exists to preserve. D58's four gates all read data that survives deletion,
  so the heatmap keeps working — including honoring `showPutIn` clipping — with no changes at all.
- **Per-row-unique tombstone sentinels.** `username → deleted-<id>`, `clerkUserId → deleted:<id>`. Both
  are read with `.unique()`, so a shared `'deleted'` constant would make the *second* deleted account
  break authentication for the whole app.
- **Export embeds photo bytes, not URLs**, and is **emailed plus listed in settings** until it expires.
  A URL into our storage dies when the account is deleted — worthless at the one moment the export
  exists for (export-then-delete). The in-settings listing is what makes the feature verifiable before
  Resend is provisioned, and stops a spam-filtered email being a dead end.
**Why:** the ice record is the community's, but a GPS trace and a home address are the person's. One
rule couldn't serve both, and the seam that separates them already existed in D58.

## D63 — A season is July 1 → June 30, and it is derived rather than stored (A05a)
**Decided (2026-07-27).** Nothing in the app expired: `reportFreshness` (D59) is an *opacity*
multiplier, not a visibility gate, so a report from two seasons ago still rendered in a water body's drawer
and its GPS path still drew on the aggregate map — at ~0 opacity, but present. The map should show
**this** season's ice; everything else is history you go and look at on purpose.
- **The season boundary is July 1**, labeled `'24/'25` because a skating season spans New Year. July
  is the deadest point of the year in the Northeast, so the boundary never cuts a live season and the
  reset lands when nobody is looking at the map.
- **Season is DERIVED, never stored.** `seasonOf(skateEndTime)`; current season is `seasonOf(now)`.
  There is no `season` column, no backfill, no cron to advance anything and nothing to drift — the
  reset isn't an event, it's the derived value changing and the queries following. The mechanical
  payoff is that `skateEndTime` is already the range field of three existing indexes, so seasonal
  scoping makes those reads **cheaper**, not more expensive.
- **Hazards reset on the same boundary**, and recurrence is **D53's `bodyFeatures` promotion** rather
  than new machinery: a hazard that forms in the same place every winter becomes a persistent body
  feature, which no seasonal reset touches. That makes the pre-first-ice promotion pass a **safety**
  task rather than housekeeping, so the admin surface has to present it as one.
- **Past seasons are browsable per water body**, never globally and never in the map's default state —
  a curiosity ("what was this bay like in December?"), not a safety surface, so it sits where you're
  already asking about one water body.
**Two premises the code check falsified**, both making this decision matter more rather than less:
**reports don't draw on the map at all** (there is no report layer — what reaches the map from a report
is its put-in marker, its track and its photo pins), so the map half is *tracks + hazards* while reports
are scoped in the feed and water body list; and **hazards never age out** —
`deriveHazardLifecycle` archives on community "fully healed" votes only, with no time-based archival
anywhere, so an unvisited hazard stays `active` forever at a deliberate map opacity floor. A ridge
reported in February 2025 is still drawn today. The recurring-hazard case is therefore handled *by
accident* today, by a stale pin that never leaves and asserts a position nobody has evidence for.
**Why:** an app that never forgets shows a skater a two-year-old report next to Tuesday's and asks them
to tell the difference from opacity alone. Hiding is the honest default; a labeled way back is the
honest exception.

**Four things settled at build kickoff (2026-07-28), each a question the decision left open:**
- **A hazard's season is its `firstReportedAt`**, not `lastConfirmedAt`. The boundary is therefore
  **hard**: nothing crosses it except a deliberate `bodyFeatures` promotion, which is exactly what
  decision 3 says the safety cover is. Aging on `lastConfirmedAt` would have let a single confirmation
  carry a pin into the new season with no operator in the loop — a soft reset that quietly re-answers
  the question the promotion pass exists to ask. Note this is the *opposite* field from the one
  `lib/contentPurge` ages hazards on, and deliberately so: redaction asks *"is the community still
  maintaining this?"*, seasons ask *"when was this first seen?"*.
- **The season selector governs the whole water body view** — the report list, the hazards *and* the tracks,
  on the map as well as in the list. "What did this bay look like last December?" is mostly a map
  question, and answering it with a re-listed sidebar over a current-season map would show two seasons
  at once, which is the confusion this decision exists to end.
- **The global feed falls back to last season, labeled.** Seasonal scoping empties the feed on July 1
  and it stays empty until first ice — five months of a dead home screen, not a July curiosity. When
  the current season has no reports the feed shows the previous one under a divider that says so. The
  label is what keeps this from being the thing the decision forbids: nothing is silently mixed.
- **A profile's report list is never season-scoped.** "What has this person contributed?" is not a
  question about the state of the ice, and a seasonal reset must not make a four-year contributor read
  as a new account. It is also the index `lib/contentPurge` sweeps, so the bound must not leak into it.

## D62 amendment — the request *is* the deletion; only the login waits 30 days (A05a)
**Amended (2026-07-27), twice in one day, and the second correction reversed the first's premise.**

> **Round one is superseded by the [D62 second amendment](#d62-second-amendment--erase-the-person-keep-the-observation-a05a) (same day, later).** Everything below about the *person* — the
> immediate profile scrub, the read gates, read-only, the reserved handle, the DOB carve-out — stands
> unchanged and is the load-bearing half. What does not stand is "erased": a departed skater's
> published content is **kept and redacted**, not deleted. Read this section for the ghost; read the
> next one for what happens to what they wrote.

**Round one: a departed user's content is erased at 30 days.** D62 said published GPS tracks are kept,
severed from identity. They still are — **for 30 days past the skate**, and then only for as long as
the report they hang off survives. The report, its GPS activity and path, the hazards they created and
their photos are erased 30 days after `skateEndTime`; **all** their bounties go immediately, including
open ones (a request from someone who left can't be fulfilled *for* them); **put-ins survive** (access
is the corpus's most-discussed concern, S1).

**Round two: a pending deletion is read-only, and the person is already gone** (founder call). D62 said
the account stays "fully functional" for 30 days, reasoning from the *sign-in* problem — banning the
Clerk user would lock someone out of the login they need to cancel with. That reasoning was sound and
its conclusion overshot in both directions.

*Too permissive about content.* A report posted in hour 719 of the window is erased hours later while
it is still the freshest thing on the water body — the window preserving nothing and costing someone the
effort of writing it. Contributing and leaving are contradictory acts; the app should make you pick.

*Too slow about the person.* Someone who asks to be deleted should stop existing on the platform then
and there, not in a month. So **`requestDeletion` really deletes**:

| At the request | At finalization (day 30) |
|---|---|
| profile **scrubbed** — name, avatar, bio, town, `homeCoord`, isochrones | the private side-tables (tokens, favorites, blocks, tickets, notifications) |
| public profile + profile search return **not-found** to everyone but them | `clerkUserId`, `username` and `dateOfBirth` scrubbed; the Clerk user deleted |
| surviving content reads as **"Deleted skater"**, no handle, no trust ring | whatever crossed the 30-day line since |
| everything past 30 days past its skate **erased**, plus every bounty | |

- **Canceling stops the deletion; it does not restore the person.** The profile stays empty and they
  are routed back through onboarding (`needsProfileSetup`); the purged content is gone. That isn't an
  implementation limit — the data was deleted, and a cancel that pretended otherwise would be the one
  dishonest thing in the flow.
- **The handle is reserved, not released** (founder call). Invisibility comes from the read gates, not
  from mutating the field, so releasing it buys nothing and could cost someone their name to a
  squatter in a window they may well cancel in.
- **`dateOfBirth` is the one PII field that waits for finalization**, and the reason is safety, not
  convenience: scrubbing it means restoring it as the 1900 sentinel, which derives to *adult*, so a
  minor who canceled would come back with an adult's posting rights.
- **The purge keeps running while the account is pending**, not once at the request: content three
  days old when they left is thirty-three days old three weeks later, and "your old reports are gone"
  has to keep being true rather than describing one instant.
- **Blocked** (`requireContributor`, distinct from `requireProfile` because that one gates *queries*
  too, and reading is most of what "you can still change your mind" means): reports, comments,
  hazards, hazard confirmations, thumbs, bounties, photo uploads, native track ingest, new provider
  connections, skater-created water bodies.
- **Open**: flagging (a hazard is no less dangerous because the person who spotted it is leaving),
  blocking (self-protection outlives the account), support, export, private preferences — including
  `excludeTracksFromAggregate`, a privacy control that must not be collateral damage — and the
  load-bearing one, **canceling**.
- **The clients hide the affordances, they don't just fail the call.** The point is not to refuse a
  report — it's to never invite one. Both apps drop every closed control and put one line in its
  place, because a button that silently vanishes reads as a broken build. **The rule keeping client
  and server honest: hide exactly what `requireContributor` blocks, no more and no less.** Three
  deliberate exceptions: the mobile draft queue (their own unsent work, and the only screen that can
  delete it), an existing Strava connection (only *connecting* closes — unlinking on the way out is
  what this window is for), and profile editing (its mutation carries the aggregate opt-out).
- **The copy had to be rewritten, not adjusted.** It said "nothing is deleted for 30 days" of an
  action that now clears your profile and erases your older reports on the tap. Copy that promises
  reversibility for an irreversible action is worse than no copy, so the confirm screen leads with
  what can't be undone.
- **The mechanical payoff.** With posting closed, a ghost's newest `skateEndTime` can't postdate their
  request, so everything they hold has aged out by finalization. The purge needs no `contentPurgeDueAt`
  stamp, no second index and no deferred sweep — it's a stage of the existing chain. The grace window
  and the relevance window are the same 30 days *by construction*, a coupling to keep deliberate if
  either number moves.
- **The cost, accepted:** a skater on bad ice during their window can't file the hazard. Canceling is
  one tap and the error says so, but it's a real trade rather than a free win.

**What the build found:** the decision *"put-ins survive"* was **false in the code**, and invisibly so.
Derived put-in markers aren't stored — `putIns.listForBody` recomputes them from a body's live reports
on every read — so erasing a departed skater's reports silently erases the access points they revealed,
and nothing named `putIn` appears in a purge that only touches `reports`. The purge now materializes
the access point before its report goes (a stored `derived` row, snapped to shore, deduped), and
`listForBody` had to learn to read those rows: they were a row class nothing had ever written, so
nothing read them either.

**Flat 30 days, not the D59 freshness curve.** The curve is more principled — a corroborated report
earns a longer life — but the consequence is irreversible deletion, and a rule verifiable by reading
one field beats one that depends on other people's later votes. A03/A04 shipped a bug caused by a
subtly-wrong predicate on exactly this kind of sweep.

**The governing principle, since two rules in A05a look alike and aren't:** *aging never erases
anything; an intentional account deletion erases everything that isn't of immediate value to the
community.* Staleness and seasons only ever **hide** — for everyone, reversibly, with a labeled way
back. Erasure has exactly one trigger, and it's a person deciding to leave.
**Why:** the ice record belongs to the community and the person doesn't. Their reports keep someone
off bad ice for as long as they're current, and everything that says *who* left goes immediately —
because 30 days is long enough that anything still true has fresher reporting behind it, and holding a
departed person's data past its usefulness is the least respectful option available.

## D62 second amendment — erase the person, keep the observation (A05a)
**Decided (2026-07-27, founder call, later the same day.)** The first amendment erased a departed
skater's content 30 days past its skate. Following that through exposed a seam it had drawn in the
wrong place, and the rule that replaces it:

> **A departed skater's private artifacts are erased. Their published observations are kept,
> anonymized, with every free-text field cleared at 30 days.**

**The distinction the erasure rule missed is between what a person *typed* and what they *observed*.**
A name, a home coordinate, a bio, report notes, a hazard description, a photo caption, a raw
unpublished trace — those are theirs, and erasing them is the respectful default. A coordinate, an ice
type, a thickness reading, a hazard geometry and a date are not facts about anybody once the author
pointer is a tombstone. They are the ice record, and deleting them takes something from the next
skater without giving anything back to the person who left.

| Bucket | What | When |
|---|---|---|
| **Erased** | OAuth tokens, notifications + queue, favorites, blocks (both directions), support tickets, client signal events, unpublished recordings, unattached photos | finalization |
| **Erased** | **every bounty**, open ones included — a standing ask nobody is making any more | **the request** |
| **Redacted** | `reports.notes`, the `note` on each thickness reading, `hazards.description`, photo captions, comment bodies | 30 days past the skate (`createdAt` for comments) |
| **Anonymized** | everything else on the public record — reports, hazards, ratings, confirmations, flags, put-ins, point events, bodies and sub-areas | finalization, by one write |
| **Kept, severed** | GPS tracks linked to a visible report | finalization |

**Three things this fixes that the erasure rule had broken:**

- **Bucket 3 was unreachable.** D62's "kept, severed from identity" existed only on paper: the purge
  deleted every report first — all of a ghost's reports are >30 days old by finalization, by
  construction — and each deletion took its linked activity with it, so `severTracks` could never keep
  anything. The aggregate-map contribution D62 exists to preserve was silently deleted. Every test
  missed it because they all reached finalization through `finalizeNow`, which stamps and finalizes in
  the same instant and therefore never lets content age. There is now a test that advances the clock
  30 days and goes in through the cron.
- **Hazards were aged on the wrong field.** `firstReportedAt`, so a ridge first seen forty days ago
  and confirmed by six other skaters yesterday — the most current thing on that shore — was deleted.
  Now `lastConfirmedAt`, and hazards are never erased at all: a hazard row is a point, a type and two
  dates, and it is exactly the multi-season record A05a's recurrence detection and `bodyFeatures`
  promotion are built on.
- **Comments survived verbatim, forever.** The weakest position in the design: reports were erased at
  30 days as no longer of immediate value while free text a person typed was kept indefinitely. The
  row now survives as a marked shell — the thread is keyed by `reportId`, so deleting it would leave a
  hole in somebody else's conversation — rendered as *"This comment was deleted"* under the tombstone.

**Consequences worth carrying forward:**

- **Put-in preservation is no longer needed, and its removal is the fix rather than a regression.** The
  first amendment discovered that *"put-ins survive"* was false in the code — derived markers are
  recomputed from live reports, so erasing the reports erased the access points — and compensated by
  materializing a `putIns` row before each delete. With reports kept, the report *is* the preservation.
  The stored-row reader in `putIns` stays; rows written by the old path exist on dev.
- **Put-in markers now carry `lastUsedAt`** (founder call). Put-ins are exempt from every aging rule
  in the app, which is right and has a cost: an access point from three winters ago rendered
  identically to one used last week, while being the kind of fact that *does* go stale — land changes
  hands, a gate goes up, a pull-off gets posted. Saying when it was last used lets the exemption stand
  without the marker overclaiming (D3).
- **A ghost can no longer edit any field** (founder call). `updateProfile`, `setHome`,
  `setFeedFilterPrefs` and `setNotificationPrefs` moved to `requireContributor`: the request *clears*
  those exact fields, and a ghost could type them straight back in, making the wipe read as a
  suggestion. `excludeTracksFromAggregate` split into its own open mutation — it governs the tracks
  that survive the account, so it is the one setting a departing skater must not lose.
- **An emailed export outlives the account.** The TTL moves 7 → 30 days and runs from *ready*; a bundle
  still inside it survives finalization, because export-then-delete is the commonest reason to ask for
  one and `myExports` needs a sign-in there won't be. Only if it was actually **emailed** — otherwise
  nothing can reach it and retaining it is pure cost.
- **The governing principle needs restating**, since the first amendment's version is now wrong:
  *aging never erases anything; an intentional account deletion erases what is private and redacts what
  is personal, and keeps the observation either way.* Staleness and seasons only ever **hide**.

**Why:** the ice record belongs to the community and the person doesn't — and the first amendment
conflated the two. What is disrespectful is holding *their* data: their name, their home, their traces,
their words. A depersonalized observation of what ice was doing on a Tuesday isn't theirs any more, and
erasing it moves a cost onto skaters who had no say. Revisit if the community objects.

## D64 — Suggested crossings decay in the opposite direction from hazards (A05a)
**Decided (2026-07-27).** `ridge_crossing` is a **passage marker, not a danger** (D51), and it
currently inherits the hazard lifecycle wholesale: Tier A\* decay (`freshH: 12`, `agingH: 36`), archival
only on two `fully_healed` votes, and the `hazardLayer` opacity **floor** that means stale never becomes
gone.

For a hazard that floor is conservative — it over-warns, which is the safe direction. For a crossing it
is **anti-conservative**: a marker placed in November still reads "reported crossable" in March with
nobody having looked since. One rule, opposite safety meanings, applied to the one type it doesn't fit.

So passage markers get an inverted lifecycle:

| | Hazard | Suggested crossing |
|---|---|---|
| Absence of evidence | **keeps it alive** — assume the danger is still there | **kills it** — assume the crossing is gone |
| Positive votes | optional; refresh the clock | **required to survive**, and more of them |
| One negative vote | counts quietly toward a 2-vote archive | **shows as disputed**; two still needed to close |
| Past its window | fades to a visible floor, never disappears | **expires — stops rendering** |

- **Several crossings per ridge**, each its own row, authored and rendered as a set belonging to one
  ridge. Downvoting one affects that crossing, not the ridge.
- **A single "closed" vote makes a crossing visibly disputed rather than removing it** (founder
  refinement, 2026-07-27). Closing still takes two. The first vote is currently **invisible** —
  `goneCount` goes to 1, `status` stays `active`, and `healingState` only ever reflects a
  `healing_unsafe` verdict — so one skater saying "you can't cross here" changes nothing on screen.
  It now renders a cautionary state: *"the safety of this crossing has been disputed — be careful."*
  - Removing on one vote, which this decision originally said, was **wrong twice over**: it let any
    single user delete another's contribution with no threshold — a moderation hole that would have
    been caught in review had someone else written it — and removal *destroys information*, where the
    disputed state keeps both facts the skater needs (a crossing was reported here; someone disagrees).
  - **`disputed` outranks `healing_unsafe`** when both apply: "the ridge is closed" is a stronger claim
    than "the crossing is dicey".
  - **Passage markers only.** On a *hazard*, surfacing a below-threshold "gone" vote would invite
    skaters to discount a live warning — the unsafe direction. Same asymmetry as the inverted decay,
    and the reason both belong to the same decision.
- **The copy is "suggested crossing", never "safe crossing"**, and every surface repeats that judging it
  in the moment is the skater's call, not ours — extending the existing verdict relabeling
  (*still crossable / dicey now / ridge closed*) rather than replacing it.
- `isHazardVisibleByDefault` gains a passage-marker branch: the **one** place a pin may leave the map on
  time alone, which needs to be conspicuous in the code precisely because it contradicts the rule beside
  it.
**Why:** the asymmetry falls out of D3 rather than being invented for it. Getting a crossing wrong in
the *remove* direction costs a skater a longer walk; getting it wrong in the *keep* direction walks them
onto ice nobody has checked. Only one of those is recoverable, so the failure has to be biased toward
the recoverable one — which is the opposite bias from a hazard.

**The two constants, settled at build kickoff (2026-07-28).** The decision argued the shape and left
the numbers, and both of them are safety numbers:
- **Expiry is its own window — 72 hours — not the existing `agingH`.** Reusing the freshness tier
  would have made "faded" and "gone" the same instant, so a Saturday-morning crossing would stop
  rendering on Monday evening whether or not anyone had been near the water body. A separate constant lets
  the pin fade first and expire later, and it survives a weekday-quiet water body where nobody is around to
  re-confirm. It is deliberately **shorter** than any hazard's stale threshold and deliberately
  **longer** than a crossing's own `agingH: 36`.
- **Two independent confirmations to stop being provisional**, against `DEFAULT_CONFIRM_THRESHOLD: 1`
  for every hazard type. "More corroboration" is literally double the bar. Any `still_there` vote still
  resets the 72h clock — one person *can* keep a crossing alive — but it takes two before the marker
  reads as corroborated rather than as one skater's suggestion.

**Two things the build had to be told twice** (review pass, 2026-07-28), both because `disputed` and
`expired` were *added* to shapes that existing code already read correctly:

- **The offline optimistic path also has to know about passage markers.** `applyConfirmation` — the
  single-vote model the mobile queue applies before a flush — had no `isPassage` option, so it could
  never produce `disputed`. A skater casting "ridge closed here" saw the pin not change and learned it
  had registered only after the next sync, on the one verdict a crossing most needs shown.
- **An expired marker still has to say so.** Expiry is the one place a pin leaves the map on time
  alone, which makes a permalink the only route to it — and the permalink rendered it as an ordinary
  live pin. It now says it aged out, in wording that does **not** claim the ridge closed: silence
  retired it, nobody reported it, and a confirmation revives it.

## D65 — The confirmation loop gains a "never existed" verdict and named confirmers (A05a)
**Decided (2026-07-28).** Two items folded into A05a from the old A05 entry, both in the confirmation
loop, neither previously designed anywhere.

**1. A fourth verdict: `never_existed`.** Today a skater who arrives at a pin and finds *nothing that
was ever there* — a mis-tapped location, a misidentified shadow, a troll — has only `fully_healed` to
say it with, which records "it was there and it cleared". That is a false entry in the ice record, and
it's the entry the recurrence detection this phase unlocks would later read as evidence.

- **It pools with `fully_healed` toward the same 2-vote archive.** The two verdicts disagree about
  *history* and agree about the *present*, and the map shows the present. Requiring two of a kind
  would leave a genuinely-clear hazard standing because its two witnesses explained it differently.
  The threshold does not get cheaper: two independent non-author votes, exactly as before.
- **It also files a moderation flag at the threshold**, which `fully_healed` does not. "There was
  never anything here" is a claim about the *report*, where "it healed" is a claim about the *ice* —
  and `hazardLifecycle.ts` already keeps moderation and lifecycle as separate axes on purpose. Two
  people saying a pin was bogus is exactly the signal a moderator should see, and archiving it without
  telling anyone would let a pattern of fabricated pins disappear one archive at a time.
- **The archive stays an archive** (D15): never a hard delete, so a re-report resurfaces it.

**2. Confirmers are named, subject to the profile-privacy flag they already set.** A confirmation from
someone whose history you can look at carries weight a bare count doesn't — that is the whole point of
D50's boost-only trust — but a confirmation is sharper than a report: it says a named person stood at a
specific point at a specific time. So the drawer names the confirmers whose `profileVisibility` is
`public` and counts the rest ("confirmed by Alex R., Sam K. and 3 others"). Reusing a consent signal
the user has already given beats inventing a per-confirmation one, and minors are forced private (D41),
so they are never named by construction.

Two amendments from the review pass (2026-07-28), both about *who* the list may contain and *how* it
renders:

- **The hazard's own author is never among the confirmers.** Their vote refreshes the decay clock but
  counts toward no threshold (D54), so naming them printed more names than the count they sat under —
  and printed the reporter as their own corroborator one line below "reported by" them. The vote is
  flagged rather than dropped: a moderator reading the history should still see it.
- **The names must survive the sentence they're rendered into.** Both drawers show this mid-clause
  ("reported 3 days ago by Alex · confirmed by …"), and the obvious way to fit it —
  `confirmerSummary(...).toLowerCase()` — was correct for the old bare-count string and *lowercases the
  names* in the new one. That is the entire feature undone by a call site that never changed. There is
  now a `confirmerClause` that lowers only the leading word, so the fit isn't a convention anyone has
  to remember.

**Why:** the first item closes the only gap in the verdict vocabulary — there was no way to say a pin
was wrong rather than stale — and does it without opening a cheaper removal path than the one D3's
asymmetry sets. The second makes corroboration legible without making it a location-disclosure surface
for anyone who asked not to be found.

## D66 — A departed skater's photos split on evidential value and expire at the season boundary (A05a)
**Decided (2026-07-28).** The one genuinely open question in the deletion walkthrough, and the last
place D62's "what a person typed vs what they observed" seam doesn't cut cleanly.

Under the second amendment a photo on a surviving report is kept whole — bytes, timestamp, coordinate
— and only its caption is redacted. But **the image is the largest identifiability surface in the
system**: faces, a license plate, a house behind the put-in, the departed skater themselves. It is
*observation*, which is why no bucket ever questioned it, and it is also the richest personal data we
hold.

- **A photo attached to a hazard is kept**, indefinitely and whole. A picture of an open lead is worth
  more than any sentence describing one, and it is precisely what the next skater on that shore needs.
- **Every other photo a departed skater uploaded expires at the end of the season it was taken in** —
  report photos, the beautiful-morning shots, and (a real cost, accepted) the put-in documentation that
  S1 calls the corpus's most-discussed concern.
- **The clock is this phase's season boundary, not a fourth deletion timer.** That is the argument for
  building it here rather than later: the alternative is inventing a per-photo TTL that duplicates a
  boundary the app already computes.
- **It therefore has to outlive finalization.** Finalize lands 30 days after the request, mid-season by
  construction, so the sweep runs off `profiles.by_status` (`deleted`) rather than the pending index
  that the tombstone drops the row out of.

Alternatives weighed and rejected: keeping hazard photos and dropping all others *at finalization*
(simpler, loses more, and takes this season's put-in documentation with it); stripping EXIF and
re-encoding (addresses metadata, not the pixels, so it misses the actual concern); and offering the
choice at delete time (a consent record we would then owe forever, asked at the worst possible moment).

**Why:** the loss falls only on people who chose to leave, and it falls on the photos with the least
evidential value. Holding a departed person's photographs of themselves and their neighbors forever,
because the coordinate attached to them is ice record, is the retention this rule exists to prevent.

**A capped scan escalates; it must never be retried** (Greptile, 2026-07-28). The completion marker
below created a second, subtler starvation, and the fix for it was already written down in this repo.
When the one-shot hazard scan caps, the pass keeps every photo — right, and never in question — but the
first version then left the account *unmarked* so it would be retried. The cap is a property of the
**uploader**, not of the moment, so tomorrow returns the same `null`, and every day after: the photos
are retained forever with no automated path, and — because unmarked accounts sort first — the account
permanently occupies a slot in a bounded page, so enough of them and no other tombstone is ever
reached. That is A03/A04's starved pending sweep arriving by a different road.

`photoReconcile` exists precisely because *"a `null` is not an answer to be retried, it's a method to be
escalated from"* (PR #30). It now runs in two modes: the original `orphan` check, and a `season_expiry`
mode that asks the D66 question — *is this photo named by a **hazard*** — completely, across as many
transactions as it needs. A mode rather than a second file, because two destructive passes over the
same rows must agree exactly on the paging and the fail-safe. **Its phase list omits `reports`, and
that omission is the policy**: a surviving report must not protect a departed skater's photo. Its own
scratch flag, not the orphan job's, so two daily crons can't clear each other's marks.

**The escalating caller claims a lease; only the finishing run writes the marker** (Greptile, second
pass). The first version had the caller stamp `photosExpiredForSeason` at the moment it *scheduled*
the job — claiming the photos had been answered when the work hadn't started — so a reconcile run that
died left the account excluded from every later sweep with its eligible photos undeleted, silently and
permanently. A `photoReconcileStartedAt` lease says *someone is on it* instead; the run refreshes it
each call, and its final phase releases it and writes the marker together. A dead run stops refreshing,
the lease goes stale after a day, and the next tick takes it over — a failure costs a day, not a season.

The lease also closed a hazard that predates this phase: both modes are escalated by daily crons that
had no idea whether a previous run was still going, and two overlapping runs could interleave one's
`sweep` with another's `mark` and delete a photo the second had marked but not yet cleared — a
*referenced* photo, the one mistake this area exists to prevent. One lease per uploader across both
modes, because they mutate the same rows and serializing them is the point.

**The sweep needs a completion marker, which is not an optimization** (review pass, 2026-07-28). As
first built, the daily cron fanned out to every tombstone the app had ever had and re-paginated its
whole photo table, forever — the cost growing with every departure, and nothing in the result looking
wrong. A `profiles.photosExpiredForSeason` stamp makes it one pass per account per season. Two details
worth carrying: the season is resolved **once by the sweeper** and threaded through each account's
continuations, so a July 1 rollover can't mark a pass complete for a boundary its earlier pages weren't
judged against; and a pass whose hazard scan hit its cap deliberately **doesn't** mark the account, so
the next tick retries rather than accepting an unanswered question as finished. The index it reads is
the one place a Convex index on an optional field being **non-sparse** is the behavior we want —
never-swept accounts have no value, `undefined` sorts before every number, so the range *is* the queue.

## D67 — Freeform hazard areas, and shore bands that come off the water body's own outline (A05b)
**Decided (2026-07-28; built in A05b.)** Completes the third of D51's three primitives, and instantiates
the "snap to shoreline" affordance research §4 logged and Phases 09a and 10 each deferred. Both are
authoring — no lifecycle, no new hazard type, no schema change.

**Snapping is offered for `thin_ice` and `open_water`, and no others.** The A05b plan opened by naming
`thin_ice_shore` and `ice_edge`, which are **not hazard types** — research §4 used them as English
descriptions of a *shape*, and the plan read prose as identifiers. These two are the existing
vocabulary's shore-shaped members: rotten shore ice, and a lead running along the ice edge. *Considered
and rejected:* every line-capable type (snapping a mid-lake pressure ridge to a shoreline is offering
the wrong geometry, confidently), and adding `wet_crack` / `overflow_slush` / `shell_area` — all of
which frequently *occur* near shore without being shore-shaped.

**Areas are drawn with terra-draw on web and tap-to-place on mobile — two UXs for one primitive, on
purpose.** terra-draw has **no React Native adapter**; every adapter it ships targets `maplibre-gl`,
the DOM library, and mobile's map is a native module. So the question the plan asked — *is a ~218 kB
draw chunk acceptable on a phone?* — had no answer, because the chunk can never reach one. What was
really being chosen is per-client mechanism. Web gets real vertex dragging, which is the specific
capability D51 named when it deferred polygons in the first place; mobile gets the close-the-ring step
on the tap-to-place trace that has shipped since Phase 09a. The chunk stays **lazy** and is fetched only
by the person who arms the tool.

**No type defaults to a polygon.** `HAZARD_DEFAULT_GEOMETRY_KIND` gains no `polygon` entry, so the
primitive is reached only by switching a draft to it — exactly the "opt-in, de-emphasized advanced
affordance" D51 specified. On the ice this also protects the **two-tap guarantee**: an area needs
three taps and a close, so every type still starts as a circle at the skater's GPS and a mitten-fumble
that hits Done early still files something useful. A **hand-drawn** polygon correspondingly **survives
a re-type** where a line does not: reaching one took a deliberate opt-in plus three placements, and the
type picker must not silently destroy the primitive that costs the most care.

**A snapped band is the exception to that, and only that one** *(amended 2026-07-29, from the review)*.
Re-typing away from a shore band **drops the ring**. The two rules read as contradictory and aren't:
what "survives a re-type" protects is *effort*, and a band cost two clicks, not three placements plus an
opt-in. What it would carry across is worse than nothing — a `pressure_ridge` shaped exactly like a
shoreline, a footprint the on-ice watcher measures against, asserting a geometry derived for a different
type's shape. Web was doing this silently, directly beneath a comment claiming it didn't; mobile already
reset to a circle. The rule is now the same on both.

**A snapped band is stored as an ordinary `polygon`, and `bufferMeters` means what it means
everywhere else.** The geometry is the shore arc buffered by the band half-width; `bufferMeters` is
then the type-aware uncertainty halo `hazardFootprint` applies to any polygon. One rule downstream —
which is the only thing that makes *"snapping is an input convenience, not a stored relationship"*
true rather than merely said. Taken seriously in the UI too: the moment someone drags a corner on web,
the band stops being snapped and becomes an ordinary area, and the copy says so.

**The halo is a second quantity, not the same one twice** *(amended 2026-07-30, from Greptile's review
of PR #32)*. A band derived at half-width `H` and stored with halo `B` warns from `H + B` out: at the
default 25 m with `thin_ice`'s 10 m margin, a skater who said "25 m out" gets a footprint reaching 35 m.
Read cold that looks like the buffer being applied twice, and it isn't. `H` is a claim about the **ice**
— rotten shore ice runs tens of meters out, which is why `SHORE_BAND_DEFAULT_HALF_WIDTH_M` is 25 and not
the type's 10 — and `B` is the type's uncertainty about **where any hazard's edge is**, which every other
hazard in the app also carries. Dropping `B` would make a shore band the only hazard whose footprint is
exactly its author's eyeball estimate, which is D3 read backwards: for a hazard footprint the fail-safe
direction is *out*, and warning 10 m early is the error worth having. *Considered and rejected:* deriving
the band at `H − B` so the total lands on `H` (breaks whenever `B ≥ H`, and quietly makes the number the
skater set not the number the ring uses), and storing the band with `bufferMeters: 0` (no downstream
special case — `hazardFootprint` handles a zero halo — but it strips the one hazard that most needs an
uncertainty allowance of the only one it had).

What the objection *did* land is **disclosure**. A band was the one primitive whose stepper number wasn't
the whole footprint — on a line the buffer *is* the footprint, on a hand-drawn area the number is
explicitly "give around the edge" — and both clients now name `H + B` next to the stepper and say why the
two differ. A geometric test pins the relationship (ring alone reaches `H`, footprint reaches `H + B`, and
the footprint can never reach *less* far than the band) rather than leaving it to be re-derived.

The other obvious objection — a halo around a shore band spills onto land — **needed no new code**. Phase
9.5's `clipFootprintToBody` already intersects a hazard's buffered footprint with the body polygon at
insert, stores the clipped result, and is what the map draws and `distanceToHazard` measures. A shore
band is the exact case it was written for, so the landward half of the band *and* of its halo are
confined to the ice automatically. The band is therefore buffered **symmetrically** and left to that
clip rather than offset one-sidedly here: two places deciding where the ice ends is how they come to
disagree. *Considered and rejected:* storing the band as a `line` whose `bufferMeters` does all the
widening — it reuses more machinery and would have shipped independently of polygon authoring, at the
cost of two geometry kinds downstream for one affordance.

**Only one size stepper is ever on screen.** Two widths exist in the model — the band half-width that
derives the ring, and the halo around it — and never at the same moment. While snapping, ± tunes the
half-width and the ring re-derives live; on a hand-drawn area it tunes the halo.

**"While snapping" means while two shore taps are in hand — including while the band is refused**
*(amended 2026-07-29, from the review)*. Both clients originally keyed the stepper on the band having
come back *valid*, which took the width away at exactly the moment it was the fix. The commonest refusal
is a band wide enough to seal into itself: measured on a ~100 m-radius pond going the long way round, the
default 25 m half-width refuses where 15 m succeeds **at the same two taps**. A refusal is a state of the
band, not the end of snapping, so it keeps every control that could rescue it — narrower, the other way
round, or a different stretch — and the refusal copy names the width first. A safety affordance that
dead-ends someone standing on ice with a hazard to file is worse than one that was never offered.

**The shorter arc is the default, with an explicit "go the other way".** Two taps on a ring define two
arcs; shorter is right almost always and silently wrong on a small pond or a narrow bay, where the band
a skater means is most of the perimeter. A control, not an inference — and specifically not inferred
from the map center, which is unpredictable in exactly the cases that need predicting. **Taps that
resolve to different rings are refused rather than guessed** (an island's shore and the mainland's, or
two parts of a MultiPolygon), in the same spirit as A02's clip-refusal threshold, as is a tap more than
500 m from any shoreline and a buffer that comes back as two lobes.

**The polygon validator stopped being decorative.** `isValidHazardShape`'s `polygon` branch read
`coordinates[0]` and nothing else — first ring of first part — capped vertices per-ring rather than in
total, never required closure and never checked self-intersection. It was unreachable while no client
could author a polygon; this decision makes it the thing standing between a scripted client and a
footprint the on-ice watcher buffers on every GPS fix. Now every ring of every part, closure required,
one cap across the whole geometry (forty holes of forty vertices cost what one 1,600-vertex ring does),
and `ringSelfIntersects` on each ring. terra-draw refuses a crossing ring on web as a courtesy; the
server refuses it because a client's manners are not evidence.

## D68 — Depth is a best-available number that carries its provenance (A06a)
**Decided (2026-07-29; A06a kickoff.)** No single source gives us water body depth, and the sources differ in
kind — some measured, some modeled — so depth is stored as a **best-available value plus a record of
which rung produced it**. Four rungs, highest first: an **operator override** (a state-agency survey or
local knowledge, typed into the A02 per-body editor); **LAGOS-US DEPTH** (observed, ~65 compiled agency /
university / monitoring sources, water bodies > 1 ha); **HydroLAKES `Depth_avg`** (`Vol_total / Lake_area`);
and **GLOBathy `Dmax`** (random forest over shoreline length / area / volume / elevation / watershed
area).

**Provenance is per measurement, not per body.** The register's A06 entry proposed a single
`depthSource`, which cannot be honest: LAGOS-US holds 17,675 maximum depths and only 6,137 means, so a
body will routinely carry a measured max next to a modeled mean. `meanDepthSource` and `maxDepthSource`
are separate fields.

**HydroLAKES splits into two rungs on `Vol_src`.** `Vol_src` 1 or 2 means `Depth_avg` derives from a
*reported* volume rather than the geostatistical model, so those rows rank above `Vol_src = 3` —
`hydrolakes_reported` and `hydrolakes_modeled` are distinct enum values. Free to honor, and treating all
of HydroLAKES as one modeled rung would discard real measurements.

**The ladder exists because the display depends on it (D3).** Mean and max depth are shown to skaters
(founder call), and a 90 m-DEM-derived estimate must not render like a depth-sounder transect: a measured
depth reads plainly and names its source, a modeled one reads as an estimate. Without per-measurement
provenance that distinction cannot be drawn, and the honest fallback would have been to show nothing —
which would have left ~93% of the corpus blank *and* thrown away the modeled numbers that are perfectly
adequate as a decay input. Provenance is what lets one number serve both purposes at different
confidence.

**The operator rung is never overwritten by an import.** `waterBodies.importCanonical` patches an
explicit field list, so depth already survives a canonical re-import; the depth loader additionally
refuses to write over an `operator`-sourced value. *Considered and rejected:* a single `depthSource`
(dishonest, above); storing every source's value and resolving at read time (a join table for a number
almost nobody will disagree about, and it puts ladder logic on the read path); and inferring shallowness
from surface area alone (Shelburne Pond is 194 ha and about 1.5 m deep — the inference this decision
exists to stop being necessary).

## D69 — Shallowness amplifies the thaw response only, never the cold one (A06a)
**Decided (2026-07-29; founder call at A06a kickoff.)** Shallow water melts from the bottom and goes out
early, which is why D56 wanted a body-level shallow signal — but it *also* freezes earlier, because there
is less stored heat to give up. The physics points both ways, so "shallow ⇒ more weather-volatile" was a
real candidate: scale the multiplier's deviation from 1 in whichever direction it already points.

**Rejected, because its cold half is the unsafe half.** A symmetric amplifier would make cold-side
*healing* faster on small ponds — the class of body where a skater is least protected and where the
consolation "D56's never-hide bound caps it at `aging`" is doing more work than it should have to. The
conservative reading is taken instead: **shallowness scales the `thawTerm` in `weatherDecaySignal` and
never touches the `coldTerm`.**

That lands correctly in every response class without changing a sign. `refreeze_healed` subtracts its
thaw term (a thaw keeps a lead open → persist), so shallow persists harder. `structural` adds its thaw
term (a thaw can melt a ridge out → fade to prompt a recheck), so shallow prompts the recheck sooner.
`rotten` subtracts (a thaw worsens rot), so shallow keeps the warning up longer. `weather_insensitive`
is untouched at m ≡ 1. So all three of D52 §5's locked sign-flips survive by construction rather than by
test, and the never-hide bound is unmodified.

**The guarantee is directional per response class, not "further from 1"** *(corrected during the build,
2026-07-30)*. The plan stated the stronger invariant — shallowness always moves the multiplier further
from 1 — and a property test refuted it in about two seconds: in **mixed** weather where cold wins
narrowly, a deep body reads just above 1 and a shallow one just below, so the shallow multiplier lands
*closer* to 1 and on the other side of it. That crossing is **correct**, not a bug — the same period
genuinely nets "refreezing" for a deep water body and "thawing" for a shallow one, which is the entire content
of the decision. What holds absolutely is per-class: shallow `structural` ≥ deep, shallow
`refreeze_healed`/`rotten` ≤ deep, `weather_insensitive` identical, and with no thaw nothing changes for
any type. Worth recording because the weaker-sounding invariant is the one that is actually true, and a
test asserting the stronger one would have been a test asserting a misunderstanding.

**Shallowness is a boolean, and it has to be.** The manual `shallow_early_thaw` `bodyFeature` carries
no number, and it must feed the same input — a body is shallow if its depth says so **or** a local flagged
it. That flag is *permanent infrastructure*, not the stand-in the register called it: 73% of our corpus is
under 1 ha, below the floor of every global depth source, and small ponds are exactly where the shallow
signal is most predictive. Threshold: mean depth ≤ 3 m, or max depth ≤ 7 m when mean is absent (the common
case; ~0.4 is the usual mean/max ratio). Tunable numbers in the "signs locked, magnitudes refittable"
family, surfaced read-only on the Phase 07-2 tuning page.

*Considered and rejected:* a continuous depth curve (wants the decay-magnitude refit's corpus, and the
`bodyFeature` can't express it); and a depth-derived **freeze-up prediction** — depth plus degree-days is
the classic Ashton-style estimate, and "this pond usually takes first ice" is a prediction, not history
(D3). Same three-seasons corpus gate as hazard-recurrence promotion.

**Both thresholds are provisional, and the max one is provisional in a specific way** *(founder call,
2026-07-30)*. `SHALLOW_MEAN_DEPTH_M = 3` stays at the limnological convention — the one number here with
outside support — and moves only on real data. `SHALLOW_MAX_DEPTH_M = 7` is the **middle of a defensible
5–9 m band**, not a derived value: Hutchinson's volume development puts mean:max anywhere from ~0.33 to
~0.6, and flat shallow ponds sit at the *high* end, which makes 7 m mildly over-inclusive on its own terms.

It stays high because **the errors are asymmetric**. Shallowness only amplifies the thaw term, so a false
positive makes a `refreeze_healed`/`rotten` warning linger and prompts a ridge recheck sooner — bounded by
never-hide and the map's opacity floor — while a false negative loses the signal outright on a water body that
deserved it. Cheap error against expensive error, so the objection to over-inclusiveness becomes the
argument for it. The remaining false negative has a named shape: a broad shallow sheet with one deep hole
(mean 2 m, max 9 m) reads as not shallow, mitigated by a mean always winning when present and by the
`shallow_early_thaw` flag overriding the number entirely.

**And it gets settled with data rather than argument.** LAGOS-US DEPTH carries ~6,137 water bodies with *both* a
mean and a max — a labeled set where `mean ≤ 3 m` is ground truth. **Step 6 of `scripts/lake-depth`'s
runbook** sweeps the cutoff against our own region's matched water bodies, minimizing false negatives first, and
tests relative depth on the same set. That check lives in the procedure that produces the evidence, not in
a plan doc, because Phase 07-2 built a metric *and* an index to decide whether a cron was worth writing and
nobody pointed at either for months.

## D68 amendment — an operator depth carries its evidence, publicly (A06a)
**Decided (2026-07-30; founder call.)** The `operator` rung's public label was *"entered by a moderator"*,
which is attribution in name only — it says a human is responsible without saying what they were reading.
`setDepth` now takes an optional **`sourceNote`**, stored on the body and **shown to skaters in place of
that label**: *"Depth: NH Fish & Game bathymetry, 1998."* rather than *"Depth: entered by a moderator."*
That is the difference between a hand-entered number being trusted and being checkable, and it costs one
text field.

**Optional, not required.** A moderator who simply knows the pond has nothing to cite, and forcing the
field would produce "local knowledge" typed by rote — a citation-shaped string with no citation in it. An
absent note falls back to the generic label, which is honest: it correctly says we don't know the basis.

**One note per body, unlike the sources themselves.** Provenance is per *measurement* (D68 proper) because
mean and max routinely arrive from different datasets; a moderator reading a chart, by contrast, gets both
numbers off the same one. Free text absorbs the rare split — *"mean from the 1998 chart, max from the 2015
DEC survey"* — without a second field nobody fills.

**Two rules that keep it from lying.** The note is **cleared when no depth remains**, so a body can never
assert a 1998 chart beside numbers a global model supplied; and it is attached **only to the `operator`
rung** in the caption, so a note left behind next to a modeled value never reads as a citation for the
model's number. It also goes into the `moderationActions` reason, because the moderation log is where you
ask *"who claimed this, and on what basis"*, and a reason that omits the basis makes you go and diff the
row.

## D68 amendment 2 — an operator edits one measurement, and a rejection is durable (A06a)
**Decided (2026-07-31; A06a review, founder call.)** Two rules about *writing* rung 1, both found by
reviewing the build against D68 rather than by anything failing.

**A moderator's save touches only what they touched.** `setDepth` originally took a plain number per
measurement and stamped `operator` on everything it received, while the editor pre-filled both fields
from the row — so saving a max you knew relabeled the HydroLAKES mean beside it as a survey reading. The
skater-facing caption lost its `~`, and the value became immune to correction by any future import. The
value of provenance is entirely in its being *true*, so a write path that can silently falsify it is worse
than no provenance field at all. Each measurement is now three-state: **absent** leaves the value and its
rung alone, **a number** is the moderator's reading, and **`null`** is a rejection.

**A rejection keeps the rung.** When a moderator clears an imported depth, the number goes and the
`operator` rung **stays** as a tombstone, which is what stops the next ETL run from putting it back.
*"A human read HydroLAKES' 14 m and says it's wrong"* is a durable claim about the water body; if it evaporates
on the next run it was never worth making. This inverts D68's original *never provenance without a
number*, deliberately — that rule was protecting the **caption**, and it still does, because
`describeLakeDepth` renders nothing without a number. A tombstone is therefore invisible to skaters and
legible to the ladder, which is the split we want. It is reversible (`clearDepthOverride`), and the
loader reports it separately from "already had a better source" so the person running an import sees the
collision rather than inferring it from a count.

**Related:** [D68](#d68--depth-is-a-best-available-number-that-carries-its-provenance-a06a), [D3](#d3--safety-first-non-authoritative-framing-product-defining),
[`phase-A06a`](./phases/A06a-body-depth.md).

## D70 — Water-body profile content is derived or third-party, never hand-maintained (A06c/A06d)

**Decided (2026-07-30; founder call at A06c scoping.)** Every field in the expanded water body profile must come
from geometry we already store, an ETL source, a user report, or a URL template. **Hand-written per-body
prose and hand-maintained per-body notes are out of scope.**

**Because the alternative has a known failure mode, and we can watch it happen.** The clearest example in
our own region is Christopher Boone's **Catamount Hardware Ice Atlas**
(<https://catamounthardware.com/ice/>), surveyed 2026-07-30 — and it should be said plainly that it is
*good*: 36 hand-picked NH and VT bodies, each with coordinates, elevation, surface area, dimensions, mean
and max depth, individually named launches with their parking and facilities, and a curated set of
external references. **Several ideas in A06c and A06d are lifted straight from what it chose to record** —
elevation as a first-class field, per-body reference links, tying depth to freeze behavior in prose, and
naming put-ins by compass side. It is also the source of the sharpest one-line framing of D3 any of us has
written: *"This site tells you where to find ice, not whether it is safe."*

**And its public update log runs 21 Dec 2023 → 3 Feb 2024, then stops.** One winter. That is not a
criticism of the author — it is the structural cost of the model. Hand-curation puts the maintenance
burden on one person every season, and the burden never shrinks, so the failure mode is not that the
content becomes *wrong* but that it becomes **unfalsifiable**: the write-ups are all still there, still
plausible, and nobody can tell which sentences are still true. A launch description from 2023 looks
exactly like one from last week.

That is the failure we are designing against, and the reason is not that we would be more diligent. **We
would not be.** The only durable answer is that no sentence on our water body pages should require a human to
keep it true.

The second reason is arithmetic. Curation scales to the ~36 bodies someone cares enough to write about.
**We have 116,070.** Anything requiring a human per body is a feature for 0.03% of the corpus that *looks*
like a feature for all of it — which is worse than not having it, because a skater cannot tell which water bodies
got the treatment.

**What this rules in.** Depth (A06a), elevation, long axis, shoreline length and wind fetch are all derived
from a polygon or one free lookup. Access points come from OSM (D72). Access blockers come from skaters
and expire (D73). The water body caption is *generated* from those numbers against per-state deciles — so the
prose is ours, it exists for every body that has the inputs, and no sentence can outlive the number it was
built from.

**What it rules out, specifically:** free-text water body descriptions, free-text seasonal access notes, per-body
archival photos, and any "we'll fill these in as we go" field. *Considered:* letting moderators write
descriptions for the top ~50 bodies. Rejected — that is precisely the 0.03% feature, and once the field
exists nothing stops it filling with text nobody dates or re-reads.

**One deliberate exception, and it proves the rule:** the local body-association URL (D71), because there
is no algorithm from a water body's name to its association's website.

## D71 — Reference links are generated at render time, not stored per body (A06c)

**Decided (2026-07-30; founder call at A06c scoping — the founder asked whether the ETL could configure
these links for all 116,070 bodies, and this is the answer that actually delivers that.)**

Every outbound reference link — satellite imagery, weather, regional community search, mapping — is a
**pure function of `(centroid, name, states[])`**, all three already on the row. So they are computed in
`@skating/core` at render time and **stored nowhere**.

**This is the version that covers the whole corpus.** Storing them would mean 116,070 rows of derivable
strings, a migration to add them, a backfill to populate them, and a re-backfill every time a provider
changes a query parameter. Generating them means **full coverage on day one**, automatic coverage for
every body imported later, and a provider format change costing one function edit instead of a corpus
rewrite. The stored version is more work for a strictly worse result.

**Corollary — P2: a link is not an integration.** A URL template costs no storage, no quota, no license and
no legal review. This is what lets the regional-community link ship *now* while forum ingestion stays
behind the Q8/L5 legal gate: the gate is about **republication and consent**, and a link republishes
nothing — the skater arrives at the community's own site under the community's own terms. It is the 5% of
the ingestion feature carrying 0% of its risk.

**The one exception, stored because it cannot be derived:** `referenceLinks[]` on `waterBodies` for local
water body associations. Expect tens of bodies, not thousands. Operator-editable, preserved across re-import
like `curatedBoost`.

## D72 — Parking is modeled apart from put-ins, and directions route to the car (A06d)

**Decided (2026-07-30; founder call.)** `putIns` was one coordinate, and `directionsUrl` sent a car to it.
For a drive-up launch that's right; **for a hike-in pond we hand a maps app a destination it cannot route
to**, and the skater discovers this at the trailhead, in winter, an hour from home.

So: a new **`parkingAreas`** table (coord, name, amenities, source, status); `putIns` gains
`name` / `parkingAreaId` / `approachMeters` / `approachKind`; and **directions target the parking area when
one exists, else the put-in**. `directionsUrl` itself is unchanged — only its call sites get smarter.

**Additive, deliberately.** *Considered and rejected:* generalizing `putIns` into an `accessPoints` table
with a `kind` discriminator. Cleaner on paper, but `putIns` is load-bearing across drive-time bands, the
notification fan-out, A03 deletion and the Phase 05 feed — a metadata phase should not put five other systems
on its critical path for a modeling nicety.

**Names come from OSM, and that is the whole reason this scales.** "Lake Fairlee Boat Ramp" *is* an OSM
`leisure=slipway` with a `name` tag; so are fishing access areas, town beaches and trailhead lots. A second
`osmium tags-filter` pass over the *same* Geofabrik extract we already download yields named put-ins,
parking, toilets and trails corpus-wide, with **no new source, no new download, no new account**. Where OSM
has no name, a **deterministic compass-side label** ("North launch") is derived from the point's bearing off
the centroid — re-derivable on every import, never drifting, and matching how skaters already talk about a
water body's ends.

Derived rows sit on an **`osm` rung below `official`** and never overwrite an operator-set point — the same
precedence discipline as the A06a depth ladder. **Amenity scope:** toilets, trails, parking, boat ramp (kept
for the ice-fishing crossover, and free because it's the same tag we read to find put-ins). Food excluded —
everyone has a maps app for restaurants, and it's the amenity most likely to be wrong.

**Coverage will be patchy** in the rural Northeast, and that must not become an argument for hand-entering
the rest (D70). It is strictly more than the zero we have now.

### Second amendment (2026-08-10) — *directions* re-target; **drive-time bands do not**

*"Directions target the parking area"* was written as though it named one behavior. The A06d kickoff
found it names two, with very different costs, and only one of them is *"only its call sites get
smarter"*:

| surface | what it targets today | cost of re-targeting |
|---|---|---|
| the **directions deep link** | a put-in coord (`directionsUrl`, two call sites) | pick a better target — genuinely free |
| the **drive-time band** | **`body.centroid`**, via `bandForCoord` at `notifications.ts:175` and `reports.ts:795` | an access-coord lookup per body, inside the notification fan-out and **per report in a feed page** |

> **Founder call: the link re-targets now; the bands stay on `body.centroid`.**

The bug this decision exists to fix — a maps app handed a destination it cannot route to — lives
entirely in the link, so the free half buys all of the stated value. The band's residue is real and is
recorded rather than hidden: a mile-away trailhead still classifies against the water rather than the
car, so its 30/60/90 band reads slightly optimistic. **That is a bounded, one-band error on the small
population of hike-in water bodies**, against a per-report read on the feed's hot path for every water body.

**What would change the call** is a denormalized access coord on `waterBodies` — no read cost, but a
second copy of a fact, maintained on every access-point write, of exactly the kind that drifts silently.
Not worth it for a band boundary until something demonstrates that it is.

## D73 — An access blocker is a decaying community alert, not a note (A06d)

**Decided (2026-07-30; founder call.)** *"Road closed south of the gate until repairs are done"* is the most
useful sentence on a water body page and the one most certain to be wrong. It is correct the day it's written and
stale by spring, and **nothing in the system knows the difference**.

So access blockers are modeled on hazards, not on text: an **`accessAlerts`** row against a put-in or
parking area with a typed reason (`road_closed`, `gate_locked`, `not_plowed`, `lot_full`,
`private_no_access`, `other`), confirmed or refuted by other skaters through the Phase 09a confirm/deny
machinery (`pointEvents`, `by_ref`), including A05b's *"never existed"* retraction (D65).

**Decay is weather-insensitive, and this is the part most likely to be got wrong.** The instinct will be to
reuse `HAZARD_DECAY` wholesale. **A locked gate does not thaw.** Applying the D56 weather multiplier would
let a warm week silently expire a road closure — a failure that looks like normal decay and is invisible in
review. So: a plain ~30-day TTL, extended by confirmation, with **no weather term at all**.

**Hard-expires at the A05a season boundary.** Closures often span seasons, but an alert must never outlive
its evidence; the map starts each winter clean and the community re-establishes what's true, which is also
the cheapest possible re-survey. **Never hides the put-in** (the hazards never-hide invariant) — it
annotates and de-prioritizes for directions. Moderators may pin an `official` alert that doesn't decay, the
analogue of an official put-in.

## D74 — One weather physics source; NWS alerts are an advisory layer that never feeds a calculation (A06c)

**Decided (2026-07-30; founder call.)** **Open-Meteo remains the single source for anything that feeds a
calculation** — forecast plus the `past_days` history the D56 decay math runs on. **NWS
(`api.weather.gov`) is added** for what it uniquely has: official winter-storm, ice-storm and wind-chill
**alerts** from the local forecast office. Free, no API key, US-only, one `User-Agent` header.

**Do not blend them.** Two providers disagreeing yields a *worse* number, not a better one, and averaging
them would silently break the reproducibility of hazard decay — which depends on one deterministic input
that can be re-fetched and re-derived. A decay multiplier you cannot reproduce is one you cannot debug or
refit, and the refit is already on the roadmap.

So the boundary is sharp: **Open-Meteo computes; NWS informs.** Alerts render as a labeled, attributed
advisory strip and never enter a formula. Polled **per state on a cron** (alerts are issued over
counties/zones, so one state fetch serves every body in it) — keeping read cost independent of corpus size,
the `listInViewport` lesson applied before it can bite.

*Considered and rejected:* **MerrySky**, which is a frontend over Pirate Weather and Open-Meteo — the same
data we already pull, with a nicer UI and no API to buy. Recorded because it looked like a third source and
isn't one.

**Coverage gap:** US-only. A Québec expansion needs Environment Canada, a different API on different terms.

## D75 — Satellite imagery ships as a link first; the license blocker is resolved, the cost one isn't (A06c)

**Decided (2026-07-30; founder call.)** The roadmap parked a satellite-imagery layer as *"needs design — and
it needs an imagery source whose terms permit the use."* **The terms question is now answered:** Copernicus
Sentinel data is under the free, full and open Copernicus license — reproduce, distribute and adapt, with
attribution. What remains is cost, not permission.

**Tier 1, now: a Copernicus Browser deep link.** Centroid, zoom, Sentinel-2 L2A true color, ~14-day window.
No account, no quota, no license question. At 10 m with a ~5-day revisit the difference between open water,
black ice and snow-covered ice is visually obvious; cloud cover is the real limiter, which is why the link
opens a *window* rather than a date.

**Availability is derived, not curated (D70).** 10 m pixels cannot resolve a 2-hectare pond, so
`satelliteImagery: 'auto' | 'on' | 'off'` defaults to `auto`, resolved against a surface-area threshold,
with operator overrides for the exceptions. Worth noting for the Phase 07 posture: **this toggle needs no
redeploy** — "constants stay in code" governs *constants*, and per-row data edits through the water body editor
and takes effect immediately. The threshold driving `auto` is the constant; the per-body override is data.

**Tier 2, deferred with a trigger: imagery in the app.** The Copernicus Data Space free tier is **10,000
requests + 10,000 processing units/month, 300/min**; a full-screen tile view is ~10–20 requests, so raw
that's ~500–1,000 water body views/month. **Server-side tile caching is what makes it viable** — the open license
permits it, and a body only needs re-fetching once per ~5-day revisit. **Do this when** we know which bodies
get real traffic, since caching only wins if reads concentrate.

**Planet: waited on, not rejected.** Their public catalog (Sentinel, Landsat, HLS, Copernicus DEM) is the
*same free data*; paying buys **PlanetScope — ~3 m, near-daily**, which is a real difference for ice, since a
water body can go from open to skateable in 48 hours and a 5-day revisit can miss the whole onset. Against that:
quote-based commercial pricing, a pilot with no revenue, and **no evidence yet that anyone opens the imagery
link at all**. Low-regret detail — Planet serves public data from Sentinel Hub endpoints, the same API
surface as Copernicus, so building against Copernicus now is not a lock-out. **Trigger:** real usage of the
free link **and** a case where the 5-day revisit demonstrably missed a freeze event.

**Windy: declined on technical grounds, not price.** Their Map Forecast API is *"a library based on Leaflet
1.4.x"* and tightly coupled to it; **we render MapLibre**, so there is no overlay path — €990/year would buy
a second map engine, not a layer. Their free tiers are unusable anyway (dev-only; the point API returns
deliberately shuffled data). We link out instead (D76), which delivers the same skater-facing result for €0.
Full numbers in [`05-accounts-and-credentials.md`](./05-accounts-and-credentials.md).

## D76 — External links open in an in-app browser on mobile, never a WebView (A06c)

**Decided (2026-07-30; founder call.)** Linking out is fine on desktop; on mobile a skater must not be
ejected into Safari and left to find their way back. So every outbound reference link opens via
**`expo-web-browser`'s `openBrowserAsync`** — SFSafariViewController on iOS, Chrome Custom Tabs on Android:
the page opens *over* our app with a Done button and returns the skater exactly where they were.

**Not a `WebView`, and the reason is legal before it is technical.** Rendering a third-party page inside our
own chrome **frames someone else's site inside our UI**, which many providers' terms prohibit outright. An
in-app browser is unambiguously *a browser* — the provider keeps its URL bar, its branding and its terms, and
there is no framing question to lose. A WebView would also inherit auth walls, cookie banners and consent
flows with none of the system browser's handling for them, for more code and more surface.

**Rule:** a `WebView` is only for content we are licensed to embed (a provider's own documented embed
widget). Everything else goes through the in-app browser; web stays a plain new tab.

**One deliberate exception:** **directions**. `directionsUrl` keeps handing off to the real maps app, because
navigation belongs there — a skater wants turn-by-turn on their lock screen, not a browser tab inside a
skating app.

## D77 — Hazard identity is one clustering primitive read through two time windows (A05c)

**Decided (2026-07-30; founder call at A05c scoping.)** *"Are these the same ridge?"* within a winter and
*"is this the ridge that forms here every winter?"* across winters are the **same geometric judgment**
with a different time bound and a different tolerance. So there is **one** `clusterHazards` function in
`@skating/core`, with two callers and two constant sets:

| | Within-season (duplicates) | Cross-season (recurrence) |
|---|---|---|
| Tolerance | `DUPLICATE_MATCH_METERS` = 25 | `RECURRENCE_MATCH_METERS` = 80 |
| Families | all six | five (the four promotable, plus `volatile` at D78's raised bar) |
| Computed | **at read time** in `hazards.listForBody` | **by a job**, stored in `hazardRecurrence` |

**Matching is footprint-to-footprint, never centroid-to-centroid.** A `pressure_ridge` is a `LineString`
with a buffer that often spans a bay; two ridges overlapping along different segments can have centroids
400 m apart while sharing 300 m of geometry. The tolerance is therefore a **gap**, which makes 80 m a far
tighter claim on a 600 m ridge than "centers within 80 m" would be.

**The tolerances differ in that direction deliberately.** Within a season, two pins 80 m apart may be two
different leads and collapsing them would under-warn; across seasons a ridge re-forming within 80 m *is*
the same feature, because ice does not reassemble to the meter. **Tight for identity, loose for
recurrence.**

**One is derived and one is stored, and that asymmetry is about read bounds, not taste.**
`listForBody` already collects all of a body's active hazards in one bounded read (Phase 09a's call 6), so
within-season clustering is free there and can never go stale. The cross-season read is the opposite:
`hazards` has no time index and never ages out — `listPromotionCandidates` had to be capped at 500 rows
mid-review for exactly that reason — so recurrence is precomputed at the season rollover.

**A season contributes at most one observation.** Three skaters pinning the same ridge in one January is
**one** winter of evidence. `seasonsObserved` is a set keyed on `seasonOf(firstReportedAt)`, the clock
nobody can move (D63). Without this, one enthusiastic week becomes "a pattern".

**Why:** building the two separately guarantees they drift into disagreeing about what "the same ridge"
means — this repo already has that scar, in the hazard verdict vocabulary written down in four places
where only three were updated for D65.

> **Built 2026-07-31.** One `clusterHazards`, four callers — the map read, the draw-time nudge, the
> auto-merge bar and the recurrence job — so the primitive earned its keep beyond the two windows this
> decision names. Two guards had to be rebuilt during the build and the corrections are recorded in
> A05c §15.1: the chaining guard is **relative to the largest member** rather than an absolute span (any
> absolute cap tight enough to stop chaining refuses to merge two pins of one 600 m ridge), and it is
> compared **per axis** rather than on a diagonal (two crossing ridges overlap, and a diagonal measure
> refuses them purely because they point different ways).

## D78 — A recurrence claim is history with its denominator attached, and it is admin-only until it clears a tunable bar (A05c)

**Decided (2026-07-30; founder call.)** The corpus gate the roadmap set — three seasons of in-app hazard
rows — cannot fire before roughly 2029, and dev holds **one** hazard row today. Rather than defer, the
engine is built now and **thin patterns stay inside `/admin`**:

- **Operators see everything** from the first winter, including a 1-of-1 cluster. Patterns can be watched
  forming, and the public bar gets set from evidence instead of a guess.
- **Skaters see nothing** until `RECURRENCE_ADVISORIES_PUBLIC` is on **and** the cluster clears
  `RECURRENCE_PUBLIC_MIN_SEASONS` (start **2** of the last 4; raise to 3 if it reads noisy). The same
  constant gates the *timing window* ("late December to February"), so the two can never be set to
  disagree and a raise makes both claims more conservative together.
- **`publiclyVisible` is stored on the row, not filtered client-side** — otherwise "admin-only" means
  "admin-only if you don't open the network tab".

**The claim itself is bounded by D3.** Every public advisory carries **both** numbers ("3 of the last 4
winters", never "most winters"), is written in the past tense with a reporter ("skaters have reported…",
never "there is…"), has no confirm loop, no decay, no pin and no halo, and **never enters the on-ice
payload** — a statement about past winters must not become a live warning about ice underfoot. It also
never feeds `displayScore` (D49), trust, points or the bounty gate.

**The `volatile` family is the one raised bar.** Recurring `thin_ice` / `open_water` / `thawed_rotten`
may propose a **`shallow_early_thaw`** feature, because a spot that goes out early *every* March is a
property of the water body bed rather than of the weather — but only at **3 seasons minimum regardless of the
public constant**, and only where A06a's depth (D68/D69) does not contradict it. Recurrence is how that
flag finally gets *proposed* from observation; depth is how the proposal gets *checked*.

**Why:** the D3 trap is showing a skater a one-winter coincidence dressed as a pattern — which the gate
prevents. Deferring the machinery would instead mean three winters of rows nobody ever looked at as a
series, and a matching radius tuned from scratch in 2029.

> **Built 2026-07-31, shipped dark.** `RECURRENCE_ADVISORIES_PUBLIC` is `false`, so the public read
> returns an empty list whatever the corpus holds and the whole engine feeds `/admin/recurrence` and
> nothing else — the intended state, not an unfinished one. Two build-time corrections worth carrying
> here: the advisory names a **family** rather than a hazard type (a cluster can hold a `pressure_ridge`
> and an `ice_heave`, so naming one would report a detail the record does not carry), and the timing
> clause reads *"first reported late December to February"* rather than *"between…"*, because the label
> collapses a fully-covered month to its bare name and "between January" is not a sentence.

## D79 — A moderator can author a body feature directly, not only promote a hazard into one (A05c)

**Decided (2026-07-30; founder call.)** `bodyFeatures.create` has existed since Phase 09a and has **no UI
anywhere** — `/admin/features` is list-and-demote only — so the only way to hand-create a permanent
feature today is the Convex dashboard or the CLI. Consequently **four of the nine `BODY_FEATURE_TYPES`**
(`constriction`, `bridge_narrows`, `delta`, `shallow_early_thaw`) are unreachable in the product: no
hazard promotes into them and no form creates them.

A05c ships the authoring surface on `/admin/water/$id`, drawing on the water body's own map and reusing A05b's
web authoring (terra-draw, the same primitives hazards use). Web only — `/admin` is a web tree and
terra-draw has no React Native adapter.

**Why:** it is also the answer to "what covers the first three winters". An operator who *knows* a water body
has a spring at the outlet shouldn't wait for the corpus to prove it; the recurrence engine is for the
water bodies nobody on the team skates.

## D80 — Duplicate hazards are consensus, not clutter: prevent, pool, render, and merge reversibly (A05c)

**Decided (2026-07-30; founder call.)** Today duplicates stack. The only dedup anywhere is
`idempotencyKey`, which protects one device's offline retry; two people marking the same ridge produce
two rows, two overlapping halos, two list entries and two independent confirm loops.

**The correction to the intuition, worth recording because it is the opposite of what it looks like:**
splitting confirmations does **not** make hazards fade away. There is no time-based archival at all, and
the map opacity **floor** is deliberate — absence of evidence *keeps a hazard alive* (D3). What splitting
actually costs is: the on-ice alert never escalates from the soft `confirm_request` to `warning`; a
`ridge_crossing` **genuinely expires** at `PASSAGE_EXPIRY_H` off its own `lastConfirmedAt` (D64 — the one
pin that leaves the map on time alone, so splitting *deletes* rather than dims); the freshness clock
under-reports what the community knows; and retirement takes two `fully_healed` votes **per duplicate**.

Four layers, cheapest first:

1. **Prevent** — at draw time, a footprint within `DUPLICATE_MATCH_METERS` of a live same-family hazard
   offers *"confirm that one"* as the primary action, with "no, this is a different hazard" one tap away.
   **Never a hard block**: a skater standing on ice looking at something the map has wrong must not be
   argued with. Costs nothing on the server (both clients already hold the body's hazards) and works
   offline, which is where duplicates are most likely.
2. **Pool** — every gate that *decides* something reads **distinct confirming users across the cluster**
   rather than the row: alert escalation, freshness, corroboration credit. **Archival stays per-row,
   deliberately** — pooling "gone" votes would let two people clearing one pin retire an unexamined
   neighbor, which is pooling in the unsafe direction. *Pool the evidence a hazard is there; never the
   evidence it is gone.*
3. **Render** — overlapping same-family pins draw as one **union** footprint, opening to every reporter
   and every confirmation. A consensus footprint is never smaller than any member, so it can only warn
   about more area, never less.
4. **Auto-merge above a high bar** — same family, footprints genuinely **overlapping** (not merely near),
   IoU ≥ `AUTOMERGE_MIN_FOOTPRINT_IOU`, same season, not a passage marker, nothing already merged,
   promoted or moderator-hidden. **No time-window condition:** a ridge marked in December and
   independently marked again in February is the same ridge, and that second reporter is exactly the
   corroboration it was missing.

**Auto-merge is built on D36's water-body merge pattern**, which is what makes automating it acceptable:
the loser is **tombstoned, not deleted** (`mergedIntoHazardId` + a hop-capped `resolveHazardSurvivor`,
mirroring `resolveSurvivor`), the survivor is the **earliest** `firstReportedAt`, and a moderator
`unmerge` restores both pins intact. **Confirmations are never re-pointed** — D65 names confirmers
publicly, so a confirmation is a named person's statement about a *specific* pin, and rewriting its
`hazardId` would edit that statement; the chain is read *through* instead.

**The residual risk, stated plainly:** a wrong merge costs a distinct hazard its separate identity — the
one failure here a skater cannot undo. It is bounded by the union footprint (a merge can never shrink
warned area), by archival staying per-row, and by an admin panel plus an **unmerge-rate chart**, which is
the only empirical test of whether the bar is set right.

## D53 amendment (2026-07-30, A05c) — supersession is a backlink, not a hiding mechanism; and `shallow_bay_early_thaw` → `shallow_early_thaw`

**Founder call at A05c scoping**, in these words: *"A hazard from previous seasons that has been promoted
should still be visible as a reported hazard in all years in which it was reported. A recurring feature
is a pattern, not a real marker — so even in seasons after it's been promoted, users will still report
it."*

That names the seam better than D53 did: **a `bodyFeature` is a standing statement about the water body; a
hazard is a sighting by a person on a date.** Promotion adds the first; it must not delete the second, in
any season, past or future.

D53 as shipped does delete it. `hazards.listForBody` filters out every row with `promotedToFeatureId`
set, across all seasons, and `isUserVisibleHazard` additionally makes a promoted hazard unreachable by
permalink and unconfirmable — so a promotion silently rewrites February 2027 as a month in which nobody
reported a ridge. Under one-hazard promotion that was a small distortion; under A05c's *cluster* promotion
it would erase the whole evidence trail the advisory rests on, one click after an operator agreed it was
real.

**So `promotedToFeatureId` becomes pure provenance.** It stops hiding, stops blocking permalinks, and
stops blocking confirmation. Three consequences:

- **New sightings keep arriving and keep counting**, so a promoted cluster goes on growing and its
  denominator goes on meaning something after promotion.
- **Confirmation still works on the sighting** — *"the ridge is here right now"* is a different statement
  from *"ridges form here"*, and only the first is confirmable.
- **The two never race.** After a season boundary the sighting is hidden by the **season** axis (D63) and
  the feature remains — the desired end state, reached by machinery that already exists. Double-rendering
  is confined to the season of promotion, and the drawer carries one line — *"this spot is also marked as
  a recurring feature"* — so it reads as one story. Features and hazards are already separate map sources
  with distinct styling, so nothing else needs building.

`listPromotionCandidates` is the one reader that keeps filtering on the field: an already-promoted hazard
is genuinely finished *as a suggestion*.

**The rename.** `shallow_bay_early_thaw` → **`shallow_early_thaw`** (founder call, same day): there is no
guarantee the spot is a bay — it may be an island's lee, a sandbar, a reef or a shallow delta — and the
old name narrows the type to one of its cases. **Free today and never again:** dev holds zero
`bodyFeatures` rows, so this is a find-and-replace with no migration, which is the argument for doing it
inside A05c rather than "later".

> ⚠ **The reviewer's diff for this amendment is *every reader of `promotedToFeatureId`***, not just the
> new ones. A05a's review pass named the pattern for a value being *widened*; this is the same hazard from
> the other direction — a value being **narrowed** in meaning, landing on code that was right about the
> broader version.

## D81 — The map has exactly one layer toggle, and it is satellite (A06b/A06e)

**Decided (2026-07-31; founder call answering A06b's open questions 2 and 3, and A06c's satellite ask.)**

Two halves, decided together because they are the same rule seen from either side:

**Contours are a property of the detail view, not a layer the user manages.** When a body's drawer is
open, its bathymetric contours are drawn. When it isn't, they aren't. There is no contour toggle.

**Satellite replaces the base map, not the content.** The one switch swaps the cartographic base —
vector basemap ↔ aerial/satellite raster — and takes contours and water-body fills with it. **Hazards,
skate paths, put-ins and parking stay drawn in both modes.**

**Because the toggle A06b proposed would have been a control for a question the user doesn't have.** A
skater does not arrive at the map wanting to *decide about contours*; they want to look at a water body. Making
the layer follow the thing they already did — opening a body — gets the contours in front of them at the
only moment they're useful, with no affordance to find, no state to persist, and no settings row.

**What this dissolves rather than answers.** A06b's Q2 asked how contours interact with `minVisibleZoom`
and D49 prominence on the browse map. Under D81 contours are *never on the browse map*, so the question
stops existing. Q3 asked whether the toggle is per-session or persisted, and whether it shares an
affordance with satellite — also gone, because there is only one toggle left to persist. **Two open
questions closed by removing a control**, which is the shape of most good simplifications.

**The content/chrome line is the load-bearing part of the second half.** Everything we author or receive
— a hazard someone reported, a track someone skated, a launch someone found — survives the swap.
Everything we drew to help you read the map — fills, outlines, contours — is what the photograph replaces.
A skater who turns on imagery to check a put-in must not lose the hazard pins doing it; that would be a
safety regression delivered by a display preference.

**Consequences to hold:**
- Contour tiles load lazily on drawer-open, so the browse map's tile budget is unchanged.
- Contours are not drawn over imagery — no cartographic base to annotate, and they'd fight a photograph
  for legibility.
- The satellite preference is per-device and persisted, default off (A06e as scoped 2026-07-31; D146
  later made the reveal per-body and unpersisted). It is the map's **only** persisted display state.

**Amended 2026-11-07 (B03 §2):** board 3.16 of the skater web mocks draws a Depth switch in the map's
layers menu, and the board is the newer founder call, so depth contours are now a viewer toggle on the
skater map (default on; imagery still supersedes depth while it shows). What does NOT move: hazards
have no switch anywhere — the row is drawn locked on, the store has no hazards toggle, and a stale
stored value is ignored (D3).

**Related:** [D82](#d82--bathymetry-is-context-not-counsel-a06b), [D84](#d84--satellite-imagery-is-two-tiers-with-different-jobs-a06e),
[`phase-A06b`](./phases/A06b-bathymetry-layer.md), [`phase-A06e`](./phases/A06e-satellite-imagery.md).

## D82 — Bathymetry is context, not counsel (A06b)

**Decided (2026-07-31; founder call answering A06b's open question 4 — *"the lines are more for the
aesthetic… we don't have to tell the users anything about the safety or lack thereof with any copy."*)**

**Depth's safety role stays inside the math.** It feeds the D56/D69 decay multiplier, adjusting how fast a
hazard's confidence fades — a computation the skater never reads. **The rendered contour layer carries no
interpretive copy at all.**

**Because saying nothing is strictly safer than saying it carefully, and this is a case where we can.**
A06b called the copy *"the hardest part"*: bathymetry is not ice thickness, and the naïve reading
("shallow = safer") **reverses across the season** — shallow water takes first ice, and shallow water
rots out first. Every careful phrasing of that is still a sentence a skater can act on in the moment they
are deciding whether to drive, which is what **D3** says is not ours to offer. The line we can hold
absolutely is the one with no copy behind it.

**What this settles in the styling**, because a decision like this leaks into pixels:
- **Hazards render above contours.** Contours are decoration; hazards are the product. On any conflict,
  the contour loses — thinner, muted, lower opacity.
- **The contour palette must not resemble the hazard palette.** A blue-to-navy depth ramp a skater could
  read as a severity scale would reintroduce through color exactly the claim we just declined to make in
  words. This is the one styling rule here that carries real weight.
- **The only copy that remains is provenance** — which agency surveyed this, at what interval (D83).
  Attribution, not interpretation.

**A useful side effect:** because contours make no claim, a water body with no survey data costs the skater
nothing — it renders as a flat shape, exactly as today. So Maine's density gate and every other
coverage gate can be set conservatively with no product argument pushing back.

**Related:** [D3](#d3--safety-first-non-authoritative-framing-product-defining), [D52](#d52--per-type-hazard-decay--three-tier-healing-confirmation), [D81](#d81--the-map-has-exactly-one-layer-toggle-and-it-is-satellite-a06ba06e), [D68/D69](#d68--depth-is-a-best-available-number-that-carries-its-provenance-a06a), [`phase-A06b`](./phases/A06b-bathymetry-layer.md).

## D83 — Contours carry their source's native interval and units, labeled; we never resample (A06b)

**Decided (2026-07-31; founder call — *"we shouldn't invent lines that we don't have true data for. Let's
use the units we're given."*)**

NH and MA publish isobaths in **feet**, VT in meters, at different intervals. We tile each state at its
native interval and unit and label it — *"NH GRANIT, 10 ft contours"* — rather than retiling everything to
a common interval.

**Because resampling a survey's contours means drawing isobaths nobody surveyed**, rendered identically to
the ones that were. That is the GLOBathy error at a smaller scale, and A06b exists as a document because we
refused it once already at the dataset level; refusing it again at the interval level is the same
principle, not a new one.

**The cost, accepted knowingly:** contour spacing visibly changes at a state line. That is honest — the
surveys *are* different — but it puts weight on the label, which has to be legible rather than a footnote.

**The related normalization we do keep:** the vertical-datum rule stands regardless. Lake Champlain
(NGVD 1929) and VT ANR (pool elevation at collection) share no reference, so styling reads
**depth-below-surface**, never absolute elevation, and sources are never silently unioned into one
styled-by-depth ramp. Native intervals make that easier to hold — each set already renders as its own
labeled thing.

**The revisit has a trigger, not a date:** a cross-state comparison surface ("the deepest water bodies within 90
minutes") would need common units, and should convert **at read time** from stored native values. The
tiles stay native permanently.

*(A founder aside worth recording because the intuition recurs: 16 fetch bearings were questioned against
18 because 18 "divides evenly into 360°." So does 16 — into 22.5°. Every integer divisor divides evenly;
16 just lands on a fraction, which is nothing to a float. 16 wins because it *is* the compass points, so
every bucket has the name the wind data already uses. See A06c open question 1.)*

**Related:** [D81](#d81--the-map-has-exactly-one-layer-toggle-and-it-is-satellite-a06ba06e), [D82](#d82--bathymetry-is-context-not-counsel-a06b), [`phase-A06b`](./phases/A06b-bathymetry-layer.md).

## D84 — Satellite imagery is two tiers with different jobs (A06e)

**Decided (2026-07-31; scoping A06e out of A06c's §2.3 at the founder's ask.)**

The word "satellite" was covering two features with different sources, different constraints and different
honesty requirements. They ship in order:

- **Tier 1 — aerial base map.** USGS/NAIP orthoimagery, ~0.6 m, **public domain, no key, no quota**,
  refreshed every 2–3 years, leaf-on summer. Answers *where's the pull-off, where's the point, is that an
  island*. **Ships in v1.**
- **Tier 2 — recent ice imagery.** Sentinel-2 L2A via Copernicus, 10 m, ~5-day revisit, free tier of
  10,000 requests/month. Answers *is there ice on it right now*. **Gated on evidence that reads
  concentrate**, because it only fits the quota with server-side caching and caching only wins if they do.

**Because the quota that deferred in-app imagery is a Sentinel-2 quota, and it says nothing about NAIP.**
The high-frequency use case — read the landscape, find the access — is served *better* by 0.6 m summer
aerial than by 10 m winter Sentinel-2, **and** it is the unconstrained one. Splitting the tiers turns
"blocked on cost" into "ship the valuable half now."

**The second reason is honesty, and it's the one that would have bitten us.** A Sentinel-2 view is a
**dated observation** — a specific pass on a specific day, possibly under cloud — not a base map. Rendered
in the same affordance as a base map, without its date foregrounded, it invites *"the water body looked frozen
in the picture"* about an image from eleven days ago. That is the **D3** trap in raster form. Tier 2's
date stamp is not a caption detail; it is the content, which is also why A06e open question 4 asks whether
Tier 2 belongs in the drawer rather than on the map at all.

**Unchanged by this:** **D75** — the Copernicus Browser deep link ships in A06c regardless, covers all
116,070 bodies at zero cost, and remains the right answer for historical browsing and a date slider. This
decision is the second step of that two-step, not a replacement for it.

**Related:** [D75](#d75--satellite-imagery-ships-as-a-link-first-the-license-blocker-is-resolved-the-cost-one-isnt-a06c), [D81](#d81--the-map-has-exactly-one-layer-toggle-and-it-is-satellite-a06ba06e), [`phase-A06e`](./phases/A06e-satellite-imagery.md).

> **Tier 1 amended by D316 (2026-11-25, Phase B05).** The summer aerial is not a skater feature,
> for now and until the founder says otherwise: it is drawn only in the admin console, for staff, to
> place and check marks against the shore. Tier 2
> (the winter passes, now our own archive, D148) is unchanged.

## D85 — Derived geometry stats are measured on the source geometry, not the simplified copy (A06c)

**Decided (2026-07-31; founder asked whether there was a better source for shoreline length — *"maybe
we're looking at the wrong source for this."*)**

`shorelineM`, `longAxisM` and `shortAxisM` are computed in the ETL transform from the **full-resolution
OSM geometry**, immediately before `simplify()` runs — not from the Douglas–Peucker-simplified polygon we
store.

**Because the wrong source wasn't a provider, it was our own copy.** Perimeter is resolution-dependent
(the coastline paradox), our stored polygons are simplified to ~5 m, and Lake Champlain is coarsened
further to fit the D48 8,192-element array cap. Measuring the stored polygon systematically under-reports,
and worst on exactly the large crenellated water bodies where the number is most interesting. Measuring before
simplification removes that error entirely for the cost of one scalar — the array cap constrains what we
*store as geometry*, not what we *measure in flight*.

> **The general rule: the stored polygon exists for drawing; the stats exist for describing. The tolerance
> that makes the first cheap corrupts the second.**

**The consequence that matters for scheduling:** these stats now ride the **canonical water re-import**
(`scripts/etl`), not the A06a depth run. There are **two ETL passes in flight with different cargo**, and
conflating them is how a field gets missed. Inventoried in
[A06a's ordering gate](./phases/A06a-body-depth.md#before-the-etl-runs--the-ordering-gate).

**A free cross-check, not a source:** HydroLAKES carries `Shore_len`, and we already download and join it
for A06a's depth rung 3. Its 10 ha floor covers ~7% of our corpus and its polygon is a different water mask
at a different date, so a disagreement doesn't say who's right — but a 2× gap on a known water body means our
join or ring handling is broken, and that is worth catching at load time. **Log the comparison; store
ours.**

**Rounding (founder call): nearest whole mile / kilometer**, taking the softer of the two offers ("nearest"
over "round up") because rounding up systematically overstates a figure a skater might use to judge a lap.
Under a mile renders as *"under a mile of shoreline"* — no decimal on a farm pond. **Even measured at
source it is never presented as authoritative:** OSM's shoreline is a tracing by many hands and still
won't equal a published survey.

**Related:** [D3](#d3--safety-first-non-authoritative-framing-product-defining), [D25](#d25--units-edits-comment-depth-housekeeping), [D48](#d48--water-body-removal-reversible-soft-delist-curation--landowner-takedown), [D70](#d70--water-body-profile-content-is-derived-or-third-party-never-hand-maintained-a06ca06d), [`phase-A06c`](./phases/A06c-expanded-body-profiles.md).

## D85 amendment — the stats are measured from an interior point, and `centroid` is not one (A06c-1)

**Decided (2026-08-02; found by running §1.4 against real water bodies rather than fixtures.)**

D85 said *measure the source geometry*. It did not say *from where*, and A06c's §1.4 said "cast a ray
through the centroid" — which cannot be taken literally. **`waterBodies.centroid` is Turf's
`pointOnFeature`**, which returns the bbox center only when that lands inside the polygon and a point
on the **boundary** when it does not. That is true of any curved or narrow water body: Lake Willoughby's
stored centroid **is ring vertex 199**, and Lake Champlain's sits **30.7 km** from mid-lake.

Nothing caught it because `pointInPolygon` counts the boundary as inside, and it was harmless for
every consumer the field previously had. It was fatal to the fetch profile: **7 of Willoughby's 16
bearings and 8 of Champlain's returned 0.0**, since a ray cast north from a west-shore vertex
correctly finds no water.

**`centroid` is left exactly as it is.** Every other consumer wants it or is indifferent: drive-time
bands measure to it (`notifications.ts`, `reports.ts`) and you drive to a shore rather than to
mid-lake, and a pin-less report inherits it for the `adminAreas` town stamp, where a shore is in the
shore's town. *Checked and worth recording, because it would have changed the answer:* put-ins are
**not** used for drive-time today.

**A new optional `interiorPoint` is stored instead**, derived at import as the midpoint of the
longest water span across 15 scanlines each way — always strictly interior by construction, and
biased toward open water, which is the right bias for an exposure figure. Only `lib/sampling.ts`
reads it, because **weather sampling was the one consumer the offset genuinely hurt**: Open-Meteo's
grid is 2–25 km, so Champlain's error was one to several cells wrong on an input the D56 decay math
is supposed to be reproducible from.

**Related:** [D48](#d48--water-body-removal-reversible-soft-delist-curation--landowner-takedown), [D56](#d56--weather-driven-dynamic-hazard-decay--the-expanded-weather-since-variable-set), [D85](#d85--derived-geometry-stats-are-measured-on-the-source-geometry-not-the-simplified-copy-a06c), [D90](#d90--wind-exposure-is-frequency--fetch-never-fetch-alone-a06c-1).

## D90 — Wind exposure is frequency × fetch, never fetch alone (A06c-1)

**Decided (2026-08-02; founder call, catching a claim the caption had no business making.)**

The caption described Lake Willoughby as *"most open to wind out of the south-southeast"* because
that is where its longest fetch runs. **Founder:** *"I am almost certain Lake Willoughby never gets
wind out of the south… the terrain (mountains) around water bodies drastically impact the chance that wind
could come from particular directions."*

**A fetch profile is a claim about geometry. Rendering it as a claim about wind is the error.** A
direction with five miles of open water that wind never blows from is not an exposed shore.

**So we measured it, and the result was more interesting than either position.** NREL WIND Toolkit,
2 km WRF, Willoughby, Dec–Mar: **19.2% NW, 15.3% SSE, 14.5% SE against 1.3% NE** — a strongly
*bimodal* rose along the NNW–SSE trough, with the E/NE quadrant essentially blocked by Mount Pisgah
and Mount Hor. The specific prediction was wrong; the **reasoning was exactly right**, and the data
shows the named mechanism — terrain funnels wind *along* the valley rather than excluding half of it.

*(Figures restated 2026-08-15 from the full-corpus derive. The 2026-08-02 pass recorded 19.4% SE /
16.1% SSE / 18.6% NW — same trough and same terrain block, but the leading sector swapped. See
[`phase-A06c` §3](./phases/A06c-expanded-body-profiles.md) for the comparison and the unconfirmed
explanation; the decision below does not depend on which sector leads.)*

**The rule:** exposure is `winterFrequency[k] × fetchM[k]`, and **a water body with no rose says nothing
about wind at all.** There is deliberately no fallback to fetch-alone: that fallback is the claim
this decision exists to stop making, and its failure mode is a plausible sentence, not an empty one.
`mostExposedBearing` was deleted rather than left unused, because exporting it leaves the bug one
autocomplete away.

**Source: NREL WIND Toolkit (2 km), not the Global Wind Atlas (250 m).** GWA resolves finer and
would see more terrain, but it publishes **no documented public API** — depending on an undocumented
endpoint is the fragility D71 argues against. The question here is valley-scale and the Willoughby
rose shows 2 km answers it; 250 m matters for siting a turbine on a ridge. WTK also gives what GWA
cannot: hourly data, so the rose is **winter only** (Dec–Mar), where GWA publishes an annual
climatology and prevailing December wind is not prevailing July wind.

**Two denominator guards**, the same discipline as D78 and D86: a rose is refused below 4,000 winter
hours, and the caption states the percentage rather than a bare superlative — *"most exposed to the
northwest"* reads identically whether that sector carries 40% of winter hours or 7%.

**Recorded because it moved:** the API's host is `developer.nlr.gov`; `developer.nrel.gov` no longer
resolves. The credential is `WIND_TOOLKIT_API_KEY`, named for the dataset, since the provider has
already moved once.

**Related:** [D3](#d3--safety-first-non-authoritative-framing-product-defining), [D71](#d71--reference-links-are-generated-at-render-time-not-stored-per-body-a06c), [D78](#d78--a-recurrence-claim-is-history-with-its-denominator-attached-and-it-is-admin-only-until-it-clears-a-tunable-bar-a05c), [`phase-A06c`](./phases/A06c-expanded-body-profiles.md).

## D86 — Aggregate quality renders as a graded mark, never as a word (A06c)

**Decided (2026-07-31; founder call, reversing A06c's own recommendation to defer — *"maybe instead of
writing the word 'Awesome' or 'Great', we could show some kind of symbol or fill-bar or dots."*)**

The per-body map summary card carries a consensus quality signal, rendered as **filled dots** (first stab:
four), derived from the existing Phase 06 thumbs. No adjective, ever.

**Because the objection to deferring it was an objection to words.** A06c argued that *"a single word
summarizing how good the ice is here is a safety claim wearing a summary's clothes."* That is true, and the
founder's answer removes the words rather than the feature. **A word has a referent** — "Great" is a claim
*about the ice*, asserted by the app, on the surface where someone decides whether to drive. **A mark's
referent is whatever the legend says**, and we control the legend: *how recent reporters rated it*. Dots
render our users' ratings, which is a fact about the reports — the same class of content as the count
beside them, which A06c §5.1 already permits.

**Why dots and not a fill bar:** a continuous bar reads as a gauge, a gauge reads as an instrument
reading. Discrete dots read as a tally, which is what this is.

**The quorum floor is the load-bearing rule.** Below ~3 rating reports in the window: **no dots at all**,
not a low score. One person's opinion rendered as a consensus mark is the worst failure here and it fails
*silently* — the mark looks identical whether it summarizes 1 report or 40. Same denominator discipline as
**D78**, for the same reason. Season- and window-scoped like the counts beside it, and the accessible text
alternative (*"rated 3 of 4 by 12 recent reports"*) is usefully the honest long form.

**What stays deferred, and is now clearly separable:** A05c's recurrence line (*"frequently pressure ridges
off the eastern shore"*). These were bundled as "the D3-sensitive half of the card"; the mark-not-word
answer separates them, because a recurrence claim has **no word-free rendering** — its whole content is
the claim.

**Related:** [D3](#d3--safety-first-non-authoritative-framing-product-defining), [D50](#d50--trust-score-reputation-signal-the-asymmetric-stand-in-for-the-removed-social-graph), [D78](#d78--a-recurrence-claim-is-history-with-its-denominator-attached-and-it-is-admin-only-until-it-clears-a-tunable-bar-a05c), [`phase-A06c`](./phases/A06c-expanded-body-profiles.md).

## D86 amendment — the dots read `skateQuality`, not the Phase 06 thumbs (A06c-2)

**Decided (2026-08-02; found at A06c kickoff by checking what a thumb actually means.)**

D86 says the mark is *"derived from the existing thumbs"*. **Those are the wrong input.** Phase 06's
polymorphic thumbs are `helpful` / `unhelpful` on a **report** — they measure whether the write-up
was useful, not what the ice was like. Rendering them under a legend reading *"how recent reporters
rated it"* would summarize one thing and label it another, on the surface where someone decides
whether to drive. That is precisely the class of failure D86 was written to prevent; it just came in
through the input rather than through the adjective.

**The right field is already in the schema:** `reports.skateQuality` — `great | good | fair | poor`,
a four-value scale, authored by the person who was actually on the ice, and it maps onto four dots
with no arithmetic at all. It is also an existing input, so D86's *"no new user-facing input, which
is most of why this is small"* still holds.

Everything else in D86 is unchanged: mark never word, the quorum floor, season- and window-scoping,
and the accessible long form naming the denominator.

**Related:** [D86](#d86--aggregate-quality-renders-as-a-graded-mark-never-as-a-word-a06c), [D50](#d50--trust-score-reputation-signal-the-asymmetric-stand-in-for-the-removed-social-graph), [D78](#d78--a-recurrence-claim-is-history-with-its-denominator-attached-and-it-is-admin-only-until-it-clears-a-tunable-bar-a05c).

## D87 — Approach distance is walked, not flown (A06d)

> **Amended by D313 (2026-11-25, B01-6b).** A lot linked to a put-in in the Body console is walked
> fresh, in the background, when the link is made; "never from a request path" still holds for
> skaters.

**Decided (2026-07-31; founder asked whether a trail-routing API exists — *"it could be 800 m as the crow
flies but a full kilometer of weaving trail… and elevation gain is going to affect people just as much as
distance."*)**

`approachMeters` is a routed **OpenRouteService `foot-hiking`** distance from parking area to put-in, with
`approachAscentM` alongside it. Straight-line survives only as an explicitly-flagged fallback.

**Because it's the account we already have.** Phase 04's drive-time isochrones run on ORS; the
`foot-hiking` profile is the same key, same client, same free tier, and with `elevation: true` the
response carries **ascent and descent in meters** — the second half of the founder's question, delivered
by a request parameter rather than a second integration. It is also OSM-routed, so it walks the same
`highway=path` / `route=hiking` ways A06d's Workstream 2 is already extracting.

*(Considered: GraphHopper — comparable, but a second vendor and key for no capability we lack. Valhalla —
most control, and a server to run. Mapbox — `walking` only, tuned for sidewalks. AllTrails/Gaia/Strava —
trail *content* products with licensed geometry and no general routing API.)*

**The quota is a non-issue because of *when* we call it:** at ETL time, once per put-in, cached on the
row. **Never from a request path** — that's the one rule worth writing at the call site.

**The fallback ladder is part of the decision, not a caveat.** OSM's rural trail coverage is patchy, so:
routed distance + ascent → straight-line **flagged** (it under-reports, so the flag is the difference
between *"about 900 m on foot"* and *"at least 900 m on foot"*) → nothing, for the majority of bodies with
no parking area to route from.

**The `hike_in` chip ships with it** (founder ask), on the map summary card, the water body drawer and the feed
card — derived from `approachKind`, not entered. A skater filtering to "within 60 minutes" is filtering on
**drive** time, and a hike-in water body inside that band is not the trip they think they're being offered. The
two numbers are never summed: a 55-minute drive plus a 25-minute walk is not an 80-minute drive.

**Still out of scope:** routing the walk itself. We report distance, climb and a kind; navigating a trail
is a maps app's job.

**Related:** [D72](#d72--parking-is-modeled-apart-from-put-ins-and-directions-route-to-the-car-a06d), [`phase-A06d`](./phases/A06d-body-access-points.md), [`phase-04`](./phases/04-drive-time-and-filtering.md).

## D88 — Access-point photos ride the existing posting permission (A06d)

**Decided (2026-07-31; founder call — *"anyone who can post reports or hazards can upload access point
photos (unless we want to add another permissions toggle for this; I'm not convinced)."*)**

No new permission. **D57**'s existing report/hazard posting permission governs access-point photos, with
post-hoc moderation through `contentFlags` like every other user-supplied photo.

**Because the risk profile sits below reports and hazards, not beside them.** A bad ice report is a safety
problem; a bad photo of a parking lot is wrong, not dangerous. And there is no personal information in a
picture of a gravel pull-off — the same reasoning that put these photos under D62's *redact-don't-erase*
rule rather than under deletion, and that exempts them from D66's seasonal purge (infrastructure doesn't
expire the way conditions do).

**The real argument against a separate toggle is drift.** A permission that is always set equal to another
permission is a permission that will one day *not* be, by accident, and confuse someone a year later. Two
knobs for one idea is the same failure D70's `curatedBoost`-not-`isDestination` call avoided.

**The protective work is done by constraints already in the phase:** the ~3-photos-per-access-point cap
bounds any single point's abuse surface, and minors are read-only (Phase 03), so the population that can
upload is already the population trusted with reports.

**Related:** [D57](#d57--granular-posting-permissions-a-moderation-lever-finer-than-suspendban), [D62](#d62--account-deletion-a-30-day-grace-window-and-three-buckets-rather-than-two-a03-amends-d33), [D66](#d66--a-departed-skaters-photos-split-on-evidential-value-and-expire-at-the-season-boundary-a05a), [D70](#d70--water-body-profile-content-is-derived-or-third-party-never-hand-maintained-a06ca06d), [`phase-A06d`](./phases/A06d-body-access-points.md).

## D89 — The contour interval is a fixed ladder, not a per-body target (A06b)

**Decided (2026-08-01, after comparing our output against Maine IF&W's and VT DEC's own depth charts.)**

Every water body is drawn on the same **5 ft ladder**, and the ladder only ever steps **coarser** — to 10, 25
or 50 ft, each a whole multiple so two water bodies' rings always nest. Ring *count* is therefore a readout of
depth: three rings on a 17 ft pond, eleven on a 59 ft one.

> *"I'd rather see contours every 5 ft and therefore only get 3 contours in one water body and 10 in another.
> But I don't want to just make it up and end up with a very inaccurate depiction."* — founder

**What it replaces, and why that was wrong.** The interval used to target ~12 bands per water body from
`maxDepth` alone. Checked against the agencies' charts, that was backwards in the way that matters:
Washington Pond (36 ft, **105 soundings**) got a 2 ft interval and seventeen levels, while Lake Morey
(42 ft, **68,139 soundings**) got 5 ft. The sparse water body was given the fine interval and the dense one
the coarse, because depth is the one input that says nothing about how much structure the survey can
support.

**Two ceilings step the ladder up, and nothing steps it down:**

- **Depth**, so Champlain does not draw 79 rings (`MAX_BANDS` = 20).
- **Data support** — a band needs measurements around it to be traced rather than invented, counted in
  *independent* samples (grid cells surviving `blockmedian`), never raw readings, since a transect log
  of 1,387 points collapsing into 24 cells carries 24 measurements' worth of information.

Refusing to go finer than the base is what keeps it honest: the failure being fixed was too many lines
on too little data, so no water body gets a denser picture than the standard.

**Contour lanes reach the same ladder by subtraction only.** For NH and MA the agency already drew the
isobaths, so we thin their published levels toward the ladder and never move or add one — a source
coarser than the ladder (NH at 10 ft) comes back untouched; a finer one (MassGIS's 2/3/4/5 ft shallows)
collapses toward 5 ft. **The deepest published level is always kept**, because thinning away the
innermost ring is [D82](#d82--bathymetry-is-context-not-counsel-a06b)'s understating-by-omission arriving
by a different road.

**This does not reopen what D82 closed.** The proposal D82 rejected dropped levels *where lines crowd
together on the map*, which would make ring count depend on bed steepness. A fixed **depth** ladder is
uniform in depth and never in map distance, so a deeper water body always shows more rings. **And D83
survives**: its rule was *"don't draw a line where no depth-sounder went"*, not *"don't choose which
surveyed lines to show."*

**Related:** [D82](#d82--bathymetry-is-context-not-counsel-a06b), [D83](#d83--contours-carry-their-sources-native-interval-and-units-labeled-we-never-resample-a06b), [`phase-A06b`](./phases/A06b-bathymetry-layer.md).

## D91 — The canonical corpus has a floor: five acres, or one acre with a name

**Decided (2026-08-02, founder call, from a measurement of the 2026-08-02 five-state transform —
123,940 bodies.)**

A body enters the canonical corpus only if it is **at least 5 acres**, or **named and at least
1 acre** (`meetsAreaFloor`, `@skating/core`'s `osm.ts`). Nothing under an acre survives on any
evidence. Everything else is dropped at transform time and tallied as `droppedByAreaFloor`, distinct
from the classification drop. **Keeps 21,660 of 123,940 — 17.5%.**

> *"If I get user feedback that someone's pond isn't there, then we can relax the rule and re-run the
> import."* — founder. That is the fallback the whole decision rests on, and it is why the rule is
> tuned to be cheap to loosen rather than safe to leave alone.

The rule lives in core, not in the ETL that applies it, because two things enforce it: the transform
(what a future import writes) and `waterBodies.pruneBelowAreaFloor` (what an existing corpus keeps).
Two copies would drift into a prune that deletes rows the next import puts straight back.

**Why there's a floor at all.** 64% of every feature the ETL imports is under one acre, with a median
long axis of **50 m** — farm dugouts, retention basins, widenings in a brook. 84% is under five acres.
Those ~104,000 rows are cell-indexed, searched, tiled and stat-computed, and none of them is a place
anyone drives to.

**Why five, when 25 / 30 / 50 were on the table.** Because the size argument cannot tell those apart
and the cost argument can. All three floors delete ~95% of the corpus — 25 ac keeps 6,966 bodies,
50 ac keeps 4,207, a gap of 2% of the corpus — while the difference between them is 2,759 real water bodies.
Above five acres you are no longer deleting junk, you are choosing how many water bodies to lose for a
rounding error in row count.

Checked against the only two demand signals we have, and both said the same thing:

- **The Google-Group gazetteer** (`training_data/google_group`, 117 discussed bodies). A 50-acre floor
  deletes **Keiser Pond** (36 ac — and on our own VT curation seed), Boston Lot Lake (44.8), Drew Lake
  (48.2), Ewell Pond (48.2) and Oliverian Pond (32.1). Nothing anyone has been recorded skating is
  under five.
- **State bathymetric surveys** (the A06b ingest, 2,022 water bodies an agency paid to sound). **41% are under
  50 acres, 23% under 25.** A 50-acre floor deletes 826 water bodies whose contours we had already drawn.

**Area is also the wrong axis, which is the second half of why the floor is set low.** The test being
applied — "you can't skate a full circle" — is about *length*, and we store `longAxisM` (D85). Keiser
Pond is 36 acres and **909 m** long: a 1.8 km out-and-back, better skating than a round 30-acre pond
390 m across. There are 993 named bodies under 30 acres with a long axis over 600 m. At five acres the
question doesn't arise, so no axis clause is needed; **if the floor is ever raised, it must gain one.**

**The name tier is a hedge, and its evidence is thin — deliberately recorded as such.** It rescues
2,398 named bodies between one and five acres, and **none of them is a known destination**: no body
discussed in the Google-Group corpus is under five acres at all. Everything named above as a casualty
of the *higher* floors — Keiser, Boston Lot, Solitude, Profile — clears five acres on size and needs
no name.

It stays because it is a cheap way to be wrong in the recoverable direction. A name in OSM is a human
assertion that a place is a place, and it is the only such signal in the extract; search is name-driven,
so a named pond returning nothing reads as broken rather than curated. It costs ~2% of the corpus
against the 81% the floor removes. **If it is ever dropped, drop it on that trade and not on a belief
that it is protecting known water bodies.**

**There is deliberately no "…or an agency surveyed it" tier, and that knowingly costs 5 bodies.**
One was built on 2026-08-03 and removed the same day (founder call), because **agency coverage is
downstream of this rule**: `waterBodies.matchBathymetryLakes` resolves a surveyed water body by looking for
a *listed body in our corpus* at its deepest sounding, with a zero-meter buffer. A water body the floor
excludes therefore can never be matched, contoured, or counted as covered.

The consequence is a ratchet rather than a cycle. The clause could only ever protect water bodies that a
**previous, more permissive** corpus had already discovered — and for **any newly imported region it
is a no-op by construction**, since the import runs before the join. Keeping it would have bought
five bodies (3 in Maine, 2 in New Hampshire, all unnamed, 3.6–4.6 acres) in exchange for a permanent
ordering rule nobody could enforce — *import unfiltered → join → build → coverage → prune* — plus a
live trap: `importContourCoverage` **replaces** the coverage set, so pruning first and re-tiling later
would silently drop those water bodies from coverage and then delete them.

Five bodies is the right price for deleting a whole class of ordering bug. **They are knowingly
skipped**, and the fallback is the same one the rest of this decision rests on: someone reports a
missing pond, we relax the rule and re-import.

**The name tier stops at one acre**, because that is where a name stops asserting anything. 98% of
sub-acre bodies are unnamed; of the 1,586 that are named, exactly **one** carries a state bathymetric
survey and **one** has a long axis over 300 m. The largest are Quarry Pond (105 m long), Spring Pond
(139 m) and Bog Pond (102 m) — an acre is 64 m across. The naming gradient only becomes informative
above it: 2.0% named under an acre, then 5.6% / 10.4% / 16.1% / 19.7% through the 1–5 acre bands, then
52.1% above five.

Cutting the sub-acre named bodies costs one gazetteer name and it is a **false match**: "Button Bay"
(32 mentions) resolves only to an unrelated 0.62-acre bay in *Maine*. The real Button Bay is on Lake
Champlain and is not a body in the corpus under any rule — OSM models it as part of the water body, so it
belongs to the sub-area layer with Malletts Bay and Dillenbeck Bay. Dropping it fixes a search that
currently returns the wrong water body. Every other discussed name only loses redundant same-name matches
(Beaver Pond drops 9 of 89, Mud Pond 2 of 180, Mill Pond 4 of 87) and keeps the water body itself.

**Three acres for the unnamed tier was weighed and rejected** (same session). It would admit 4,988
more bodies — +23% on the kept set — whose median shape is 235 × 117 m. **81% of them are `other` or
`marsh`**, the buckets for water the classifier couldn't identify, and only **5** carry a state
bathymetric survey: 0.10%, against 0.80% for the unnamed bodies already above five acres, an eightfold
difference in the one independent quality signal available. The gazetteer cannot separate three from
five, because nothing discussed is under five either way. If the worry is a skateable-but-unnamed pond,
the honest lever is an axis clause — unnamed ≥ 3 ac **with a long axis ≥ 300 m** admits 1,174 of those
4,988 and leaves the 3,814 round pockets (1,935 `other`, 1,085 `marsh`) out — not a lower area, which
buys 4 junk rows for every plausible one.

**Scope.** Canonical (OSM) import only. A body a skater creates from a recorded track (Phase 08,
`waterBodies.create`) never passes through the transform and is exempt on purpose — someone skated it,
which outranks any threshold. Sub-areas ([D60](#d60--a-bay-is-a-named-sub-area-of-one-polygon-not-a-water-body-a02))
are untouched, which matters more than it looks: three of the seven most-discussed destinations in the
corpus (Malletts Bay, Button Bay, Dillenbeck Bay) are bays of Champlain, not bodies.

**What this does not do.** The floor alone doesn't remove anything already imported —
`importCanonical` upserts and never deletes. `waterBodies.pruneBelowAreaFloor` is the other half: a
paginated, **dry-by-default** pass that deletes the stored rows the floor would now refuse, and keeps
anything with a claim on it (`source: 'user'`, a `curatedBoost`, a soft-delist, a dedup/merge pointer,
an unknown area, or any attached report / hazard / bounty / favorite / put-in / track / sub-area).
And this isn't a
map-clutter fix: [D49](#d49--zoom-scored-display-prominence-the-zoom-based-rendering-d48-gestured-at)'s
`minVisibleZoom` already bounds what a wide viewport reads, in-index. This buys storage, ETL time and a
corpus that means something.

**Related:** [D48](#d48--water-body-removal-reversible-soft-delist-curation--landowner-takedown), [D49](#d49--zoom-scored-display-prominence-the-zoom-based-rendering-d48-gestured-at), [D60](#d60--a-bay-is-a-named-sub-area-of-one-polygon-not-a-water-body-a02), [D85](#d85--derived-geometry-stats-are-measured-on-the-source-geometry-not-the-simplified-copy-a06c), [`phase-01`](./phases/01-water-bodies.md).

---

## D109 — Every catalog's vocabulary maps into ours, and the stored vocabulary migrates rather than mapping back (A07a)

**Decided (2026-08-03; amended 2026-08-05, founder call). Written up 2026-09-17** — the decision had
been cited from a dozen places (and by D115, D128, D131) without ever having an entry; the anchor
pass found the links pointing at nothing. The substance is A07a's record, condensed here.

**The problem.** Three catalogs, three class vocabularies: OSM's `water=*` values, NHD's FTypes and
purpose codes, 3DHP's `featuretype`. The original eight-value `type` enum (`lake`, `pond`, `river`,
`stream`, `reservoir`, `bay`, `marsh`, `other`) was OSM's shape, and *`other` was the largest class in
the corpus at 46%* — water OSM's classifier could not identify, which is a bigger unknown than the
wetland question the admission rules agonized over.

**Decided:** one **six-class vocabulary of ours** — `WATER_BODY_CLASSES` = `lakePond`, `wetland`,
`reservoir`, `bay`, `river`, `unclassified` — and every catalog maps *into* it, in one place
(`packages/core/src/waterClass.ts`), each mapping carrying the source tag it came from
(`osm:water=harbour` → `bay`) so a class is always traceable to a claim. The lake/pond split is
**refused on evidence**: no catalog draws it consistently, so a boundary would be ours to invent and
argue about. The honest name for what nobody could classify is `unclassified`, and under the mapping
it falls from 46% to 5.7% of the master list (1,533 of 27,074).

**The amendment — migrate, don't map back** (founder, 2026-08-05: *"we should use our latest,
simplified schema, not the one that's live now"*). The alternative was to keep the eight-value column
and map `WaterBodyClass` back at the loader. Rejected: it would re-introduce the lake/pond split D109
had just refused, and do it *silently*, inside the ETL, where nothing reads it back. So
`waterBodies.type` moves to `WATER_BODY_CLASSES` as a **hard cut** — the schema field, the
`canonicalBody` validator and `scripts/etl`'s `CanonicalBody` are one wire contract, and flipping any
one alone makes `importCanonical` reject every batch — run widen → deploy → backfill → narrow.
`backfillWaterBodyClasses` rewrote the last 53 rows (the protected ones the loader can never reach)
with `unmappable: 0`, and the legacy half of the union is gone.

**Why it matters beyond tidiness:** `waterBodies.ts`'s `type === 'marsh'` check went silently dead in
the cut, zeroing the `unnamedWetlandBands` tally — the distribution D96 says is most likely to be
re-tuned. A vocabulary that lives in one module is one the type-checker can defend; a mapping at the
loader is one it cannot.

**Related:** [D96](./phases/A07a-unified-corpus.md#d96--accepted-classes-are-chosen-for-parity-between-the-two-catalogs),
[D110](#d110--how-much-the-catalogs-agree-is-stored-per-attribute-a07a), D115, D128, D131,
[`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D110 — How much the catalogs agree is stored per attribute (A07a)

**Decided (2026-08-03). Written up 2026-09-17** — like D109, cited (by D115, D128, `schema.ts`,
`confidence.ts`) without an entry.

A merged body is assembled field by field from up to three publishers, and by the time it reaches a
row every trace of *how sure we were* is gone. **One confidence number per body would be useless** —
a lake can have a perfectly corroborated outline and a name only one source has ever heard of — so
the merge scores **each attribute separately** (`name`, `polygon`, `cls`) and stores all three on
the row (`waterBodies.confidence`), implemented in `packages/core/src/confidence.ts`.

**Four levels, and the fourth is the one that makes the review queue workable:**

| | means | who acts |
| --- | --- | --- |
| `high` | two **independent** catalogs assert the same thing (NHD and 3DHP count as one — 3DHP re-publishes NHD) | nobody |
| `medium` | exactly one catalog asserts it, uncontested | nobody |
| `low` | the catalogs **conflict** and a precedence rule broke the tie | **a moderator, from the queue** |
| `none` | nothing asserts it at all | nobody — it is a backlog, not a queue |

`low` and `none` are separated on purpose. Collapsing them would put every unnamed body and every
`unclassified` row into review — thousands of rows, a backlog wearing a queue's clothes, and the
honest consequence is that nobody opens it. A genuine conflict is rare enough to be worked.

**Two carve-outs that follow from "per attribute":** a low-confidence *polygon* deliberately queues
nobody — no human can adjudicate "these outlines differ by 20%" by eye; that is D92's bake-off's job —
but it *is* the candidate pool for D92's per-lake geometry override, which until then had no producer.
And the structural review reasons (`bay-without-parent`, `same-source-duplicate`) live in a separate
`reviewReasons` field, because neither is a confidence score and neither may merge unattended.

**What the first build got wrong** (fixed under D115): the module was fully tested and its entire
output existed as three lines of terminal text in a merge run that had already ended — a 1,388-body
review queue nobody could open. *Computed and thrown away* is the failure D115 names.

**Related:** [D92](#d92--osm-draws-the-water-bodies-because-the-bake-off-found-no-reason-to-prefer-nhd-a07a),
[D109](#d109--every-catalogs-vocabulary-maps-into-ours-and-the-stored-vocabulary-migrates-rather-than-mapping-back-a07a),
D115, D128, [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D111 — Rendering a place and covering it are two questions; New York south of I-84 gets one answer each (A07a)

**Decided (2026-08-05, founder call.)**

The map draws downstate New York in full. The corpus does not include its water.

These had always been the same question, and only because of an accident: the basemap was a rectangle,
so wherever we stopped drawing was also wherever we stopped claiming to know anything. Giving the map
a world separated them, and once separated they have different right answers. Poughkeepsie and
Brooklyn are real places in one of our five states, and a user driving north deserves to see where
they are starting from — a map that ends in gray at the Bronx is a bug. But we have no basis for
saying anything about skating on water down there: no local knowledge, no sounding coverage, no
reports, and a climate that makes the question mostly moot.

**The cut is I-84, expressed as whole TIGER counties.** Not a latitude, because a straight line
through the Hudson Valley would split counties and put half a reservoir in and half out. The excluded
set is generated by `pnpm --filter @skating/admin-areas build-region` from the **same TIGER counties
the map's mask is cut from**, so the line a user sees and the line the corpus enforces are one
artifact and cannot drift apart.

**A body is judged by its middle, not by its edge** (`inDownstate`), and the asymmetry with
`inRegion` is deliberate. `inRegion` is generous — it keeps a body if *any* sampled point of its
outline falls in the five states, because Beau Lake straddles the Québec border and only its edge
proves it belongs to us. This test asks the opposite question: not whether a body *touches* downstate
but whether it *is* downstate. So a reservoir lying across the Putnam/Dutchess line is decided by
where its bulk sits rather than by whichever inlet reaches furthest south.

**It is counted separately from the region clip**, and that is not bookkeeping. `outOfRegion` is the
state geodatabases spilling over their own state lines — a data artifact, and a number that should
stay roughly constant. `belowI84` is a coverage decision we made. Totaling them would hide the
second inside the first, and the first is large enough (35,637 on the last run) to hide almost
anything.

**What this does not do.** It does not delist anything already stored — `importCanonical` never
deletes, so downstate bodies imported under earlier runs survive until the campaign's re-affirmation
prune removes them. It is not a statement that the water down there is unskateable, only that we do
not claim to know; if that changes, the lever is one file and a re-run. And it does not touch
rendering, admin areas, or drive-time: a user downstate still sees their own town, still gets
isochrones northward, and still searches the whole corpus.

**Related:** [D5](#d5--geo-stack-renderer--tiles--routing--data-are-separate-concerns), [D91](#d91--the-canonical-corpus-has-a-floor-five-acres-or-one-acre-with-a-name), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D92 — OSM draws the water bodies, because the bake-off found no reason to prefer NHD (A07a)

**Decided (2026-08-06) by measurement, not precedent.** The referee was our own bathymetry: **21.9
million measurements** across 2,359 surveyed water bodies, physical, and drawn by neither publisher.

```
metric            OSM wins    NHD wins        tie
containment         235 10.0%   385 16.3%   1,739 73.7%
coverage gap        315 13.4%   297 12.6%   1,747 74.1%
COMBINED            382 16.2%   485 20.6%   1,492 63.2%
medians:  containment 1.0000 / 1.0000 · gap 88 m / 87 m · area 68 ac / 68 ac
```

**They are indistinguishable, and D92 said in advance that this was a legitimate outcome that "must
not be dressed up".** Every median is a tie to three significant figures. On the metric least
confounded by size — the coverage gap, which asks how much of a polygon's own area sits far from any
measurement — it is 13.4% against 12.6%, a coin flip over 2,359 water bodies.

So the rule is **OSM by default**, on the tie-break D92 specified: *pick the one with the cheaper
pipeline.* OSM is already ingested, is the identity spine (`Permanent_Identifier` is a field on our
record, not our key), and is the only source for D72's access layer — put-ins, parking, trails are not
in NHD at all. Switching would mean re-importing 27,074 outlines to buy a difference we could not
measure.

### Two metrics, because either alone can be gamed

`containedFraction` punishes a polygon that is **too small** and is blind to one that is too large — a
polygon covering the water body and the field beside it contains every sounding and scores a perfect 1.0.
`probeCoverage` (D98, `@skating/core/bodyProbe.ts`) is the mirror: probe the polygon's *own* area and
measure the distance from each probe to the nearest measurement, so an over-drawn water body has probes in
the pasture. Bounded on both sides.

### What the measurement actually says, stated carefully

**Containment is substantially a proxy for "which catalog draws larger."** The loser is usually the
smaller polygon, because the survey pokes outside it. NHD runs ~3% larger in Maine and ~6% smaller in
Massachusetts, which is the whole of the apparent state split — **MA 53.7% OSM against ME 24.7% NHD is
a size-convention difference, not a quality difference.** Big area disagreements (>25%) are a flat
5–6% in every state, so it is not segmentation either.

**NHD wins small water bodies and OSM wins large ones** — 43.2% NHD under 10 acres, 18.1% OSM above 1,000 —
which is consistent with a 1:24,000 compilation resolving a small pond better than a volunteer tracing
imagery, and worse on a shoreline long enough for that volunteer to have walked it.

**The two metrics disagree on 140 water bodies (5.9%)**, counted as ties. Where one outline contains the
survey better and the other describes the water better, picking a winner would mean inventing a
weighting the evidence does not support. Those are the per-body override candidates.

### The per-body override stays, and this is what makes D93 worth having

`geometrySource` remains a field. The default is OSM; the override is for named cases where the margin
is large — and it costs a field update rather than a migration precisely because D93 minted our own
key. **Beau Lake is the standing example**: 1,875 acres, absent from OSM entirely because Geofabrik
clips the Québec half, present in NHD at 1,876.6.

### ⚠ The limits of this result, recorded rather than buried

**It cannot measure coverage, only shoreline quality where both catalogs have a polygon.** The
referee set is built from the bathymetry join, which needed an OSM body to exist — so the water bodies OSM is
*missing* are excluded by construction. **Beau Lake is not in this sample.** The 15 OSM-only against 7
NHD-only surveys found here are therefore not a coverage measurement, and must not be quoted as one;
the coverage claim rests on the separately-measured 36 Maine surveys with no polygon at all.

**The first run of this bake-off was wrong and the numbers looked fine.** It took the OSM side from
the bathymetry join — which only accepts a body holding ≥ 0.5 of the survey — so every OSM polygon had
already passed the exact test it was about to be scored on. `osmContained` had a hard floor at 0.524
with **zero water bodies below 0.5**, against 12 for NHD and 8 at exactly zero, and that tail was where every
"OSM wins" came from. It then picked the NHD counterpart by matching *against the OSM polygon*, so the
second catalog was selected to resemble the first. Both are fixed by anchoring on the survey's
medoid — a real measurement, so on water by construction — with each catalog independently supplying
the smallest feature containing it, and neither selection rule reading either scored metric.

**MA and NH contribute contour vertices rather than point soundings.** Checked for the obvious
confound: neither ships a zero-depth shoreline trace (MA's shallowest contour is 2 ft, NH's 1 ft), so
these are in-water measurements and not a re-tracing of the agency's own shoreline.

**Related:** [D48](#d48--water-body-removal-reversible-soft-delist-curation--landowner-takedown), [D91](#d91--the-canonical-corpus-has-a-floor-five-acres-or-one-acre-with-a-name), [D111](#d111--rendering-a-place-and-covering-it-are-two-questions-new-york-south-of-i-84-gets-one-answer-each-a07a), [`phase-A07a`](./phases/A07a-unified-corpus.md).

## D112 — The map is two archives and a mask, and it stops drawing at our border rather than being fenced to it (A07a)

**Decided (2026-08-05, founder call.)**

Zoom out and you see the whole world: oceans, continents, borders, a few country names. Zoom in and
detail appears **only inside the five states** — towns, then highways and water bodies. Everywhere else keeps
its border and its name over flat, empty fill. And the camera is no longer fenced: you may pan to
Australia, and a control offers the way back.

**The old map was one `.pmtiles` extracted with `--bbox`, and both halves of that were wrong.** A
rectangle cannot know where Connecticut starts, so Ottawa, Toronto and Hartford rendered in full; and
its floor at 41.2°N is why the world ended in a straight line just above Manhattan. One cause, two
complaints.

**So: a whole-planet z0–6 overview beneath a polygon-clipped regional archive.** The overview is 43 MB
and seven seconds to extract, and it is what gives the map an ocean everywhere. The regional archive
is cut with `--region` against the five TIGER states, which also halved it (948 MB → 458 MB). Draw
order and zoom policy live in `packages/core/src/basemapLayers.ts`, shared by both surfaces so they
cannot drift.

**`pmtiles extract --region` clips by *tile*, not by polygon**, so the mask is not optional. A tile
grazing New York survives whole — a 2.4 km fringe at z14, and ~450 km at z6, which overzooming then
drags across Québec at every higher zoom. `--region` is a size optimization; the mask is what makes
the border crisp.

**The mask covers water as well as land**, in three layers — sea, land over it, then the big water bodies.
Land alone leaves the tail of "Madison" lying on Long Island Sound, because a label is wider than the
ground it names. Its hole is our land grown five kilometers seaward, intersected back with the ocean
so it can only ever grow into water and never into Connecticut; without that allowance a mask starting
at Portland's shoreline eats half of "Portland".

**Labels are filtered, not painted over, and this is the part that is easy to get wrong twice.** A
mask cannot tell our labels from anyone else's: "New York" is anchored in Manhattan with half the word
over New Jersey, and Seekonk and Rehoboth are Massachusetts towns whose names overhang Rhode Island.
So the regional archive's **point- and line-sourced** symbol layers sit *above* the mask with a
`["within", outline]` filter — theirs dropped rather than covered, ours legible over the flat fill.
The outline is generated a kilometer **outside** the true border, because the failure modes are not
symmetric: too small silently drops Vermont's own town names, too large shows one border town's name
against flat fill.

**Polygon-sourced labels are deliberately left under the mask**, and that qualifier is load-bearing
rather than fussy — see the third warning below.

### ⚠ Three renderer facts this rests on, all learned the hard way

**An opaque fill cannot hide a label.** MapLibre sends a fill to the *opaque* render pass only at
exactly `fill-opacity: 1`; symbols render in the *translucent* pass, which runs afterwards with depth
testing off. So an opaque mask is drawn *before* the labels beneath it and every town in Québec
rendered straight through it. The mask sits at 0.999 for that reason and no other.

**A filter is judged legacy-or-expression as a whole.** The Protomaps flavor writes eight of its
symbol filters in legacy syntax, so `["all", <legacy>, ["within", …]]` is read as legacy, `within` is
not a legacy operator, and MapLibre rejects **the entire style** — not the layer. The map went blank
on device. Every filter goes through the style spec's `convertFilter` first, and both app suites now
run `validateStyleMin` over the composed style, because a filter-level mistake is a black screen
rather than a wrong-looking layer.

**`within` supports Point and LineString features only.** Handed a polygon it logs
`within expression currently only support Point/LineString geometry type` and evaluates **false** — so
filtering a polygon-sourced label layer does not filter it, it *deletes* it. Decoding real tiles says
`places` and `pois` are Point and `roads` is LineString, while `water`, `earth` and `buildings` are
Polygon. Filtering all symbol layers alike therefore took **every water body name off the map inside our own
region**, which is the one label class this app can least afford to lose: the basemap is the only
thing that draws it, since we label bays and not water bodies. The filter is keyed on the *source layer*
rather than the style layer's id, because geometry is a property of the source.

**Related:** [D6](#d6--renderer-maplibre-gl-locked), [D49](#d49--zoom-scored-display-prominence-the-zoom-based-rendering-d48-gestured-at), [D111](#d111--rendering-a-place-and-covering-it-are-two-questions-new-york-south-of-i-84-gets-one-answer-each-a07a), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D113 — Nothing leaves the pipeline uncounted, and the two artifacts have to balance (A07a)

**Decided 2026-08-06**, after an audit of the intake path found that the campaign's proudest claim —
*"every number balances: 178,690 groups = 11,631 refused + 35,637 out of region + 104,348 filtered +
27,074 kept"* — balanced only from the **grouping stage onward**. Upstream and downstream of it there
were eight uncounted exits, and the largest single filter in the whole pipeline was one of them.

| where | what vanished |
| --- | --- |
| the one-acre floor, all three lanes | ~64% of raw OSM, with **no number at all** |
| `JSON.parse` in a `try`/`catch` | a truncated extract reads as a region with fewer water bodies |
| OSM features with no `@type`/`@id` | an export that lost `-a type,id` reads as an empty state |
| `normalizeNhdId` rejections | the exact case `DropLedger` was built for, bypassed |
| the `ogr2ogr -where` pre-filter | the publisher's own `areasqkm`, silently excluding NULLs |
| emit failures | in `master.ndjson` as kept, absent from `bodies.ndjson` — the report was the pre-emit number |
| `ambiguous` matches | counted, never named; each stays a singleton, i.e. a silent duplicate |
| `no-class` groups | a count with no samples, mixing "a river, correctly refused" with "the classifier has a hole" |

**The rule: a rejection must be counted, named, and sampled.** Every `continue` in a lane is now a
`LaneDrop` with a reason; `LaneLedger` tallies them with five raw samples each; and the merge asserts
two equations before it writes anything —

```
seen == kept + dropped        (per lane)
kept == emitted + emitFailed  (the two artifacts)
```

— **throwing rather than warning**, on the same reasoning `expectAcceptance` already encodes: a
warning inside a twenty-minute ETL log is indistinguishable from silence.

**And the pass is run-logged.** D99 says every pass in the campaign carries an `importRuns` row;
`reconcileNhd` and `auditArchives` did and the *merge* did not — the one pass that decides all 27,074
rows reported to a terminal that scrolls. New kind: `corpus_merge`.

**Related:** [D97](./phases/A07a-unified-corpus.md#d97--the-audit-reports-only-the-prune-deletes), [D99](./phases/A07a-unified-corpus.md#d99--every-pass-in-the-campaign-is-run-logged-and-the-ledger-is-wiped-first), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D114 — The ocean veto needs no match, and an explicit refusal beats another source's silence (A07a)

**Two corrections to the merge's refusal logic, founder-approved 2026-08-06.**

### The veto was contingent on a `polygonIoU` succeeding

`VETO_TOKENS` is keyed on a catalog's own class — `3dhp:featuretype=4`, `nhd:ftype=445`,
`nhd:ftype=493` — so it fires only when the vetoing feature lands in the merged group. **NHD publishes
Lake Erie as FTYPE 390 `LakePond`**, so Erie's and Ontario's exclusion rested entirely on 3DHP's
counterpart matching at IoU ≥ 0.5, over the largest and most awkwardly-clipped polygons in the
archive. The merge's own test suite pinned this as a known hole rather than closing it. And
`inRegion` would not have caught the escape: TIGER's state outline includes New York's share of both
water bodies.

Two vetoes that need no match, no second catalog and no geometry:

1. **By name** — `assertsOceanOrGreatLake`: the Great Lakes, Long Island Sound, the Atlantic, the
   Gulf of Maine. A bare `ocean` is deliberately *not* in the pattern, because New England names a
   great many small things after the sea (Ocean Pond, Ocean Point) and a substring rule deletes them.
2. **By area** — **100,000 acres** without an allow-list entry (founder call). Lake Champlain at
   ~271,000 is the only body in our five states above the bar, which is the property that makes the
   ceiling honest: if it needed twenty exceptions it would be measuring the wrong thing.

**The ceiling is deliberately not read by `belongsInCorpus`.** The floor is enforced in two places
and must mean the same thing in both; a ceiling wired into it would give `pruneBelowAreaFloor` the
power to delete Champlain the first time somebody edited the list.

**And the veto now reads `sourceToken`, not `token`.** `classifyWaterBody` returns early with
`name:reservoir` when a name asserts one, which discarded the only evidence that a feature was a
tidal estuary — so a vetoed body whose name happened to contain "Reservoir" entered on a technicality.
A veto must not be overwritable by a naming rule.

### `unclassified` is silence, and silence loses to a refusal

`chooseClass` looked only at the non-null classes, and an explicit drop contributes none. So a group
where 3DHP said `featuretype=1 River` and OSM said `natural=water` with no subtag resolved to
`unclassified` and was **admitted** — one source's explicit identification beaten by another's
silence.

That was inconsistent with the layer directly below it: `strongerClaim` already ranks drop above
silent *within* one source, on the reasoning that *"a drop is a decision and silence is not"*. The
same rule now applies across sources. **It still loses to a real class**, which is what preserves the
123-body rescue the merge exists for — only *silence* loses to a refusal, and the two outcomes are
counted apart (`no-class` vs `refused-over-silence`) so the size of the change is visible.

**Related:** [D96](./phases/A07a-unified-corpus.md#d96--settled-the-four-admission-rules--approved), [D109](#d109--every-catalogs-vocabulary-maps-into-ours-and-the-stored-vocabulary-migrates-rather-than-mapping-back-a07a), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D115 — What the merge learned rides on the row: confidence, region share, and campaign membership (A07a)

**Decided 2026-08-06.** Three things the merge computed and threw away, plus the prune that could not
exist without the third.

**1. `confidence` + `reviewReasons` are stored.** `@skating/core/confidence.ts` is a fully tested
module implementing D110's four levels and its review-queue predicate — and its entire output existed
as three lines of terminal text in a run that had already ended. A **1,388-body review queue** (664
class-conflict, 512 name-conflict, 159 bay-without-parent, 92 same-source-duplicate) could never be
opened by anyone, and the per-attribute design that makes the queue workable had no consumer at all.
*(Surfaced at `/admin/water/review` in PR #39; a decided row still leaves the queue only at the next
campaign — register, "A07a moderator queues".)*

**2. `inRegionFraction` is stored.** `inRegion` admits on a **single** in-region vertex, which is what
keeps Beau Lake — most of which is in Québec. The cost of that generosity is that the corpus also
holds bodies mostly somewhere else, at full area, feeding the D85 deciles and every regional count,
with nothing saying so. Recorded, not acted on: measure before deciding, as D96's wetland call did.

**3. `lastCampaignId` is stamped, and step 6 finally has an implementation.** `importCanonical`
upserts and never deletes, so after a re-import the corpus is the **union** of the new master list and
whatever was there before — and the two sets do not contain each other (18,383 stored against 27,074
merged). Every stored body the current rules refuse survives forever: a vetoed Great Lake, an
out-of-region row, an unnamed wetland under the 50-acre bar D96 settled after it was imported.
`pruneBelowAreaFloor` only sees area; `pruneOutsideCoverage` only sees polygons handed to it.

`pruneNotInCampaign` asks the one question that covers every case: *did this campaign's master list
re-affirm this body?* Membership is **asserted by the loader**, not re-derived here — a second copy of
the rules is exactly how a prune and an import come to disagree at the edges. Every protection
`pruneBelowAreaFloor` honors is honored identically, and a body carrying user content is never
deleted whatever the master list says.

**Related:** [D93](./phases/A07a-unified-corpus.md#d93--we-mint-the-body-key-osm-and-nhd-become-claims-on-our-record), [D100](./phases/A07a-unified-corpus.md#d100--downstream-enrichment-runs-only-against-the-corpus-we-keep--approved), [D110](#d110--how-much-the-catalogs-agree-is-stored-per-attribute-a07a), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D116 — One area decides admission, and the producer decides `states` (A07a)

**Two wire defects between the merge and the loader, found by the same audit and fixed together.**

### `states` was emitted, declared, and not in the validator

`merge.ts` emitted `states`, `CanonicalBody` declared it, and Convex's `canonicalBody` validator did
not have the field. **Convex object validators are exact**, so a merged load would have been rejected
batch by batch — 27,074 bodies deep into a campaign, on the one field the plan had already recorded as
*"the one thing that was not on the list and had to be added"*.

Adding the field alone would have been worse than leaving it: the handler ignored it and wrote
`unionState(existing.states, state)` from a `--state` CLI flag that a **single-pass merged load does
not have**, producing 27,000 rows with no state at all and silently emptying every regional filter in
the app.

So `resolveStates`: **an explicit list from the producer is authoritative and replaces; a `--state`
tag is a partial observation and unions.** Same rule `assertedCatalogIds` follows for the catalog
ids, for the same reason — nothing inside the mutation can tell a complete record from a partial one,
so the caller has to say.

### The floor and the prune measured different areas

`belongsInCorpus` is applied to the **source** geometry, because that is the more accurate measure.
`surfaceAreaSqM` is measured from the **simplified** polygon, because that is what we draw. They
differ by well under a percent — and that was enough: `pruneBelowAreaFloor` reads the stored number,
so a body admitted at 1.0001 acres and stored at 0.9999 was **added by every import and deleted by
every prune, forever**.

The rule `osm.ts` already states — *"two copies would drift into a prune that deletes what the next
import re-adds"* — was being broken not by two copies of the rule but by two copies of the **input**.
`sourceAreaSqM` carries the number the decision was made on; the prune prefers it and falls back to
`surfaceAreaSqM` for rows written before it existed.

**Related:** [D91](#d91--the-canonical-corpus-has-a-floor-five-acres-or-one-acre-with-a-name), [D93](./phases/A07a-unified-corpus.md#d93--we-mint-the-body-key-osm-and-nhd-become-claims-on-our-record), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D117 — A file that holds a decision is not glue, and D92's override finally has a producer (A07a)

**Decided 2026-08-06.** Four rules that were excluded from coverage as subprocess glue, and one that
was specified and never built.

**The coverage exclusion was measuring the wrong thing.** `scripts/etl` reported 99.31% over an
`exclude` list that removed ~3,700 of ~5,400 non-test lines, and `scripts/admin-areas` covered only
`transform.ts` (192 lines of 1,810). Both configs had a comment saying this was fine; the water ETL's
was accurate the day it was written, and `admin-areas`'s explicitly predicted its own failure:

> ⚠ `buildRegion.ts` is excluded on the same grounds … If this file keeps growing, split its geometry
> rules out and drop the exclusion rather than widening it.

It kept growing. The rule now, in both configs: **if a file holds a decision, extract the decision** —
`mergeRules.ts`, `extract.ts`, `gnisSource.ts`, `regionRules.ts`, each at 100%.

Three things that fell out of doing it:

1. **`merge.ts` importing from `gnisArchive.ts` re-ran the five-state GNIS download on every run**,
   because that module calls `main()` at import. Exactly the trap `admin-areas/tiger.ts` was split out
   to escape, one package over, and it explains the handoff's note that the last `master.ndjson` came
   from a build that "fetched GNIS inline".
2. **Four copies of the `osmium`/`ogr2ogr` argv** across `merge`, `classifyDryRun` and the fetchers,
   each of which must agree about which features exist. A narrowed `-select` does not error; it
   produces a column of `undefined` that classifies as silence.
3. **`buildRegion.ts`'s downstate county list is not scenery** — `merge.ts` reads
   `downstate-ny.geojson` as the D111 corpus cut, so a county on or off that list adds or removes
   **water bodies**, and it had no test.

**And `GEOMETRY_OVERRIDES` exists.** D92 settled OSM-by-default on a tie-break and said, explicitly,
that the default loses on named cases and that `geometrySource` stays a field so those can be fixed
one water body at a time. Until now the override was **a decision with no producer**: the bake-off wrote
its per-body scores to a scratch file nothing read, and `chooseGeometry` was a hardcoded OSM-first
placeholder. Beau Lake — the fixture this phase is named for — merged at **2,457 acres** against
Maine's published **1,788** and Wikipedia's 7.23 km² (1,786 ac), two independent figures agreeing to
within a percent. NHD's archived polygon is 1,876.6 ac, within 5% of both. The table's first entry is
that water body, and the bake-off's 140 two-metric disagreements are the pool for extending it.

**Related:** [D40](#d40--testing--ci-vitest-everywhere-layered-strategy), [D92](#d92--osm-draws-the-water-bodies-because-the-bake-off-found-no-reason-to-prefer-nhd-a07a), [D93](./phases/A07a-unified-corpus.md#d93--we-mint-the-body-key-osm-and-nhd-become-claims-on-our-record), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D118 — A missed match is a duplicate, so the name gets a lane — bounded by geometry (A07a)

**The second intake audit's headline** (2026-08-06), and the one finding that was not visible from
any run report: **the matcher's false negatives do not produce gaps, they produce extra rows.**

`resolveUpsert` keys identity on catalog ids (D93). A merged group with no OSM member carries no
`osmId`, so it meets a corpus that already holds that water body and **inserts a second row beside it**.
Nothing downstream can tell the pair from two real water bodies: not the loader, not the prune, not the map.

Measured over the master list as it stood — **632 pairs of separate bodies overlapping at IoU ≥ 0.3**,
34 of them above 0.5, and **408 of the pairs share a name**. `Peabody Pond` 7 ac beside `Peabody
Pond` 16 ac. `Freeses Pond` 25 beside 55. `Birch Ridge Pond` beside itself at IoU 1.00.

### Why they were missed, which is not a threshold to nudge

`scoreCandidates` skips any pair whose **exact** IoU ceiling `min(area)/max(area)` falls below the
bar. At `RECONCILE_MIN_IOU = 0.5` that means **any pair whose areas differ by more than 2× is
rejected before an intersection is computed at all** — and on small ponds the catalogs differ by
2–3× routinely, because they disagree about where a marshy margin stops being water. The bar is
unreachable exactly where the disagreement lives. That is also the measured answer to the long-open
*"OSM↔NHD matches 33% and nobody knows why"*.

Lowering it is not available: 0.5 is what stops a bay inheriting its parent's identity.

### The lane, and the founder's condition on it

*"So long as we can be sure that the two bodies with the same name are also in the same-ish
geolocation, I'm happy to use name to confirm the merge! But I do NOT want a name match to merge one
pond in Maine with another pond in New York."*

So the name is **never** a proximity rule and never fires alone. A pair qualifies only when:

1. both names are non-empty and `sameName` (case, accent, apostrophe, possessive, word order);
2. the two outlines **actually overlap**, by `NAME_MATCH_MIN_IOU` of shared area — not a shared
   bounding box, not a distance;
3. exactly **one** candidate qualifies, so a chain of same-named ponds refuses rather than guesses;
4. the geometric lane has not already spoken for the target, including when it said `ambiguous`.

Two water bodies 400 km apart cannot overlap by any amount, so the condition is satisfied structurally
rather than by a tuned radius. What the name buys is *permission to accept an overlap the
area-ratio ceiling would have refused* — nothing else.

### The bar is 0.3, and the first full run is what set it

It shipped at 0.1 and the run corrected it. A **534-acre** OSM feature named `Indian Lake` was
absorbed into the **3,743-acre** OSM `Indian Lake` beside it, because a lobe inside its parent scores
IoU ≈ 0.12 and the two share a name exactly.

D93 had already written the rule for this evidence class, for the *stronger* signal:

> `RECONCILE_MIN_IOU_WITH_GNIS` **0.3** — both publishers independently naming the same place is real
> evidence, but not a bypass, because a water body NHD splits shares its GNIS id with both halves.
> **Accepting those merges a real water body into a fragment.**

A matching *name* is weaker evidence than a matching *GNIS id* — the gazetteer is an authority, a name
is a string two mappers typed — so this lane cannot justify a looser bar than the one already settled
for the stronger one. `NAME_MATCH_MIN_IOU` is now pinned to that constant rather than restating it.

It still covers what the lane exists for: Peabody Pond at 7 ac against 16 has an area-ratio ceiling of
0.44, comfortably clear. What it declines is anything past a ~3.3× size difference, which is exactly
where "the same water body drawn differently" stops being distinguishable from "an arm of it".

### And a sweep, because the name cannot close the unnamed case

4,070 of the NHD-only bodies in the master list are unnamed ponds. `overlapDuplicates` runs over the
**surviving** set and flags both sides `duplicate-candidate`, which is a review reason a moderator can
act on. It does not merge: *"if we can resolve any automatically with high confidence, then let's do
it. Otherwise if we're not sure or there's a good chance we're wrong, put these in the queue."* The
high-confidence half is the name lane, upstream, where the evidence is.

**Related:** [D36](#d36--water-body-dedup-match-on-create--soft-tombstone-merge-resolves-q12), [D93](./phases/A07a-unified-corpus.md#d93--we-mint-the-body-key-osm-and-nhd-become-claims-on-our-record), [D110](#d110--how-much-the-catalogs-agree-is-stored-per-attribute-a07a), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D119 — No salt water, and the veto has to be spatial (A07a)

**Founder, 2026-08-06: no salt water.** The corpus held Great Bay (4,301 ac), Little Bay (1,826),
Winter Harbor, Little Harbor, Pepperrell Cove, Little Pleasant Bay and ~360 more tidal bodies.

`VETO_TOKENS` already refuses NHD's `Estuary` and `SeaOcean` and 3DHP's `Ocean or Great Lake` — and
it fires **only when the vetoing feature lands in the merged group**, which needs a cross-catalog
`polygonIoU` match to have succeeded. It routinely does not: the federal catalogs draw one enormous
estuary polygon where OSM draws forty separate coves, so the IoU between any cove and the estuary is
near zero. The cove then arrives as its own body, `hasBayParent` finds no parent for it — because the
parent *is* the ocean, which we refused — and the bay rule **demotes it to `unclassified` and admits
it**. The worst available outcome: tidal water in the corpus wearing the label we give water nobody
has described.

**So the question is asked spatially instead.** `saltMask` collects every feature the federal
catalogs class as sea (they are already in memory — the lanes keep them with `cls: null` rather than
dropping them), and a merged body whose outline is `SALT_MIN_CONTAINMENT` inside one is refused.
No match required, which is the property the token veto lacks.

### Two measurements that set the rule

**The threshold is 5%, read off the names in each band rather than off a gap in the histogram.** The
containment distribution over the 364 intersecting bodies is smooth from 0 to 1 with nothing to cut
at. Every band down to 0.08 is unmixed salt water — Waquoit Bay, New Bedford Harbor, Hampton Harbor,
Plum Island Sound, Merrymeeting Bay, Seabrook Salt Marsh, Menemsha Pond, Sengekontacket Pond. Below
that they are grazing contacts, where a freshwater pond behind a barrier beach shares vertices with
the estuary that drains it.

**The Great Lakes are not the sea, and the first version of the mask said they were.** 3DHP's type 4
is spelled *Ocean or Great Lake*, and masking with the whole class flagged **Braddock Bay** and
**Blind Sodus Bay** — freshwater embayments of Lake Ontario that people skate. The clip holds 19
type-4 features: Huron, Erie, Ontario, and 16 Atlantic pieces whose 7 unnamed members all sit on the
Maine coast. So the split is exact and needs only the name. The water bodies themselves stay refused, by the
token veto and by the area ceiling; what this preserves is their **shoreline**.

### The two it gets wrong, and why they are a list rather than a rule

The veto is right **943 times out of 945**. The two it is wrong about cannot be separated from the
rest by any threshold, because they interleave:

| body | contained | | |
| --- | --- | --- | --- |
| **Nequasset Lake**, Woolwich ME | 12.3% | 449 ac | **fresh** — the Bath Water District's supply |
| Menemsha Pond, Martha's Vineyard | 15.6% | 695 ac | salt |
| Cuttyhunk Pond | 17.3% | 112 ac | salt |
| **Winnegance Lake**, Phippsburg ME | 46.3% | 187 ac | **fresh** — above the tidal dam |
| Little Bay, NH | 47.8% | 1,827 ac | salt |

Both are water bodies dammed immediately above a tidal inlet **of the same name**, and NHD's estuary polygon
simply runs past the dam. `FRESHWATER_ALLOW_LIST` names them, the same shape as
`AREA_CEILING_ALLOW_LIST` and for the same reason: the rule is right and these are the exceptions.
The general escape hatch stays A07b's `includedByRequest`.

### And elevation, which this file had promised for months, does not work

`waterClass.ts` said from the day it was written that an estuary is *"filtered by elevation, not by
class"*, and OSM does carry `ele` on some water — so it looked like the principled answer was sitting
in the tags all along. **Measured, it is not.** Of the 12 salt-refused bodies tagged `ele >= 3` m,
where tidal is physically impossible, only Winnegance is actually fresh. The rest are Maine coves
carrying an `ele` regardless — Gleason Cove 13 m, Federal Harbor 14 m, Morong Cove, Weir Cove — and
**Crows Pond ends the argument with `ele=5` and `tidal=yes` on the same feature.**

Recorded as a *negative* result because it is the kind that gets re-attempted: the comment promising
it survived two audits, and the tag exists, so the next person to read one and grep for the other
would build the rule and readmit ten tidal coves to save one water body.

`tidal=yes` is the tag that does hold — 96 of the 595 refused OSM bodies carry it, every one already
refused. That is 96 independent confirmations, not a rule we need.

**Related:** [D96](./phases/A07a-unified-corpus.md#d96--settled-the-four-admission-rules--approved), [D114](#d114--the-ocean-veto-needs-no-match-and-an-explicit-refusal-beats-another-sources-silence-a07a), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D120 — A name veto that is not gated on size deletes real water bodies (A07a)

D114 added `assertsOceanOrGreatLake` because NHD publishes Lake Erie as FTYPE 390 `LakePond`, so no
class rule refuses it and the token veto was contingent on a geometric match. The rule was a
**substring** match on a name, and the second audit measured what that costs against the master list:

| | | |
| --- | --- | --- |
| **Lake Superior** | 179 ac, `lakePond`, **New York** | a real water body in Sullivan County, with a state park on it |
| **Little Lake Erie** | 4 ac, `reservoir`, **New York** | matches because `\blake erie\b` sits inside "Little Lake Erie" |

Both would have been deleted on the next run, and the only trace would have been `+2` on a
`vetoed-name` counter. That is the exact failure D114's own docstring rejects a bare `ocean` pattern
for, one paragraph before walking into it.

**The fix is an area gate at 50,000 acres**, which sits far below the smallest body the list names
(Long Island Sound, 801,802 ac) and far above anything that could be confused with one.

**Kept rather than deleted, and that was the founder's call.** The area ceiling already refuses every
body on the list on size alone, so the name rule is near-redundant *today* — but *"when adding Alaska
and Québec, there's a chance we might still need it, gated on area."* The Gulf of St. Lawrence and
Lake Huron become our neighbors the moment Québec does, and a categorical refusal that needs no
cross-catalog match is worth keeping for that. Gated, it costs nothing.

**Related:** [D114](#d114--the-ocean-veto-needs-no-match-and-an-explicit-refusal-beats-another-sources-silence-a07a), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D121 — A bay with a parent is a sub-area; a bay without one is a question (A07a)

**Founder, 2026-08-06: sub-area.** The bay rule had two outcomes and both of them produced a
top-level water body, which double-counts the water: the corpus carried `West Branch Keuka Lake`
(2,707 ac), `Spencer Bay` (4,742 ac, on Moosehead) and Winnipesaukee's `Alton`, `Paugus` and
`Meredith` bays as rows overlapping the very water bodies they are arms of. A search for the water body returned
it twice and the A06c §4.2 deciles counted its water twice.

A02 built `waterBodySubAreas` for exactly this shape — Malletts Bay is part of Champlain, not a water body
beside it — so this is a new lane on an existing table, not a new concept:

- **`bayParent` returns the parent** rather than a boolean, and prefers the **smallest** qualifying
  one, which is Decision 9's smallest-containing rule one layer up (a cove in a bay in a water body belongs
  to the bay). Without it the answer depended on grid iteration order.
- **The merge emits `sub-areas.ndjson`** and `subAreas.importBaySubAreas` loads it, resolving the
  parent by catalog id (D93) and clipping the bay's own traced outline to the parent's polygon
  (D60/Decision 10). Run **after** the body load — the parent has to exist.
- **A bay whose parent did not survive falls back to the no-parent branch**: demoted to
  `unclassified` and queued. A sub-area pointing at a body the loader will never create is the one
  outcome that must not happen, because it fails at load time rather than at decision time.
- **A bay with no parent at all is still demoted and queued**, unchanged. Half Moon Cove is 330
  acres, named "Cove", contained in nothing, and is a wetland.

**Related:** [D60](#d60--a-bay-is-a-named-sub-area-of-one-polygon-not-a-water-body-a02), [D96](./phases/A07a-unified-corpus.md#d96--settled-the-four-admission-rules--approved), [`phase-A02`](./phases/A02-body-editor-and-subareas.md), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D122 — Cross-border bodies enter whole, and `inRegionFraction` is evidence rather than a gate (A07a)

**Founder, 2026-08-06:** *"It's okay that cross-border bodies enter whole, even if they only barely
enter our five states… let's keep all cross-border bodies for now and trim later if we need to,
especially if we have their name and full polygon."*

The audit raised this because `Lac Saint-François` — 87,927 acres, the St. Lawrence widening on the
NY/Ontario/Québec border — is the third-largest body in the corpus, and `inRegionFraction` was being
computed and stored with nothing reading it. The answer is that storing it **is** the point: a trim
later is a query over a field, where a threshold applied now is a decision taken without evidence and
paid for in a re-import.

Two things changed anyway, both about the number being worth trusting:

1. **It is sampled to a total budget rather than per ring.** `sampleOutline` takes
   `REGION_SAMPLE_POINTS` from *each* ring, which is right for "does any part touch the mask" (a
   `true` from any ring is a proof) and quantises any *fraction* into ninths.
2. **It is a share of the outline, not of the area**, and it says so.

`inRegion` itself is unchanged and deliberately generous: one in-region vertex admits the whole
polygon, which is what keeps Beau Lake — most of which is in Québec.

**Related:** [D111](#d111--rendering-a-place-and-covering-it-are-two-questions-new-york-south-of-i-84-gets-one-answer-each-a07a), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D123 — Every refused group is named, and the campaign is diffable (A07a)

D113 made the pipeline's numbers balance. The second audit found that balancing is not the same as
being **auditable**: the counts were right and the *identities* were nowhere.

- The lane ledgers keep 5 samples per reason. The post-merge floor — the largest bucket in the
  pipeline, ~100,000 groups — kept none at all, and neither did `outOfRegion` (35,637) or the
  downstate cut. So *"what happened to Lake X"* had no answer, and a rule change that silently moved
  a thousand bodies looked like a slightly different number in a run row.
- Nothing compared a run to the one before it.

Three artifacts close it, all of them cheap:

| | |
| --- | --- |
| **`dropped.ndjson`** | one line per refused group — key, name, class, acres, reason, sources. ~150k lines, ~15 MB, and it makes the whole intake diffable. |
| **`merge-manifest.json` outputs + delta** | the previous manifest is already on disk; every re-run now prints what moved and by how much. |
| **`geometry-review.ndjson`** | the candidate pool for D92's per-body override — bodies whose chosen outline scores `polygon: low` against another catalog's, ranked by the area spread between the claims. The Beau Lake shape, mechanically. |

**And the middle of the pipeline asserts.** `groups == bodies + subAreas + dropped` now throws, which
is the equation between the two D113 already had: a `continue` added anywhere in the filter loop would
otherwise remove water bodies from the corpus and from the report at the same time.

**Related:** [D99](./phases/A07a-unified-corpus.md#d99--every-pass-in-the-campaign-is-run-logged-and-the-ledger-is-wiped-first), [D113](#d113--nothing-leaves-the-pipeline-uncounted-and-the-two-artifacts-have-to-balance-a07a), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D124 — A prune may not act on evidence a failed load produced (A07a)

Step 6 deletes any stored body the campaign did not stamp. Its premise — *an unstamped row is a row
the master list did not contain* — has two ways of being false, and both were live:

1. **`importCanonical`'s `conflict` verdict wrote nothing at all.** That was right about the body and
   catastrophic next to the prune: the rows an ambiguous id resolved to were left clean, unattached
   and un-reaffirmed, so step 6 **deleted both** — resolving a corpus-uniqueness violation by
   destroying the evidence of it. They are now flagged `near_certain` for D36's queue, the same as a
   `merge` verdict, which is also what the prune's protection list already honors.
2. **`load.ts` deliberately survives isolated batch failures**, and every body in a skipped batch of
   ~150 is left unstamped and indistinguishable from a body the rules now refuse. A load reporting
   success with three failed batches would hand the prune 450 real water bodies.

So the prune gained a **blast radius**: a page more than `maxDeleteFraction` (default a third)
deletions refuses outright, in dry mode as well as in apply mode, because a number printed for
somebody to act on is the same hazard one step removed. It does not fire on pages under 25 rows,
where a fraction is dominated by its denominator and the tail page of every run would trip it.

The mechanical guard is the backstop, not the check: the loader now prints, at the moment the
operator can still act on it, that **`pruneNotInCampaign` must not be run after a load with failed
batches** — the upsert is idempotent, so the answer is to re-run the load until it is clean.

### One thing the audit flagged that turned out to be correct as it stood

`source` is never patched by a re-import, so a body first imported from OSM and now drawn by NHD
keeps `source: 'osm'` for ever. That reads like drift and is not: **`source` and `externalId` are one
pair**, describing where the row *arrived* from, and `externalId` cannot move because the contour
tiles are stamped with it (D93). `richnessFor` reads exactly that pair to find a body's contour
coverage — so patching `source` alone would look up `('nhd', 'way/123')`, match nothing, and silently
drop `hasContours` from the A06c §4.2 prominence score of every body whose geometry source changed. Whose
outline we drew is `geometrySource`, which *is* patched. The two disagreeing is the design working.

Recorded here because the fix was written, tested, and reverted within the hour, and the next audit
will find the same smell.

**Related:** [D36](#d36--water-body-dedup-match-on-create--soft-tombstone-merge-resolves-q12), [D48](#d48--water-body-removal-reversible-soft-delist-curation--landowner-takedown), [D93](./phases/A07a-unified-corpus.md#d93--we-mint-the-body-key-osm-and-nhd-become-claims-on-our-record), [D115](#d115--what-the-merge-learned-rides-on-the-row-confidence-region-share-and-campaign-membership-a07a), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D125 — One catalog's account of one water body is represented by its **largest** feature (A07a)

**Found by running it, 2026-08-06.** `chooseGeometry` took `members.find(m => m.source === 'osm')` —
the first OSM feature in array order, which is the order the extracts happened to stream in. A merge
group routinely holds several features from one catalog, because OSM carries invisible duplicates
*and* traces a big water body as one relation with its arms as separate ways. So the stored outline was
being chosen arbitrarily, and `geometry-review.ndjson` — an artifact built the same day, for D92's
override, which had never had a producer — surfaced what that cost on its first run:

| group | stored | other same-source members | NHD/3DHP |
| --- | --- | --- | --- |
| `Indian Lake` | **534 ac** | 3,743 ac | 4,296 ac |
| `Blake Falls Reservoir` | 288 ac | 265 + 78 ac | 630 ac |
| `Fairhill Swamp` | 28 ac | 153 ac | 187 ac |

A fragment stored as the whole water body **under-draws silently**, where a wrong outline at least looks
wrong on a map. The group carries `same-source-duplicate` so a human sees it eventually; the polygon
was wrong in the meantime.

**The rule is the largest member of the chosen catalog**, and it is defensible in each of the three
cases the flag covers: whole-versus-fragment, the largest is the water body; a genuine duplicate pair (Long
Pond as a way and as a relation, within a percent of each other), it is a coin toss and at least a
deterministic one; two distinct water bodies wrongly chained, it is no worse than the first and the flag is
what actually addresses that.

**This is not D94's "never the larger of two claims".** That rule is about *area* and still holds —
the stored area is measured from whichever polygon wins, never taken as the maximum of what the
catalogs assert. This is about *which polygon*, within one catalog's account of one water body.

**And one helper answers it for all three callers.** `chooseGeometry`, `catalogIdsOf` and the
absorbed-member list each picked a representative separately, so a fix to one would have left a row
whose `externalId` and `osmId` named two different OSM features. `representativeOf` is the single
spelling.

**Related:** [D92](#d92--osm-draws-the-water-bodies-because-the-bake-off-found-no-reason-to-prefer-nhd-a07a), [D93](./phases/A07a-unified-corpus.md#d93--we-mint-the-body-key-osm-and-nhd-become-claims-on-our-record), [D118](#d118--a-missed-match-is-a-duplicate-so-the-name-gets-a-lane--bounded-by-geometry-a07a), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D126 — The sea is settled by **how high the water sits**, not by what it is called (A07a-2)

**Founder call, 2026-08-08.** D119 made the salt veto spatial — is this body inside water a federal
catalog calls the sea? — and that settles 941 bodies and is silent about the ones those polygons
never cover. Tested against 4,794 `NHDArea` polygons, only **3** hit. Salt Bay, The Pool at
Biddeford, 100 Acre Cove and Mill Cove are all tidal and all invisible to it.

So the second question is one no catalog had to answer: **how high is it?** Tidal water is at sea
level by definition. Probed against 3DEP at 1 m LiDAR:

| | |
| --- | --- |
| Lake Ontario's eleven arms | **74.9 m** — Ontario's own surface, all eleven |
| Paugus Bay · Melvin Bay | **153.1 m** — Winnipesaukee's, from two independent points |
| Wares / Cram's Cove, on the Charles | 10.4 m |
| Snow's Cove | 9.7 m |
| *— nothing whatsoever in between —* | |
| Frost Cove, on the St. Croix estuary | 2.6 m |
| Salt Bay · The Pool · 100 Acre Cove · Mill Cove | 0.3 · −2.5 · −0.7 · −2.8 m |

**For once the measurement handed over the threshold.** The salt-containment histogram was *"smooth
from 0 to 1 with no gap to cut at"* and had to be set by reading names in each band; this one has a
7-meter hole in it. `TIDAL_MAX_ELEVATION_M = 5` sits inside that hole and above every astronomical
tide in the region — eastern Maine's runs to ~3.5 m above NAVD88 and is the largest here by a
distance.

### ⚠ It is a referee between two publishers, never an admission rule

**The same measurement is what stopped it being general.** 1,002 corpus bodies sit at or under five
meters and only 81 are bay-class or tidally named. A corpus-wide rule would delete **~920 freshwater
bodies**, beginning with **Nequasset Lake** (4.8 m) and **Winnegance Lake** (1.1 m) — which are the
*entire contents of* `FRESHWATER_ALLOW_LIST`, the two water bodies D119 hand-verified as fresh — plus two
separate ponds named **Fresh Pond**. Coastal Maine and Cape Cod are full of kettle ponds a meter
above the sea.

So a candidate is a **publisher's claim** and never a name: a catalog classed it `bay`, or tagged
it `saltmarsh` / `tidalflat` / `salt_pool`. A name is a string — `Estuary` is a 32 m oxbow in
Northampton, 150 km inland. That second limb also closes the 92 bodies D128's split surfaced, where
`chooseClass` lets a federal `LakePond` silently overrule an OSM mapper writing `saltmarsh`.

**Result, campaign `n7-2-20260808`: 98 refused** — 12 bay-class and 86 salt-tagged, dominated by
named coastal salt marshes (Great Marshes, Sandwich Harbor Marshes, Parkers River Marshes) that were
in the corpus as `wetland`. Every freshwater fixture survived. `bay-without-parent` fell 26 → 14,
because twelve of those bays were tidal — the queue shrank by the question being answered.

A missing reading returns `undefined` and never a default: *"we have no elevation"* must not read as
"high up" **or** as "tidal". A merge with no archive still runs, on the spatial veto alone.

**Related:** [D119](#d119--no-salt-water-and-the-veto-has-to-be-spatial-a07a), [D127](#d127--elevation-comes-from-3dep-and-the-archive-is-keyed-on-the-coordinate-a07a-2), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D127 — Elevation comes from **3DEP**, and the archive is keyed on the coordinate (A07a-2)

**D101 and D104 were approved on 2026-08-03 and never built.** Elevation sat at **22.7%**, still
coming from Open-Meteo — whose free tier counts each *coordinate*, which the product's own weather
crons are also spending, and which stalled the pass at 5,975 bodies on page 86 of ~248.

**It is also a data upgrade, which was not the argument for it.** `core`'s `elevation.ts` records
GLO-90 reading Shelburne Pond **20 m high**, the expected behavior of a 90 m radar *surface* model
over water. EPQS serves 3DEP. Measured over the whole corpus: **24,601 of 25,044 readings at 1 m
LiDAR (98.2%)**, 157 at 3 m, 284 at 10 m, 2 at 30 m, 1 refused as implausible.

D104 asked for a throughput test before committing: ~4 s latency, one coordinate per request with no
batch form, no key and no documented cap — so throughput is concurrency divided by latency and
nothing else. **4.9/s at concurrency 12 → ~1.5 h for the corpus.**

### Three things that are not obvious

**Sample `interiorPoint`, never `representativePoint`.** The latter is Turf `pointOnFeature` and
lands *on the shoreline*, so a DEM read there returns the height of the bank — a hand-picked
shoreline point near Paugus Bay read 171 m against the water body's 153 m. See
[D68](#d68--depth-is-a-best-available-number-that-carries-its-provenance-a06a).

**3DEP's `resolution` is not always in meters.** Most tiles answer `1`; some answer in *degrees*
(`3.086e-5`, which is 3.4 m and not a 31-micrometre DEM). Normalized on the way in, or D104's
*"re-stamp the water bodies that came from a coarse raster"* comparison breaks the day two rows carry two
units.

**The archive is keyed on the rounded coordinate, never on a body id.** That is what survives a
corpus rebuild — a water body whose polygon did not move has the same interior point next campaign and
costs no request, which is D104's *"near zero"* recurring cost made real. It is also what lets the
**merge** read it, since the tidal referee needs an elevation before the body exists as a row.

Fetch is split from load, before the mistake rather than after it: [D134](#d134--the-wind-lane-archives-responses-and-captures-the-speed-it-was-already-fetching-a07a-3)
exists because the wind pass fetched, parsed and discarded, and one derived statistic then cost a
7.7-hour re-fetch.

**Related:** [D101](./phases/A07a-unified-corpus.md#d101--elevation-comes-from-data-we-already-hold-not-from-a-metered-forecast-api--approved), [D104](./phases/A07a-unified-corpus.md#d104--elevation-from-3dep-and-the-recurring-cost-is-near-zero--approved), [D126](#d126--the-sea-is-settled-by-how-high-the-water-sits-not-by-what-it-is-called-a07a-2), [`phase-A07a`](./phases/A07a-unified-corpus.md).

---

## D128 — A contested class is **triaged before it is queued** (A07a-2)

**Founder call, 2026-08-08.** D123 measured `classDissent` — a body one catalog refused outright
while another classified it — at **354**. That is a number, not a queue: nobody can work 354 rows
without knowing which are our own rules firing correctly.

The class-conflict queue met exactly this and was settled exactly this way, joining its 652 rows to
the NHD FTYPE behind each and splitting them **520 settled / 132 real**. This is that move one layer
along, keyed on the token of whichever member refused.

| family | what it is | measured |
| --- | --- | --- |
| **`flowing`** | a catalog calls it moving water, another calls it a water body — the impoundment and deadwater case D96 already settles in our favor, and we carry 26 `river`-class bodies on purpose | **164** (`osm:water=river` 109, `3dhp:featuretype=1` 43) |
| **`engineered`** | refused as built infrastructure. **NHD drops 43% of its reservoirs** by purpose code, which is the volume D96 warned would bury the queue | **~87** (`nhd:fcode=436*`, `water=wastewater`, `water=basin`) |
| *residue* | a contradiction nothing in our rules explains | **the queue** |

Matched on the `nhd:fcode=436` **prefix** rather than an enumeration, because the family is
`Reservoir: <purpose>` and NHD extends the purposes between releases — a new purpose code is the same
finding as an existing one.

**Salt is deliberately not a family.** `saltmarsh` / `tidalflat` / `salt_pool` are explicit tidal
claims, and they are settled by D126's referee *refusing* them, not by being outvoted. Folding them
in here would launder exactly what that rule exists to catch.

Only the residue becomes `class-dissent`, a review reason ranked **above** `class-conflict`: a body
one catalog says is not water we cover at all is a bigger question than two catalogs disagreeing
about which kind of water it is, and it is rarer.

⚠ **The residue count is the tripwire, not the token table.** Token strings drift with the
catalogs; what does not drift is that a sharp move in the *unsettled* count means a source changed
shape. The merge reports both halves.

**Related:** [D96](./phases/A07a-unified-corpus.md#d96--accepted-classes-are-chosen-for-parity-between-the-two-catalogs), [D110](#d110--how-much-the-catalogs-agree-is-stored-per-attribute-a07a), [D123](#d123--every-refused-group-is-named-and-the-campaign-is-diffable-a07a), [D126](#d126--the-sea-is-settled-by-how-high-the-water-sits-not-by-what-it-is-called-a07a-2).

---

## D129 — `RECONCILE_MIN_IOU` **holds at 0.5**, and nine pairs merge on evidence instead (A07a-2)

**Founder call, 2026-08-08: run a refereed pass, then decide.** 292 flagged duplicate pairs sit at
IoU 0.30–0.49, below the merge bar and above the sweep. D92 was settled by refereeing against 2.4M
soundings, so the same referee was asked a different question: *a survey is taken over one water body, so
does a single survey's points fall inside **both** halves of a pair?*

| | |
| --- | --- |
| one water body drawn twice | **9** |
| two distinct water bodies | **0** |
| no survey reaches it | **283** |

The evidence is one-sided **and it is 3% of the band**. The archive covers 2,383 prominent water bodies and
the rest of the band is unsurveyed water, so lowering the bar would act on 292 pairs using evidence
from nine — and the 283 unreached ones are exactly where D93's warning lives: *"accepting those
merges a real water body into a fragment"*. A wrong merge is unrecoverable; a queued duplicate is visible.
**The threshold does not move and the other 283 stay queued.**

**The nine merge anyway**, as a named table with its evidence in the comment, because two independent
systems agree *per row*: the geometric sweep flagged the pair and a state survey crossed both halves.
That is the standard that licensed `resolveCampaignDuplicates` to delete 34 rows in the previous
campaign — *"what made this safe is that two independent systems had already agreed, and the pass
verifies that agreement per row"* — rather than a rule being relaxed.

**Every one is OSM-named-whole against NHD-unnamed-part**, which is D118's structural miss with a
face on it: `scoreCandidates` refuses any pair whose areas differ by more than 2×, so the matcher
never compared them, and the name lane cannot reach them because the NHD half is unnamed.

### ⚠ Two reasoning errors on the way, both worth keeping

**A null result read as a negative one, twice.** First: *"only 16 of 292 pairs share a name, so they
are probably not duplicates."* They are named↔unnamed pairs — name agreement was **structurally
impossible**, so its absence was never evidence. Second: the referee's first run returned `0
conclusive` with total confidence, because the sounding export stores **flat** `[lng, lat, lng, lat…]`
and it was read as tuples. That is the D85 shoreline cross-check's `0 comparable` again — a null
result that reads exactly like agreement. It was caught only because zero bbox overlaps out of 569
is implausible by chance.

**Related:** [D36](#d36--water-body-dedup-match-on-create--soft-tombstone-merge-resolves-q12), [D92](#d92--osm-draws-the-water-bodies-because-the-bake-off-found-no-reason-to-prefer-nhd-a07a), [D93](./phases/A07a-unified-corpus.md#d93--we-mint-the-body-key-osm-and-nhd-become-claims-on-our-record), [D118](#d118--a-missed-match-is-a-duplicate-so-the-name-gets-a-lane--bounded-by-geometry-a07a).

---

## D130 — ALSC is **pre-fill**: measured, forty years old, and below every newer source (A07a-2)

**Founder call, 2026-08-08.** New York is 9,422 bodies of the corpus and had effectively no measured
depth — the statewide bathymetry search came back empty twice, and NYSDEC's CSLAP layer carries 278
water bodies. The **Adirondack Lakes Survey** sounded 1,469 ponds in 1984–87; **1,345 are reachable** through
its county form, every one with both a max and a mean depth.

> *"ALSC is great for data pre-fill, so we have some data in places we otherwise wouldn't. But it's
> 40 years old, and from well before 2000, when GPS became available to civilians with high accuracy.
> We should trust our own coordinates for bodies, not theirs. And we should trust any newer source of
> depth information that we find, even when they disagree with ALSC."*

That resolves into **one position in one array** and no other machinery — `alsc_1987` sits above every
model (somebody put a line in the water, and a basin does not move in forty years) and below
`state_agency` and `lagos_us` (a newer instrument simply wins). Because D68's ladder is *ordered*,
nothing downstream needs to know the data is old.

**It contributes depth only.** Its coordinates, elevation and surface area are all superseded by what
we already hold, and the coordinates are pre-GPS: measured against name-matched corpus bodies they
carry a small systematic offset (~72 m N, ~97 m E, about a NAD27→WGS84 shift for New York) and a much
larger random one — **sd ~340 m** against a median error of 289 m, on ponds whose median size is
~275 m across. So point-in-polygon matches **326** of 1,345 and a name match within 2 km matches
**866**.

**What ships is the shared join, not a wider one for this source.** `transform --alsc=` emits the
archive as ordinary depth records and `matchAndImportDepths` matches them exactly as it matches
HydroLAKES and LAGOS-US: containment first, then proximity inside 500 m with the name or the area
corroborating. The source with the *worst* coordinates is the last one that should be handed a looser
rule on the strength of its own numbers, and the loader names every pond it declined, so the
shortfall is a count on the run row rather than an assumption. The 2 km name join — a per-source
distance bound, read against `nameClaims` rather than the stored name — remains the upgrade worth
making and is not built.

**The vintage lives in the label** (`1984–87 Adirondack survey`), not as an exception in
`MEASURED_DEPTH_SOURCES`. Calling a forty-year-old sounding measured is honest; calling it measured
without saying when is not.

### The three things checked before a line was written

1. **The TLS certificate does not validate** — a Let's Encrypt cert for `www.server266.com`, the
   shared host. Benign, and the answer is not to trust harder: the payload is corroborated against
   GNIS names and polygons we drew from OSM and NHD. **81.3% of areas agree within 35%, median ratio
   88.9%; 74.8% of names identical.** Three publishers who have never met, which is better evidence
   than a certificate. The archive's own manifest records that the transport was unverified.

   ⚠ **And the exception is pinned to that one host.** It was first written as
   `NODE_TLS_REJECT_UNAUTHORIZED = '0'` at module scope, reasoned as *"this CLI talks to one origin,
   so the blast radius is the file"* — which is wrong twice: the env var governs every TLS socket in
   the process **and is inherited by child processes**, and this command shells out to `convex run`
   with the deployment's admin credentials. It now rides a dedicated `https.Agent` plus an
   origin assertion, so the authenticated run-log writes verify normally and a second fetch target
   raises instead of inheriting the exception.
2. **`robots.txt` is a blanket `Disallow: /`** — treated as aimed at search indexers, on the ALSC's
   published mission (*"for the benefit of … the general public … through an exchange of objective
   information"*). Fetched serially at 1 req/s with an identifying User-Agent, **once**, and archived
   to R2 so it never repeats.
3. **There is no license** — and that is a finding, not a gap. Every page was checked: no terms of
   use, no data-use statement, no rights page, only a footer `copyright ©` whose year is generated by
   JavaScript. So the license reads *"No published terms (checked 2026-08-08)"* and
   `requiresAttribution` is **true**: where a license is silent we credit rather than assume.

⚠ **It is a survey of small ponds** — median 6 ha, maximum 709 acres, which matches the ALSC's own
description of itself. Lake George, Schroon and Indian Lake are not in it, so the largest Adirondack
water still has no measured depth.

**Related:** [D68](#d68--depth-is-a-best-available-number-that-carries-its-provenance-a06a), [D3](#d3--safety-first-non-authoritative-framing-product-defining), [`phase-A06a`](./phases/A06a-body-depth.md).

---

## D131 — A **still-water name** outranks a catalog's flowing-water refusal (A07a-3)

**Decided 2026-08-09 (founder).** A name in the still-water family — `deadwater`, `stillwater`,
`dead river`, `logan`, `bogan`, `flow`, `flowage`, `impoundment` — overrules a catalog that has
explicitly refused the feature as moving water. It stores the class `NAME_KEEP` gives that name, so
`Debsconeag Deadwater` is a `river` and `Higley Flow` is a `lakePond`.

### The defect it fixes: one question, two answers

`classifyWaterBody` checked the catalog's class (rung 2 of 4) **before** the name keyword (rung 3),
so a name could only ever outrank *silence*. The corpus therefore split on whether a mapper had
bothered to add a subtag:

| in the corpus | deleted as `no-class` |
| --- | --- |
| `Debsconeag Deadwater` 525 ac — OSM says `natural=water`, nothing else | `Pockwockamus Deadwater` **335 ac** — OSM says `water=river` |
| `Nesowadnehunk Deadwater` 175 ac | `Ninemile Deadwater` **212 ac** |
| 26 river-class deadwaters in total | `Abol Deadwater` 66 ac · `Musquacook Deadwater` 62 ac · 8 more |

Measured over `dropped.ndjson` from the 2026-08-08 merge: **72 named groups** refused as `no-class`
carry a name our own `NAME_KEEP` table maps to a class we keep, of which 12 are the deadwater family
and 15 more are `lakePond` (including `Ricker Pond State Park` and `botheration flow`). The rest are
salt marshes and tidal flats that the salt veto would have refused a stage later anyway.

### Narrow on **both** sides, and the founder chose the narrow option deliberately

- **The refusal must be `flowing`**, decided by `refusalFamily` — the same triage
  [D128](#d128--a-contested-class-is-triaged-before-it-is-queued-a07a-2) reads, so "which refusals are
  the flowing ones" is answered in exactly one place. A body a catalog calls wastewater, a settling
  basin or a salt pool is rescued by no name at all.
- **The name must be in `STILL_WATER_NAME`**, not anywhere in `NAME_KEEP`. The wider rule was offered
  and declined: it would also admit `Round Pond Rips` and `Cedar Pond Brook`, which are the rapids
  and the brook their names say they are.

This is `NAME_DROP`'s asymmetry pointed the other way, and the asymmetry is the whole argument:
**keeping a rapid costs one row nobody skates; dropping a deadwater deletes real ice.**

⚠ **It cannot launder a veto.** `sourceToken` still carries the catalog's own word, so
`VETO_TOKENS` reads what NHD said rather than what the ladder concluded — the same hole rung 1 had to
be closed against, and `3dhp:featuretype=4` (Ocean or Great Lake) is not a `flowing` refusal, so no
name reaches it.

**And the rescue leaves a number behind.** `stillWaterRescued` is counted and sampled on the merge's
run row, detected from the member's own tokens rather than by re-deciding the name — the rung is the
only way a member can carry a `name:` token *and* a flowing `sourceToken`, because the ordinary
name-keyword rung fires on silence and silence is never `flowing`. The 123-body wetland deletion went
unnoticed for a year precisely because the rule that caused it left no count.

**Related:** [D96](./phases/A07a-unified-corpus.md#d96--settled-the-four-admission-rules--approved), [D109](#d109--every-catalogs-vocabulary-maps-into-ours-and-the-stored-vocabulary-migrates-rather-than-mapping-back-a07a), [D128](#d128--a-contested-class-is-triaged-before-it-is-queued-a07a-2).

---

## D132 — Depth stays **measured only**; the corpus accepts a ~30% ceiling (A07a-3)

**Decided 2026-08-09 (founder).** No modeled depth rung beyond the global ones already loaded. Depth
coverage tops out around 30% of the corpus and that is an accepted limit, not an outstanding gap.

### What was on the table

Coverage today is **5,633 / 24,945 (22.6%)**, and the ceiling is set by *area*, not by effort:

| corpus band | bodies | what can reach it |
| --- | --- | --- |
| 100+ ac | 3,295 | everything |
| 20–100 ac | 6,958 | HydroLAKES / GLOBathy only above 24.7 ac (their 10 ha floor) |
| **5–20 ac** | **12,406** | **nothing global** |
| < 5 ac | 2,284 | nothing |

Half the corpus sits below every model's floor, and state surveys are biased to large water bodies too. The
one candidate that reaches the 5–20 acre band is **Hollister & Milstead** (EPA, *PLoS ONE* 2011):
maximum depth predicted from the slope of the surrounding topography, validated on ~28,000 water bodies in
**exactly our region** (HUC 01 and 02) at cross-validated RMSE 5.95 m / 5.09 m, correlation 0.82 /
0.69, implemented in the `lakemorpho` R package. It has **no area floor** — it needs a DEM and a
shoreline, both of which we hold.

### Why it was declined

A ±6 m error bar on a pond that is 3 m deep is not a depth; it is a number shaped like one. D3
already requires a modeled value to read as an estimate, and D68's ladder would have placed this
below `globathy` — so the rung would have supplied a guess to precisely the bodies where a guess is
least separable from a fact, and where `isShallowBody` turns depth into a **safety-adjacent bit**.

**The honest consequence is stated rather than worked around:** the 12,406 bodies in the 5–20 acre
band will carry no depth, the `shallow_early_thaw` `bodyFeature` remains the only signal for them
(which A06a already called *"permanent infrastructure, not a stand-in"*), and the operator override
remains the path for any specific water body worth the minutes.

**Related:** [D3](#d3--safety-first-non-authoritative-framing-product-defining), [D68](#d68--depth-is-a-best-available-number-that-carries-its-provenance-a06a), [D69](#d69--shallowness-amplifies-the-thaw-response-only-never-the-cold-one-a06a).

---

## D133 — **CSLAP is its own rung**, and NH's published bands may yield a computed mean (A07a-3)

**Decided 2026-08-09 (founder).** Two calls about what counts as a state-agency depth, taken
together because they draw the same line from opposite sides.

### CSLAP sits between `state_agency` and `lagos_us`

NYSDEC's **Citizens Statewide Lake Assessment Program** publishes a mean depth for **278 of its 294
water bodies**, sampled through 2024. It is measured, current, and published by the state — but volunteers
collect it, which is not the same claim as a NHDES depth-sounder transect. Folding it into
`state_agency` would make those indistinguishable in a stored row and in the caption; a separate rung
keeps the difference visible at no cost, because the ladder is ordered and position **is** the
precedence rule.

**Above `lagos_us` deliberately, even though LAGOS-US probably contains it.** LAGOS-US DEPTH is a
compilation of ~65 programs and CSLAP is plausibly one of them, so where they disagree this is the
primary source and that is the aggregator, one re-publication removed and possibly a decade stale.
It contributes **mean only** — the program publishes no maximum.

Like ALSC ([D130](#d130--alsc-is-pre-fill-measured-forty-years-old-and-below-every-newer-source-a07a-2))
it has **no published license**: the hosting ArcGIS item's `licenseInfo` *and* `accessInformation` are
both empty and the service carries no `copyrightText`. Same response — credit rather than assume.

### NH's bands may be integrated; our own surfaces may not

NH GRANIT publishes `EDP_Bathymetry_Lakes` as two layers. A06b read layer 0, the contour **lines**.
Layer 1 is the same survey as **polygons** — 7,351 rows carrying `depthmin`, `depthmax` and `acres`
over 636 assessment units. That is a published hypsographic curve per water body, and integrating it gives
**624 New Hampshire water bodies a max *and* a mean**.

**The line the founder drew:** the arithmetic runs over *the agency's own published areas*.
Integrating our A06b interpolated surface would produce a mean for every contoured water body in four states
— and it would be our model wearing an agency's label, which is a weaker claim than it looks.

Three consequences worth recording:

- **NH's depth comes from the bands, not from the contour lines.** Two producers writing one rung for
  one water body is an ambiguity, not redundancy; `export-depths` skips `nh-granit-contours` by name.
- **NH's maximum stops being a lower bound.** The innermost polygon's `depthmax` is the deepest
  reading in that basin — Beaver Pond's is `40–47` — where the lines layer would only ever have said
  40. Every other contour-derived maximum in the corpus is still a floor on the truth, and
  `understatesMax` carries that distinction.
- **The mean uses the frustum rule over the cumulative curve, not band midpoints.** Checked against a
  cone, where the true mean is exactly `max / 3`: frustum **9.997**, midpoints **10.56**, truth
  **10**. Validated against published figures — Winnipesaukee 180 ft max / 41.5 ft mean (published
  180 / ~43), Little Squam 70 / 30 (published 68 / ~30).

**Related:** [D68](#d68--depth-is-a-best-available-number-that-carries-its-provenance-a06a), [D130](#d130--alsc-is-pre-fill-measured-forty-years-old-and-below-every-newer-source-a07a-2), [D132](#d132--depth-stays-measured-only-the-corpus-accepts-a-30-ceiling-a07a-3).

---

## D134 — The wind lane **archives responses**, and captures the speed it was already fetching (A07a-3)

**Decided 2026-08-09 (founder: keep WTK, build the archive first).** `wind-climate` gains a
byte-faithful `.raw/` archive and a `snapshot` / `derive` split, and stores per-sector **strong-wind
hours** beside the direction rose.

### The regret, stated as the argument

The 2026-08-02 pass requested `attributes: 'winddirection_10m,windspeed_10m'`, read `cells[5]` and
never touched `cells[6]`. **It fetched wind speed on every one of its requests and discarded it.**
So adding sustained-wind capture — which should have been a local recompute — became a second
multi-hour fetch against a shared daily quota. `scripts/etl`, `scripts/bathymetry` and
`scripts/lake-depth` all keep archives with manifests and R2 mirrors; `wind-climate` was the only
fetching ETL that fetched, parsed and discarded, and that asymmetry was the bug.

After the split, changing a threshold, adding a statistic or rebuilding from scratch is
`mirror-r2.sh pull` + `derive` — minutes, and zero requests. `derive` **fails loudly** when a cell it
needs is absent rather than quietly fetching it: a derive that hits the network is how an archive
stops being the source of truth.

### What is stored, and why counts rather than frequencies

`strongWindHours` (16 sectors, absolute), `sampledWindHours` (the honest denominator) and
`strongWindMinMps` (the bar they were taken at) — the deliberate opposite of `windRose`, which stores
frequencies. The question a reader asks is a threshold on an **absolute number of hours**, and the
cells do not all carry the same sample, so frequencies would force every consumer to multiply back
through the denominator.

**The two thresholds live in different places, on purpose.** Speed is baked into the counts and
changing it needs a `derive`; **duration is applied at read time** in `windHoleSectors` and changing
it needs no recompute at all — the strongest form of "configurable" available.

**One asymmetry falls out of this and is worth keeping.** A rose is suppressed below `MIN_ROSE_HOURS`
because it renders as a percentage, and a percentage of 300 hours reads identically to one of 14,000.
Counts carry their own denominator, so a thin sample there is a small number honestly reported. **A
cell can therefore contribute strong-wind hours and no rose.**

✅ **No copy — and that is now settled, not pending.** [D145](#d145--wind-hole-risk-is-data-not-copy-no-clause-in-the-caption-or-the-profile-a07a-3)
took the call on 2026-08-15: **nowhere**, in neither the caption nor the profile. `windHoleSectors`
returns data; nothing writes a sentence. Same discipline as
[D82](#d82--bathymetry-is-context-not-counsel-a06b), and this is the same class of number wearing a
scarier name. The eventual home for it is a **conditional** banner, not a permanent clause — see D145.

⚠ **`WIND_HOLE_MIN_HOURS` is a rate, not an episode length.** Strict consecutiveness was ruled out
(founder, 2026-08-02: *"if the wind dies down for an hour and picks back up I bet it would do just as
much damage"*), which is what makes plain counts sufficient — but it also means nothing stored can
answer *"was there a three-hour blow"*. The question the counts answer is *"how much strong wind does
this shore get in a season"*, and the default is a magnitude to refit rather than a number with
outside support.

### Two numbers the handoff got wrong, re-measured

| | handoff (old corpus) | measured 2026-08-09 |
| --- | --- | --- |
| qualifying bodies | 1,061 | **1,193** |
| distinct 2 km cells | 1,045 | **1,182** |
| requests | 5,225 | **5,910** |
| wall clock | 7.7 h | **10.5 h** |

The handoff predicted the scope *"can only have gone down"*. It went **up**, and the reason is a good
one: `fetchProfileM` is measured on the **merged** outline, so A07a turning fragments into whole water bodies
pushed more bodies over the 1 km fetch bar. The wall clock also grew because the estimate now counts
the **measured 5.3 s response latency** plus pacing, where the old loader's *"~96 min at 1/s"*
counted only the deliberate pause and was wrong by 5×.

**Related:** [D82](#d82--bathymetry-is-context-not-counsel-a06b), [D86](#d86--aggregate-quality-renders-as-a-graded-mark-never-as-a-word-a06c), [D145](#d145--wind-hole-risk-is-data-not-copy-no-clause-in-the-caption-or-the-profile-a07a-3), [`scripts/wind-climate/README.md`](../scripts/wind-climate/README.md).

---

## D135 — The wind **fetch** gate is not the wind **caption** gate (A07a-3)

**Founder call, 2026-08-09.** `WIND_ARCHIVE_MIN_FETCH_M` = **250 m**, separate from
`MIN_FETCH_CLAUSE_M` = 1,000 m, and neither may be collapsed into the other.

### The bug was a constant doing two jobs

`MIN_FETCH_CLAUSE_M` was chosen for **pressure ridges**, which are a fetch problem: a water body with no
fetch has no ridge to warn about, so gating that caption clause at a kilometer is right and stays.

It was also, silently, deciding which bodies got a WTK cell **fetched at all** — and
[D134](#d134--the-wind-lane-archives-responses-and-captures-the-speed-it-was-already-fetching-a07a-3)
had just added sustained-wind capture for **wind holes**, which are a *speed* problem with **no
comparable fetch minimum** (founder, 2026-08-02). So the new lane was scoped by a bar chosen for the
old one, and reached 1,193 of 24,958 bodies — 4.8% — by accident rather than by decision.

Two questions, two numbers. A body between 250 m and 1 km now carries strong-wind hours and **no**
exposure clause, which is the correct pair of answers.

### The scope, measured against the loaded corpus (2026-08-09)

| min fetch | bodies | 2 km cells | requests | fetch hours |
| --- | --- | --- | --- | --- |
| 1,000 m (the old bar) | 1,193 | 1,182 | 5,910 | 10.5 |
| **250 m** ✅ | **11,118** | **9,553** | 47,765 (**41,855 new**) | **~60** |
| 0 — everything | 24,956 | 18,355 | 91,775 | ~163 |

250 m reaches **45% of the corpus** for roughly a third of the wall clock of taking everything, and
what it walks past is ponds under about six acres of open water in their longest direction — where a
wind hole is not the hazard deciding whether the ice is safe.

**The cost is one-time, and the archive is the reason.** `snapshot` writes every response to `.raw/`
and mirrors it to R2, and `missingResponses` diffs against what is on disk — so widening this again
re-fetches only the difference, and re-deriving at a different *speed* threshold costs minutes and
zero requests. The 5,910 responses already archived were reused, not re-fetched.

### ⚠ A shared constant, never a `--min-fetch` flag

`snapshot` and `derive` both scope themselves with it, and **`derive` refuses when a cell it wants is
absent from the archive**. A flag that could be passed to one and not the other turns a scope
decision into a failed run — or worse, into a coverage figure quoted over whatever cells happened to
be there, which is the misleading-denominator shape this campaign has now corrected five times.

This is the same reasoning that retired `--min-area-acres=N` in favor of `meetsAreaFloor`: *a
parameter invites a caller to invent a floor; a shared constant cannot drift.*

**Related:** [D134](#d134--the-wind-lane-archives-responses-and-captures-the-speed-it-was-already-fetching-a07a-3), [D86](#d86--aggregate-quality-renders-as-a-graded-mark-never-as-a-word-a06c).

---

## D136 — OSM is matched **against itself**, at a much higher bar (A07a-3)

**Founder call, 2026-08-09.** A fourth matching lane, `osm→osm`, at `SAME_SOURCE_MIN_IOU` = **0.9**.

### The gap: three lanes, and none of them looked at one catalog twice

The merge ran `3dhp→nhd`, `osm→nhd` and `osm→3dhp`. **Nothing matched OSM against itself** — and OSM
is the one catalog that routinely publishes a water body twice, as a multipolygon **relation** and its own
outer **way**, both tagged and both arriving as features. Where NHD carries no counterpart, which is
the normal case for wetland, neither cross-catalog lane can see it and **both halves ship as
separate corpus rows**.

Measured on the 2026-08-09 corpus by `overlapDuplicates`, which is exhaustive over the kept set — so
this is the complete count, not a sample:

| | pairs |
| --- | --- |
| OSM–OSM | **37** |
| cross-catalog | 268 |
| NHD–NHD | 0 |
| **every pair at IoU ≥ 0.6** | **all 18 are OSM–OSM** |
| at IoU **1.000** | 2 |

Verified live on dev: `relation/2405214` and `way/180258202`, 62 acres each, IoU 1.000, two rows.
**`Mud Pond Swamp` was in the corpus twice.** Every one of the 37 is `type: wetland`.

### Why 0.9 and not `RECONCILE_MIN_IOU`

Cross-catalog overlap is two independent publishers agreeing about a shoreline — real evidence.
**Same-catalog overlap is not**: it is one publisher's data disagreeing with itself, where the
innocent explanations (a chain of ponds, a bay tagged separately, a reservoir over its river) are at
least as likely as a duplicate.

So this lane is deliberately **not** tuned to catch as many as possible. It collapses only what is
mechanically certain and leaves the rest in the review queue, where a same-source overlap has always
belonged. A relation and its outer ring score 1.000; a bay against its parent is *"typically well
under 0.3"* by `RECONCILE_MIN_IOU`'s own docstring.

### ⚠ `minIouWithGnis` must move with it

`decideMatch` drops the bar to `RECONCILE_MIN_IOU_WITH_GNIS` (0.3) whenever both sides assert the same
GNIS id. That is sound across two catalogs and **actively wrong within one**: two OSM features
sharing a GNIS id are most often a water body and its own named arm, both tagged with the place name.
Leaving that bar at 0.3 would merge precisely the pairs this lane exists to leave alone. Both bars go
to 0.9 together, and there is a test that fails if only one moves.

**A collapsed group is still flagged `sameSourceDuplicate`** and still reaches a moderator. That is
not a half-measure: the corpus stops carrying two rows, and the finding is still recorded. *"Two
features from ONE catalog in one group means either our matching chained two distinct water bodies, or the
catalog carries a duplicate it cannot see. Both are findings."*

**Related:** [D93](./phases/A07a-unified-corpus.md#d93--we-mint-the-body-key-osm-and-nhd-become-claims-on-our-record), [D129](#d129--reconcile_min_iou-holds-at-05-and-nine-pairs-merge-on-evidence-instead-a07a-2).

---

## D137 — A census must read the same number as the rule it audits (A07a-3)

**2026-08-09.** `corpusStats` bands by `sourceAreaSqM ?? surfaceAreaSqM` — the area the admission
rule actually ran on — and reports depth coverage **by area band** rather than as one percentage.

### Half of this was a false alarm the instrument manufactured

The census reported **four unnamed wetlands in a 30–50 acre band** that D96's 50-acre rule should have
refused. None was a real violation: all four measure 49.7–50.0 acres *stored* and ≥ 50.0 acres *at
source*. `surfaceAreaSqM` is measured from the simplified polygon; `sourceAreaSqM` is the number the
floor was applied to, and **126 bodies corpus-wide sit in that straddle band**.

`pruneBelowAreaFloor` already prefers `sourceAreaSqM` for exactly this reason — the schema note
records that a body admitted at 1.0001 acres and stored at 0.9999 was *"added by every import and
deleted by every prune, forever"*. The census did not, so it audited one rule while reading a
different number. **A census that can report a violation which did not happen is worse than no
census**, because the next person spends a day on it.

### The other half: "depth is 24.2%" has no actionable denominator

Every global depth source has a floor — HydroLAKES and GLOBathy start at **10 ha (24.71 acres)**,
LAGOS-US at 1 ha — so one corpus-wide percentage averages bands where near-total coverage is
achievable against bands where **no source exists at all**, and reports a number no decision can be
taken from. `DEPTH_AREA_BANDS` puts a band edge exactly on the HydroLAKES floor, so the two bands
either side of it answer *"how well is the join doing"* and *"is there any source"* separately.

The corpus holds **5,882 non-wetland bodies over 10 ha** against **6,033 with a depth**, which
suggests depth is near-saturated against what global sources can physically reach — the remaining
~18,900 being 3,127 wetlands (nothing models those) plus ~15,800 bodies below every global floor. That
is a hypothesis this census exists to confirm or refute; two numbers landing close is not a finding.

This is the same correction the campaign has now made five times. **Report `covered / inScope`, and
name what was walked past.**

**Related:** [D96](./phases/A07a-unified-corpus.md#d96--settled-the-four-admission-rules--approved), [D132](#d132--depth-stays-measured-only-the-corpus-accepts-a-30-ceiling-a07a-3).

---

## D138 — The Copernicus deep link ships **with** the imagery layer, not a phase ahead of it (A06c-2)

**2026-08-09, founder call at A06c-2 kickoff:** *"let's postpone any satellite imagery part until A06e
so we can do it all together."*

A06c's Workstream **§2.3** specified a Copernicus Browser deep link, a `satelliteImagery:
'auto'|'on'|'off'` per-row override and a `SATELLITE_MIN_AREA_SQM` threshold — all of it now deferred
to [A06e](./phases/A06e-satellite-imagery.md).

**Why this is the right split rather than a slip.** A06c §2.3's own argument for shipping the link early was
that it is *"zero cost, zero quota, no license question, works today"* — true, and it is also the
half that teaches us least. The three things A06c §2.3a's proving run was meant to establish (the URL shape
is right, name-matching works, imagery is legible at these bodies' sizes) are all things A06e has to
establish anyway for the in-app tier, against the same bodies. Doing them twice, a phase apart, means
the second pass re-derives what the first learned and the deep link spends a phase as the only
imagery surface in the product — which is exactly the "a toggle appears later and works differently"
seam A06e exists to avoid.

**What this does NOT defer:** A06c §4's curated boosts, which were bundled with A06c §2.3a because
they share a matcher. They ship in A06c-2 — see [D139](#d139--the-seed-script-is-named-for-the-job-it-does-today-a06c-2).

`referenceLinks.ts` carries a test asserting no Copernicus URL is emitted, so the link cannot creep
back in ahead of the layer.

**Related:** [D75](#d75--satellite-imagery-ships-as-a-link-first-the-license-blocker-is-resolved-the-cost-one-isnt-a06c), [D84](#d84--satellite-imagery-is-two-tiers-with-different-jobs-a06e), D139.

---

## D139 — The seed script is named for the job it does **today** (A06c-2)

**2026-08-09, founder call.** `scripts/seed-satellite` becomes **`scripts/seed-destinations`**.

The original rename (2026-07-31) was argued well: *"`seed-destinations` names the **input** — a list
of water bodies — which is the thing most likely to change. `seed-satellite` names the **job**."* That
reasoning holds, and D138 changed which job it is. With the imagery half deferred, what this script
does is match a curated shortlist to corpus rows and set `curatedBoost` (Workstream 4). Naming it
after work it will not do for a phase is the same failure the first rename was avoiding, pointed the
other way.

A06e re-adds the URL verification on top; the **input file** is what changes then, not the name — which
was the durable half of the original argument all along.

**Related:** [D49](#d49--zoom-scored-display-prominence-the-zoom-based-rendering-d48-gestured-at), D138.

---

## D140 — A forecast and an observation are separated by a **type**, not a rule (A06c-2 / §2.5b)

**2026-08-09.** `fetchOpenMeteoHourly` returns `{ past, forecast, utcOffsetMs }`. Every calculation —
the D56 decay multiplier, the bounty gate, the contradiction settle — reads `.past` and only `.past`.

**Why the type rather than a filter.** A06c §2.5b is described in the plan as nearly free, because
`weather.ts` already sent `forecast_days: '1'` and threw the forward hours away. That is accurate,
and it is the trap: the filter discarding them is the *same* filter that feeds
`summarizeWeatherSince`, so the cheap version of the change — widen the window — puts predictions
into the decay math. A hazard whose confidence decayed on snow that never fell could not be
re-derived afterwards, and **nothing would report it**. D74 says the advisory layer never feeds a
calculation; this makes that structural, so the guarantee lives in one return type instead of in
every call site's memory.

Pinned by a convex test whose fixture puts all the snow in the forward half and asserts
`summarizeWeatherSince` still reports zero.

**Related:** [D74](#d74--one-weather-physics-source-nws-alerts-are-an-advisory-layer-that-never-feeds-a-calculation-a06c), [D56](#d56--weather-driven-dynamic-hazard-decay--the-expanded-weather-since-variable-set), [D3](#d3--safety-first-non-authoritative-framing-product-defining).

---

## D141 — The map card's counts are **recomputed**, never incremented (A06c-2 / E)

**2026-08-09.** `waterBodies.summary` is re-derived from a bounded index range on every write that
could change it, plus a six-hourly cron for pure time decay.

The plan specified a counter *"generalizing the Phase 04 contribution-counter pattern"*, and
`lib/contributionCounts.ts` sitting next door makes ±1 look like the obvious shape. It is the wrong
shape for half of what the card carries:

- A profile's `reportCount` is a **lifetime total**. Every event that changes it is a ±1, and nothing
  changes it by the passage of time.
- A card's counts are **window- and season-scoped**. A report aging out of the 14-day window
  decrements the count with no event to hang the decrement on — and it changes the *mean* behind the
  D86 dots, which cannot be maintained incrementally at all: you cannot remove a value from a mean
  without knowing which value left.

The recompute is exact by construction rather than exact-until-a-path-is-missed, and it costs one
index range over a fortnight of one body's reports. A no-op result short-circuits before the write,
so the common case is a read and nothing else.

**Related:** [D86](#d86--aggregate-quality-renders-as-a-graded-mark-never-as-a-word-a06c), [D49](#d49--zoom-scored-display-prominence-the-zoom-based-rendering-d48-gestured-at).

---

## D142 — The profile reveal flag shows the **slots**, never invents what fills them (A06c-2)

**2026-08-09, founder call:** *"Can we put this display calc behind a flag, so we can see all of the
possible parts of a water body profile while testing dev… I'd rather not forget to test something in the
wild before the season starts just because I couldn't see it."*

Nearly every profile surface is built to render nothing when it has nothing to say — the caption's
clauses, the reference links, both weather strips, the bathymetry credit, A06c §5.3's cards and D86's mark.
That is right for skaters and hostile to testing: on a corpus holding one report almost all of them
are invisible, and *"invisible because there is no data"* is indistinguishable from *"invisible
because I broke it."*

`PROFILE_REVEAL_ALL` (`@skating/core/profileReveal.ts`) makes the slots visible. **It never
fabricates a value** — a water body with no depth still has no depth, and the section says so. What it
bypasses is the *suppression of data we do have* (A06c §5.3's activity gate, D86's quorum) and the hiding of
empty sections.

**Three properties stop it becoming the bug it prevents:**

1. **Forced off against the production deployment**, whatever the constant says. A flag whose only
   protection is "remember to turn it off" is a flag that ships on — and what it would ship is a
   one-person opinion rendered as a consensus mark. Matched on the **Convex URL**, not a build mode:
   the EAS internal-distribution build is a *release* build pointing at dev, so `!__DEV__` would hide
   exactly the surfaces a device test exists to look at.
2. **The map card's revealed mark is empty (`○○○○`), never computed.** The stored summary is
   quorum-respecting by construction and the raw per-report qualities never reach the map, so there is
   nothing there to widen — which is the right answer anyway. An empty mark shows the slot, its size
   and where it collides; a fabricated one would be the exact claim D86's quorum exists to prevent,
   wearing a dev label nobody reads at a glance.
3. **The two bypasses are separate predicates.** `revealEmptySections` is harmless;
   `revealBelowQuorum` is not. Split so a future change wanting empty sections somewhere cannot
   silently acquire the dangerous one, and so each is greppable alone.

`summarizeQualityRevealed` is a second function rather than a parameter on `summarizeQuality`,
because the stored summary is written by the **server** — which has no business knowing about a
client display flag, and a boolean threaded through the storage path is one default away from
persisting a below-quorum mark.

Everything revealed carries `·dev`. **Flip the constant to `false` before the season**; the guard
means forgetting is survivable rather than harmful.

**Related:** [D86](#d86--aggregate-quality-renders-as-a-graded-mark-never-as-a-word-a06c), [D141](#d141--the-map-cards-counts-are-recomputed-never-incremented-a06c-2--e), [D3](#d3--safety-first-non-authoritative-framing-product-defining).

---

## D143 — A derived access point is **data**, not a vouch (A06d)

**2026-08-10, founder call.** An OSM-sourced put-in enters `PUTIN_SOURCES` below `official`, and in
A06c §4.2's richness ladder it scores as **`derived` (+0.06)**, not as `official` (+0.12).

The call was needed because an `osm` row is a hybrid of the two rungs that already exist: it is
**stored**, like an operator's `official` pin, and **approximate**, like a cluster of report points. So
neither term was the obvious default, and picking by resemblance would have picked by the wrong
resemblance — storage is an implementation fact, provenance is the one that means something.

**What `official` is for is the thing being protected.** `display.ts` calls it *"the strongest static
signal we have"* on the grounds that *a human confirmed you can get on the ice here*. An ETL cannot
confirm that. Letting the top term become reachable by an import would not raise OSM's standing; it
would lower `official`'s, and it would do so across the whole corpus in one pass — because unlike every
other richness term, this one is about to be baked in by the single held `backfillCells` re-score.

**The stakes, stated plainly, because they are unusual for a constant.** Both put-in terms have never
fired: dev carries **0 `putIns` rows**. A06c has held `backfillCells` since 2026-08-02 waiting for this
phase, so the first time A06c §4.2's access terms ever affect a `displayScore` is the run that follows this
build. There is no incumbent scoring to compare against and no gradual rollout — which is the argument
for choosing the conservative rung rather than the flattering one.

The ladder still does its job on top: an operator who pins an `official` marker at an OSM-derived
coordinate promotes it, and a re-import never overwrites them (A06d §2.3).

**Related:** [D184](#d184--profile-richness-weights-are-fractions-of-the-score-and-activity-dominates-a06c-1), [D49](#d49--zoom-scored-display-prominence-the-zoom-based-rendering-d48-gestured-at), [D70](#d70--water-body-profile-content-is-derived-or-third-party-never-hand-maintained-a06ca06d), [D72](#d72--parking-is-modeled-apart-from-put-ins-and-directions-route-to-the-car-a06d), [`phase-A06d`](./phases/A06d-body-access-points.md).

---

## D144 — The approach thresholds are **product lines**, and the longest one is a demand (A06d)

**2026-08-10, founder call.** `approachKind` derives as `drive_up` ≤ **150 m** · `short_walk` ≤
**800 m** · `hike_in` beyond, and above **1,600 m** the UI **requires** the author to assert `hike_in`
rather than deriving it for them.

A06d named `HIKE_IN_THRESHOLD_M` and never gave it a number, called it *"a product line, not a geometry
one"*, and left the `drive_up`/`short_walk` boundary unmentioned. That framing is right and it is why
these could not be settled by fitting anything: there is no dataset of where a walk stops being a
walk.

- **800 m** is roughly ten minutes in boots carrying skates, a chair and a shovel — the point where a
  trip acquires a decision rather than a walk from the car.
- **150 m** is a pull-off and a bank, not an approach worth a sentence.
- **1,600 m** — a mile — is the founder's own example of the water bodies this phase exists for (*"you park at
  least a mile from the ice"*), which makes it the natural place for assertion to replace inference.

**The asymmetry that makes the last one a demand rather than a chip.** Everything else here is
derived from a routed distance and is wrong at worst by a category. A **human-entered** association at a
mile is the one input in this phase that costs its author nothing and costs a stranger a night —
mistyping a lot ten miles away sends someone to the wrong trailhead in the dark (D72 amendment,
ramification 4). Requiring the assertion means a long approach cannot be entered silently: the author
has to state the thing the chip will then tell everyone.

Three product lines and one cap, and only `PARKING_INFER_RADIUS_M` (250 m) is the cap. These move by
founder call; that one moves by eyeballing a state's output.

**Related:** [D72](#d72--parking-is-modeled-apart-from-put-ins-and-directions-route-to-the-car-a06d), [D87](#d87--approach-distance-is-walked-not-flown-a06d), [D3](#d3--safety-first-non-authoritative-framing-product-defining), [`phase-A06d`](./phases/A06d-body-access-points.md).

---

## D145 — Wind-hole risk is data, not copy: no clause in the caption **or** the profile (A07a-3)

**2026-08-15, founder call — closing the question D134 left open.** `strongWindHours` stays stored,
`windHoleSectors` stays exported, and **neither client writes a sentence about wind holes anywhere.**

**Founder:** *"Let's only let active hazards be displayed right now. We can always add an alert banner
to the body profile later when it's the right time of the season / right conditions for wind holes to
appear & nobody has written actual reports that document them."*

**The distinction that settles it is between a climatology and a condition.** `strongWindHours` says
this shore *averaged* 393 hours at or above 20 mph across five winters. That is a statement about
Januaries in general. A skater standing on the ice needs to know about **today**, and a permanent
profile line saying "prone to wind holes" answers a question nobody asked in a voice that sounds like
it did. It would also be the first thing on a water body page to warn about a hazard that **no one has
observed** — inverting the direction of evidence the whole hazard system runs on, where a warning
exists because a person saw something.

**So the bar is the same one D3 sets and D82 applied to bathymetry**: context is allowed to inform,
never to counsel. Wind holes are the sharper case because the number *is* predictive and the name *is*
frightening, which is exactly why an always-on clause would over-warn all winter to be right a few
days of it.

**What this does not close.** The founder named the shape the copy should eventually take, and it is
worth writing down because it is a better design than the clause it replaces — an **alert banner on
the body profile**, gated on three conditions at once:

1. the **season and conditions** are right for wind holes to form,
2. this body's **stored climatology** says its shores get the sustained wind that drives them, and
3. **no report or hazard already documents them** — because once a person has looked, their
   observation outranks our average.

That is a live, conditional, self-retiring claim rather than a permanent label, and it needs a
weather trigger (D56's lane) plus the never-hide invariant. **Not built, not scheduled**; the data it
would read is already stored, which is the point of having derived it.

**Related:** [D3](#d3--safety-first-non-authoritative-framing-product-defining), [D82](#d82--bathymetry-is-context-not-counsel-a06b), [D90](#d90--wind-exposure-is-frequency--fetch-never-fetch-alone-a06c-1), [D134](#d134--the-wind-lane-archives-responses-and-captures-the-speed-it-was-already-fetching-a07a-3), [`phase-A06c`](./phases/A06c-expanded-body-profiles.md).

---

## D146 — Satellite imagery is body-scoped **content**, not a base-map swap (A06e)

**2026-08-21, founder call re-scoping A06e:** *"I'm actually tempted to only allow satellite imagery to
be turned on for a particular water body in the water body detail view… toggling satellite imagery on might somehow
bound the image to the confines of a single water body body somehow."*

**This replaces the second half of [D81](#d81--the-map-has-exactly-one-layer-toggle-and-it-is-satellite-a06ba06e).**
D81 said satellite *replaces the base map, not the content*. It now says: **satellite *is* content,
revealed one body at a time, clipped to that body and its access, and the base map never changes.**

The one-toggle rule survives intact — one imagery control, no layer menu — but it lives in the detail
view (route carries a body id, drawer not expanded to full screen) and it governs a **shape** rather
than the screen. Contours stay drawer-only; D81's first half is untouched.

**Because the base-map framing was carrying risk the feature never needed.** Deleted along with the
swap: the style branch through `composeBasemapLayers`, the label-filtering problem, the question of
whether the region mask survives, the "imagery 404s over Québec past z10" trap, the attribution swap
(both credits now simply coexist), and most likely the persisted per-device preference — a per-body
reveal is something you *do*, not a mode you live in. **A smaller feature that is also the one the
founder wanted**, which is the shape of most good re-scopings.

**What it costs, stated plainly:** you can no longer pan the region in aerial to hunt for access, which
was the original scoping's headline pairing with A06d. Accepted explicitly.

**Related:** [D81](#d81--the-map-has-exactly-one-layer-toggle-and-it-is-satellite-a06ba06e), [D84](#d84--satellite-imagery-is-two-tiers-with-different-jobs-a06e), D147, D148, [`phase-A06e`](./phases/A06e-satellite-imagery.md).

> **Amended by D316 (2026-11-25, Phase B05) for the summer tier.** Skaters are offered no summer
> aerial, clipped to a lake or not — not for now, revisited only on the founder's word; the
> body-scoped reveal above now governs the winter passes alone.

---

## D147 — Free imagery only: the resolution/cadence trade is physical, and we buy neither end (A06e)

**2026-08-21, founder call.** *"No, we should not pay right now. Let's see how far we can get with free
imaging layers, build out a working feature set, and then launch… Even though it's only 10 m now, which
isn't good enough, it'll at least prove we can do it."*

**The scoping pass assumed the constraint was cost. It is physics first, cost second.** Verified against
the live services 2026-08-21:

- **NAIP is aerial photography, not satellite** — 0.3 m via `USGSNAIPPlus`, but flown on a **2–3 year
  per-state cycle, deliberately in mid-summer** for the USDA's crop program. There is no winter NAIP and
  there never will be. Burlington's current scene is `m_4407339_ne_18_030_20230621` — the summer
  solstice, 2023. *(Corrected 2026-11-27, B05: the catalog dates some NAIP outside summer — frames
  of New Hampshire's and Vermont's 2018 programs in January 2019, and October flights in Maine, New
  York and New Hampshire. What holds is that NAIP is never evidence about ice (D3), not that it can't
  show any.)*
- **Sentinel-2 is 10 m**, ~2–3 days at 44°N. **Sentinel-1 SAR is 10–20 m**, cloud- and night-proof.
- **A pressure ridge is 1–3 m wide**: legible at 0.3 m, a smudge at 3 m, **nonexistent at 10 m**.

So the imagery that would answer *"where can I cross?"* is **tasked commercial** — SkySat or Pléiades
Neo at roughly $200–400 per water body per capture — against a pilot with no revenue. **The honest scope is
0.3 m for the landscape, 10 m for the ice, and no promise about the surface.**

**Revisit when there are users to spread the cost across.** D75's low-regret detail still holds: Planet
serves from Sentinel Hub–compatible endpoints, so building against Copernicus now is not a lock-out.

**Worth remembering:** the product already runs a 0.3 m winter sensor — the skaters. A06d access photos,
hazard reports and Phase 08 tracks are the "what does it look like today" channel. Imagery's job is what
a person on the shore cannot photograph: the whole water body at once, and the landscape around it.

**Related:** [D75](#d75--satellite-imagery-ships-as-a-link-first-the-license-blocker-is-resolved-the-cost-one-isnt-a06c), [D84](#d84--satellite-imagery-is-two-tiers-with-different-jobs-a06e), D146, [`phase-A06e`](./phases/A06e-satellite-imagery.md).

---

## D148 — The timeline is our own archive: one masked raster PMTiles per pass (A06e)

**2026-08-21, founder call.** The freeze-up scrubber ships **with** the imagery layer — *"let's build the
timeline at the same time… we shouldn't push our PR until it's all in"* — and it covers **the whole
region**, not a destination shortlist: *"I think we should get imagery for our entire region… I like your
idea of grabbing all 20-25 granules and cutting every body from them."*

Covering the region is what forces the architecture, and the architecture turns out to be cheaper:

- **Read the open COGs directly** (Copernicus S3 / AWS Earth Search STAC), not Sentinel Hub's metered
  Process API. The five states are ~20–25 granules; ~150 granule reads a month yields every body in the
  corpus. **The 10,000-request/month quota stops being the ceiling** — which retires the whole
  quota-and-shortlist argument the 2026-07-31 scoping was built around.
- **Mask before storing.** Water plus buffers is ~5% of the region's area, so each pass shrinks ~20× —
  ~40 MB per pass, ~1.2 GB per season.
- **PMTiles**, reusing `scripts/basemap/upload-r2.sh`, the bathymetry archive's shape, and a
  `pmtiles://` reader already running natively on both clients. Scrubbing becomes swapping an archive
  URL, with the per-body mask and feather baked in.

**The cost is infrastructure we have never had.** A GDAL-class batch job runs on neither Convex nor
Vercel. Costed against both candidates 2026-08-21: **Fly**, because its per-job Machine model *is* this
workload (boot, one granule, exit, per-second billing; 25 in parallel costs what 25 in series does) and
because it is ~2× cheaper than Railway for the always-warm RAM-heavy service we already know we want
next — self-hosted ORS at ~$46/mo vs ~$81/mo for 8 GB. Railway is the better developer experience and
its $5 Hobby credit would cover this phase's batch job outright; **ORS breaks the tie.** Fly volumes are
host-pinned with no multi-attach — a real operational edge, known going in.

**Related:** D147, D149, [`phase-A06e`](./phases/A06e-satellite-imagery.md), [`phase-04`](./phases/04-drive-time-and-filtering.md).

---

## D149 — Imagery ingest is weather-gated, and the archive turns over on a frame, never a date (A06e)

**2026-08-21, founder call.** *"It's probably not worth much to even bother getting imagery after ice-out
each spring, until we start getting freezing temps again in the fall… I'm tempted to show the past
season's imagery from freeze to thaw all the way until it turns over again in November."*

**Two rules, and neither needs a constant:**

- **Ingest turns on** when a regional freezing signal appears in the **observed** weather we already
  fetch — D140's `.past`, never the forecast — and off after ice-out. Roughly half the year's passes are
  never fetched, which is half the bandwidth and half the compute.
- **Retention keeps the most recent season that has frames.** Last winter's scrubber stays live all
  summer; it flips the moment the first frame of the new winter lands. **In a warm year it flips late,
  by itself**, and nobody tunes anything.

**Because a date constant would be wrong in exactly the years it mattered.** D63's season boundary is
**July 1**, which is correct for reports and hazards and absurd for imagery — it would blank the
scrubber in midsummer, months before there was anything to replace it with. Hinging on the data instead
of the calendar makes the turnover self-timing.

`packages/core/src/season.ts` still supplies the key (`seasonOf`, `currentSeason`); what changes is that
the key **labels** the archive (`winter-2024-25`) rather than triggering its expiry — which is what the
founder asked for over calendar-year invalidation.

**Backfill last season on first build**, so the feature ships with a full scrubber rather than an empty
one that fills over three weeks.

**Amended 2026-10-06 (A06i, D214):** *"the cron notices and an operator acts"* now means an admin
presses *Start imagery* once a season; from then the cuts run from Convex every six hours until the
watch ends. The weather gate itself is unchanged, and its thresholds became editable settings (D213).

**Related:** [D56](#d56--weather-driven-dynamic-hazard-decay--the-expanded-weather-since-variable-set), [D63](#d63--a-season-is-july-1--june-30-and-it-is-derived-rather-than-stored-a05a), [D140](#d140--a-forecast-and-an-observation-are-separated-by-a-type-not-a-rule-a06c-2--25b), D148, [`phase-A06e`](./phases/A06e-satellite-imagery.md).

---

## D150 — Derived ice classification is an **observation**, never counsel (A06e → A06g)

**2026-08-21, founder call.** *"I'm picturing vector lines/hatches drawn in-app over the non-satellite
polygon derived from the latest imagery passes."* And, on the framing: *"I do [accept it]! I don't think
we need any sort of user-facing warning about that, but I think that's a defensible enough position for
us to hold / document."*

A06e's own scoping had forbidden this outright — *"no ice detection, no classification, no automatic
condition inference… it would be a prediction, which D3 says isn't ours to make."* **That boundary is
amended, on the line D140 already drew for weather: an observation is not a forecast.**

- **Permitted:** *"on Jan 14 at 10:47, these pixels classified as snow-covered ice and these as open
  water."* Dated, sourced, per-pass — the same category as the weather-since strip.
- **Forbidden, unchanged:** any hop from that to **skateable**. Classification never feeds a
  recommendation, a notification, a bounty gate or a trust signal.

**The physics enforces the line, which is why it holds.** At 10–20 m we can distinguish frozen from open
and snow-covered from bare; we **cannot** distinguish two inches from six. The claim the data supports
and the claim D3 forbids are separated by the sensor itself.

**No warning copy — the date is the caveat.** A banner would be furniture; the frame's own timestamp,
carried per frame rather than around the control, is the honest version and is already required by D84.

**Deferred to A06g on PR size, not principle.** A06e already carries the reveal on two clients, mask and
feather geometry, the NAIP tier, the granule pipeline, our first owned infrastructure, the archive, the
scrubber and the four pieces D138 moved in. Classification is a downstream consumer of that pipeline, so
deferring costs nothing structurally. **Capture the SCL and SWIR bands during A06e's granule reads
anyway** — we are already paying for the download, and re-fetching a season later is the expensive
version.

**Related:** [D3](#d3--safety-first-non-authoritative-framing-product-defining), [D140](#d140--a-forecast-and-an-observation-are-separated-by-a-type-not-a-rule-a06c-2--25b), D147, D148, [`phase-A06e`](./phases/A06e-satellite-imagery.md).

---

## D151 — A phenology date is a **bracket between two passes**, and the claim is about our observation (A06e)

**2026-08-21, founder call, scoping the nine-season archive.** *"We could say something along the lines
of 'satellite/radar observed 100% ice coverage on X date' instead of '100% ice coverage on X date' so
that it's about the **observed** date, not the actual date."*

**Two rules, and the second falls out of the first:**

- **The subject of the sentence is us, not the water body.** *"Satellite observed full ice coverage on Jan 8"*
  is a fact about a photograph. *"The water body froze on Jan 8"* is a claim about the world that a cloudy
  fortnight can make false. Same grammar D140 applies to weather, one sensor over.
- **A date is published as the two passes that bracket it**, never as a point with an error bar:
  **"open water observed Dec 29 · fully frozen observed Jan 8."** The gap *is* the uncertainty, expressed
  as the two things we actually saw. A cloudy stretch widens the bracket, which reads as precisely what
  happened — no statistics, nothing to explain, and nothing that can be quoted out of context as
  precision we don't have.

**Because cloud cover in a Northeast winter is the dominant error term and it is not random.** Sentinel-2
yields ~2–4 usable optical frames a month here. Any single season's ice-in date is soft by 5–10 days, and
an error bar invites the reader to treat the midpoint as the answer. A bracket has no midpoint to
mistake.

**Aggregation is where this pays off.** Nine seasons of brackets converge on the sentence actually
wanted — *"usually freezes in early January"* — and **climatology gets more reliable as individual dates
get fuzzier**, which is the opposite of how the uncertainty feels.

⚠ **Central tendency yes; trend claims no.** Sentinel-1's revisit is **not uniform across the archive** —
S1B failed December 2021 and S1C only reached orbit at the end of 2024, so 2017-22 and 2024-26 have
~6-day radar coverage while 2022-23 and 2023-24 have ~12-day. Brackets absorb that honestly, but *"freeze-
up is getting later"* computed across these seasons would be measuring **observation frequency**, not
climate. The archive supports averages, not trends.

**Scope:** derived **dark** in A06e's PR 2 (operator-visible, no skater surface); the charts that read it
ship in PR 3. Nine complete seasons, 2017-18 through 2025-26 — the window where Sentinel-2 has two
satellites, which makes the number an event rather than a preference.

**Prior art, checked 2026-08-21:** nobody has done this for ~25,000 bodies, but
[NSIDC G01377](https://nsidc.org/data/g01377/versions/1) supplies the standard variable definitions and a
[published algorithm for small water bodies validated on 296 Maine water bodies](https://doi.org/10.3390/rs11141718)
is the closest thing to a reference implementation. Maine's **human ice-out records** give us ground
truth inside our own region — worth more than any dataset we could have borrowed.

**Related:** [D3](#d3--safety-first-non-authoritative-framing-product-defining), [D140](#d140--a-forecast-and-an-observation-are-separated-by-a-type-not-a-rule-a06c-2--25b), D149, D150, [`phase-A06e`](./phases/A06e-satellite-imagery.md).

## D152 — The weather cache key is a two-tier grid, not a coordinate (A06h)

**2026-09-02, from a costing question.** `samplePointKeyFor` rounds to `toFixed(3)` — ~110 m
(`packages/convex/convex/weather.ts:68`). Measured against the merged corpus that produces **24,832
distinct keys for 24,948 bodies**: the cache shares nothing, one fetch per water body. It is invisible today
only because both weather actions are drawer-open-only, so the hour bucket collapses concurrent
viewers of the *same* water body and nothing ever asks for two.

It is also buying nothing. Open-Meteo's US best-match resolves at ~3 km (HRRR) to ~13 km (GFS) — a
110 m key asks a model with roughly three thousand distinct answers for twenty-five thousand of them.

**Two keys, for two different questions:**

- **Tier A — browse: `0.05° + 100 m elevation band`.** ~5.6 × 4.0 km, on demand, full detail.
- **Tier B — filter: `0.1°`, no elevation.** ~11 × 8 km, corpus-wide, cron-populated, powers D159 only.

| rounding | distinct keys | bodies/cell |
|---|---|---|
| `toFixed(3)` (before) | 24,832 | 1.0 |
| 0.05° | 8,221 | 3.0 |
| 0.1° | 3,043 | 8.2 |

**The elevation band is not optional.** Open-Meteo lapse-rate-downscales temperature to whatever
`elevation` you pass, and the corpus is at ~99.5% coverage after A07a-3. In the Greens, the Adirondacks
and the Whites a valley water body can sit 400 m below its grid cell's mean elevation, and the default
answer is then wrong by several degrees — *across freezing*, the only threshold that matters here.
Including a coarse band in the key is what keeps the fix from fragmenting the cache back to
one-key-per-body.

**Measured 2026-09-02** (three 3,000-body samples off dev, 100% elevation coverage): banding costs
**~1.16× at 100 m, ~1.08× at 200 m**. Tier A lands at ~9,500–10,500 keys, sharing ~2.6 bodies/cell.
200 m bands came within ~1% of 300 m bands, so the elevation axis is coarse-grained by nature in this
terrain and 100 m buys real fidelity for almost nothing. ⚠ Per-page distinct counts, not an exact
union — the true ratio is slightly higher.

**Why two tiers rather than one compromise.** A key fine enough for the detail panel cannot be
afforded corpus-wide; a key cheap enough corpus-wide is too coarse for the panel. The cheap one is
allowed to be wrong in ways that only change *which water bodies you look at*, never what the panel then says
about them. Paying Open-Meteo (D158) collapses the two into one.

**Related:** D153, D154, D158, D159, [`phase-A06h`](./phases/A06h-weather-detail.md).

## D153 — Past weather is a durable archive, not a cache; 92 days is the lazy-backfill horizon (A06h)

**2026-09-02.** `weatherCache` prunes at 24 hours (`storageHygiene.ts:47`) because its rows are
*window summaries* reachable only during their own hour bucket. Right for the strip; wrong for a
season archive, for the same reason `weatherForecastCache` was split out of `weatherCache`
(`schema.ts:1239-1252`): **a row describing what happened between two past instants is true for ever.**

New table `weatherDays`, keyed `(cellKey, tier, dayMs)`, never pruned on the hygiene schedule.

**Open-Meteo's `past_days` reaches 92 days on the forecast endpoint we already use**, so the first
person to open a water body in February backfills the whole season to date in one ~9-call request. **Lazy
backfill is not lossy.** The rule: 92-day backfill on first touch of a cell in a season, then one
appended day per day.

**⚠ This supersedes the Phase 10 rule "never the archive API."** That ban was correct — ERA5's ~5-day
lag made it wrong for recent windows — and it does not extend past 92 days, where the forecast
endpoint has no data at all and a five-day lag is meaningless for a question about last February.
**The boundary is 92 days: forecast+`past_days` inside it, archive outside it.** This is also the
deep-gap repair path (D161's ladder, step 3), and it unlocks multi-season climatology, deferred.

**Shape.** One document per cell-day is cheap to append and dearer to store and read; one columnar
document per cell-season is ~5× smaller and reads a full-season chart in one shot but rewrites ~36 KB
on every daily patch. **Append daily rows through the live season, roll up to a columnar season
document when A05a closes the season.**

**Storage is not the constraint and is not close.** A Tier-B season is ~548 MB (≈110 MB rolled up)
against Convex Pro's included 50 GB; ten seasons of both tiers still fit. **Acquisition** was always
the cost, and even that is ~30k calls once per season at Tier B — three days of free budget.

**Off-season the cron idles.** 97% of the Google Group corpus's season falls in November–March
(`training_data/google_group`, 1,197 messages), so suspending Tier B between A05a's close and open
gives up nothing.

**Related:** D152, D154, D161, [`phase-10-weather`](./phases/10-weather.md), [`phase-A06h`](./phases/A06h-weather-detail.md).

## D154 — Precompute follows evidence of use, never the whole corpus (A06h)

**2026-09-02, founder call.** *"Maybe we should consider pre-computing for any body that has been
favorited by at least one user, and maybe even every body that has been skated on by any user in the
past year… most of the 25,000 bodies probably do not get skated on, and we'll learn that with time."*

The precompute set is **the union of: favorited by ≥1 user · has ≥1 report · has ≥1 hazard · has ≥1
bounty · appears in a recorded track**, over a rolling window. Everything else is Tier A on demand and
costs nothing until someone cares.

Same instinct as the imagery archive being built by *listing R2* rather than remembering what was
launched — **let the artifact tell you what exists.** Here the artifact is user behavior.

**⚠ Size the job off the query, never off an estimate.** Dev holds 14 favorites, 2 reports, 3 hazards,
1 bounty across 16 bodies, all of it the founder's own; year one has no history to look back on.

**But the steady state is knowable and it is small.** `training_data/google_group` — one complete
season of an established community — discusses **116 distinct bodies**, 75 with ≥3 mentions, 49 with
≥5, with the top 25 carrying 61% of all traffic. Favorites will be longer-tailed (a favorite is
personal and aspirational; that corpus is one state's community), so treat 116 as a floor. **Even at
1,000 unique favorited bodies the tier costs ~1,200 calls/day** against a 10,000/day ceiling. This tier
will not break the budget at any plausible adoption level, which is worth knowing up front so it gets
built for correctness rather than for thrift.

**Related:** D152, D153, D158, [`phase-A06h`](./phases/A06h-weather-detail.md).

## D155 — The forecast is a planning window, not a moment (A06h)

**2026-09-02, founder correction.** The first draft proposed *"show the forecast at now + drive time."*
The correction became the feature: *"If I'm checking before bedtime for a water body I plan to wake up early
and skate, or midday at work thinking about where I'll go at 5pm, the start time I care about isn't
just now + drive. But also, the weather leading up to when I'd get there still matters! If it's going
to snow for hours overnight, I want to see that instead of skipping it."*

- **The 7-day grid and the 12-hour hourly detail are one interaction, not two panels.** The grid is the
  *selector*; picking a cell scrolls the hourly detail to that window.
- **The run-up is drawn, not hidden.** "Six hours of snow ending at 4 AM before a calm clear morning"
  is a *reason to go*, and a panel showing only the target hour would have concealed it.
- **Drive time shifts the default selection and nothing more** — a hint about which window opens
  first, not a constraint on which windows exist.
- **Future snow matters for the same reasons past snow does.** Phase 10's since-freeze framing was
  right about the past and incomplete about the future.

**⚠ The authority ordering survives.** `apps/web/src/components/WaterBodyDetail.tsx:215-216` encodes
**NWS alert > observation > prediction**. These panels are large and they are predictions; the
temptation is one fused "Weather" card. Do not — the D74 wall (`weather.ts:380-386`) is a type in the
code and should be a boundary on the screen.

**Related:** [D140](#d140--a-forecast-and-an-observation-are-separated-by-a-type-not-a-rule-a06c-2--25b), D152, [`phase-A06h`](./phases/A06h-weather-detail.md).

## D156 — Radar publishes its own blindness; resolution is not the fix (A06h)

**2026-09-02, answering *"do we fix that by going with the higher resolution options, or by using
RainViewer or LibreWXR?"*** **Neither, and the premise needs dismantling.** NEXRAD's failure in the
Adirondacks and the Greens is beam geometry, not resolution: the beam rises with distance and ridges
block it, so the lowest usable scan passes *above* shallow winter precipitation. No product tier
changes that, and RainViewer and LibreWXR both derive from the same national feed.

**What helps is fusion plus an honest quality field, and NOAA's MRMS has both.** It merges every radar
with surface gauges, satellite and model fields, and publishes a **Radar Quality Index that explicitly
encodes terrain blockage and beam height**. The fix is **not making the radar see better but drawing
where it cannot see** — a low-RQI region renders as a hatched "radar can't see here" mask rather than
as clear sky, and the layer stops lying by omission. This is D150's rule applied to a sensor: the
honest statement is about the instrument, not the sky. MRMS is on the AWS Registry of Open Data
(`s3://noaa-mrms-pds`), GRIB2, ~2-minute cadence, free egress.

**⚠ On RainViewer, an earlier reading was wrong.** Their terms cover *"personal, educational, and
small-scale community use,"* which an open-source project with no paid product and ~1,000 projected
users plainly is. The real constraint is the posted 1,000 requests/day and their guidance to *"cache
aggressively."* Server-side proxying with a shared cache — one fetch per frame for all clients — puts a
whole day near 150–300 requests. **RainViewer is a legitimate v1**; it just does not solve the mountain
problem, because nothing at that layer does.

**Related:** [D3](#d3--safety-first-non-authoritative-framing-product-defining), D150, D157, [`phase-A06h`](./phases/A06h-weather-detail.md).

## D157 — Radar is cut, not served (A06h)

**2026-09-02.** LibreWXR ([librewxr.net](https://librewxr.net/), AGPL-3.0) validates the approach —
it ingests NCEP MRMS quality-controlled mosaics with IEM fallback, renders XYZ PNG/WebP at 256/512 px,
and adds a 60-minute optical-flow nowcast blended with HRRR. **But it is architected as an always-on
server**, stating 3–10 GB RAM for single-container deployment; on Fly that is `performance-1x` at 8 GB,
**$63.36/mo (~$760/yr)**, for a service producing a few megabytes every ten minutes.

**The cheap shape is the one `scripts/imagery/` already established:** an ephemeral cutter on a Fly
Machine publishing `.pmtiles` to R2, with the three-part split intact (*what to cut* / *how* / *where
it runs*, so the host stays swappable).

| item | quantity | cost |
|---|---|---|
| tiles/frame, z4–10, 5-state region | 1,576 tiles ≈ 3–6 MB | — |
| live set: 12 past (10-min) + 6 nowcast | ~100 MB | $0.0015/mo (R2) |
| 30-day rolling archive at 10-min | 4,320 frames ≈ 21 GB | $0.32/mo (R2) |
| R2 egress | any | $0 |
| MRMS ingest from AWS Open Data | ~1.4 GB/day in | $0 |
| Fly cutter, ~10% duty cycle | `performance-1x` 4 GB | ~$4–5/mo |
| **total** | | **~$5/mo** |

**Radar tile storage is effectively free.** The whole cost is compute and — more honestly — the burden
of something that must run every ten minutes for ever, unlike the imagery cutter which runs per
satellite pass and can fail quietly for a day.

**So: borrow LibreWXR's approach, not its deployment.** ⚠ Deploying a *modified* LibreWXR as a network
service triggers **AGPL §13** — we would owe that modified source to its users. A real obligation even
for an open-source project; belongs in `08-legal-feasibility-checklist.md` before any such deployment.

**Client reuse, honestly assessed.** `useFreezeUpFrame.ts`'s lane pool and `sourcedata` reveal gate is
nearly generic (parameterise id prefix, URL builder, attribution, anchor); `scrubberTrack.ts` lifts
unchanged. But `FreezeUpScrubber.tsx` is 558 lines mostly *about* blocked stops, cloud fraction, SCL
bands and granule seams — none of which a regular 10-minute radar timeline has — and it is **drag-only
with no play/pause**. Two structural mismatches: the imagery control is **gated on a single water body being
selected** (D146) while radar is **viewport-scoped**, and **there is no layer registry** — a second
overlay means a real refactor this phase should pay for rather than discover. Good news: radar is plain
raster XYZ, so **mobile gets it for free** (MapLibre Native reads raster and `pmtiles://` natively).

**Related:** D146, D156, [`phase-A06e`](./phases/A06e-satellite-imagery.md), [`phase-A06h`](./phases/A06h-weather-detail.md).

## D158 — Paying Open-Meteo is a season-two decision with a written trigger (A06h)

**2026-09-02, founder call.** **API Standard: $29/month or $319/year — 1,000,000 calls/month**, with a
commercial-use license, API key, dedicated endpoint, no daily rate limit, 99.9% uptime target. **Not
this season:** *"It's not out of the question, but it's probably not going to happen for this first
season until we see what community adoption looks like."*

Recorded so the trigger is written down rather than rediscovered. **1M/month is ~33k/day — 7.7× the
free daily budget**, which is exactly what corpus-wide Tier A needs (~11,500/day) with room underneath.
**Paying collapses D152's two tiers into one:** the feed filter stops being a coarser approximation and
runs at the same resolution as the panel.

**Buy when any of these is true:** (1) sustained free-tier use exceeds ~7,000 calls/day; (2) the
filter's 11 km coarseness becomes a felt limitation rather than a theoretical one; (3) the project
stops being plainly non-commercial, at which point the free license no longer covers us at any volume.

**⚠ There is no request counter anywhere in the weather path today** — no token bucket, no rate
limiter, no metric. Trigger (1) cannot fire until one exists, so the counter is **in scope for A06h**,
not deferred. *(Shipped in A06h PR 1: `lib/apiMeter.ts` → `externalApiCalls`, read by
`iceCalibration.apiCallBudget` on `/admin/ice-calibration`; the 25-site season checker's fetch is the
one call site it does not meter.)*

**Amended 2026-11-29 (B01-8f, D362).** The free daily budget this trigger is measured against is a
limit row the founder types in the Cost Ledger (Open-Meteo, weighted calls, per day), with history —
not a constant in code; until he types it, no page draws a limit. The ~7,000 a day above stays the
trigger's written threshold.

**Related:** D152, D154, D362, [`00-vision`](./00-vision.md), [`phase-A06h`](./phases/A06h-weather-detail.md).

## D159 — Weather-first discovery filters **cells**, then bodies — and never the report table (A06h)

**2026-09-02, founder call.** *"You should be able to search for bodies that meet some criteria, even
if reports haven't been written about them in the specified window… I don't want to limit
discoverability to only filtering on reports that exist."*

This inverts what the corpus is *for*. Today discovery is report-shaped: you find water bodies because
somebody wrote about them, so 25,000 bodies are functionally invisible and the few with reports take
all the attention — a rich-get-richer loop a new water body can never break into. **Weather is the first
signal we have about a water body that requires no human to have visited it.**

**⚠ The read-path danger is one this repo has been burned by twice.** *"Three nights below 20°F and no
snow since"* over 25,000 bodies is a full-corpus scan per query — the shape that made `listInViewport`
read-cap-fragile at A01 and cost the A06d access load 105 GB of I/O.

**So the filter evaluates over Tier B cells, not bodies.** There are 3,043 and they are small
documents. (1) Evaluate the predicate over Tier-B cell-days → a matching cell set. (2) Resolve cells →
bodies through a **denormalized, indexed `weatherCellKeyB` on `waterBodies`**, stamped at import; only
matched cells are ever read as bodies. (3) Intersect with the user's Phase 04 drive-time band **last**,
because it is per-user and uncacheable while everything above it is shared across the region. Cost
becomes proportional to the answer, not the corpus — A01's two-tier lesson, one dataset over.

**⚠ "No snow *since*" has no anchor without a report.** Every since-predicate today derives its start
from a user-visible entity (`resolveStripAnchor`, `weather.ts:297-336`). Weather-only predicates need
weather-only anchors — *"no snow in the last N days"*, or *"since the last detected freeze-up
transition"* — and the copy must say which, because an invisible anchor reads as more specific than it
is.

**One shared filter state across map and feed**, carried across navigation until cleared — you narrow
on the feed, switch to the map, and the same dozen water bodies are drawn.

**The feed becomes heterogeneous and is renamed "Newsfeed" → "Latest"** (founder call, 2026-09-03).
The rename does real work: *Newsfeed* names a source, *Latest* names an ordering, and an ordering can
admit new card types — a body that just froze, a hazard that just cleared — without the name becoming
a lie each time. **The escape hatch is a user-set "only show reports" boolean** in the filter row, so
anyone who wants the old feed keeps it in one tap.

**Related:** [D50](#d50--trust-score-reputation-signal-the-asymmetric-stand-in-for-the-removed-social-graph), D152, D154, D161, [`phase-A01`](./phases/A01-read-path-durability.md), [`phase-A06h`](./phases/A06h-weather-detail.md).

## D160 — The ice-thickness estimate is an admin calibration instrument, and it ships dark (A06h)

**2026-09-02, founder call.** *"Can we calculate this number and show it to admins-only just as a
curiosity? I'm very interested to see how it performs compared to reality through this season."*

**Yes, and the shape has precedent:** A05c's hazard-identity advisory ships dark on purpose; A06e's
phenology dates are derived dark, operator-visible, no skater surface (D151); Phase 07 provides the
role-gated `/admin` tree to hold it.

**It is more than a curiosity, which is the argument for building it early.**
`reports.iceThickness` (`schema.ts:1351-1358`) carries a `method` discriminator where `estimated` is
explicitly lower-trust than a measurement, so a season of *computed-vs-measured* pairs is a genuine
calibration dataset — and it can only be collected by a season passing. The classic Stefan form
`h = α√(FDD)` gives a one-parameter model, and α is exactly what those pairs would fit. **Calibrate
against `measured` entries only**; fitting to `estimated` ones is fitting to somebody else's guess.

**Three guardrails, none optional:**

- **Structurally admin-only, not visually admin-only.** The number never enters a payload a skater
  client receives — role-gated at the query, not rendered-and-hidden or fetched-and-filtered.
- **It never feeds anything.** Not hazard decay, not bounty freshness, not trust, not reports. It is
  measured *against* the world and nothing reads it back; the moment a derived thickness becomes an
  input it acquires authority it has not earned.
- **Graduating it to a skater surface requires its own decision.** This authorizes a dark instrument
  and nothing more. [D3](#d3--safety-first-non-authoritative-framing-product-defining) and D150 both still bind, and a thickness in
  inches is the most counsel-shaped number this app could ever publish.

**The honest expectation:** it will probably perform poorly, because air-temperature FDD ignores snow
insulation, wind, depth, current and springs — the same variables that make the never-hide invariant
necessary. Learning *how* poorly, with numbers, is worth a season; learning it privately is what makes
it safe to learn at all.

**Amended 2026-11-20 (D288).** One staff screen may now show the estimate: beside a flagged claim in
the console's Inbox, labeled as the Stefan thickness estimate, for a moderator's context. It still
never reaches a skater, never feeds anything automatically, and is never worded as a verdict; D288
says exactly what it permits.

**Related:** [D3](#d3--safety-first-non-authoritative-framing-product-defining), D56, D150, D151, D288, [`phase-A05c`](./phases/A05c-hazard-memory.md), [`phase-A06h`](./phases/A06h-weather-detail.md).

## D161 — The season checker stays the trigger; the cell scanner is what it starts (A06h)

**2026-09-03, founder question.** *"Does the weather-first discovery over cells replace/play along with
our season-start checker? … Or is that too costly compared to our current season starter, and we
should only start this ~3,000-cell scanner once we know the season has begun?"*

**Play along — and the dependency runs the opposite way from how it looks.** The cheap checker is not
made redundant by the scanner; it becomes **the thing that starts it.**

**The cost case is decisive.** `maybeCheckSeasonOpen` (`imageryIngest.ts:179-214`, daily cron) asks for
`temperature_2m_min` at 25 sites **in a single multi-coordinate call** — ~365 calls a year. Tier B is
~4,300/day, so running the scanner year-round is **~1.57M calls/year against a free ceiling of ~3.65M**
— ~43% of the annual budget, most of it spent in July asking frozen-lake questions about warm water.
97% of the Google Group corpus's season falls November–March, so gating costs nothing real.

**They are also different questions.** *"Has winter started anywhere in the region?"* is coarse and
region-wide — 25 sites is plenty, and more resolution would not improve the answer. *"Which specific
water bodies look frozen?"* needs per-cell fidelity, because distinguishing a water body from its neighbor is the
entire point.

**Their failure modes differ, which is the stronger argument.** A season gate firing two days late
costs a couple of satellite passes. A discovery scanner that is wrong sends somebody driving two hours
in the dark. These should not share a code path, a threshold, or a bug.

**The arrangement:** (1) the 25-site checker runs year-round, unchanged, as the season trigger;
(2) it **starts and stops the Tier B cron** at the A05a season boundary, which is what buys back the
43%; (3) **during the season the checker reads `weatherDays` instead of fetching**, so the duplicate
fetch disappears and the checker gets *cheaper*; (4) Tier B then supplies a better season-*close*
signal than the checker ever had, and its first run of a season hands D159 a region-wide freeze map on
day one.

**⚠ Do not conflate "several nights below 20°F in some cell" with "the season has begun."** A single
cold cell in an Adirondack hollow in early November is not a season, it is weather. The gate wants the
coarse, boring, region-wide signal precisely because it is hard to fool.

**Related:** D152, D153, D159, [`phase-A05a`](./phases/A05a-seasons.md), [`phase-A06e`](./phases/A06e-satellite-imagery.md), [`phase-A06h`](./phases/A06h-weather-detail.md).

## D162 — The sun is weighted by energy and albedo, never by hours (A06h)

**2026-09-03, founder question.** *"An hour of sun at solar noon vs at sunset are going to have very
different effects on the ice, right?"*

**Right, and `hoursOfSun` could not see the difference.** Irradiance on a horizontal surface scales with
the sine of the solar elevation angle; at 44°N in January the sun peaks near 25° (sin ≈ 0.42) and reaches
zero at both ends of the day. A duration counts a noon hour and a dusk hour the same, and calls a 6-hour
December day and a 6-hour March day equal.

**The fix is not to reweight the hours — it is to stop using hours.** `shortwave_radiation` was already
in `HOURLY_VARS` and already summed into `insolationWhM2`; irradiance has the solar geometry inside it by
construction, so the correct measure was one field away and unused.

**⚠ The larger term was missing entirely: albedo.** Fresh snow reflects 0.8–0.9 of incoming shortwave;
bare clear ice ~0.1. The same 3 kWh/m² day deposits roughly **9× more energy into black ice than into
the same water body under 5 cm of snow.** Three fields land in `weatherDay.ts`:

- **`absorbedInsolationWhM2`** — Σ shortwave × (1 − albedo), albedo estimated per *hour* from that
  hour's snow depth (a cover that melts out by noon leaves the afternoon absorbing like bare ice).
- **`sunlitThawHours`** — hours both above freezing and genuinely sunlit (≥ 120 W/m²). Shortwave
  penetrates clear ice and melts it internally at the grain boundaries — candled ice — while the air
  is still below freezing, which is why air temperature alone under-describes a spring thaw.
- **`meltIndexMm`** — the enhanced temperature-index form from glaciology, `M = TF·T + SRF·(1−α)·SW`.
  SRF is the latent heat of fusion (92.8 Wh/m² per mm), not a tuned parameter; only TF is empirical,
  and it is the obvious thing for D160's instrument to fit.

**Three guardrails, matching D160's.** `meltIndexMm` **never reaches a skater surface in any unit under
any label** — it is a number about a model, and an implied millimetre of melt is one step from a
load-bearing claim; its only readers compare it against reality (D160) or spend money on it (D163).
The panel line stays an observation (*"7 sunny hours above freezing, over 2 days"*) and names weather,
not ice. `hoursOfSun` survives with a warning in its docblock: right for *"was it sunny?"*, wrong for
*"how much did the sun do?"*.

**⚠ Not modeled, and not to be read as modeled:** snow insulation of the ice below, water depth,
current, springs, wind-driven exchange, or thickness. Albedo here is a property of the *snow*, inferred
from depth alone.

**Related:** D3, D150, D160, D163, [`phase-A06h`](./phases/A06h-weather-detail.md).

## D163 — The season closes on the signal we already had, and nothing was reading it (A06h)

**2026-09-03, founder question.** *"Wait — the season gate never closes? How do we know when a season
is over? Does that affect our ability to notice when a new season begins?"*

**The close did not need designing.** `ingestWindow` has computed `closesOn` since A06e — ten
consecutive days on which every ordinary site went without an overnight freeze, measured from
`winterFrom`, calibrated against real 2025-26 weather to land on 5 May 2026. What was missing was
wiring: `imageryIngestSeasons` had no column for it; `maybeCheckSeasonOpen` returned
`skipped: 'already recorded'` on *any* row, so once a season opened the checker never looked again; and
the Tier-B weather sweep's gate therefore had one edge — `opensOn` present — and would have run
**~228 days against the ~151 D161 was costed on.**

**No, it does not affect noticing a new season.** The checker keys on the season *label* (D63's July
boundary), so a new season is a new row and the gate re-arms on its own.

**⚠ The one thing that could not be reused, and would have failed silently.** A live checker cannot
re-derive `winterFrom`: `past_days` is 92, so by the April tick that closes a season the December date
the region froze is months outside the fetch window — `ingestWindow` would return `closesOn: null` and
the season would never close, with tidy logs. So the closing half is `thawClose(sites, winterFrom)`, fed
the **recorded** date.

**Three consumers, one signal.** Imagery stops cutting granules, the Tier-B sweep stands down, the
archive stops growing. All three would rather be two weeks late than one week early — closing early
truncates the melt-out record *and* blinds discovery during the last, most marginal skateable weeks.

**⚠ What the close is NOT.** A coarse region-wide *ice-out* signal for gating spend. Never a per-body
claim that skating is over, and D162's melt fields must not be promoted into one. *"Several days like
that ruins it"* is a real signal whose home is the **panel**, as an observation, not a switch.

**⚠ Follow-up found in review (PR #48):** a season the sentinel pond opened on its own wrote
`winterFrom: null`, and `recordSeasonOpen` was insert-only — so that season could never close. Fixed with
a set-once `recordSeasonWinterFrom`; the failure would have been ~4,300 weighted calls a day all summer.

**Related:** D63, D151, D161, D162, [`phase-A05a`](./phases/A05a-seasons.md), [`phase-A06e`](./phases/A06e-satellite-imagery.md), [`phase-A06h`](./phases/A06h-weather-detail.md).

## D164 — The cold chain is the predicate, and it is its own anchor (A06h)

**2026-09-11, founder definition (call 16) and the six calls that pinned it (calls 17–19).** *"'No
snow since' is since the last <20°F; the nights-below are intended to be a chain of nights in a row
(seeing temps below 20°F within 48 h of each other counts as consecutive). This stat is relevant when
ice is first freezing for the season (when the ice is best), because nights-below-20 is predictive of
ice formation, and no-snow-since is indicative of that fresh ice being uncovered."*

**What a chain is.** A run of nights whose `nightMinTempC` is below a threshold, where **one** milder
night between two cold ones does not break the run — that is the 48-hour rule, and it is a founder
rule rather than a physics constant, so it is one named number in core (`COLD_CHAIN_BRIDGE_NIGHTS = 1`).
A **missing** night (`nightMinTempC` unobserved) neither counts nor breaks: it consumes the same
single tolerance. Two consecutive non-cold nights of either kind end the chain.

**Why this closes D159's anchor gap without a report.** Every since-style predicate before this
borrowed its start from a user-visible entity (`resolveStripAnchor`: a report's `skateEndTime`, a
hazard's `lastConfirmedAt`). A water body nobody has written about had no anchor, so *"no snow since"* was a
claim with an invisible start date. The chain supplies one: **the first night of the current cold
chain.** The copy names it — *"4 nights below 20°F, no snow since the first"* — so the sentence
carries its own anchor.

**One definition, both surfaces.** `nightsBelowThresholdC` counted cold nights in a window;
PR 1's drawer headline printed that count. Under this decision the drawer prints the chain — same
`coldChain()` — because *"4 nights below 20°F"* meaning "four in the last seven" on the panel and
"four in a row" on the card is exactly the two-definitions bug hole 3 was written to prevent, arrived
at from the other side.

**Thresholds are pinned, not sliding: 32 / 20 / 10 / 0 °F.** The digest carries one chain per
threshold and the filter's knob is *"at least N nights below T"*. A slider would mean a digest per
degree.

**"No snow since" is a floor, not a zero.** Under 0.5 cm total since the chain's first night
(`PANEL_SNOW_THRESHOLD_CM`, the dusting the wind removes — the panel's own number); when the total is
not zero the card prints it rather than rounding it away.

**⚠ What it is not.** Not an ice claim. *"4 nights below 20°F, no snow since the first"* is two
weather facts and a date; D3 and D150 bind exactly as they did on the panel, and the *predictive of
ice formation* clause in the founder's definition is the reason the filter exists, not a sentence the
app prints.

**Related:** D3, D150, D159, D165, [`phase-A06h`](./phases/A06h-weather-detail.md) (founder calls 16–19).

## D165 — Discovery reads an indexed digest, resolves bodies newest-event-first, and "Latest" interleaves them (A06h)

**2026-09-11, founder calls 20, 23, 24.** The build half of D159, decided once its arithmetic was
done against a real January.

**⚠ "Cost proportional to the answer" was false in the season it matters.** D159 argued that
filtering cells then bodies keeps the read proportional to the match set. In a real cold snap the
match set is *most of the corpus*: every Vermont cell clears *"3 nights below 20°F"*, ~1,500 cells ×
~8 bodies per cell is ~12,000 bodies, and that is the read-cap shape this repo has drawn three times.
So:

1. **The digest carries the chain length per threshold as four indexed scalars**
   (`nightsBelow32F` … `nightsBelow0F`). The query walks *one* index from the asked-for length
   upward and never reads a digest that cannot match.
2. **The drive-time band and the viewport are applied to cell centers before any body is read.**
   The digest stores the cell's snapped center; a cell is kept if its center falls inside the band's
   bounding box widened by a cell half-diagonal, and then bodies are tested exactly. Per-user, but
   over ≤ 3,043 small documents rather than the corpus.
3. **Bodies resolve newest-event-first, to a cap.** Cells are sorted by their event day and the
   `bodyWeatherCells` join is walked in that order until the result limit is met. The read is then
   proportional to the *page*, which is the only honest form of "proportional to the answer".

**The event time is the day the chain reached the requested length.** Stored per threshold as a bit
mask of cold nights relative to the chain's start (one number, ≤ 30 bits), so the Nth cold night is a
lookup for any N. That is what lets *"Latest"* be an ordering rather than a section: a body that
crossed three nights this morning sits above a report from yesterday, and a body that crossed it a
fortnight ago sits under both. The feed's recency headers (*Today / Yesterday / Earlier this week*)
apply to body events unchanged.

**Body cards appear only while a weather filter is active.** With no weather filter the feed is
today's, renamed *Latest*. *"Only show reports"* under a weather filter narrows reports to matching
bodies rather than emptying the feed. The interleave runs on the client over the paginated report
list and a bounded body list, so a body event older than the oldest loaded report waits for the next
page — never sorting above reports it is older than.

**One card per body, bays named.** A giant matched through three bays gets one card that names them;
tapping it focuses the first (`focusSubAreaId`, the route-level concept H built). A giant with no bays
was checked at one point and the card says so.

**Complete days only, dated.** A digest is computed over finished days in the cell's own zone, and
every card prints *"as of <date>"*. Out of season the knobs render disabled with *"no weather data
yet this season"* — Tier B is empty until D163's gate opens, and a filter that cannot match must say
why rather than return nothing.

**Related:** D159, D161, D163, D164, D166, A01's two-tier read path, [`phase-A06h`](./phases/A06h-weather-detail.md).

## D166 — One filter store for map and feed; the map dims non-matches and highlights nothing (A06h)

**2026-09-11, founder calls 21 and 26.** D159 said *"both surfaces, one filter state"*; this is what
that means on screen.

**The store is the existing one, widened.** `FeedFilters` gains `weather` and `onlyReports`, persisted
exactly as the Phase 04 row is — local working copy plus `profiles.feedFilterPrefs` — and the map reads
the same store. The Phase 04 hook that lived inside each feed page moves to a shared store per client
so the map is not a second subscriber to a second copy.

**The map adopts weather + drive-time radius only.** Quality floors, thickness, ice types and recency
are attributes of a *report*; applied to a body they would mean nothing, and the include-unknown rule
would pass every body anyway. So the map's narrow is the two gates that describe a place.

**Non-matches dim; matches are not painted.** Founder: *"I don't think we should confuse things by
using the favorites colors just for match results. Dimming the non-matches should hopefully be good
enough."* The dim rides the feature properties bag through the same `withAccessDim` expression A06f
built — one mechanism for one visual effect on both platforms, where feature-state would have forced
mobile into a parallel layer. A visible chip on the map names the active filter and clears it, so a
dimmed map can never be mistaken for a broken one.

**⚠ Re-assess after a season.** Whether dim-only is enough contrast on a busy regional view is a
question for real use; the founder said so. If it is not, the answer is a *distinct* match treatment,
not the favorites gold.

**Related:** D159, D165, A06f (the properties-bag dim), Phase 04 decision #6 (the filter store), [`phase-A06h`](./phases/A06h-weather-detail.md).
## D167 — A notification nobody can read is not deferred delivery, it's a dropped feature (A08)

**2026-07-30, scoped; built 2026-09-11.** Every phase since Phase 03 said some version of *"push
delivery is deferred; this lands an in-app `notifications` row."* Phases 03, 04 and 06 all said it, and it
was the sentence that made deferring push acceptable — the value was supposed to survive the deferral,
just quieter. It didn't: **nothing in the app could read a notification.** `notifications.ts` exported
two `internalMutation`s and no query; six types were being written and had never been seen.

**Push is a transport.** The in-app row was always meant to be the product, so the inbox ships first —
`notifications.list` / `unreadCount` / `markRead`, a resolver that turns ids into sentences, a bell on
both shells — and push and email become **second and third transports over the same rows** (A08 PR 3),
not the moment the feature starts existing.

**Two consequences worth stating.** A notification whose target has since been hidden or removed is
**shown, degraded, and untappable** — never silently dropped, because a disappearing inbox row reads
like a bug. And the inbox is **not an archive**: it empties at the season boundary (A08 §1.5); the record
of what happened to your contributions is the data export (A03).

**Related:** D16, D167–D172, [`phase-A08`](./phases/A08-notification-pipeline.md).

## D168 — Every declared type has a producer and a place it renders, or it isn't a type (A08)

**2026-07-30, founder call.** `NOTIFICATION_TYPES` and the `notificationPrefs` keys were ten long and
kept in lockstep (D16), so the settings pages *could* render ten toggles — and four of them could never
fire: `report_commented` (deliberate, D21), `hazard_confirmation` (the string was also the mobile
offline queue's `kind` for a vote *you* cast — one name, two mechanisms, no connection),
`content_flag_resolved` and `activity_detected` (whose D24 premise, "detected on any linked provider",
Phase 08 retired). Four inert toggles are worse than four missing ones: they tell a user they've
configured something.

**Generate them rather than strike them.** `report_commented` fires from `comments.create` (report
author + a reply's parent author); `hazard_confirmation` fires on a hazard's **lifecycle phase
transition**, never per vote — per-vote would turn a confirmation loop into a scoreboard, and D65's
"never existed" verdict also files a moderation flag, so it would forward an accusation one voter at a
time; `content_flag_resolved` fires from `moderation.resolveFlag`, verdict only; `activity_detected` is
re-derived from the one source that exists (our own recorder's `pending` activities, A08 §2.4).

**The auto-flag gate needed a field.** There is no system account: `fileOrBumpAutoFlag` names a **real
person** in `flaggerId` — the rater whose thumb crossed a threshold — who filed nothing. Notifying them
would say "the report you filed was actioned" about a report they never filed, and disclose that their
thumb produced a moderation flag. `contentFlags.origin: 'user' | 'auto'` is set at both write paths;
**absent reads as `auto`** — silence is the fail-quiet direction.

**The name collision resolved by renaming the outbox:** the offline queue's kind is now
`confirmation_vote`, with a one-shot on-device SQLite migration (the plan's "no stored rows" was wrong —
`draftStore` persists the kind twice). The notification type kept its name.

**One correction to the scoping record:** both settings pages rendered **three** toggles, not ten —
each had hand-picked the Phase-04 set. They now iterate the vocabulary from `@skating/core`.

**Related:** D16, D21, D24, D65, D167, [`phase-A08`](./phases/A08-notification-pipeline.md).

## D169 — Notifications settle before they send, and the trigger is re-checked at send (A08)

**2026-07-30, founder ask.** A misclick is a normal thing to do: thumb the wrong hazard, notice, click
again to undo. Before A08 that sent its notification instantly and the undo could not recall it — the
author was told someone found their report helpful, by someone who no longer does.

**Every actor-triggered notification goes through the coalescing queue with a 60-second settle window,
and the flush re-reads the triggering state before delivering.** Delivery asks *"is this still true?"*,
not *"was this true a minute ago?"* — per type: the rating row still says `helpful`; the corroborating
report and the comment are still `visible`; the hazard's phase is still the one that triggered it; the
flag's status is still that verdict; the bounty is still open. A dropped row is deleted, not retried.

**Re-check at send rather than cancel at undo** is the load-bearing half. Canceling means every undo
path — retract a thumb, flip a verdict, delete a comment, hide a report — has to know the queue exists
and find the right row; miss one and a phantom notification ships. Re-check is one place, it covers
paths nobody thought of, and it covers content that vanished for reasons that were never an "undo".
The recipient's toggle and block set are re-applied at flush too.

**Coalescing keys on `(recipient, target, kind)`** and the trigger accumulates ids, each re-verified
individually — so five thumbs inside a minute become one "5 people found this helpful", a retracted one
drops out of the count rather than dropping the row, and helpful → unhelpful → helpful is exactly one
notification. Sixty seconds rather than "a few" because the flush cron ticks once a minute, so anything
shorter buys nothing measurable.

**The consequence:** the queue is the **only** path into `notifications`. That is also what a push or
email sender needs — one place to add a transport, rather than six insert sites.

**Related:** D167, Phase 04 decision #4, PR #30, [`phase-A08`](./phases/A08-notification-pipeline.md).

## D170 — `bounty_answered` replaces `bounty_fulfilled`: the requester is the one who needs telling (A08)

**2026-09-11, founder call.** The plan's register described `bounty_fulfilled` as "your bounty was
answered". The code notified the **fulfilling report's author** — "your report fulfilled a bounty" —
and nobody, anywhere, told the requester a report had landed on their bounty. Fulfillment can't happen
until the requester thumbs an attached report, so the loop only closed if they happened to have
favorited the water body.

**The type becomes `bounty_answered`, to the requester, on attach.** `attachReportToOpenBounties`
enqueues it; several reports inside the settle window coalesce into "N reports came in"; the flush
re-checks that the bounty is still open (if they've already ruled, there is nothing to ask). The
fulfiller is **not** pinged: the requester's thumb is what made the report helpful, and they already
see that thumb. The author is told on the spot instead — `bounties.answeredByMyReport` backs an "at
least N skaters were looking forward to it" line on their own report — because a stranger having asked
is a nice thing to know, not a reason for a phone to ding.

**Related:** D10, D17, D168, Phase 06 decisions 9–11.

## D171 — Hazards do not broadcast; on-ice proximity remains the hazard channel (A08)

**2026-07-30, founder call.** Hazards generate no `notifications` rows at all, and that is not an
omission. Phase 09b made the hazard channel a client-side **proximity** alert fired while you're on the
ice — deliberately local and offline-capable. A push about a hazard on a water body you are not standing on
would put safety content on the least reliable transport we have (deferred, throttled by iOS at its
discretion, D54) for a skater who by definition isn't there.

**In scope regardless:** `hazard_confirmation` to the hazard's **author** (D168). Feedback on your own
contribution is not a broadcast.

**Related:** D12, D54, D168, [`phase-09b`](./phases/09b-on-ice-alerting.md).

## D172 — The reverse reach index filters candidates, never replaces the eligibility test — and waits for ~1,000 profiles (A08)

**2026-07-30, scoped; 2026-09-11, deliberately unbuilt.** `fanOutNearbyNotifications` paginates the
entire `profiles` table per report and runs `bandForCoord` on each — cost `users × reports`, bounded,
self-continuing, off the write path (A01). It is not a crash risk; it is a bill, and with dozens of
profiles it is one page.

**When it is built:** a `profileReachCells` index (A01's ladder-grid toolkit pointed at users) returns
**candidates**, and the exact polygon test still runs per candidate — a bbox is not a band. Because a
missing cell row is a **silent** non-delivery (D5), it ships with a reconciliation path and a measured
comparison against the walk before the walk is retired. Every input to the footprint — isochrones,
home, prefs, deletion, moderation — resyncs through one writer.

**Why not now:** it changes no behavior when it works, and it adds a second writer to keep in sync
with a failure mode nobody would report. Building it before the inbox would have been optimizing a
pipeline whose output nobody could see. Trigger: ~1,000 profiles, or the first fan-out that spans more
than a handful of pages.

**Related:** D5, D80, A01, [`phase-A08`](./phases/A08-notification-pipeline.md) Workstream 4.

## D173 — The digest is 8pm local: the zone is per person, the hour is not, and sunset is not a clock (A08)

**2026-07-30, founder call; built 2026-09-11.** The roadmap named "per-user local-time / true-sunset
digest timing." Scoped down: **the hour stays 20:00 for everybody; only the zone becomes per-user**, and
that zone is the **device's** (`Intl.DateTimeFormat().resolvedOptions().timeZone`, refreshed on app
open, written only when it differs), not one derived from `homeCoord`.

**Why the device.** The digest is a *"when will this person look at their phone"* question, and
traveling to a different zone is exactly the case where the device answer is right. `homeCoord` is
optional and private (D11) and a tz-boundary lookup is a ~1 MB dependency for a worse answer. A coarse
zone next to a home coordinate we already hold carries no new exposure; it never goes on a public
profile.

**Why not sunset.** Sunset in Vermont is ~16:20 in early January and ~20:30 in late June. A digest whose
job is *"here's where to go tomorrow"* would arrive mid-workday at exactly the point in the season
when skating is happening, and late in the evening when it isn't — the signal it tracks runs opposite to
the one we want. A fixed 20:00 needs no astronomical calculation, no per-body sunrise fetch, and no
explanation to a user about why their digest moved.

**Why no hour setting.** 8pm local is the whole feature; a setting for it would be a preference nobody
asked for on a settings page that already has ten toggles.

**The edge, stated rather than mechanized:** `flushAfter` is stamped at enqueue, so a person who changes
zone between a report and 8pm gets that one digest at the old target. Coalescing keeps the earliest
`flushAfter`, so the failure direction is "slightly early", never "never".

**Related:** D11, D167, Phase 04 decision #4, [`phase-A08`](./phases/A08-notification-pipeline.md) Workstream 3.

## D174 — Push and email are two switches over the inbox, not a matrix; mail is for the digest-class types; the address is mirrored from Clerk (A08)

**2026-09-11, founder calls at kickoff; built 2026-09-12 (A08 PR 3).** The plan had excluded push and
email; the founder brought both in, with three shaping calls.

**Two channel switches, not ten × three.** The per-type toggles (D16) decide *what* reaches you; two
account-level switches — `channelPrefs.push`, `channelPrefs.email` — decide *how far*: the inbox
always (D167), a push to every registered phone if `push`, an email if `email` **and** the type is
email-eligible. A full matrix would be thirty controls on a page that already had ten, for a
distinction ("thumbs by push but not by mail") nobody had asked to draw.

**Which types email is fixed in code** (`NOTIFICATION_EMAIL_ELIGIBLE`): the daily digest, an
unreported skate, a bounty asked or answered, a moderator's ruling. Never a thumb, a comment, a
favorited water body's new report or a "great ice" alert — frequent, hours-old by the time mail is read, and
an email about each would be spam the user configured. Every mail carries a one-click unsubscribe
(`/unsubscribe?u=&t=` on the Convex `.site` host + `List-Unsubscribe` headers) authorized by a
per-user secret that can do exactly one thing: turn the email channel off.

**The address is mirrored from Clerk onto `profiles.email`.** `lib/clerkEmail` had said it plainly: a
user-scale digest that pays one Clerk API call per recipient "wants a different design, not this
function in a loop." The mirror is the same posture as `profileImageUrl` — Clerk owns it, we hold a
private copy written at `upsertFromClerk` and refreshed by `profiles.syncFromClerk` on every app open,
scrubbed at the deletion request and the tombstone. When the JWT template carries no email, the sender
falls back to one Clerk lookup and caches it. The sender identity stays `RESEND_FROM_EMAIL` with a
per-send `from` override available, so splitting types across addresses later is a parameter, not a
redesign.

*Corrected 2026-09-14 (A08 coverage audit):* as built, PR 3 said the mirror was "refreshed at
`upsertFromClerk` (every cold start)". It wasn't — both clients call `upsertFromClerk` from the
**onboarding screen only**, so no profile that predated the field ever got an address, and a changed
Clerk email or avatar never reached the row (the avatar mirror had the same hole since Phase 03). The
sender's fallback hid the first symptom on dev (one lookup per person, cached) but a cached address is
exactly what goes stale on a change. `syncFromClerk` — claims only, no identity args, fail-soft, the
same never-un-scrub guard — is the launch-time half, fired beside `setTimezone` in both shells.

*Amended the same day:* the launch-time half alone leaves the email channel's own user exposed — the
one who changed their address and then didn't open the app for a season. So two more pieces landed
together: a **change-email affordance** on both clients (core `changeEmail.ts` over a structural
slice of Clerk's `UserResource`; until then no client could change the address at all, which is the
only reason the gap had been theoretical) and Clerk's **`user.updated` webhook** into
`POST /clerk-webhook`, verified with `standardwebhooks` and writing through the same
`applyClerkMirrors` helper as the launch-time sync. The address is still never a string a client
claims: it arrives by signed token or signed webhook, nothing else. `CLERK_WEBHOOK_SIGNING_SECRET`
and the endpoint are per Clerk instance (credentials doc § 3c).

**Push posture keeps Phase 09b's rule.** Permission is never asked on cold launch: on app open the
device registers only if permission is *already* granted (by on-ice mode, or by the explicit "this
phone" switch on the You tab, which is the one place that asks). A device-level off is remembered on
the device; the account-level switch silences every phone. The server never holds an APNs or FCM
credential — those live in EAS, and the server posts to Expo's push service, disabling a token the
moment Expo reports it dead. **Web push is deferred**: no service worker, VAPID or second token type
yet; web = inbox + email.

**Offline is read-side only.** The mobile inbox caches its last page and a local read overlay that
replays on reconnect; nothing arrives offline, and the offline case that matters for safety — the on-ice
hazard alert — was already client-side (Phase 09b, D171).

**Related:** D16, D38, D54, D167, D169, D171, [`phase-A08`](./phases/A08-notification-pipeline.md).

## D175 — A report belongs to the finest place that contains it, and appears under every place that contains that one — once (A09)

**2026-09-16, founder calls at the A09 kickoff; built 2026-09-16 (A09 PR 1).** The rule that touches
everything a bay does, written down before the schema changed rather than discovered per consumer —
the A07a audit's recurring lesson, applied one phase early.

> **A report belongs to the finest-grained place that contains it, and appears under every place
> that contains that one — once.** Membership carries reach; the label carries specificity. Nothing
> is ever counted twice: one feed row, one notification per person per event, one corroboration, one
> prominence contribution — however many places contain the report.

**Applied.** Reports stay on the parent: `waterBodyId` never changes, so prominence, corroboration,
conditions and the body card all roll up without a line of new code. `subAreaId` is the **primary**
bay — the label, the weather strip's point, the feed card's heading. `reportSubAreas` rows are the
**membership** — one per (report, bay), because Convex cannot index an array and the bay feed and the
bay bounty gate must both find a spanning report under its *second* bay. The join mirrors
`moderationStatus` and `skateEndTime` so both reads stay in-index, and every writer of those two
fields goes through `lib/reportSubAreas.ts`. A bounty on any member bay is satisfied; a bounty on the
water body is satisfied by any report on the water body, including one in a bay — the asymmetry is correct.
Notifications de-dup on the recipient set before enqueue, so favoriting Champlain *and* Malletts Bay
yields one row, not "2 new reports" for one.

**The two-bay skate (founder, Q4): option (a), list both.** A skater who spends an hour in each of
two bays was in both. Auto-splitting into two reports manufactures two skates from one — two feed
rows, two weather strips, two corroborations, exactly the double-counting the rule forbids — and
promoting to the parent throws away the finest information we hold to dodge a hard question. So an
activity-sourced report's membership is its **track's** list, majority-of-samples first, the same
rule `resolveTrackToBodies` applies one level up; a pin-only report has one. This also fixes a bug
that predates the phase: an activity report's `point` is the GPS *start* (D44), so it was stamped
with the bay you launched from, whatever you skated. `gpsActivities.leftSubArea` — samples on the
parent outside every bay — is the mouth-line evidence, counted on the admin card and acted on by
nobody: a boundary that moves on its own is one nobody can reason about.

**What a bay stores, and why each answer differs.** Its own *geometry* is the only new information
a bay brings. What follows from geometry is derived (fetch off its own outline, the put-ins on its
shore, the tracks through it); what does not is inherited (elevation — the same water surface; the
wind rose — because our data has *no finer answer*, not because the wind is the same, and the caption
says so on every body, since the corpus median is a tenth of one WTK cell); and the one thing that is
neither, a favorite, is stored. **Depth is derived and stored but never inherited**: Malletts Bay is
not as deep as the broad water body, and a bay page reading the water body's 122 m is worse than one reading
nothing (D3). Its inputs live on disk, so a redraw *clears* it and the admin card asks for the re-run.

**Related:** D4, D9, D44, D60, D93, [`phase-A09`](./phases/A09-subareas-as-places.md).

## D176 — A body has a standing: active, dormant, removed, or unlisted — derived from four fields in one order, and only `active` is pushed (A07b)

**2026-09-16, founder calls at the A07b kickoff; built the same day (A07b PR 1).** The corpus holds
~25,000 bodies and the founder's target is *"a refined corpus of actually-accessible, actually-skated
bodies … more like 500, not 25,000"* — with the rest *"in some kind of 'disabled' state … not
discoverable unless a user specifically tries to access them, whereupon they'll learn why."*

**Standing is derived, never stored whole.** `standingOf(body)` (`@skating/core` `standing.ts`)
reads `reviewStatus`/`dedupStatus`, `removedAt`, `publicAccess.verdict` and the new `dormant` field
in one precedence order — unlisted › removed › `none` › dormant › active — so no two fields can
disagree about what a body is. That is the A06f lesson applied: the access demotion was a *derived*
number re-derived at six scoring sites, and every omission silently un-demoted a water body. Now one
function is the input and `scoreFields` takes `active: boolean`, never a hand-spelled flag.

**The dormant rung, not a subtraction.** A body that is not active draws at
`DORMANT_MIN_VISIBLE_ZOOM` (z16), *past* the D49 discoverability floor: you see it only zoomed in on
the water itself, dimmed, and the drawer says why. A06f's −2-zoom penalty term is retired; "how
prominent among the water bodies we push" (the score) and "whether we push it at all" (standing) are two
questions. The cell index is unchanged — `indexLevelFor` clamps to z14 and the `by_cell` range does
the rest — and a coordinate lookup scans every rung with no cutoff, which is the load-bearing
property: **a dormant body is still resolvable by a tap or a track.**

**`isListed` now means reachable, and a removed body is listed.** Founder call: removed bodies
*"should only be map-discoverable … but not from search."* So a D48 removal keeps its cell rows at the
dormant rung with the reason in the drawer (including *"Removed at the landowner's request"* — *"we
can re-address this if someone complains"*), is absent from search and every push surface, and is
found by someone standing on it — so the landowner skating their own taken-down pond, or a resident
of a private water body, attaches to *that* row rather than minting a fresh public body over the takedown
(D48's deferred edge (a), closed). Reports there attach and reach no feed or notification.

**`isActive` is the predicate every push surface gates on**: the drive-time fan-out and digest,
weather discovery, the recommended strip, bounty creation, the weather cell registry (the Open-Meteo
bill), the ETL enrichment lists (elevation, wind, depth), imagery masks, sub-area cells. Reference
surfaces — the map at the rung, `get`, favorites (dormant only), a body's own reports and hazards,
the feed for a dormant body — are left. This supersedes the L1 draft (a `none` body "on the map,
never recommended"): `none` is simply one dormancy reason.

**Related:** D48, D49, A06f, D177, D178, [`phase-A07b`](./phases/A07b-corpus-by-request.md),
[`docs/corpus-lifecycle.md`](../docs/corpus-lifecycle.md).

## D177 — Retention is use within three seasons or a standing human decision; evidence re-activates, and never a ruling (A07b)

**2026-09-16, founder calls.** The rule for what stays active, stated once (`retainsActive`):

- **Use within `INACTIVE_SEASONS` (3):** a report, a matched track, or a hazard on the body since the
  start of the season three back. *"N=3 sounds good to start."*
- **Or a standing decision:** a positive `curatedBoost`, or anyone's favorite (*"if you favorited it,
  you know something we don't"*).
- **Not** a put-in — *"having a put-in should not rescue an unskated body"* — and not
  `includedByRequest`: admission is not retention. **Amended 2026-10-17 (D245):** a saved put-in
  now retains. The founder reversed the put-in half on seeing that the rollover would shelve the
  ~1,250 bodies the seed kept on their put-ins; `includedByRequest` still does not retain.

**The seed (option b)** partitions the stored corpus once by evidence of *access or use*: a put-in, a
boost, any human attachment, an admission by request, a user-drawn origin, or a mention in the design
corpus (`seed-standing --gazetteer`). Ambiguous name matches are reported, not kept. A fresh import
lands **active** (inserting dormant would have blanked every fixture and every new region for a
season) and the seed is re-run after a campaign to put an unskated region to sleep.

**The rollover** is a cron, not a queue: each July 1–14, every active body failing the rule becomes
dormant `inactive`, recorded as an `importRuns` row. Automatic because dormancy is cheap to undo and
visible on `/admin/water/standing`. Removal stays a human act (D48).

**What re-activates on its own** (`activateOnEvidence`): a report, a track, a hazard, a put-in placed
or imported, a moderator confirming public access (`open`), a positive boost, a restore, an admitted
request. **Only the machine-written dormancies yield** (`inactive`, `not_in_campaign`); a moderator's
dormancy, a `none` ruling and a removal are decisions and are reversed by a person — the resident of a
private water body skating it is not evidence the public may. Coming back from `not_in_campaign` sets
`includedByRequest`, or the next campaign would shelve it straight back. Every activation re-scores
with richness, re-cells, re-registers the weather cell, stamps `activatedAt` and writes an audit row;
the enrichment passes find the returned bodies by that stamp.

**Related:** D176, D178, D63, D106–D108.

## D178 — The campaign prunes demote to dormant; nothing deletes a body the corpus once held (A07b)

**2026-09-16, founder call:** bodies the rules refuse *"shouldn't leave our database entirely."*
`pruneBelowAreaFloor`, `pruneNotInCampaign` and `pruneOutsideCoverage` now set `dormant`
(`not_in_campaign`) instead of deleting — same protections, same dry-by-default, the `deleted` tally
kept as a field name and counting demotions. A raised acreage floor or a class the merge stops taking
is therefore a *display* change: the refused body stays reachable, its drawer says *"no longer meets
the size and type rules"*, and a report brings it back by request. The D91 campaign that deleted
102,000 rows ran before this and those live in the archives, reachable through the request path
(D106–D108); this decision does not re-admit them.

**The tombstone the plan asked about is not built**, because no path hard-deletes a removed row
(all three prunes skip `removedAt`; `retireAbsorbedBodies` folds dedup twins only) and
`importCanonical` patches by catalog id — the campaign-walk test pins every state through a
re-import and both prunes. The real hole was user re-creation over a removed body, closed by D176's
reachable-removed rule.

**Related:** D91, D97, D176, D177.

## D179 — Requests: five kinds, a moderator answers, and the catalog is asked live (A07b PR 2)

**2026-09-16, founder calls at the A07b kickoff; built the same day.** D106–D108 proposed a
request as *a coordinate plus a requester*, resolved against the archives, admitted by a moderator.
Built with three changes the kickoff settled.

**Five kinds, not one** *(six from D201: `name_bay`, a bay on an active lake that skaters treat
as a place of its own — the sub-area queue; seven from D202: `name_landmark`, a place a skater
named in a report that no map has — filed by the report write, never a drawer button)*. With standing (D176) a request is usually about a water body we already hold:
`activate` a dormant body (the common case once the corpus is tiered — no geometry, one decision),
`restore` a removed one, `contest_access` a `none` ruling, and the landowner's `takedown` D48
deferred to Phase 07 and nobody built (*"we should add landowner takedown request as a fifth kind"*).
`admit` — water the corpus does not hold — is the one that needs the catalog. `requestKindsFor`
maps a standing to the kinds it admits; the drawer offers exactly those and `create` refuses the
rest. One open ask per person per water body per kind; the count of distinct people is the queue's rank;
ten open asks per person.

**The resolver asks the live service, not the archives** — the plan's order inverted. "The
archives" is a laptop, and a request that waits on a person at a terminal is a request nobody
answers. A Convex action fetches the 3DHP waterbody under the point (`hydro.nationalmap.gov`, the
endpoint `scripts/etl` already measures; 3DHP re-publishes NHD, which is frozen), the smallest
polygon containing the point is the candidate, classified by `classifyThreeDhp`, with the service
URL and fetch time as provenance. A river or a canal comes back as a candidate with no class, so the
queue says why there is nothing to admit. The archive lane stays the manual fallback.

**Approving performs the act through the verb that already exists** — `activateBody`, `restore`,
`remove`, `setPublicAccess('open')` — so the audit log reads the same from the queue as from the
water body editor, and one decision closes every sibling ask. An admitted body is inserted `source:
'3dhp'` with the catalog id as `externalId` and `threeDhpId`, `includedByRequest` and active from
birth, so a later campaign upserts *that* row (D93) and the transform's floor cannot delete it; a
feature already in the corpus is activated, never twinned. `restore` and `takedown` approvals take an
admin, as their verbs do.

**Declines are visible to the requester** (the plan's open question): the water body's drawer reads the
ask back and, after, the moderator's note. Not a notification type — the A08 pipeline's 1:1 pref
mirror makes a new type a wider change than this warrants; deferred.

**A track over a removed body attaches to it** (D48's deferred edge (a)). `findMatchCandidates`
carries each match's standing, `NewWaterPrompt` shows a shelved or removed water body for what it is, and
`create` refuses to mint over a removed body even with `confirmedNew` — the takedown cannot be
re-drawn around.

**Related:** D48, D106–D108, D176–D178, [`phase-A07b`](./phases/A07b-corpus-by-request.md).

## D184 — Profile-richness weights are fractions of the score, and activity dominates (A06c-1)

**Decided (2026-08-02; the weights were caught by reading `display.ts`, the ordering by a founder
call.)** *Filed that day as a "D2 amendment" — but the D2 it amended was A06c's workstream item
(now §4.2), not decision D2; renumbered 2026-09-17 so a workstream number can never read as a
decision.*

A06c §4.2 tabled prominence weights of **+1** for a name, **+2** for contours, **+4** for
an official put-in — summing to +13. **That is roughly thirteen times the score's entire dynamic
range.** `displayScore` is `normalize(log area) ∈ [0,1] + curatedBoost`, and `minVisibleZoom` clamps
the total to `[0,1]` before mapping it onto z14→z6. Measured on dev: **every** curated boost is
exactly `0.3`, and boosted bodies score 0.75–1.30. A `+1` for having a name would have pushed all
~9,000 named bodies to the widest zoom bucket — and nothing would have failed, because no test
asserts what the map looks like.

The weights are therefore the plan's **relative ordering on the real scale**: name `0.02`, depth
`0.04`, contours `0.06`, derived put-in `0.06`, official put-in `0.12`, activity `0.30`. One zoom
level is `0.125`, which is the unit these should be read in.

**Activity dominates, and the caps encode why** (founder call):

> *"I would love for the real-world data of users documenting water bodies well… to completely remove the
> need for moderators to hand-curate 'destination' water bodies. Curation should exist only as a way to get
> us a good seed, and as a check on our automated system."*

So static metadata caps at **0.15**, *below* `curatedBoost`'s 0.3 — metadata says a body is
documented, not that anyone wants to skate it — while activity alone reaches 0.30 and the total caps
at **0.40**, above it. A genuinely used water body overtakes a hand-seeded one.

**And the retirement path becomes a mechanism**: `curatedBoostIsRedundant` flags a boost the body has
now earned on its own, for the admin surface. **Advisory, never automatic** — clearing a boost on a
body's behalf is a silent prominence change nobody reviewed, and a check that removes itself is not a
check.

**Never a penalty**, which A06c §4.2 already said and which is now an invariant: an un-enriched body scores
byte-identically to before, and a property test asserts enrichment never moves a body to a *narrower*
zoom bucket. That is the founder's *"I'd hate to not have a body someone cares about"*, mechanized.

**`hasContours` ships live** (founder call, 2026-08-02), via a `bathymetryCoverage` side table keyed
on `externalId` rather than a column on `waterBodies`: coverage is a property of the **tileset**, so
re-tiling replaces ~2,000 rows instead of migrating 116,070, and a dropped water body cannot leave a stale
flag claiming a survey we no longer draw. It records the **2,022** bodies that produced a visible
contour line, not the 2,437 the join merely matched. **The put-in terms still wait on A06d** — they
fired in the 2026-08-14 `backfillCells` run.

**Related:** [D49](#d49--zoom-scored-display-prominence-the-zoom-based-rendering-d48-gestured-at), [D70](#d70--water-body-profile-content-is-derived-or-third-party-never-hand-maintained-a06ca06d), [`phase-A06c`](./phases/A06c-expanded-body-profiles.md).

## D185 — A stored key spelled the UK way is migrated, not grandfathered (feat us-spellings)

**Decided (2026-09-17, founder call at the kickoff of the US-spellings sweep).** The sweep's plan
had written the opposite rule — *leave the stored literal, fix only prose* — for the three values
that live outside the source tree: the bounty status `cancelled`, the metric key
`catalogue_edh_coverage`, and (found at kickoff) the `licence` key in every archive `manifest.json`.
The founder chose to migrate all three rather than carry a permanent exception list.

**Why:** a grandfathered key is an allowlist entry forever, in every future sweep, every guard, every
reviewer's head — and the one place a new contributor copies the spelling from. The cost of moving
them was measured before the call: dev held **zero** `cancelled` bounties and **one**
`catalogue_edh_coverage` snapshot, prod has never been initialized, and the 9,568 manifests are
local files with `rclone copy` mirrors. Cheap now, never cheaper.

**How:** `cancelled` → `canceled` is a plain rename (the schema push validates the existing rows
and passes); `renameMetricKey` in `analytics.ts` re-keys the snapshot rows and keeps `(metric, date)`
unique; `scripts/lib/rename-manifest-key.py` rewrites the manifests atomically and byte-faithfully,
followed by a mirror push per archive. Each is idempotent.

**The rule going forward:** a stored value is not exempt from a naming sweep by virtue of being
stored — it is exempt only while its migration costs more than the exception it would leave behind.
Third-party values (`water=harbour`, agency `copyrightText`) are a different category: they are not
ours to spell, and never move.

**Related:** D40, [`README.md` § Words](./README.md#words) (the stays-UK allowlist), `CLAUDE.md` § Things
that bite (the schema migration order). The feat doc was deleted when it shipped; git history has it.

## D186 — A Post carries the narrative; a Report carries one body's hard data (A10)

**Decided (2026-09-18, founder call at A10 scoping).** Two objects. A **Report** stays per body,
per visit, with its own `skateEndTime` and every existing consumer untouched — body feed, bounties,
D56 contradiction, D59 decay, A09 membership, notifications. A **Post** wraps one or more Reports
and owns the prose, the photo set and the ordering; the newsfeed and the profile show Posts, the
body page and the map show Reports. A Post **requires at least one Report**; photos are tagged to
both the Post and the Report they belong to.

**Why:** a fifth of the community's reports span more than one body or more than one visit
([`research/report-corpus-classification.md`](./research/report-corpus-classification.md)). A
multi-body report row would break every read keyed on `waterBodyId`; a Post over per-body Reports
breaks none. The before-and-after-work day is two Reports on one body in one Post, and the
freshest-eyes sort works without a special case. "Post" rather than "outing" because the Reports
need not be one trip. Requiring a Report keeps the platform for reports; questions and planning
stay on the email lists for now.

**Amended 2026-09-21 (A10-2 build):** "a Post requires a Report" is enforced by construction —
`posts.create` is one transaction with its Reports inline, and `reports.create` is the one-Report
form of the same path, so a Post-less Report cannot be written. The Post's album is **derived**:
the ordered union of its members' photo lists, so one photo belongs to one Report and the sweeps
need no `posts` arm. And "zero visible Reports ⇒ the Post is not shown" is **stored**, not read at
query time: hiding the last visible member hides the Post (an audit row names the member), and
restoring a member of a Post hidden that way restores it — so the feed's moderation gate stays in
the index, as it was for Reports. A Post a moderator hid on its own stays hidden.

**Related:** D4, D13, D28, D59, D175.

## D187 — One sheet, fixed order, three doors — never a wizard (A10)

**Decided (2026-09-18).** The report is authored on one scrollable **sheet** with a section order
that never changes, each section collapsing to a one-line summary once filled, *How was it?* pinned
at the top. The sheet is also the review screen after prose extraction and the edit screen after
posting. It is entered three ways — chips on a body, the prose page, or a track — and every door
lands on the same layout.

**Why:** the founder's two hard requirements are muscle memory (nothing moves) and no forced order
(bop around). A wizard satisfies neither. Three separate surfaces (form, essay, wizard) would drift
and triple the test surface; one sheet pre-filled by three sources is one component.

**Related:** D9, D23, D188, D189.

## D188 — Two tiers of suggestion: what others implied stays a ghost, what the author wrote stays selected (A10)

**Decided (2026-09-18; amended the same day, founder call).** Suggestions on the sheet come in two
tiers and the tier is decided by *whose words they came from*:

- **Ghost chips** — anything not from the author's own prose: other skaters' recent reports on the
  body, the weather, the track's geometry, a prior visit. Outlined and glyphed; only an explicit tap
  makes one solid, and only solid persists. Peer suggestions render as one collapsed line per
  section that expands to ghost chips, never pre-selected, and the layout never reorders around
  them.
- **Extracted chips** — values a model read out of the author's own title and prose (D196). These
  arrive **pre-selected**, marked *from your writing*, with the evidence span a long-press away,
  and **persist on Post unless the author deselects them**. An extraction whose confidence is below
  its field's precision floor (A10 §1.4) demotes to a ghost chip. When any extracted chip exists
  the submit button is **Confirm & Post**: one screen lists everything *from your writing*,
  safety-flavored values first, and one tap confirms and posts (founder call, 2026-09-19, closing
  the review's objection that door two lets a model-attributed *don't go* ship unseen).

**Why:** the first draft of this decision made everything a ghost. The founder's objection was
right: an author who wrote "black ice on the north end" and is then asked to tap *black ice* has
been asked to say it twice, and nobody does both — the result is half-complete reports. What the
author wrote is the author's claim; a model transcribing it is not a guess. What another skater
said *is* a guess about this author's observation, and storing it untapped would manufacture an
observation — D3 in a different coat — and would herd reports, eroding the independence D56's
contradiction logic relies on. The floor is what keeps the eval honest: a low-confidence
extraction is treated as a guess.

**Related:** D3, D56, D196, D189.

## D189 — The minimum structured set is the same whatever filled it (A10)

**Decided (2026-09-18).** A Report may post only with: a body, an end time, *How was it?*, and one
of {an ice or surface chip, a thickness reading, a hazard} — a scouting Report substitutes *still
open / frozen over / snow-covered* for the last. Prose alone never posts. Extraction (D196) is
**opt-out** by a persisted profile preference; an opted-out author gets the same four taps and an
*Extract from my writing* button per Post. Free-writing is always allowed.

**Amended 2026-09-19 (review pass):** the set applies on **create only**, version-gated. `update`
re-runs the same validator today, and `report.ts` deliberately accepts a notes-only "don't skate
here" report — making the floor retroactive would leave every such report uneditable, which D199
forbids. Under the new sheet a don't-skate report still posts in two taps: *don't go* satisfies
*How was it?* and a hazard satisfies the last term.

**Amended 2026-09-21 (A10-2 build):** **no version gate.** Prod has never been initialized and the
one APK is rebuilt from the branch, so there is no installed client to spare; the set binds every
create — the sheet, the pre-sheet forms on both surfaces, and the offline queue at flush — through
one path (`lib/reportWrite.ts`) and one sentence (`minimumSetMessage`), so no two entrances answer
the rule differently. The pre-sheet forms ask it client-side before posting and say what to add.

**Amended 2026-09-29 (D210):** the scouting term is now any of the Report's **located sightings**,
and a sighting is no longer from-shore only — from the ice it may name a part of the body the author
saw but did not skate.

**Why:** the founder wants the structured data that helps other skaters without making the
no-AI path hostile. Making the floor identical regardless of engine means opting out costs four
taps, not the ability to write. The set may be tuned as the flow is used.

**Related:** D23, D187, D196.

## D190 — Quality and suitability are two axes; "don't go" lives on suitability (A10)

**Decided (2026-09-18).** *How was it?* is two rows: `skateQuality` (great / good / fair / poor)
and **suitability** (*don't go* / *experienced only* / *not for beginners* / *beginner-friendly*;
labels settled 2026-09-19). Both optional in storage; *How was it?* in the minimum set means at
least one.

**Why:** quality and warning are independent — the corpus has "great skating on 1.5 inches" and
"lovely, but rotting by afternoon." "Don't go" as a suitability value is a claim about *who* should
be there, which D3 blesses; as the left end of a quality scale it would make "great" read as its
opposite, "safe." Suitability phrases appear in 3% of reports — real, small, a row not a headline.

**Related:** D3, D23.

## D191 — `observedFrom` is provenance the reader sees; relay is not a kind (A10)

**Decided (2026-09-18).** Every Report carries `observedFrom: on_ice | shore | secondhand`,
defaulting to *on the ice* (two taps to change), shown on the card and the detail. Scouting from
shore, a car, a webcam or a satellite is a first-class Report. A relayed observation is not its own
kind: the other person should post, and if they can't, *someone told me* is what the reader
weighs.

**Why:** 15% of corpus reports are drive-bys and 9% are secondhand; both are honest about their
provenance, and showing a secondhand thickness as the poster's own firsthand reading would mislead
in exactly the way the app promises not to. One chip carries both cases; a relay kind would need
its own decay and its own card for a 9% case that shrinks as the poster's friends join.

**Related:** D3, D22, D50.

## D192 — End time is required, to the half hour, pinned to the minute when possible (A10)

**Decided (2026-09-18).** `skateEndTime` is filled exactly from a track when one exists. Otherwise
the sheet offers a chip row: the **minute the sheet was opened** ("04:12 PM"), pinned and kept if
the draft is resumed, then half-hour steps backward, then a date picker. It is preselected only
when the open time falls in plausible daylight for the body (A06e's solar times); after dark the
row starts at sunset with nothing preselected. `skateEndPrecision: gps | minute | half_hour` is
stored. **No part-of-day value.**

**Why:** 96% of corpus reports never say when the skater left the ice, so the field has no muscle
memory from email and must be nearly free — but the founder judged "afternoon" a worse answer than
a half-hour estimate, and everything downstream (the freshest-eyes sort, D19/D56 weather-since)
agrees. The pinned minute is the common case: most reports are written within an hour of leaving.

**Related:** D9, D19, D28, D56.

## D193 — `where` is a union: whole, a bay, a compass sector, or a point (A10)

**Decided (2026-09-18).** A located chip or reading carries `where`: `whole` (with *mostly* /
*patches* qualifiers) | `subArea(id)` (A09) | `sector(N | NE | E | SE | S | SW | W | NW | center |
shore)` computed from the body's geometry — and, when the `where` is scoped to a bay, `head` (inner,
the back of the bay) and `mouth` (outer), computed from the bay's mouth line (the seaward edge A09
already reasons about) — | `point(coord, radius, name?)` from a coarse tap. A sector
renders as a soft highlight; a point as the A05b primitive. Named landmarks fill `point.name` from a
later OSM ETL.

**Amended 2026-09-20 (founder observation):** "inner / outer", "the back of the bay", "the far
side" are a locative grammar relative to a bay's shape, the way "north end" is relative to a compass
— not names. Malletts Bay happens to have proper Inner and Outer halves, but the grammar is general
and belongs in the sector stage; extraction maps "the back of Malletts" to
`{subArea: Malletts Bay, sector: head}`.

**Amended 2026-09-21 (A10-1 build, founder call):** the sector value is `middle`, not `center` —
center sounds precise, middle just means not-near-shore — and `near_shore` **overlaps** the
compass wedges rather than partitioning with them. The eight wedges plus `middle` partition the
outline (cast from the interior point, never `centroid`; `sectorGeometry.ts` holds the fast-check
property over six real dev outlines); `near_shore` is a band inside the shoreline that a chip at
the north end near the bank is honestly in as well as `N`. The stored `where` is one object,
`{ extent?, subAreaId?, sector?, point? }`, at least one part present — the whole body is spelled
by absence, never by an empty object.

**Why:** half of corpus reports locate something, and mostly by compass — "north end", "west of the
Broads" — not by bay name. Named bays are the right object where they exist and the wrong one
where they don't; sectors are the honest 90% of painting without a brush, and extraction maps
"north end" to `sector(N)` trivially. `compassPointFor` already exists for put-in labels.

**Related:** D4, D51, D60, D175.

## D194 — Snow is coverage, impediment and drifts before it is a depth (A10)

**Decided (2026-09-18).** `snowCoverCm` becomes a `snow` object: `coverage` (none / patches /
lanes / mostly / everywhere), `impediment` (didn't matter / slowed me / avoided areas), `drifts`
(none / avoidable / everywhere), optional `depthCm`, optional `plowedPath`. Existing numbers
backfill as `depthCm` during the widen→deploy→backfill→narrow sequence.

**Why:** the corpus talks about snow as coverage (21%) and whether it mattered (5%) far more than
as a depth (6%), and "lanes" and "drifts" are distinct concepts skaters plan around. A single
number could not say "two thirds covered, mostly north of the island, lanes of black ice
elsewhere, not an impediment." Texture (dry / heavy / crusty) stays in prose until a chip earns
its place.

**Related:** D23, D25.

## D195 — Thickness methods include pokes, lower bounds and supportability (A10)

**Decided (2026-09-18).** `THICKNESS_METHODS` widens to `measured | estimated | poke`
(`observed_others` was proposed and dropped at review: whose eyes saw it is `observedFrom`'s job,
D191, and "fishing holes were 4 inches" is `estimated` with a note); a `poke` reading keeps the count and the skater's own inch estimate separately
(pokes are person- and pole-relative); a reading may be a lower bound (`minCm` without `maxCm`);
a reading may carry `supportable: boolean` — the skater's word. A quick-path chip row (under 2 /
2–3 / 3–4 / 4–6 / 6+ / didn't check) with scope *everywhere I tested* or *at this spot* writes a
reading with `estimated` and the range.

**Why:** poke, lower-bound and supportability together (15% of corpus reports) exceed measured
(10%). "5 pokes for me (3–4" by my estimate; I didn't drill)" is a real and lower-trust reading
the schema had no way to keep honestly. D22's multi-reading shape holds; only the vocabulary was
thin.

**Related:** D22, D25, D50.

## D196 — Extraction is author-side, reviewed, evidence-bearing, and engine-plugged (A10)

**Decided (2026-09-18; the persistence rule amended the same day with D188).** Prose → structured
fields fills the *author's own* sheet as **extracted chips** — pre-selected, marked *from your
writing*, each with an evidence span — that persist unless deselected; the author reviews them on
one *Confirm & Post* screen and is the claimant. (The first draft said ghost chips; that was
superseded by D188's two tiers and is recorded here so no build follows it.) It is not a reader-side summary (Q9, L6 untouched). The contract is engine-independent
(`{text, bodyCandidates, subAreas, sectors, enums} → {reports: [{bodyRef, visit?, fields}]}`), runs
as a Convex action per completed paragraph, online only, and is gated per field on the A10 §1
eval's precision floors. The privacy policy states that parsed report text goes to a model
provider for that purpose only.

**Why:** the corpus is prose (2% labeled fields), and the founder wants the author's voice kept
while the hard data still lands. The author-reviews-everything rule is what keeps this on the
right side of D3 and L6. Engine choice is deferred to evidence: Claude structured outputs (keys
exist; one schema, free-form `where`, evidence quotes) versus Jev (calibrated per-enum
probabilities, no invented values, weakest on multi-body segmentation); every option costs under a
cent per report, so accuracy per field decides.

**Amended 2026-09-19 (Jev access granted):** built as **two stages from the start**, behind one
`Extractor` interface with a Claude-only sibling. Stage A — Claude (Haiku 4.5, Sonnet 5 if the
eval says) segments title + body into observation units (which sentences belong to which body and
visit) and finds candidate spans (numbers with units, poke counts, compass phrases, named places).
Stage B — Jev votes: per unit, a `noul` over every enum value and a `choice` over Stage A's
candidates for thickness, snow depth and `where`, returning a calibrated probability per value that
decides the D188 tier. The split follows each engine's documented shape — Jev cannot return a string
it was not offered and is weak on indirection; Claude does not return calibrated per-value
probabilities. Stage B is dropped if the eval shows Claude-only matching it on the enums. Extracted
values are pre-selected per D188 (amended), not ghosts.

**Noted at build (2026-09-21):** Jev's `noul` answers carry no `confidence` — the 0–1 probability
*is* the number the tier reads; only `choice` and `score` answers carry a peakedness confidence.
Jev has no TypeScript SDK (one REST endpoint); the engine lives in `packages/extraction`.

**Related:** D3, D19, D188, D189, Q9, L6.

## D197 — Access conditions ride the access alerts, with the Report as provenance (A10)

**Decided (2026-09-18; amended 2026-09-19).** Per-visit shoreline conditions — `icy_lot`,
`mud_at_launch`, `plank_needed`, `walk_in`, `plowed_trail`, `snowed_in` — are filed from the sheet
on the chosen put-in or lot as `accessAlerts` rows, decaying and corroborated exactly as A06d's
road-side alerts do, with the Report as provenance (`reportId`, plus an idempotency key the table
lacked) and an optional one-line note. They are a **separate reason set** (`ACCESS_CONDITION_REASONS`),
not additions to `ACCESS_ALERT_REASONS`: `accessPoints.ts` puts every live alert's target into
`blockedIds` and directions demote it — a condition is something to bring, not a reason the launch
is closed.

**Why:** a third of corpus reports carry access prose, and half of it is the shoreline at launch
("plank needed", "park on the road — the pull-off is sheer ice"), not the road. A06d (D73) already has
the decaying, corroborated, moderated object; a second table would re-implement it.

**Related:** D72, D73 (A06d access alerts), D143.

## D198 — A GPS start point snaps to a known put-in only within a fixed radius (A10)

**Decided (2026-09-18).** `PUT_IN_SNAP_METERS` (start at 150 m, tuned on real tracks). Inside it,
the track's start snaps to the nearest known put-in; outside it, the sheet asks the skater to pick
or create one.

**Why:** nearest-snap without a bound pulls a start in an unmapped cove onto a put-in in the next
bay, and A06d's coverage is good but not complete. The founder's call: within a constant, snap;
otherwise it is the skater's choice.

**Related:** D42, D72, D143.

## D199 — A Report is at most seven days old when it posts (A10)

**Decided (2026-09-19, founder call).** `skateEndTime` must be no more than **seven days** before
the post and never in the future (the existing clock-skew tolerance stays). The picker cannot offer
an older date; a saved draft, a queued offline item or an imported track outside the window is
refused with a plain message — at flush as well, so a phone returning to signal after a week does
not post a stale report. Editing an existing Report is always allowed; an edit is not a new claim.
A Report may not be **added** to a Post older than the window — that is a new Post.

**Why:** freshness is the product — an old report is worse than none because it reads as current.
The founder weighed three days; seven was chosen because the corpus is full of "skated Thursday,
writing Saturday" and a Monday post about Friday is exactly three days. D59 decay and the age on
the card already make a five-day report *read* as old; the window's only job is to stop pointless
ones. `reportTime − skateEndTime` is stored on every report, so the distribution is measurable
after a season and the window can be tightened on evidence rather than instinct.

**Amended 2026-09-21 (A10-2 build):** binds every create through the same path as D189 (no version
gate, same reasoning); the queue asks it **before the uploads**, so an expired item costs no
photos; `UnreportedSkates` stops offering a skate outside the window. Test fixtures that need an
old report move the clock for the write rather than back-dating the argument — the window refuses
that exactly as it would a skater's.

**Related:** D9, D28, D59, D192.

## D200 — The corpus replay runs on its own deployment, and the miss list is the coverage check (A10)

**Decided (2026-09-19, founder call).** Three seasons of community email are replayed into a
**dedicated replay Convex deployment** — Posts and Reports by fake authors, on the dates the emails
were sent, through the extraction pipeline — never into the shared dev deployment. For each
report-bearing email the pipeline also emits a **miss list**: what the author said that the report
contract has no slot for. The founder reads the miss list rather than replaying the UI; the
question per email is whether the author *could* have conveyed it through our components.

**Why:** the reporting flow's coverage claim ("every report style the community writes") needs a
test against the community's actual writing, and 1,309 emails through a UI by hand is a season of
work that tests taps, not coverage. The replay also gives every freshness-, season- and
contradiction-dependent feature a populated world to be judged in for the first time. A separate
deployment because the alpha crew reads dev: other people's posts under invented names shown to
third parties is republishing (L5), whatever the byline says; on a private, disposable deployment
it is testing.

**Related:** D186, D196, D199, Q8, L5a.

## D201 — A sub-area is two shoreline points, a side, and a sagitta; the polygon is derived (Sub-areas by chord)

**Decided (2026-09-20, founder call at the A10 corpus seed; built 2026-09-21).** A bay's outline is
the parent's own shoreline, and the only judgment in it is where the mouth is. So the default
sub-area tool is a **chord**: two clicks that snap to the parent's outline (the outer ring, or an
island's ring — Keeler, Carry, City and Holcomb are bays *of* Grand Isle and North Hero, which are
inner rings of Champlain's polygon), a click on the side that is the bay, and an optional bow of
the mouth line into a circular arc — out to take in the open water skaters treat as the bay's, in
to leave it. The row stores the fact, `mouth: { a, b, side, sagittaM }`, beside the polygon it
produced; **the server derives the polygon from the mouth against the stored parent** — a client
previews, it never supplies the shape — and every reader keeps using the polygon. A free-draw
redraw clears the mouth; a re-import re-derives a chord bay from its mouth, so the outline follows
the new shoreline. The freehand tool stays for the shapes a chord cannot say.

**The queue is the request lane, not a table of its own.** A sixth request kind, `name_bay`
(D179 amended), carries a bay's name and a point; an active lake admits it from either client,
ten open per person on a budget of their own beside the lake-ask cap; the
lake editor lists a body's open asks beside the map and drawing one approves it and every ask for
the same bay; the requests page lists them across bodies. The corpus's sixteen destination bays
were filed the same way (`corpusRequests.seedBayRequests`, from a gitignored `--input=` — a bay
that the corpus *skates* in ≥ 2 messages; the rule reproduces the founder's list exactly), so the
one-off list and every future ask are the same rows on the same pages. The implicit signal — a
landmark whose reports keep naming it — belongs to the landmarks feature (D202) once
`where: point` exists.

**Why:** the automatic mouth (a disc around the point, then the narrowest chord) found a real mouth
on 1 of 39 bays, and a person finds it in ten seconds. Storing the mouth rather than only the
polygon is what lets a re-import move the shoreline under a bay without a redraw, and what the A09
"skated past the mouth" evidence is about. Two points bound two regions, so `side` is required;
a walk direction would not survive a re-import re-orienting the ring, where a point does. A chord
between the mainland and an island is refused — its two sides are not defined. A closing line that
properly crosses the walked shore is refused; one that only touches it (a click that snapped a few
meters past a corner) is a zero-width spike the clipper drops, not a crossing. The queue reuses
A07b because a corpus-shaped table would have been a second queue with no second answer.

**Related:** D60, D175, D179, D202, D215, A02 Decision 10, A09.

*Amended by D215 (2026-10-11): a re-derivation keeps the bay's water rather than the stored `side`, and a re-fit that changes the bay a lot waits for a moderator.*

## D202 — A place skaters steer by but do not skate is a landmark: a labeled point, never a sub-area (Named landmarks)

**Decided (2026-09-20, founder observation; built 2026-09-29).** A bay is a sub-area only when
skaters go there and skate it; an island, a point, a reference bay, a narrows, a river's mouth, a
bridge, a marina, a lighthouse, a dam, the town on the shore, or the camp or resort that owns a
stretch of it is a **landmark** — a `bodyLandmarks` row: a name, a kind and a point on one body, with
no page, favorite, feed or bounty. The corpus's skated-message count is the test (≥ 2 skated
messages → a sub-area candidate, the rule that reproduced the founder's sixteen destination bays),
and the two never name the same water twice: a bay *names* a landmark when any name of one is any
name of the other and the landmark is on the bay's water or within 1 km of it — one rule every
writer reads. Such a landmark is not loaded or added, and drawing, redrawing, renaming or restoring
a bay retires it in the same write (or, by id, the one a moderator promoted with *Draw as bay*). A
same-named place across the lake (Champlain's other Mud Bay) is a landmark to all of them.

**Where they come from.** OSM and GNIS, over every listed body, matched offline against a one-time
export of the bodies' outlines (never a per-point lookup — the A06d parking pass's 105 GB lesson),
by a rule per kind: an island inside the outer shore, a bay or narrows on the water, a point or
beach or marina or shore business on the nearest shore, a town on every body within 750 m, a bridge
on each body its span crosses or stops within 25 m of (the outlet bridge, the deck OSM cut the water
at), a river at each mouth on the shore. A restaurant or store counts only when no other named
business stands within 250 m; a camp, resort or hotel always (founder, 2026-09-29: they own
shoreline and outlast their signs). The community corpus contributes spellings and a mention count,
and only where one landmark answers. The pass is the last stage of every corpus campaign
(`run-corpus.sh`, founder 2026-09-29): new bodies get their names with the build, applied like the
bodies themselves, since the load never overrides a moderator and what it retires comes back with the catalogs. A moderator adds what no catalog has ("Bird Poop Rock"), and —
the proposal lane — so will skaters.

**What a re-run and a merge do.** A run of every state is the whole of what the catalogs place: a
catalog row it no longer places is retired as the catalogs' drop (`catalogDroppedAt`), never a
person's, and comes back when a run places it again. A run of some states drops nothing — a Vermont
pond can hold a New Hampshire village's label — and neither does one whose sources came back short:
a missing landmark is a removal only when every state's OSM and GNIS read within 3% of what the last
complete load *this deployment accepted* read, never because an extract was truncated. The bar is
kept in the deployment, moves only after a complete load applies cleanly and never down without the
operator's word, so the first load sets it and retires nothing; and a lake about to lose most of its
catalog labels at once holds them. A moderator's row is never dropped; restoring a
dropped one makes it theirs, and *Keep off* makes the drop a person's removal. A body merged into
another (D36) takes its landmarks along, the survivor's rows deciding: a same-place twin absorbs the
moved row (folded, `mergedIntoId`), a twin a person removed holds it removed, and any label a bay of
the merged lake now names is retired.

**How they show.** Labels on the focused lake only, never viewport-wide (the per-body cap is what
bounds the read); each name waits for its own zoom — its footprint's size or its prominence,
whichever comes first — and where names collide the more prominent is placed first. Prominence is
the kind, the corpus's mentions and the reports that name it, all logarithmic, so one chatty island
cannot bury the rest.

**In a report.** A `where` point may carry a landmark's id beside its name (D193): chosen from the
sheet's chips (the body's most prominent, then a search), or taken by a tap within 150 m of one
(founder, 2026-09-29) — "near Apple Island", whatever the kind. The name is copied at the write so an
old report reads right after a rename, and a live id always takes the landmark's own name; an id
that is stale (removed, promoted, another lake's) is dropped and the words kept — a report never
fails because a label changed under it. A landmark chosen by name is a *place*, not a spot on the
water: an open-water sighting at one pins only the wedge or bay the rest of its `where` names, never
a circle on the island. Posting a report counts toward the landmarks it names (`reportCount`, a
tally that orders labels — edits never count, and it says nothing about the ice). The extraction
offers a body's landmarks as candidates and resolves a named place to one by whole-word spelling,
never on a tie.

**Proposed by skaters.** A spot a skater names that no landmark answers to — "bird poop rock" — is
filed by the report write as a seventh request kind, `name_landmark` (D179's lane, D201's shape),
with the spot and the report; quietly, on a budget of ten open per person, never failing the report.
A moderator adds it from the lake editor, which answers every ask for the same place. *The same
place* is a name **and** a spot (#84 review): an ask reads as kind `other` in the same-place rule, so
two Long Points on one lake are two proposals, a landmark at one answers nobody who marked the
other, and the second is filed even once the first is on the map. A lake's open asks are not
capped (the founder's call: a cap would turn proposals away to spare the drain its paging); a
decision drains its place by cursor, and the editor lists the oldest 200 and says when more wait. A
name the rule does not join — a landmark or another proposal by it elsewhere on the lake — is a
**possible duplicate**, badged on the proposal in the same queue rather than a queue of its own
(founder, 2026-10-11): the moderator sees the pair on the map and decides, *Same place* answering
the proposal with the landmark already there, *Add* making a second. The request queue carries one
preview map for every kind of ask and a Google Maps link-out per spot (only the coordinate leaves).

**The corpus's leftovers are a queue, not a file.** The names the corpus uses that no landmark
took load into `corpusPlaceNames` (a count and a spelling, never message text — L5a) with their lake
where the emails named one and one lake answered. `/admin/water/place-names` triages them — most
mentioned first, one-mention names hidden by default — by giving each a lake or dismissing it with
a reason; the lake editor's Landmarks card places them: a point dropped for one, or it filed as
another spelling of a landmark already there, its count joining the prominence either way.

**Built (2026-09-29, #83, #84):** 155,945 OSM and GNIS candidates → 23,989 landmarks on
10,600 of 24,953 listed bodies on dev (campaign `landmarks-20260929`): 9,501 river mouths, 6,154
shore towns, 2,653 dams, 1,683 islands, 1,157 points, 1,137 shore businesses, 932 reference bays,
391 beaches, 166 marinas, 103 bridges, 93 narrows, 93 rocks and shoals, 24 lighthouses; Champlain
~560. 154 of the corpus's 391 place names attached; the 221 it could not (Apple Island is a
peninsula since the causeway and in neither catalog) are a moderator's worklist. What the data
taught, each now a rule with a test: two catalogs sight one place up to a kilometer apart (a
passage's ends, five), so the same-place radius is per kind and one rule in core; the inventory's
alias lists are an LLM's clusters, so a spelling attaches only when it resembles the name; a named
parent lake is binding; a re-run must be able to forget, so the import resolves every candidate to
its row before writing it once — and a place, too, so a run of every state retires the catalog rows
it stopped placing. Bridges are drawn sparse, so lines are cut against the shore by segment; a true
crossing alone would have lost 30 of 103 bridges (the outlet bridge, the deck OSM split the water
at), so a span within 25 m still counts. A merge carries a lake's landmarks to the survivor through
the import's own resolver.

**Why:** half the corpus's reports locate something, and a large share do it by a name no map in the
app carried — "off Apple Island", "a wind hole west of the bird poop rock". A sub-area for each would
give a page to places nobody skates as a destination; a label gives the name without the place.

**Related:** D60, D175, D179, D193, D201, A09.

## D203 — The lake on a card is a still silhouette drawn from geometry, never a map or a minted image (A10-2b)

**Decided (2026-09-21, founder call; Phase 05 decision 6 folded into A10 on 2026-09-20).** A report
card carries the water body as a small still image: the outline as a shape, the put-in as a dot,
the recorded skate as a line, and the chips' `where` (D193) as a soft wash clipped to the water. It
is **not a map** — no tiles, no zoom, no tap of its own; the card is the button and the detail page
has the real map — and it is **not a picture**: the server sends geometry (the outline simplified
to a ~240-point budget, once per body per page, from the polygon the card read already carried)
and the two SVG components draw it at render time from the same core path builders.

**Why:** a MapLibre view per row in a scrolling list is the one thing a phone feed cannot afford,
and a silhouette says what the card needs — which lake, what shape, where on it — for a few
hundred points that also render from the offline cache. Minting an image per Report would have
baked in things that change under it: the theme, the author flipping the put-in switch (the pin
goes and the skate's ends are trimmed for a stranger, D58), an outline redraw, a highlight color.
Drawing from geometry follows all of them for free. The wedge's apex is `sectorFrame`'s origin, so
the card's north end is the sheet's north end.

**Not this:** a static tile render behind the outline (a basemap is what makes it read as a map,
and a map invites the zoom it cannot give); a per-Report stored image; anything on the card that
implies the ice is good where the wash is (D3 — the wash says where the author looked).

**Related:** D58, D186, D193, D3, Phase 05 decision 6.

## D204 — A saved draft is held; *Post* is the one path that sends (A10-3)

**Decided (2026-09-21, founder call at the A10-3 kickoff).** A draft is a Post the author saved to
come back to, or quit the app in the middle of, and it is **never sent until they tap *Post***. The
queue holds it under its own status (`draft`) that the flush skips; *Drafts* lists those, *Waiting
to send* lists what was posted and is waiting on signal. *Post* is the one path: it queues the Post
and flushes at once when there is signal, so it never fails for lack of bars (D187), and an edit of
a published Report saves directly (A06f) and is not queued. The Reports tab is the sheet itself —
no overview page, no second tap — with Drafts and Waiting behind its header.

**Why:** before this a saved draft and a queued Post shared `pending`, and both flushed on
reconnect — *Save draft* was a slower *Post*, and a half-written sheet saved to think about it
posted itself the next time the phone found signal. The founder's rule is that a skater must never
face "finish now or lose it"; the corollary is that "not done yet" must mean exactly that. A dirty
sheet a new door would replace is parked in Drafts by the same rule.

**Related:** D187, D189, D199, D12 (the reconnect flush), D30.

## D205 — Authors edit and delete what they shared; the history is kept; a Post never gains a Report (A10-3)

**Decided (2026-09-21, founder call).** An author may edit their Post's words and each Report's
content, and delete a Report or a whole Post. **Edits keep their history**: what a Post or Report
said before each edit is written to `contentRevisions` in the same transaction as the patch, the
card and the detail say only *edited*, and the comparison is a moderator's (the web console,
A10-5). **Deletes are soft**: the same `removed` status and the same cascade a moderator's remove
takes — counter, body card, bay join, the Post's sort key — audited as `author_delete` with the
author as actor, so what left and when is visible; nothing leaves the table (D62 keeps and
redacts). A Post whose last Report is deleted is deleted with it (D186). The departed-user sweep
clears an author's revisions on the same clock as the words they copied.

**A Post never gains a Report after it is created.** New Reports come as new Posts. Notifications
fire at create and a Report added later would either ping nobody or re-ping everyone; the Post's
sort key would jump; and anything keyed on a Post later (read state, a thread) would muddy. A
Report may be edited in its Post; the Post's membership is fixed at creation.

**Why:** people need control over what they have shared with the community (the founder's word),
and moderators need to know when that control was used — an edit that turns "don't go" into
"beginner-friendly" is a thing to be able to see. Keeping the history rather than a flag is what
makes that checkable; keeping the row rather than deleting it is D62's rule applied by the author.

**Related:** D62, D186, D199, D32, D37, A06f.

## D206 — The sheet's visual grammar: ink first, color by meaning, a mode for the lake (A10-6)

**Decided (2026-09-23, founder review of the mockups).** The report sheet on both surfaces draws
in one grammar, and the grammar is the spec the rest of the app grows into:

- **Ink first, color rationed by meaning.** A selected chip is inverted ink (the foreground as
  fill, the background as text); a chip extracted from the author's writing is the same inversion,
  weaker (the muted foreground as fill), with a ✎ — never a different style, and never amber. Ghosts
  are dashed. Only three hues appear, each with one job: **ice** for geography and the active thing
  (the lit compass sector and its wash, the chosen put-in, the active tab, the caret on the
  timeline); **amber** for a section the minimum set still wants (D189) and for sunrise and sunset;
  **red** for *don't go* (D190) and hazards, nowhere else. Two pixels of radius, app-wide by one
  token (`radius.xs`), one hairline between sections; bracket corners mean *this is the one being
  edited*, and appear nowhere else.
- **Structure encodes state.** Every section header wears a status square — hollow, filled, amber
  for needed. Every Report shows a ten-segment meter of its filled sections. Nothing on the sheet
  reads "ready": the count is the count.
- **The lake is an instrument, and it takes input only in a mode.** The compass ring is a cursor for
  the `where` question (D193), not a control: it appears when a where card opens, the rest of the
  surface dims, a click on an arc or the water answers the open card, and Done or Escape leaves.
  The Access section's put-in question does the same with the launches lit. The chips beside the
  lake always answer the same question for a keyboard, so the ring is the pointer's shortcut and
  never the only way. The where questions are a carousel of cards with visible peers and a dot on
  each unanswered one — any order (D187 is not a wizard), with *Skip*.
- **The day is a ruler.** Sunrise and sunset, the start and end of the Report as carets, *now*
  (only on the same day), the Post's other Reports as faded spans, photos at their minute, and
  D192's ladder as tappable ticks; on web the carets drag, on the phone the ladder taps. The weather
  the skate had is one card per archived hour in the drawer's own lockup, and one line for what the
  weather did first to last — ranges and changes, never a mean. "End" replaces "got off" on the
  ruler and in the WHEN section (the euphemism).
- **The Post owns the words.** On web the Post is a full-height column (title, prose, every photo
  of the day with the number of the lake it is on) and the Reports are tabs in time order over the
  instrument and the inspector; on the phone the words sit above one Report at a time under sticky
  tabs that name every Report and the Post. One *Another report* button with two answers replaces
  *another lake* and *an earlier visit*.

**Why:** the sheet built to spec read as a form; the founder wanted it to read as an instrument —
FUI (00-vision), Resolve-like on a desk, blocky and dense on a phone, black and white with color
only where it says something. The mockups (kept outside the repo, `skating-mockups/a10-sheet/`)
went through three founder rounds; the calls above are what survived them. The brand typefaces
(Saira, Martian Mono) are deliberately **not** adopted yet — they belong to the wider Figma
redesign — so the sheet ships in the apps' current faces plus a `$mono` token for the readouts.

**Amended 2026-11-10 (founder call, B01) — the brand faces are adopted app-wide on the web.** Saira
and Martian Mono are now the web app's faces everywhere, not only the console's or the sheet's,
self-hosted through Fontsource's variable packages (`@fontsource-variable/saira`, `/martian-mono`;
#106) — nothing fetches a face from Google. B01's first PR finishes it: `body` defaults to
`--family-sans`, so every screen is set in Saira, and the document head preloads the two Latin
files so a first visit doesn't paint in the system stack and swap.

**Related:** D3 (nothing here says safe; the meters count sections, never grade ice), D7, D34,
D186, D187, D188, D189, D190, D192, D193, D198, D203.

## D207 — Photos come through a picker; Android reads no library; no stored cloud token (A10-8)
> **Amended by [D478](#d478--photos-are-placed-along-the-track-on-both-apps-google-photos-picks-included-by-an-exact-capture-time-or-one-read-in-the-time-zone-of-the-lake-a10-10-amends-d207) (2026-12-19, A10-10).** A Google Photos pick still carries no
> location, but it is no longer never placed: with the report's track on the device, it is placed
> where the track was when it was taken (the file's own time, else Google's), when that point is
> on the water.

**Decided (2026-09-24, founder go-ahead on the A10-8 scoping; amended 2026-09-28 after the first
device pass).** The app never asks a cloud service for a person's photos by date or by anything
else, and on Android it never reads the photo library either:

- **Android** attaches photos through the **system photo picker** only. It needs no permission,
  and it already shows the person's Google Photos library beside the phone's. The manifest blocks
  `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, `READ_MEDIA_AUDIO` and
  `READ_MEDIA_VISUAL_USER_SELECTED`.
- **iOS** reads the **phone's own library** for the skate's window (A10-7's reel, A10-8's grid),
  which includes iCloud Photos. The permission is asked for only when the person reaches for their
  photos, never when the sheet opens.
- **The web** opens **Google's Photos Picker**, where the person chooses. Each use is its own
  consent: no refresh token is kept, and the access token lives only in the picker session's row,
  for at most its hour. What comes back is only what was picked; its bytes pass through our server
  unstored and are stripped and re-encoded like every other photo (D31, D42), and a picked photo
  carries no location, so it is never placed on the lake by the app.
- **Both phones are share targets** (Android intent filter, iOS Share Extension): a photo shared
  to Gli is one the person chose, like a picked one.

**Why:** it is the only route the providers still allow. Google removed the library-read scopes on
2025-03-31, and Apple has no web API for iCloud Photos. Google Play has restricted
`READ_MEDIA_IMAGES` to gallery-type apps since 2025-05-28, and attaching photos to a report is the
picker's case. It is also the right route anyway: a picker shows the person exactly what leaves
their library, which a date query never did. No stored token means nothing to revoke, export or
leak, and testing mode's seven-day refresh-token expiry never bites the alpha.

**Cost:** Android loses the reel, the photos found for the skate's hours; the picker has no date
filter. An iPhone that backs up to Google Photos has no door to it yet.

**Related:** D31, D42, A10-7, `oauthStates` (shared with Strava's connection).

## D208 — `air_pockets` is a hazard type, and cold earns it no faster fade (A10-9)

**Decided (2026-09-29, founder call from the first verified eval labels).** Air trapped under the
sheet at freeze-up is its own hazard type, `air_pockets` ("Air pockets"), not `shell_area`. Shell
ice is a crust left when a puddle drains after a thaw; an air pocket is a void the ice formed over,
some "big enough to swallow you whole" (a group leader, Little Sunapee, 2024-12-15). Tier B on the
base clock (fresh 72 h, aging 168 h), like shell ice; point-and-radius at 40 m; clusters with the
`crack` family and never promotes. Its **weather response is its own class, `insulated`**: air
insulates the ice over a pocket from the water that would thicken it, so a cold snap earns the pin
no faster fade (no cold term at all) — `refreeze_healed`, shell ice's class, would fade it, and that
is the direction sign-flip 1 exists to forbid — while a thaw thins the lid over the void and keeps
the warning up with shell ice's thaw strength. The stale-pin copy says so: cold since may not have
thickened it at all.

**Why:** the extraction had nowhere honest to put it; it chose `shell_area`, and the founder
rejected that. The decay call follows the one physical fact the corpus gives — "since air is an
insulator, the ice in these pockets will thicken very slowly if at all".

**Related:** D51, D52, D56, `hazardWeatherDecay.ts`, A10 §1.

## D209 — `large_areas` joins the `where` extents, between `mostly` and `patches` (A10-9)

**Decided (2026-09-29, founder call from the first verified eval labels).** `WHERE_EXTENTS` is
`whole` · `mostly` · `large_areas` · `patches`, most to least. "Several hundred acres of thin ice"
on a 3,000-acre lake is neither scattered spots nor most of the lake; tagged `patches`, it undersold
a hazard, which is the dangerous direction of error. A `large_areas` claim does not cover the body
(`whereCoversBody`), exactly like `patches`. The sheet's where-picker offers it as *Large areas*.

**Related:** D193, `where.ts`.

## D210 — A sighting is located, and the ice may see a part of the lake; a Report stays one vantage (A10-9)

**Decided (2026-09-29, from the founder's first verified eval labels; the founder left the shape to
this build, open to a larger refactor).** `reports.sighting` (one value, off the ice only) becomes
`reports.sightings`: a list of `{ type, where?, note? }` like the located chips, labeled *Still
open, south end*. From shore or secondhand any sighting may be given, located or not. **From the ice
a sighting must be located to a part of the body that does not cover it** (`sightingAllowedFrom`,
`whereCoversBody`) — the open south end seen from the road on the way to a north launch, the ice
"from Rocky Point to Kimball's Point" beside the stretch the author drilled. A whole-body sighting
from the ice is still refused: that is a surface chip. The sheet offers the row from every vantage;
from the ice it reads *What did you see but not skate?* and a tap opens the where question at once,
the one chip whose where is required.

**The Report stays the observation unit: one body, one visit, one vantage, one time.** The founder
asked whether a Post › Report › Observation hierarchy, with a vantage and a time per observation,
would model the email corpus better. It would add nothing a Report does not already carry — a
different time is already a different Report (the fisher's "open water yesterday" is a secondhand
Report on yesterday), and a different place is already a `where` on the value. What was missing
was a way to say *seen, not skated* for part of a lake, and a located sighting says exactly that.
Per-value vantage was the other candidate and was rejected: it needs a vantage control on every
chip on both surfaces, or an extracted value the author cannot correct, which D196 forbids.

**Dangerous states seen at a distance stay hazards.** Open water or skim at the south end is also
an `open_water` / `thin_ice` hazard with a `where` — map-visible, decaying, warning (D3,
safety-first); the sighting is the reader's line, the hazard is the pin.

**Mechanics:** widened beside `sighting`, lifted by `reports.backfillA10Shapes`, narrowed away; the
mutation args accept the single `sighting` forever (an un-updated phone, a queued draft) and refuse
a client that sends both. The feed card and the detail show every sighting with its place.

**Amended 2026-09-29 (the PR #82 review):** the pin is **derived on the server**, not left to the
engine or the author. At create — and on an edit, for the sightings it adds — every located
`open` / `skim` sighting writes an `open_water` / `thin_ice` hazard with the Report as provenance
(`deriveSightingHazards`, core `sightingHazardShape`): a compass wedge or the middle is that part
of the outline, a bay the bay, a tapped point its circle, drawn large on purpose. The whole lake
"still open", `near_shore` and an extent alone name no shape and derive nothing. Skipped where the
author drew one of that type touching it, and for an author whose hazard posting is restricted
(the sighting still posts). The sheet says so under the row. **A sighting type may be said of
several places** (`open` and `open#2`), as may an ice or surface chip: *Another place* on the where
card, and deselecting the chip takes every place.

**Related:** D3, D189 (amended), D191, D193, D196.

## D211 — Extraction reads observations only; a fact about the body is `aboutBody` (A10-9)

**Decided (2026-09-29, founder call from the first verified eval labels).** Two things the
contract (D196) now says outright:

- **A report is an observation of a body on one visit** — the author's, or relayed from someone who
  was there. A season summary, a list of lakes skated, an invitation, a plan, a forecast or
  prediction, a question, gear advice, and anything in a quoted or forwarded earlier message are
  not observations and yield no report, even when they name a lake. An invitation that says "the
  ice is smooth this morning" still yields that one value. A different day is a different visit,
  relayed or not. Weather is never a value.
- **A fact about the body rather than the visit is `aboutBody`** — `{ bodyRef, topic, evidence }`
  with the topic one of `parking` · `access` · `feature` · `character` · `other`: "limited parking
  at the launch spot", "notorious for thin ice because of stream inflows", "a two-minute level walk
  from the parking lot". It is returned from any text, a report or not, and is **stored nowhere
  yet**: the corpus replay collects it and a moderator queue will decide what reaches a body's page
  (after A10). It is not a Report value, which would decay with the visit, and not a miss, because
  there is a place for it.

**Why:** the founder's first ten verified emails included two group-leader digests the engines
turned into eleven and one reports (every value rejected), a forecast read as a snow depth, and
parking, access and inflow facts the contract had nowhere to put — "use these emails to make the
corpus stronger, not just feed reports".

**Related:** D3, D186, D196, D200, A06d.

## D212 — The season checker announces an ice watch, never a season, one email a day (A06i)

**Decided (2026-10-06, founder, after the first real opening).** The checker's verdict is a
*monitoring window* — when we start watching the weather corpus-wide and when imagery is worth
starting — and nothing it says may read as a skating season or as ice (D3). Its staff emails:

1. **Ice Watch Has Begun** — the sentinels that fired, as a table of names and overnight lows (°F,
   with °C in brackets), the rule that fired, how many ordinary lakes froze that night, what changes
   now and what to expect next.
2. **Time to Start Satellite Imagery** — the first night a **sentinel** reaches the imagery line
   (20 °F by default), sent only if imagery has not been started.
3. **Winter Has Set In Region-Wide** — how many ordinary lakes froze, which, and that this measures
   air, not ice.
4. **Ice Watch Has Ended**.

**Never two on one day:** each fact is queued on the season row with what it measured, and the daily
tick sends the oldest if nothing went out that New York day. Recipients are unchanged: every active
moderator and admin, one message each.

**Why:** the first email (*"Skating season winter-2026-27 has begun"*, 4 October) went out on a 31 °F
night at two summit tarns with nobody skating, and said only *"Opened by: sentinel"* — nobody could
tell which sentinel, how cold, or what to change. A claim the data cannot support is the D3 failure
in a staff inbox before it is one in a skater's.

**Related:** D3, D149, D161, D213, [`phase-A06i`](./phases/A06i-season-watch.md).

## D213 — The watch's thresholds are versioned settings, previewed against every past season (A06i)

**Decided (2026-10-06, founder).** Every knob of the season watch — the floor date, the freezing
line, consecutive sentinel nights, the corpus and winter fractions, the imagery line, the thaw line
and run, the sample size, the sentinel and pinned rosters — lives in `seasonWatchSettings` as
versions; the highest is current and an admin saves a new one on `/admin/seasons`. Rules:

- **A season keeps the version that opened it**, copied onto its row: tightening a threshold in
  January cannot rewrite why October's watch began. Later facts (the imagery line, winter, the end)
  are looked for under the current settings, from the recorded opening.
- **Every edit is previewed** against every season back to 2016-17, through the same
  `evaluateSeason` the cron runs, using the lows the watch now keeps (`seasonWatchSeries`) and
  Open-Meteo's archive for seasons before it existed — beside admin-entered field dates (first and
  last skated), so a rule can be judged by how far ahead of real skating it fires.
- **A watch can be reset**: its row moves whole into `imageryIngestSeasonsSuperseded`, the weather
  sweep and live imagery stand down, and the next tick decides again under the current settings;
  the re-sent opening email names the notice it replaces.
- **Roster entries are water-body ids**, following merges to their survivor; the defaults still
  resolve by exact name and state when version 1 is seeded.

**Why:** the defaults (one night at or below freezing at any sentinel after 1 October) fire in the
first days of October nearly every year — 1 October 2025, 3 October 2026 — weeks before anyone
skates, and the founder wanted to tune them with Matt against evidence rather than by editing
constants blind. The preview is what keeps a stricter-sounding setting from doing the opposite of
its label.

**Related:** D3, D149, D212, [`phase-A06i`](./phases/A06i-season-watch.md).

## D214 — Live imagery runs from Convex once started: a six-hourly catalog poll, Fly cuts, an index built by listing (A06i)

**Decided (2026-10-06, founder).** After an admin presses *Start imagery*, Convex polls Earth Search
every six hours for new Sentinel-2 L2A and Sentinel-1 GRD items over the mask extent, selects them
with A06e's rules (moved to core) and queues each slot once, oldest first, at most 300 a poll — a
capped poll advances its window only to the newest pass it queued, so nothing over the cap is lost.
**One leased pump on a fixed 3-minute cron** is the only thing that touches Fly: it settles cuts in
flight against the manifests in R2 (one retry; exit zero without a frame is *empty*, non-zero twice
is *failed*), starts new ones only while imagery is running, up to `fan-out.sh`'s live-Machine cap
and with its exact Machine configuration, and backs off half an hour when Fly or the archive is
failing; a refused spawn spends no attempt, three in a row trip a breaker that reopens half-way
(one probe) after the backoff, and a timed-out spawn is left in flight rather than refused. A
second lease on a 10-minute cron rebuilds the index — `index/<season>.json`, and
`index/latest.json` on turnover — by listing the bucket, whenever a frame has landed. Admins
(not moderators) are emailed on a failure, a hit cap or missing configuration, at most once per
kind per day.

**Why:** a whole season cuts for about $1.50 of Fly compute (A06e), so the human-before-spend step
D149 kept guarded almost nothing and cost a terminal session every few days. A poll rather than an
orbit schedule because the moment that matters is when a processed granule reaches the catalog,
which lags the pass by hours to a day on no schedule. Convex rather than GitHub Actions because the
season row, the run history and the alerts already live there; what the cron cannot compute
(`ogrinfo`'s mask extent and empty-tile survey) is published once per mask bake as
`masks/<season>-search.json`. D148's condition holds: the Fly surface is one file (`lib/fly.ts`),
and the CLIs stay for past seasons.

**Why one pump on a fixed tick** (three review rounds of the build, 2026-10-06): separate
self-rescheduling spawn and reconcile chains multiplied, each sized its batch from its own reading of
live Machines — the overshoot `fan-out.sh` measured — and kept spawning after *Pause*; single pumps
that scheduled their own next run then kept finding new ways to lose, stack or wedge it. A fixed
cron tick cannot be lost or doubled, and one actor under a lease makes the cap, *Pause* and every
backoff a single check.

**Related:** D147, D148, D149, D213, [`phase-A06i`](./phases/A06i-season-watch.md).

## D215 — A chord bay re-derived against a moved shore keeps its water, and a jump waits for a moderator (D201)

D201 stores a bay as its mouth — two shore points, a `side` and a sagitta — and re-derives the
outline whenever the lake's shoreline moves (a re-import whose footprint changed, a merge, a
restore). The `side` is the moderator's click against the shore *as it was*; re-snapped to a new
shore, the mouth line can pass that click, and the bay becomes the rest of the lake. How far the
shore has to move is how far the click was from the mouth: a click deep in the bay survives almost
anything, one just inside the mouth flips on a routine refinement. Founder call, 2026-10-11:

- **The same water.** Each of the mouth's two regions is built into a bay exactly as a moderator's
  mouth would be — chord or bow, clipped — and the re-derivation keeps the one most like the bay's
  current outline (intersection over union: an outward bow makes the two builds overlap, so the
  share each holds is not enough), never the one holding the old click. The rest of the lake is kept
  only when it is more like the old bay; when the bay's own region cannot be built, the
  answer is that region's refusal. A fresh `side` is stored on the open water kept (off the mouth
  line, off any island), so the editor's click-based preview shows the same bay and saving from it
  cannot make the flip real; the ends stay as drawn. Where the clipper cannot measure overlap
  (near-coincident outlines), the old bay's own open-water point picks the region instead.
- **A jump waits.** A re-fit more than half again bigger or a third smaller than the bay was, or
  overlapping it less than half (it moved more than it stayed), is not applied unseen. While the old
  outline still fits the lake it stays, re-clipped. Where it no longer fits, the re-fit is applied
  only if it holds at least 80% of the old bay's surviving water (the old bay against the lake
  itself) — measured, and never assumed when the clipper cannot measure it — and otherwise the old
  outline fails as any unfit outline does. Either way the bay carries `mouthReview` (or, for the
  last case, `mouthStale`), shown in the editor — which draws the mouth over a re-fitted outline but
  not over a kept one; a review is cleared only by a moderator's mouth save, never by a later
  re-import. The re-clip and a restore read one rule
  (`chordRederivationPlan`), and write the mouth only when something changed.

A moderator's own mouth — drawn, edited, saved — still picks its side by the click: that click is
against the shore they are looking at.

**Why:** a refined OSM outline, a source swap (OSM / NHD / 3DHP disagree by tens to hundreds of
meters), a merge that adds an arm, a mouth point that re-snaps across a narrows, or a broken
relation in one fetch can each move a mouth line past a click. A bay that silently became the
whole lake would stamp every report on it; one that silently doubled would claim water nobody drew.
Dev had no chord bays when this landed (all 128 were drawn or seeded), so nothing was re-derived
under the old rule.

**Related:** D5, D201, A02 Decision 10, A09.

## D216 — The admin surface is organized by what an operator is doing, not by table (B01)

**2026-10-12, founder calls at the B01 kickoff.** Phase 07's `/admin` (D37) grew one nav item per
feature until sixteen pages sat side by side with no relationship an operator could read; the
dashboard counted four of a dozen queues, and the real workbench — the lake editor — was reached
only by hand-off. The surface is rebuilt as **eight modes**, each a task: Overview, Inbox, Corpus,
Body console, Machinery, Season, People, Instruments (`plans/phases/B01-admin-console.md` §5).

- **A feature adds a lane inside a mode, never a nav item.** The rail is the eight modes and stays
  the eight modes.
- **A person-filed item is Inbox; a machine-found item is Corpus.** Flags, access reports, corpus
  requests, place asks, drawn bodies and support tickets wait on a person and sit in the Inbox,
  whose goal is zero. Intake reasons, duplicate groups, chord re-fits, the ETL's leftover place
  names from the community's emails (loaded by a machine, nobody waiting) and the pre-ice pass are
  Corpus — a backlog with "done" semantics per task, not a queue to empty.
- **Every task completes where it is found.** A queue row opens its handler in the inspector. A
  geometry ask (draw a bay, place a landmark, approve a drawn outline) opens **the one body
  editor through a second door** — `/admin/body/$id?task=<id>` — which arms the tool, shows the
  ask in the banner, and returns to the queue on save. One editor, two doors; never an embedded
  copy.
- **Everything links.** A lake, a person, a run, a flag, an audit row is a link to its console
  page, and each console page lists what is asked of it.
- **The console takes the viewport** like the report console (A10-6, D206): one shell, a rail,
  resizable panes, a command palette, list keys, a status bar, in the same visual register. Desktop
  is the focus; **mobile is reachable everywhere and optimized nowhere**, the map editor view-only
  below `lg`.
- **Names** — Body console, People, Machinery, Instruments — are provisional and cheap to change.
- **Nothing is lost.** The plan's §1 table maps every lever that exists today to its new home;
  the old routes redirect until that table is all 🟢.

**Why:** the founder *is* the operator (D61), and "what needs me?" was unanswerable from the
surface as built. Organizing by intent is the only shape that survives the next feature.

**Related:** D37, D61, D179, D202, D206.

## D217 — Operator access control is a capability map, read by both the client and the server (B01)

**2026-10-12, founder call.** The admin-only line stays where D37 drew it — role-granting, PII
(support), the constants — plus what later phases added (imports, seasons; now Machinery). But the
line is encoded today as a list of route prefixes in the layout and a per-function `requireRole`
call, and the two disagree in places (admin-only buttons drawn for moderators; read queries behind
the write gate). The founder wants adjusting access to be easy going forward, so:

- **One capability map in `@skating/core`**: a named capability (`inbox.support`, `people.role`,
  `machinery.trigger`, `body.remove`, …) → the minimum role, with a comment saying why. The server
  gates a function by capability (`requireCapability(ctx, 'people.role')`, built on `requireRole`),
  the client asks the same map before drawing a control, and the rail hides a mode the caller can't
  use. A control the server will refuse for this role is **never drawn**.
- **Role model unchanged**: `member < moderator < admin`. The map is where the line moves when it
  moves; nothing else changes.
- A test holds every gated function to a capability in the map, so a new function can't gate
  itself ad hoc.

**Why:** two encodings of one rule drift (they already have). A map is one place to read the
policy and one place to change it.

**Related:** D37, D50, D57.

## D218 — Every job says where it runs; the console triggers what it can and shows the command for the rest (B01)

**2026-10-12, founder call.** No ETL runner in this phase — the corpus passes (`run-corpus.sh`,
`run-canonical.sh`, the archive and enrichment loaders) keep running on the operator's machine
against gigabytes of extracts. What changes is that the machinery is **visible and honest**:

- **A registry of jobs**, each with where it runs (`convex` cron, `convex` on demand, `local`
  CLI), its schedule or trigger, and its last run. A job Convex can run itself gets a **Trigger**
  in the console (the standing and recurrence rollovers, region stats, the analytics rollup, an
  imagery poll, a weather sweep, the catalog measure), with a dry-run where one exists. A local
  job gets **instructions**: the exact command, copy-paste ready, with the campaign id and flags
  filled in, and what to expect afterward.
- **Every run has a scope** — `full-canonical`, `single-source`, `enrichment`, `seed`, `rollover`,
  `archive` — stored on the row, so "a full re-import" vs. "a gap-fill from one source" is read,
  not inferred from `kind` and `label`.
- **Every run has a heartbeat and an event stream.** A loader that flushes progress stamps a
  heartbeat; a run silent past its interval reads **stalled**, never *running*. Events are
  timestamped lines a run page tails live, the Vercel-build-log feel; the local log file stops
  being the only record.
- **Crons are listed** — all thirty, with schedule, last outcome, next due, and whether the last
  window was missed.

A hosted runner (GitHub Actions `workflow_dispatch`, or a Fly machine reading archives from R2) is
a separate decision: it moves the ETL's credentials and its 100 GB reads off the laptop, and the
vocabulary above is built so it can land without a redesign.

**Why:** the founder wants to watch the machinery work and catch a pipeline going wrong; today the
only signals are a terminal that scrolled past and a row that says `running` after the process
died.

**Amended 2026-11-25 (B01-7a; the governor's ruling, not a founder call) — the scope gains
`derived` and `cleanup`, and the scope and heartbeat are built (D310).** None of the original six
fit the corpus campaign's passes that load no corpus of their own, so the vocabulary
(`IMPORT_RUN_SCOPES` in `packages/convex/convex/lib/enums.ts`) is eight:

- **`derived`** — computed from data already held, writing no third-party data into the model: the
  region masks (`build-region`), the offline landmark match, region stats.
- **`cleanup`** — brings the stored corpus into line with what a campaign decided, by demoting or
  folding rather than loading: the floor prune and `retire-absorbed`.

As built, the scope is `importRuns.scope: { pass, states?, complete }`, stated by the writer when
the run starts. `pass` is one of the eight; `states` the two-letter codes it covered, absent for a
pass that isn't by state (the floor prune walks the whole corpus); `complete` whether that was all
of what its pass covers — `false` for a subset of states, a resumed walk, or a merge missing a
catalog. **`complete` is intent, not outcome:** what a run achieved is still its `status` and
`coverage`. The heartbeat is `importRuns.progressAt`, **stamped by the server** at start, at each
progress report and at finish, never sent by a loader — a `running` row silent long past its
loader's flush interval reads *stalled*. Both fields are absent on every row written before B01-7a,
which reads as *not recorded*.

**Amended 2026-11-27 (B01-8, the founder's rulings; D340–D346).** There are **52** crons, not thirty
(46 intervals, 6 daily). The event stream is built in B01-8a as the run logger's own lines (D341),
the stall rule is twice and ten times a kind's expected gap (D341), and the cron list's record is one
table for every cron (D343).

**Amended 2026-11-28 (B01-8e, the founder's ruling 5).** There are **53** crons. Machinery's pages
press what they own (Weather's five, Imagery's poll); Health's *Run now* is six — the five daily or
hourly retries of parked work and the metrics rollup — under its own admin-only capability
(`machinery.crons`), each press one audit row and a recorded run. Every other cron is refused by
name: the corpus-wide reads, the record prune, the crons that tick within minutes, the actions with
no busy rule, the irreversible privacy jobs and the season-gated rollovers.

**Related:** D37, A06c §6.2, A06i, D214, D310, D356.

## D219 — A cost ledger: every third party, every day, in its own unit, with dollars where a rate is known (B01)

**2026-10-12, founder call.** Open-Meteo is metered today (calls and weighted calls per UTC day,
D158); nothing else is. The founder wants running costs for **every** third party, with stand-in
units where a dollar figure isn't derivable, and a place for the bills that arrive by invoice.

- **One ledger table**, one row per provider per UTC day: the **native units** (requests, tokens
  in and out, machine-minutes, bytes stored or egressed, emails sent, pushes sent) and, where a
  rate is known, the **estimated dollars** and the rate used. Metered rows are written by the
  meters (the existing Open-Meteo meter generalized; ORS; Anthropic from the extraction contract's
  usage; Fly machine-minutes from the imagery pump; Resend and Expo from delivery; R2 from the
  mirror; Convex and Vercel from whatever their APIs expose, else nothing).
- **Invoice rows** are typed in on Machinery: provider, period, amount, note — for the bills
  (Convex, Vercel, Clerk, Anthropic, Zed, …) when they come. Later; the table is shaped for them
  from the start.
- **Machinery reads it by provider; Season sums it by season.** Where a provider has only units,
  the console shows the units and says so; it never invents a dollar.
- **Nothing throttles on it.** The ledger counts (as the Open-Meteo meter does); the guards that
  exist (`POLL_CAP`, `MAX_LIVE_MACHINES`, the ORS circuit breaker) stay where they are.

**Why:** "what does a season cost" has one answer today (Open-Meteo call counts) and the real
spend is spread over nine providers.

**Amended 2026-11-28 (B01-8e, the founder's ruling 7).** ORS is metered per in-app drive-time request
in `externalApiCalls` beside Open-Meteo, and Health shows Open-Meteo, ORS and Fly machine-minutes in
their own units; dollars still wait for the ledger.

**Amended 2026-11-29 (B01-8f, the founder's rulings 2, 3 and 7).** The ledger is built as D360–D363
say rather than as one table of dollar rows: the meters keep their day rows in `externalApiCalls` (no
dollars stored), now with Resend (one per accepted email), Fly (machine time per UTC day, beside the
season counter) and R2 (bytes stored, a daily reading, inert until its read-only Cloudflare token is
set) beside Open-Meteo and ORS; Anthropic is invoice-only until the app calls it; Expo, Convex,
Vercel and Clerk usage stay unmetered (their invoices carry the units). An invoice is a provider, a
month and an amount, with an optional number and note — no period field, no link, no file.

**Related:** D158, D214, D35, D358, D360, D361, D362, D363.

## D220 — Season statistics are rolled up nightly per season, not computed at read time (B01)

**2026-10-12, founder call.** A season is `seasonOf(now)`, derived and never stored
(`packages/core/src/season.ts`); the ice watch (A06i) is the only season *record*. Computing the
season's reports, contributors, most-reported lakes, bodies activated and removed, POIs added and
fetch counts at read time would scan whole tables once a season; the founder chose the cheaper
shape: **extend Phase 07-2's `metricSnapshots` rollup with a season key**, computed nightly by the
existing cron, so the Season page reads a few hundred small rows. The change log comes live from
the indexed audit table and the run rows, bounded by the season's dates. **Which statistics:** the
founder picked **all of the plan's §10 tiers 1 and 2** (2026-10-12) — reports and posts by
vantage, contributors and new accounts, the most-reported lakes, bodies activated / demoted /
removed / restored / admitted, POIs added by operators and by the ETL, hazards filed / confirmed /
archived / merged, inbox throughput with time to resolution, bounties, external calls and cost
per provider, notifications pushed and emailed, photos and bytes — beside the tier-1 facts the
watch already stores.

**Facts vs. behavior (asked the same day):** statistics about *our own records* stay in-house —
nothing a third party observes can produce them, and shipping them out to query them back adds a
vendor, latency and a second source of truth, on a location app with minors (L12). *Behavior* —
sessions, screens, funnels, retention, search — is PostHog's (D29) when the alpha produces the
questions; the Season page's tier-3 slot links out to it rather than rebuilding its charts, and
Instruments gains a flags panel then. PostHog is not wired in B01.

**Why:** cost, and the founder said so; a nightly number is current enough for a season view.

**Related:** D212, D213, Phase 07-2's metric channels.

## D221 — Imported outlines are trusted; merge and sub-areas are the geometry levers (B01)

**2026-10-12, founder call.** Polygon editing — vertices, splits — is **deferred indefinitely**.
The body console's Shape tab offers **merge into** (`waterBodies.merge`, today reachable only from
the duplicates page) and sub-areas by chord and freehand (D201); it does not edit the lake's own
outline, and a body is never split into two. An operator-edited outline would need a mutation with
consequences (area, bbox, interior point, weather cells, sub-area clipping, D215's re-fit, and a
rule for surviving the next campaign), and no example yet needs it. **Trigger to revisit:** a
specific lake whose imported outline is wrong in a way merge and a sub-area cannot express.

**Related:** D5, D36, D201, D215.

## D222 — Discipline is permissions, suspension, ban and role; photos gain a moderation axis; flagging is a permission (B01)

**2026-10-12, founder calls.**

- **No mute, no shadow state.** The levers are the per-action posting permissions (D57), the
  bounty cap, suspend, ban (which locks sign-in), lift, and role grant/revoke (admin). *Blocking or
  restricting users from certain actions, or from signing in at all, is enough control.* The
  founder's earlier mention of "mute" is withdrawn.
- **Photos get `moderationStatus`** (visible / hidden / removed, audited, restorable) — the one
  flaggable thing with no lever. Takedown of a photo hides it everywhere it is attached.
- **Restore exists.** `setModerationStatus('visible')` has had no caller since Phase 07; the Inbox
  and People draw it.
- **Flagging is a per-user permission** (`canFlag`, default on), switched off from People with a
  reason, so one person cannot flood the queue; moderators are exempt.
- Two edges fixed with it: a lapsed suspension resets `status` to active on the sweep (today it
  only lifts at read time), and *Lift* is never offered on a deleting or deleted account.

**Related:** D32, D37, D50, D57, D62.

## D223 — The admin console's visual register: a field, not panels; grayscale ink; blue means a transient mode (B01)

**2026-10-13 and 14, founder calls**, after three compositions and two merges in
`skating-mockups/admin-variants/` (its README carries every pick and the renders).

- **A field, not panels.** No filled cards and no card borders; structure is thin rules, inverted
  slugs with a leader to an end square, an L-bracket on a chart, dotted row separators and space.
  Corner marks appear nowhere by default. One display word per page (the mode, the body's name,
  the winter), set in the page and never in the navbar. Tables are kicker heads over a rule with
  dotted rows; the audit feed is one live, infinite table that fades at its foot.
- **Neutral ink.** Grayscale with no blue cast. Accents only where the data means them: **ice** is
  water, geography and the ice watch; **amber** waits on a person; **red** will not recover
  without a person. For machinery that is the whole rule — red for a stalled run with no
  heartbeat or a failed job whose retries are spent, amber for late or retrying — because *failed*
  cannot read as "the cron will try again".
- **Blue is the color of a transient mode.** The task chip, the mode bar over the map, the ask the
  task belongs to, and go-mode's chips are ice; ordinary selection (a lane, a list row, a plate)
  stays white. Chosen after a side-by-side of white against blue on the Body console.
- **Temperature is one scale**, from the app's color plate: cold cyan, brightest under 20 °F (the
  good news), neutral gray at freezing, amber to orange above it. The sentinel matrix and anything
  else that colors a temperature use it; a low is never "warned" in amber.
- **Type.** Saira for everything typeset, Martian Mono for values; 14 px body, 12 px assistive,
  10 px kickers; the rail's names are 8 px Saira Medium at 10 % tracking under the icons
  (FontAwesome Sharp Light: tachograph-digital, inbox, cabinet-filing, map-location-dot,
  calendar-days, users, engine, sliders), which the founder checked in Figma.
- **The navbar lockup** is the season light on the left, the tape, a solid *Day n* badge on the
  right; every tick on the tape explains itself on hover, including last winter's first skate.
- **Keyboard.** No key chips on cards. `G` is a mode of its own: the page, the tape, the search,
  the avatars and the status bar dim, every destination shows its ordinary key chip turned blue
  with the spent `G` greyed and the finishing letter lit, `Esc` leaves. Keys look like keys
  everywhere, at one size.
- **The map.** The grid is hundredths of a degree, labeled at the edges, filling the panel; marks
  are glyphs in colored squares with a white bracket on hover, a straight leader to a padded slug
  over the name; the layer menu is pill toggles on plates with every key, open at desktop width,
  collapsing to toggles under about 600 px and never inside a mode; a mode's to-do is a numbered
  list aligned to the mode bar, with a real paste field.
- **Words.** *Bodies*, never *lakes*, wherever the thing counted may be a bay, a dammed river or
  the sea. The circuit (what feeds what, drawn as stepped traces between plates) lives on the
  Season page with uneven columns, not on the Overview.

**Why:** two earlier passes re-skinned the wireframe skeleton and read as a generic dark
dashboard; what the founder recognized in the reference boards was the void and the rules, not the
cards. The register is written down so the component sheet (deferred for now) and every later
page start from the same calls rather than from the renders.

**Related:** D3, D206, D216, [`phase-B01`](./phases/B01-admin-console.md) §6,
`skating-mockups/admin-variants/README.md`.

## D224 — An admin can show a clouded or clipped pass to skaters, per frame, from the Imagery tab (B01)

**2026-10-14, founder.** In scope for B01.

- A pass the cutter skipped (cloud over the threshold, a clipped footprint) stays drawn on the
  freeze-up stepper for everyone, short and dim with its reason — as today. An admin may mark it
  **shown anyway**: a per-frame, per-band override carrying who and when. The app then treats the
  pass as landable and keeps the cloud figure in the caption; the console draws its mark amber,
  names the blame beside the caption with a link to the audit row, and offers one action, *hide
  from skaters again*. Every toggle writes one audit row.
- **Where the thumb may rest.** Only with the Body console's *Imagery* tab open does the admin's
  thumb land on a skipped pass (so the frame can be judged before the call); with any other tab the
  dock behaves exactly like the app's stepper. The *Imagery* tab also carries the pass table —
  every pass this winter, its band, its cloud figure, and whether skaters see it and by whose call.
- Never a body-wide or season-wide rule, and never a changed threshold: the cutter's judgment
  stands; the override is one frame an operator has looked at.

**Why:** the cloud threshold is a heuristic over a whole footprint, and an operator looking at the
frame can know better — thin high cloud over a clear shore is the common case. Skaters lose
nothing, because the caveat stays on the caption (D84: the caption names what is on the map), and
the tab rule keeps the admin's own map honest by default.

**Related:** D84, D214, D216, D223, A06e §3.4 (the stepper's blocked stops).

## D225 — Reports are a mode of the console, and moderators keep their in-context controls (B01)

**2026-10-14, founder.** Reports are their own kind of thing: most never need moderating, and when
one does it is usually because another person asked. They get a **ninth mode, Reports**
(`/admin/reports`, rail between Inbox and Corpus, `G R`): lanes for recent, flagged, edited after
posting, contradicted by the weather (private), hidden or removed, and later auto-flagged; posts,
comments and photos as neighboring lanes. Its inspector shows the report, its photos, **its edit
history** (D205's `RevisionHistory`, which today exists only on public pages), its flags, its
thread, its author, and the levers: hide, remove, restore, lock comments, the person menu.

- **The in-context controls stay.** A moderator on a report, hazard, comment or profile in the app
  keeps the same levers layered over the skater UI (today's `ModeratorActions` and friends), now
  through the console's one reason dialog, with restore, and with the edit history beside them.
  Acting where you are and acting from a queue are both legitimate; they call the same mutations
  and write the same audit rows.
- **Who decides a flag.** A flag is decided in the Inbox; the Reports mode shows what the report is
  and what happened to it, and links there. One item, one decision, two views.

**Why:** reports are the app's core content and the thing a moderator most needs to *read* —
edits, photos, thread, author — which a flag handler sized for a decision can't hold. Keeping
the in-context levers means the console is where you go to work through things, not the only
place you are allowed to act.

**Related:** D3, D37, D205, D216, D217, D223.

## D226 — Every operator action can be undone; a reason is asked when an action takes something away (B01)

**2026-10-14, founder.** "Every action should have an undo, just to be safe" — except what is
meant to be permanent and destructive (finalizing an account deletion; purging storage after a
removal window).

- **Undo, twice over.** A toast offers undo for ten seconds after any action; after that, History
  lists every reversible action with its own Undo, Restore, Unmerge or Reactivate. An undo is a new
  action with its own audit row. A row whose effect was overtaken says so instead of offering undo.
- **What this adds.** Reactivate a demoted known feature; unpin an access alert (the server has
  `setOfficial(false)`; no screen offered it); restore hidden or removed content, photos included
  (D222); reopen a dismissed place name; restore a rejected user-drawn body to review (today's
  `RestoreGate` dead end); undo a merge (bodies, hazards) where the data allows — where it can't,
  the merge dialog says so before it runs.
- **A reason when something is taken away.** Hide, remove, decline, demote, suspend, ban, dormant,
  take off the map and **no public access** ask a reason; giving something back — confirm open,
  restore, unhide, unpin, reactivate, bring back — acts on one press with no reason. The
  public-access ruling on a body's public page follows the same rule, so ruling it closed there
  now asks why (today it takes no reason either way).

**Why:** an operator console used in passing will be misclicked, and a reason asked for every
action trains people to type "ok". Undo makes mistakes cheap; the asymmetric reason keeps the
audit log meaningful where it matters, on the actions skaters feel.

**Related:** D37, D202, D216, D222, D223, D225.

## D227 — Invoices in the cost ledger are edited by named people, not by a role (B01)

**2026-10-16, founder call.** "I (Teagan) should be the only user allowed to submit, modify, or
remove invoices from this ledger. I'm the only one developing / paying for things right now. This
may not always be the case, but the users who should be allowed to make these changes will always
be a select few."

**Refined 2026-10-17, founder call.** "Let's seed me as the person with invoice editing permission,
but let's add it as a row to the user profile page IF the user has been made an Admin (not
Moderator), modifiable only by admins who already have the permission to edit invoices. So
initially, only I would see the option to grant it to another admin. But if I grant it to another
admin, only then should they see the ability to grant it to other admins."

**Widened 2026-10-19, founder call.** The grant covers the whole ledger, not only its invoices:
"Yes to widening the permission, and yes backdated rates should reprice all days since. … All
admins should be able to view."

- **Can edit the ledger** — invoices *and* rates. A rate is versioned from an effective date (a new
  price is a new version, never an overwrite); one effective in the past **reprices every metered
  day since**, and the change's audit row records the days it touched and the dollars before and
  after. Every admin reads the ledger, its rates and both histories; an admin without the grant
  sees no form, no edit affordance, and — as below — nothing of who holds it.

- **A per-person grant**, `canEditLedger` on the profile, not a role: being an admin does not let
  you add, change or delete an invoice. It is one row of D217's map, `machinery.ledger` — the admin
  role **and** the grant (a capability row may now name a per-person `grant` the server and the
  client both read). The grant means nothing without the admin role. Everyone who can read the
  ledger (`machinery.read`) sees the invoices and their history.
- **A row on an admin's People page**, drawn only for a viewer who holds the grant: a holder gives it
  to another admin (no reason asked) or takes it (a reason asked, D226). So at first only Teagan
  sees the row; whoever Teagan gives it to sees it next. A moderator's or member's page has no row.
  An admin without the grant sees nothing of it — not the row, and not who holds it, on their own
  page or anyone's (founder call, 2026-10-18); the server leaves it off their wire.
- **Never no editor.** Taking it from the last holder who can still act is refused — a holder can
  step down only once another admin holds it, and the last holder can't be demoted out of admin
  until someone else is given it. A holder on their way out (D62) doesn't count.
- **A demotion clears it.** Moving a holder out of admin takes the grant in the same mutation, with
  its own audit row; a later promotion back, or the undo of the demotion, does not restore it — a
  holder gives it again on purpose.
- **Undo (D226).** A grant undoes to a revoke (asks a reason); a revoke undoes to a grant (no
  reason); only a holder undoes either. The grant a demotion cleared has no undo of its own.
- **Teagan holds it from the start.** No seed path for operator accounts exists (the first admin is
  set by hand, Phase 07), so an internal mutation seeds it by handle, idempotently, audited as the
  system: `ledger:seedEditor` — the founder is `@admin1` on dev (seeded at this phase's first dev
  push) and will be `@teagan` on prod (seeded after the founder's admin role at first init).
- **Invoices are editable and deletable** by a holder: selecting an invoice opens *Edit invoice* in
  place of *Add an invoice*; delete confirms. Every add, change and delete writes an audit row, and
  the ledger shows that history beside the form (D226: a delete undoes; a change undoes to the
  prior amount).

**Why:** the ledger records what the founder pays for; who may change it follows who pays, which no
role models. A grant only a holder can pass on keeps it to "a select few" without a code change
each time the few change.

**Amended 2026-11-13 (founder call, #108 review) — the secrecy is row-hiding, not an absolute.**
"Sees nothing of who holds it" above means the server never hands a non-holder a row that names a
holder: not the People row, and not the grant and revoke rows in any history read (`getAdmin`'s
recent actions, `listActions` by target, by actor and the unfiltered feed — all through
`withoutLedgerGrantsFor`). Two one-way leaks remain and are accepted: a non-holder may deduce that
a grant or revoke happened (History marks another row on that person *overtaken* by a row they
cannot see), and the last-holder refusal ("They are the last person who can edit the ledger…") can
name the holder to whoever triggers it. In the founder's words, "We all know each other anyway."
A review measures this decision against row-hiding — a holder-naming row on a non-holder's wire is
a defect; an inference from a gap or a refusal is not.

**Amended 2026-11-29 (the founder's ruling 9, B01-8f) — authors are named; dollars stay with admins.**
An invoice's or a rate's history names who added, changed, deleted or set it to **every admin** who
reads the ledger, holder or not: being named as a ledger row's author is not hidden, and the secrecy
above narrows to the grant and revoke rows themselves (still for holders only) and the People row. In
the other direction the ledger's own rows are hidden from anyone who can't read the ledger:
`withoutLedgerGrantsFor` drops the six ledger verbs (`add_invoice`, `change_invoice`,
`delete_invoice`, `restore_invoice`, `set_rate`, `withdraw_rate`) for a viewer without
`machinery.read`, since their metadata carries dollars and dollars never reach a moderator (D360).

**Related:** D37, D62, D217, D219, D226, D360.

*(D228–D231 are minted in Phase B02's tree and arrive when it merges.)*

## D232 — Colors are authored once, in OKLCH; every consumer's format is generated (B01)

**2026-11-06, founder.** "I don't want to use hex, I want to use OKLCH … We should translate our
colors to that format before we begin." And, from the same read: keep Paper in sync; this work
rides in B01, not its own phase.

- **`@skating/design` is the single birthplace of every design value**, seeded from the audited
  token set (`skating-mockups/admin-variants/THEME.md` + `tokens.json`, 2026-10-30). Primitives are
  authored in OKLCH; no raw color is written anywhere else.
- **Two axes, four maps.** Semantic tokens (one key set: `bg`, `panel`, `fg`, `fg1`–`fg3`, `acc`,
  washes, `scrim`, …) resolve by `data-surface="admin|skater"` × `data-mode="dark|light"` on the
  root. Density — type scale, row and control heights, spacing — rides the *surface* axis as
  tokens; it is never a separate theme or a user toggle.
- **Generated, never hand-converted:** CSS custom properties in `oklch()` for the web (supported in
  every current engine); TS theme objects for mobile with colors emitted as hex/rgba at build time,
  because React Native's color parser takes only hex, `rgb()`, `hsl()` and `hwb()` — no `oklch()`;
  the Tailwind theme wiring; and a **one-way push to Paper**, so the mocks follow code and can
  never drift silently. Code is canon.
- **Contrast is tested per map** (D34's `themes.test.ts` grows to four), computed from the OKLCH
  source so a ramp edit fails the suite before it ships.

**Why:** one place a color is born makes a re-theme a data change; OKLCH's perceptual lightness
keeps ramps, washes and the derived light themes honest in a way hex interpolation never was; and
generating the mobile and Paper forms makes "mobile moves to the new register" (the §1 fork,
2026-10-30) free instead of a parallel maintenance burden.

**Related:** D7, D34, D223.

## D233 — Relative units by default; pixels only where optics demand them (B01)

**2026-11-06, founder.** "Only text sizes and graphical elements like borders … in explicit pixel
sizes — everything else should be in ems and rems, so users can scale font size on-device and the
whole app's spacing and layouts will scale accordingly."

- **rem** for type sizes, spacing, gaps, control and row heights, layout widths and breakpoints —
  everything that should grow when the user raises their font size. The root font size is **never
  set**; the user agent owns it. The mocks' px values convert at the 16 px base
  (`--text-row: 13px` → `0.8125rem`).
- **em** for letter-spacing (already the mocks' habit) and for any inset that should track its own
  element's type size. **Unitless line-height** always — a ratio, never a length, so it inherits
  correctly.
- **px** only where scaling would be wrong: borders and hairlines, focus rings, radii, shadows,
  the map's strokes and other fixed-stroke graphics, and the 1–3 px optical nudges. These are
  drawing, not reading.
- Token names say which they are; the generator refuses a length in the wrong unit class.

**Why:** on-device font scaling is the accessibility path that actually gets used, and it only
works if the whole layout breathes with the text; a 1 px rule that fattens to 2 px at 200 % is the
tell of a px-everywhere codebase.

**Related:** D223, D232.

## D234 — Spacing is optical: a gap token measures content to content, never box to box (B01)

**2026-11-06, founder.** "Our standard gaps … enforced based on what things *look like*
statically, not based on the actual space their containers/touch-zones/etc occupy. … The visual
difference of pacing & aligning *content*, not *containers* is huge."

- **A spacing token states the visual distance between rendered content.** If the standard gap
  below a section chip is `1rem`, it is `1rem` chip-to-text whether the content is bare text or a
  padded clickable row — in the latter case the layout gap shrinks by the row's padding.
- **Two sanctioned mechanisms**, chosen per component, both keeping the arithmetic out of call
  sites: **bleed** — an interactive container carries negative margin equal to its own padding
  (exposed as one token pair, so `margin: calc(-1 * var(--hit-pad))` lives in the kit, once); or
  **expanded hit targets** — the layout box *is* the visual box and a positioned pseudo-element
  grows the touch area. Hand-tuned per-instance gap corrections are a smell; a component that
  needs one is a kit bug.
- **Text trims to its letterforms** where it abuts a measured gap: `text-box-trim` /
  `text-box-edge` cut the half-leading above cap height and below the baseline (Baseline newly
  available 2026-08: Chrome 133, Safari 18.2, Firefox 154; the degradation is a slightly looser
  gap, never a broken one).
- **Storybook is the instrument.** Spacing stories render the standard junctions (chip → text,
  chip → row, row → row, pane edge → content) and screenshot comparison measures content edge to
  content edge, so a padding change that silently widens a visual gap fails review.

**Why:** containers lie — padding, line-height and hit areas all pour invisible space into a
layout, and box-to-box spacing ships that noise to the eye. Measuring what is seen is more work
in the kit exactly once, and every composition inherits it.

**Related:** D223, D232, D233.

## D235 — PostHog wired: a named event contract, no PII, no replay, direct ingestion
**Decided** 2026-11-07 (PR #91). D29 settled *that* PostHog arrives and left *how* open; the
analytics half is now wired on web. Several calls shaped it, and most of them narrow what the
vendor's own setup wizard produced.

**The line against Sentry: Sentry owns everything about an error, PostHog owns counts.** D29 wrote
this ("Sentry owns native crash quality; PostHog owns product analytics") and the wizard crossed it
by enabling `capture_exceptions`, which survived the first pass of this PR before a comparison of
the two products turned it up (founder, 2026-11-07).

The duplication was the lesser problem. PostHog's exception capture is an independent
`window.onerror` / `unhandledrejection` hook that shares nothing with Sentry's pipeline, so it
never passes through `sentryPrivacyHooks.beforeSend` → `redactSentryEvent` — the thing that strips
coordinates, a home location, a date of birth, a bio and connected-account credentials out of an
error. One uncaught error would therefore have reached two processors under two different privacy
postures, with the weaker one invisible from the Sentry side. So PostHog captures no exceptions and
`PRIVACY.md` says errors go only to the monitor.

**`capture_exceptions: false`, not an absent option** — the first attempt at this simply deleted
the line, on the reasoning that absent and `false` behave alike. They do not: the SDK reads
`undefined` as *"ask the project's remote config"*, so deleting it handed the decision to a
dashboard toggle and enforced nothing. This is the general shape of the integration's defaults and
the thing to remember about it — **absent is not off.**

What that gave up — correlating a crash with the funnel the person was in — is available in the
other direction for free, and better: `posthog-js` ships `sentryIntegration()`, a Sentry event
processor that tags Sentry events with a link to the PostHog person. Not wired here, because it
would put a Clerk `userId` on Sentry events and nothing calls `Sentry.setUser` today, so Sentry
currently holds no user identifier at all. If it is ever wired: Sentry runs event processors
*before* `beforeSend`, so the integration's `sendExceptionsToPostHog` default of `true` would hand
PostHog `$sentry_exception` and `$sentry_tags` un-redacted — worse than what was removed. It has
to be `false`.

**Everything the dashboard could otherwise decide is stated in code.** Following the rule above
through the config turned up a family of options that default to remote configuration or to *on*,
several of which render PostHog-authored UI inside the app: `disable_surveys`,
`disable_product_tours` and `disable_conversations` are all `false` by default, with the dashboard
choosing whether anything shows; `disable_web_experiments` mutates the DOM from the dashboard and
defaults off only "while we're in BETA", by the SDK's own note. On this app that is a D3 problem
before it is a taste problem: copy nobody here wrote, rendered over a map of ice conditions, cannot
be held to "peer observation, never a guarantee", and it would arrive with no diff and no release.
All four are switched off, as is `capture_heatmaps` (pointer coordinates, dashboard-deferred).
Autocapture stays on per the founder's call, with clipboard capture refused inside it — what
someone lifted off a report is content, not shape — though that one is intent rather than a proven
lock, since the SDK merges remote autocapture settings and the merge order there was not verified
the way the other two were. None of these is a feature this app uses, so the cost is nothing and
the class of silent remote change is largely gone. Tests assert each one.

The same line settles the rest of the overlap. **Logs:** Sentry's are GA with trace context, so
neither PostHog's browser logs nor an OTLP exporter belongs here (both were dropped — see below).
**Web vitals and network timing:** Sentry's browser tracing already measures them at
`tracesSampleRate: 1.0`, so `capture_performance: false` is **pinned** rather than left unset —
its default is `undefined`, meaning "ask the project settings", which would have let a dashboard
toggle start a duplicate measurement with no diff and no review. The same shape as the replay
lock, and the second of the two options here that defer to remote config if left alone.
**Session replay:** both products have it, both are off, and L12 now has to pick *which* rather
than assume PostHog — Sentry already has the redaction pipeline D29 demands of replay.
**Pageviews** overlap harmlessly and stay: Sentry's navigation spans measure latency, PostHog's
pageviews count funnels, and deduplicating them would cost one of the two questions. One known
asymmetry, pre-existing and not introduced here: Sentry's DOM breadcrumb serializer puts
`aria-label`, `type`, `name`, `title` and `alt` values in the breadcrumb *message*, which
`beforeBreadcrumb` does not redact (it walks `.data`), so `Avatar`'s `alt={displayName}` can ride
into Sentry attached to an error even though `ph-no-capture` keeps it out of PostHog. It does not
serialize `textContent`, so the name *text* renders are unaffected.

**One PostHog project, with every event stamped `environment`.** Production, preview and local
traffic share a project — one set of flags, one set of dashboards — and `before_send` tags each
event with the deployment it came from so a preview click never sits in a funnel beside a real
skater's. The value comes from Vercel's own `VERCEL_ENV`, inlined by `vite.config.ts` as
`VITE_DEPLOY_ENV`; `import.meta.env.MODE` cannot stand in, because a preview build is a
production-*mode* build and the two would be indistinguishable. Stamped in `before_send` rather
than with `register()` because that path runs on every event — autocapture and pageviews included,
neither of which passes through the typed `capture` wrapper.

**Ingestion goes straight to `us.i.posthog.com`, and the reverse proxy was reversed.** A
same-origin proxy was the first choice — a tracker blocker drops a meaningful and *unmeasurable*
share of requests to a recognized analytics domain, and a biased sample is worse than a small one.
It was given up on review, for a reason worth recording because it applies to any future proxy
here: `posthog-js` sets no `credentials` option, so `fetch` defaults to `same-origin` and the
browser attaches this app's cookies — Clerk's `__session` among them, its path being `/` — to
every ingestion request, and a Vercel rewrite forwards request headers to the destination. That
hands a session credential to a third-party processor on every event, which is the thing
`sentryOptions.ts` already refuses in as many words ("No cookies and no headers, in either
direction. Both carry the Clerk session token"). A proxy needs a hop that strips `Cookie` first,
and that hop costs a billed function invocation per event; at alpha volume, blocker loss is the
cheaper problem. A second strike against the original form: Nitro's Vercel preset writes its own
`.vercel/output/config.json`, which can supersede `vercel.json` rewrites, and the failure mode is
silent — the SSR catch-all answers 200 with the app shell, the SDK reports no error, and every
event vanishes with nothing in any log. `VITE_POSTHOG_HOST` still overrides the host, so adding a
cookie-stripping proxy later needs no code change.

**Session replay is off at init, not off by configuration.** `disable_session_recording: true`
rather than trusting the project's dashboard toggle: a remote switch cannot start a recorder the
client never armed, so enabling replay is a code change that goes through review. That is the
right amount of friction for the one feature here that can capture a 17-year-old's screen. L12
stays ⛔ — replay still owes the `isMinor` gate, masking, and a `PRIVACY.md` revision, exactly as
D29 wrote it. `posthogOptions.test.ts` fails if the line is ever flipped.

**Identity is the Clerk `userId` and nothing else.** No email, no name, no person properties. The
population includes 16- and 17-year-olds (D41), this is a location app, and the minor-data posture
is one of the things still waiting on Q10. `/admin` already resolves a user id to a person, so
every analysis that wants a name can have one without PostHog holding it — and account deletion
has nothing to reach into PostHog for. The bridge also **resets** on sign-out and before an
account switch; without those a shared device attributes one person's session to another, and a
switch aliases two accounts into one.

**Events are a typed contract, never content.** Ten events in `apps/web/src/lib/analytics.ts`, each
with its property type. An event name is a schema read by charts that the call site cannot see: a
typo does not fail, it starts a second empty series beside the one the dashboard reads. Properties
are countable shape only — hazard type, photo count, whether a comment was a reply — never report
text, a note, a lake name, a coordinate, or any id. And never a condition of the ice: these record
what a person *did*, which is the only thing D3 permits an analytics event to claim.

**Autocapture stays on** (founder call), so questions nobody instrumented for are still answerable.
It is the one place this integration trades data minimization for optionality, and it is reversible
in one line if alpha volume turns out to matter. Two consequences of it are handled rather than
accepted:

- **URLs are scrubbed of their query strings.** `$current_url` and `$referrer` ride on every
  automatic event, and in development Clerk appends a `__clerk_db_jwt` handoff parameter — a
  credential. A `before_send` drops the query string and fragment from those and from the
  `$set_once` first-touch copies. Path segments stay, **ids included** (founder call): which lakes
  and reports draw traffic is worth being able to ask, and a path is not a credential. This is the
  analytics half of `sentryOptions.ts`'s `urlQueryParams: false`.
- **People's names are masked, places are not.** Autocapture collects the on-screen text *and the
  attributes* of what was clicked, so a display name inside a clickable feed card would reach
  PostHog — other skaters' names, 16- and 17-year-olds' included (D41). A `PersonName` component
  and `Avatar` carry PostHog's `ph-no-capture`, whose text collector skips a masked subtree when
  gathering an *ancestor's* text too. One component rather than a class at a dozen call sites:
  the class version holds exactly until the next component renders a name, at which point the
  published commitment in `PRIVACY.md` quietly becomes false with nothing failing. Lake and town
  names are **not** masked — they are places, and the notice discloses them.

  **Owed, and it is the predicted case arriving one PR later:** B01's kit avatar
  (`components/kit/avatar.tsx`, merged in #90) takes a person's `name` and puts it in
  `aria-label` on the root. Autocapture collects element attributes, and Sentry's DOM breadcrumb
  serializer lists `aria-label` among the five it copies into a breadcrumb message — so both
  processors would receive full names once that kit renders to a real screen. Nothing leaks today:
  the kit is Storybook-only, used by `top-bar-parts` and `rail-item` and no route. It needs
  `ph-no-capture` on that root before the admin console ships, and the same question asked of any
  kit component that grows a name.

**Flags land as a harness with nothing in it.** `backlog/posthog.md` expected flags to replace
`PROFILE_REVEAL_ALL` and `RECURRENCE_ADVISORIES_PUBLIC`; neither survived contact with the code.
`RECURRENCE_ADVISORIES_PUBLIC` is read only inside Convex, where `isPubliclyVisible()` stamps
`publiclyVisible` onto the row at write time — deliberately, because a client-side filter is
"admin-only if you don't open the network tab" — so a browser flag cannot reach it, Convex queries
cannot make network calls at all, and flipping anything would need a backfill to be visible.
`PROFILE_REVEAL_ALL` is client-side but its real protection is `profileRevealEnabled()` forcing it
off against the production deployment; a remote value is strictly weaker than a compile-time guard,
and mobile reads the same constant, so flagging the web half would leave one rule with two answers.
Both stay constants. A flag belongs in the harness when it is genuinely client-side, genuinely
wants flipping without a redeploy, and guards nothing a skater's safety rests on.

**Dropped from the wizard's output:** PostHog browser *Logs* (one lifecycle line per page load that
a pageview already covers, billed separately from events) and an OpenTelemetry OTLP log exporter
over the SSR fetch handler — four undeclared packages to emit two records per request that Sentry
already wraps and Vercel already logs, buffered through a `BatchLogRecordProcessor` that a frozen
serverless function silently discards. Server-side PostHog, if it is ever wanted, is `posthog-node`
in one dependency and brings server-evaluated flags with it.

**Unconfigured means absent.** No token ⇒ no provider, no init, no network, every `capture` a
no-op and every flag its fallback — the posture `lib/env.ts` already takes for the basemap and the
imagery archive. The wizard threw in development instead, which would have made a missing
analytics key a blank page on a field app.

**The project settings were brought into line with the code** on 2026-11-07, after an audit of the
live project (717021, US cloud) found three of them disagreeing with it. Web vitals and performance
capture were on, exception autocapture and surveys were `null` — the "absent is not off" state
again, this time in the dashboard rather than the SDK. All four now say `false` out loud. Product
tours, web experiments and `person_profiles` have no project-level field at all; the SDK pins them
and nothing in the project contradicts them.

Three more came out of that audit as founder calls rather than alignment:
- **Console log capture off.** `capture_console_log_opt_in` was `true`. Logs do not belong in
  PostHog at all here — Sentry's are GA with trace context — and the dashboard should not advertise
  collecting console output on a project whose code refuses it.
- **No location derived from the IP, which took two switches rather than one.**
  `anonymize_ips: true` was the obvious one and is set. It is *not sufficient*, and the gap is the
  kind worth writing down: PostHog's own documentation says that with client IP data discarded,
  "transformations like GeoIP enrichment and bot detection can still use the IP before it is
  discarded". A **GeoIP ingestion transformation** — enabled as a cloud default at project
  creation, chosen by nobody — therefore went on writing `$geoip_country_name`,
  `$geoip_city_name`, `$geoip_latitude` and `$geoip_longitude`. Latitude and longitude, on an app
  whose notice promises coordinates are never sent, to a population including 16- and
  17-year-olds. City-centroid rather than device, but a reader of that sentence would not draw the
  distinction, and should not have to. So the transformation is disabled too, and the accepted cost
  lands there: no country or city breakdowns in PostHog (Web Analytics' country, city and region
  tiles read `$geoip_*` and will stay empty). Geography stays answerable from the app's own
  reports, which know which lake someone skated.

  **And then pinned in code, because disabling it is a dashboard toggle.** `before_send` sets
  `$geoip_disable: true` on every event; the transformation checks that property and returns early,
  so the promise holds even if someone switches it back on. Same rule as `capture_exceptions` and
  `capture_performance` — anything this integration relies on is stated here, not inherited from
  the project. Worth knowing for anyone who re-reads the transformation: it carried a hardcoded
  private-IP fallback (`127.0.0.1` and `192.168.*` resolved to a Linköping test address), so on
  local traffic it was writing confidently wrong coordinates rather than none.

  Related and currently inert: `cookieless_server_hash_mode` is off, and when on it derives a
  session identifier from a salted hash of IP and user agent — so turning cookieless tracking on
  later is not the pure privacy win it sounds like.
- **PostHog's AI data-processing consent revoked.** Nothing on the project uses those features
  (AI observability was deliberately not configured), so the consent should exist because it was
  chosen rather than by default over minors' behavioral data. Two corrections to the first telling
  of this: it is a **US-cloud organization default**, not something the setup wizard set; and it is
  an **organization-level** setting that merely mirrors into the project payload, so no project
  write can reach it — `project-settings-update` silently drops the key. It is a UI toggle at
  *Settings → Organization → General → AI service providers*, and it stays owed until clicked.

Left standing and noted rather than changed: the replay retention period and recorder script the
wizard provisioned (inert while replay is off, and L12's business the day it clears), and the
wizard's starter dashboard, which is built on autocapture and will read empty. Two onboarding flags
also read as done without anything behind them — PostHog's own **Logs** product
(`has_completed_onboarding_for.logs`, `logs_settings: null`) and **LLM analytics**. Nothing sends
to either, because the SDK carries no logs config at all; but `capture_console_log_opt_in` governs
only the replay-coupled console capture, so "Sentry owns logs" is not something that one field
alone establishes.

**Related:** D3, D29, D41; the gate is L12; Q10.

## D236 — A test that reads the repo lives in an uncached task, not in a cached package

Four tests hold the plans docs to the code: `credentialsRegister` (every env var the backend, the
pipelines and both clients read is a row in `05` § 2), `dataModelRegister` (`06`'s map covers
`schema.ts`), `roadmapShape` (`07` matches its own template) and `planConventions` (the `§3.2`
convention, and every markdown link in `plans/` and `docs/`). Each reads the repository off disk at
runtime; all four lived in `packages/core`.

Turbo hashes a package's own files plus its dependencies' files. `@skating/core` does not depend on
`@skating/web`, so editing `apps/web/**` or `plans/**` could not invalidate `@skating/core#test`,
and Turbo replayed the last result instead of re-running the guards. On PR #91 a local `pnpm test`
reported *167 passed, Tasks: 15 successful* entirely from cache while CI, cold, failed
`credentialsRegister` on the same commit. The local green was not a green. The cache is not even
per-worktree: it lives in the main checkout's `.turbo/cache`, keyed off the git common dir, so one
poisoned entry is replayed to every worktree on the machine.

**The call, 2026-11-07:** the four guards move to a test-only `packages/guards` workspace whose
`test` task declares `"cache": false`, so it always runs. They are repo-wide invariants, not unit
tests of `@skating/core`, and the guarantee is now structural rather than maintained. Two rules keep
it so, both held by `turboCache.test.ts` in the same uncached task — so it can never be served a
stale pass of itself: the `cache: false` declaration stays, and no test in a *cached* package reads
above its own package root. The second is a lint on the source, not a proof: it reads a relative
climb in either spelling — one literal (`resolve(__dirname, '../../..')`, what all four guards use)
or one argument per level (`join(dir, '..', '..', '..')`, what the repo's other filesystem-reading
tests use) — and carries floors on the workspace and file lists so it cannot pass having examined
nothing. A `process.cwd()` base or an absolute path still gets past it. It catches the honest
mistake of adding the fifth guard beside the code it checks, not a determined one.

**Why not the two alternatives.** `globalDependencies` is correct and one line, but measured here it
discards ~189 s of cached work across 45 tasks on any `plans/` edit — in a repo whose plans docs
change constantly, that is most of the cache, most days. `$TURBO_ROOT$/…` globs in a package-level
`inputs` (Turbo ≥ 2.1, verified working on 2.11.5) scope it to `@skating/core#test`, but the union
of what these tests read is most of the repo, so the cache preserved is nearly worthless (~16 s
re-run on any docs edit), the glob list is a hand-maintained copy of what they happen to read today,
and it cannot express `git ls-files` at all — the same class of bug, one level up. The uncached task
runs in ~0.33 s, taking an otherwise fully cached `pnpm test` from ~0.36 s to ~0.68 s, and
invalidates nothing — so it is both the honest answer and the faster one. Because that third of a
second is paid on every run, `dataModelRegister` imports core's four vocabulary modules by path
rather than through the `@skating/core` barrel, which costs 3.03 s against 0.33 s for this package;
core's `exports` map is left alone rather than widened for a test's benefit.

**The cost accepted:** `pnpm test` can no longer report `FULL TURBO`, because one task always runs.
That is the point — the summary line now tells the truth about what was verified. D39's "one root
`turbo.json` defines the pipeline" already had one package-level override
(`packages/convex/turbo.json`, for codegen outputs); this adds the second, and the first whose
purpose is to turn a cache *off*. The reason is in the file.

**Related:** D39, D40, #91.

## D237 — The hazard-list caveat moves into the title's (i) tooltip (B03)
**Decided** 2026-11-06 (founder, Review 4 of the web mocks); recorded 2026-11-07. The audit's §9.3
rule — every hazard list ends with the standing no-alert line — put the same sentence under every
list on every surface, and the founder's design pass judged the repetition noise rather than
caution. The rule it traces to is D3's "silence is not an all-clear", and that rule stands; what
changes is where the sentence lives. A populated *Known hazards* list carries an (i) beside its
title whose tooltip reads "It's possible there are unreported hazards on this ice."; the **empty
state keeps its full sentence**, because an empty list is exactly where silence would otherwise
read as all-clear. The string lives in `packages/core/src/hazardCopy.ts` beside the other D3 copy,
so web, mobile and the console render the same words — one rule, one home. Mobile's lists adopt
the tooltip form when they are next touched; the copy module is shared from day one.

**Related:** D3, D240; B03 §1.1.

## D238 — The web at launch: signed in only, and what the web never does (B03)
**Decided** 2026-11-07 (founder). Two calls that bound the skater web rebuild:

**Q1, signed-out reading: gated at launch.** Everything but `/about` and the auth pages keeps
redirecting to `/sign-in`. A lake or report link sent to someone without an account dead-ends, and
that cost is accepted for now: public read would need its own consent surface for the risk
acknowledgment (D3 — a reader who never acknowledged the risk is reading safety-adjacent peer
observations), and mobile is gated the same way. Public read returns later as its own decision
with its own legal pass.

**Q2, the web/native split: the web never records a skate.** No on-ice alerting, no push, and no
offline capture beyond the report draft — all of that is the phone's (the recorder needs
background location; alerting needs to reach a pocket). D229 makes the first store listing iPhone
only, so narrow web is the Android path at launch — but the phone pass (row 9) stays the last
wave, not launch-critical: the row-9 scope is Explore, Latest and New report at 390 px, and it
lands behind the same PRs as everything else rather than being pulled forward.

**Related:** D24, D229, D3; B03 §6 Q1–Q2.

## D239 — An imported GPX track is fully trusted — temporarily (B03)
**Decided** 2026-11-07 (founder). D24's rule is that a *trusted* extent comes only from real
device GPS, because a GPX file can be drawn by hand. The founder's call for B03 is a deliberate,
temporary exception: an imported GPX is ingested as a trusted track (`provider: 'gpx'` beside
`native`, same validation, same rendering), because right now the imported track is a large part
of the product's wow and the early test users are not prone to meddling. **The obligation that
travels with this:** revert to seed-and-author-only (the track seeds the report's lake, day and
time and draws for its author alone) once Garmin or another native import path lands. The deferred
row in B03's roadmap entry holds that obligation; the provider check in `gpsActivities` cites this
number so the revert has one place to land.

**Build finding (2026-11-07):** the exception was already de facto live — A10-7's `TrackImport` had
been ingesting GPX as `provider: 'native'` on both surfaces since it shipped. This decision therefore
*labels* an existing behavior rather than enabling a new one, and the `gpx` label (plus
`backfillGpxProvider` for the old rows) is what makes the revert findable at all.

**Related:** D24 (and its 2026-11-06 amendment), L8; B03 §6 Q5.

## D240 — The skater analytics posture on top of D235 (B03)
**Decided** 2026-11-07 (founder Q4 answers; the dedupe shape found at build). D235 wired PostHog;
B03 adds the skater surface without loosening any of it.

**One pageview per page.** `capture_pageview: 'history_change'` fires on every search-param
navigation, and the B03 grammar (D242) puts tabs, sheets and queries in search params — so
`before_send` drops a `$pageview` whose query-stripped URL equals the previous one. The phase
doc's sketch said "whose routeId didn't change"; built literally that would also have dropped
`/water/a` → `/water/b` (same route, different page) and `/u/alice` → `/u/bob`, so the dedupe
keys on the URL, which is what "a search-param-only navigation" meant. Tabs, search and the sheet
carry their own typed events instead.

**The person-naming segment is masked; place ids stay.** `/u/<handle>` → `/u/:username` in every
URL property including `$pathname` and the `$set_once` initials. Lake and report ids are kept per
the founder call recorded in `posthogOptions.ts` — which lakes draw traffic is a question worth
asking; which *person* someone looked at is not.

**Every event says which surface and route.** `route_id` and `surface` ride as super-properties
(one rule for surface: `/admin` and below is the console); pageviews get theirs stamped in
`before_send` through a router-injected resolver, because the SDK's history hook runs before the
router resolves and the super-property would lag pageviews by one navigation.

**The taxonomy stays countable shape.** Thirty-two new `object_verb` events; buckets (query
length, GPX point count, unread count) instead of values; a test walks every event name *and*
every enum value against the all-clear/recommendation regex (D3). The hazard verdict values are
the author's own claims as labeled in the UI.

**Q4a: replay stays off at launch** — D29, L12 and the D235 init-lock all stand. **Q4b:
autocapture text is masked on skater surfaces** — clicked text there means usernames, report text
and lake names; key controls get `data-attr` names and the report body, comments, profile header
and map pane carry `ph-no-capture` regardless (lands with the shell and each composition).
**Flags:** `FEATURE_FLAGS` is a typed registry (`latest-text-search`, `latest-skater-filter`,
`gpx-import`); a flag never guards the shell, anything above the fold, or anything a skater's
safety rests on.

**Related:** D235, D29, D3, L12, D242; B03 §4.

## D241 — The theme preference is a cookie; next-themes retires (B03, amends D34)
**Decided** 2026-11-07. One stored preference for both surfaces, in a cookie (`gli-theme`) rather
than next-themes' localStorage. The vocabulary stays `@skating/design`'s `ThemePreference`; the
DOM contract follows the token sheet: `data-mode` is stated only for an explicit override, because
the emitted CSS already follows the OS when the attribute is absent — `system` is expressed by
*removing* it, never by a third value. The legacy `.dark` class tracks the resolved theme until
the old `/admin` UI retires (B03 §1.0), since the pre-B01 Tailwind styles and Clerk's appearance
have no media-query fallback. First paint: this Start version exposes no server cookie helper, so
instead of an SSR read the provider renders a blocking inline init script ahead of all content —
the proven next-themes mechanism, a constant with no interpolation — which settles `data-mode` and
`.dark` before the browser paints in every mode. The outcome D241 promises is "no flash, cookie as
the one store"; the mechanism can move server-side later without changing either.

**Related:** D34, D232–D234; B03 §2.2.

## D242 — The skater route grammar: old paths kept, state in search params (B03)
**Decided** 2026-11-07. **Keep every path the outside world already links to** — notification
targets (`/water/$id`, `/report/$id`, `/hazard/$id`, `/bounty/$id`), email links, mobile's
`skating://` mirror, `/u/$username`, `/post?body=`, `/hazard/$id?action=confirm`. New views become
search params on those paths (`?tab=`, `?act=`, `?post=`, `?band=`, `?frame=`), never new paths
that break old links; `/feed` → `/latest`, `/post?body=&edit=` → `?post=…&postBody=…`, and
`/notifications` → the bell, each redirect landing with the page that replaces it so the app works
at every merge. Every search schema is zod with `.catch()` defaults — a bad link degrades to the
default view. The root params (`?post=`, `?postBody=`) are validated on the pathless skater layout
route, never `__root`, so the report sheet can never open over `/admin` (§1.0). **Never in a URL:**
map camera, click coordinates, drawing geometry — they would leak into history, referrers, Sentry
and PostHog; the camera lives in the map store, sessionStorage only. **Q3: filters stay a saved
preference** (D166's store, wrapped not rewritten): the Explore map reads the same filters to dim
non-matching bodies, and a URL home would cut the map off from them. Latest's URL carries only the
transient view state (`report`, `q`, `skater`, `view`). Shareable filtered links are given up;
sharing a view means sharing the lake link.

**Related:** D166, D199, D240; B03 §1.

## D243 — The test clock is a pinned instant, not the runner's (amends D40)
**Decided** 2026-11-09. The cards' clock words are **calendar**-based: `panelTime`'s `daysBetween`
floors both instants with `setHours(0, 0, 0, 0)`, so "Today" and a row's `3 h` corner each require
the item to fall on the same *local date* as `now`. A fixture that backdates a live `Date.now()` by
N hours therefore stops saying "Today" once the runner's clock reads earlier than N:00, and says a
weekday instead. That turned CI red on #102 at 00:18 UTC with five failures in `GlobalSearch`,
`latestViews` and `ProfilePage` — none of them in the code that PR touched. The window is not
incidental: **7 PM–midnight Eastern is 00:00–05:00 UTC**, so a live-clock suite is green on the
founder's laptop and red on a UTC runner for the whole of an evening's work.

**Every fixture, story and calendar-asserting test anchors on `apps/web/src/test/boardNow.ts`** —
Saturday 16 January 2027, the boards' "today", which six files had already each re-derived.
`BOARD_NOON` is built from local parts, so it reads as noon in any zone; `BOARD_NOW_NH` is the
absolute instant for code that takes the zone as an argument. The date is **frozen, not "today at
noon"**, because weekday labels are asserted outright (`dayKicker(NOW - 3 * DAY, NOW)` is
`'Wednesday'`, true only when today is a Saturday).

**Pinning fixtures is not enough where a component reads the clock itself** — `GlobalSearch`,
`SkaterMapCanvas`'s label clock, Explore's `InViewList`. A pinned fixture against a live component
clock disagrees with it by months. Those tests call `pinBoardClock()`, which fakes **`Date` only**:
pinning the clock globally in `setup.ts` failed 118 tests (the sheet's IndexedDB, photo-pipeline and
reconnect suites drive real async work that a faked clock starves), and faking the timers in
`GlobalSearch` alone cost a debounce flake that passed in isolation and failed under full-suite
load. Pinning is about the *instant*, not the fake: `useFakeTimers({ shouldAdvanceTime: true })`
with no `now` — `SkaterMapCanvas`'s former state — leaves `Date.now()` live and is the same bug.

`packages/guards/src/testClock.test.ts` holds it: shared fixtures and stories may not read the live
clock at all, and no calendar-asserting app test may either unless it pins the clock for its whole
suite. It carries a reason per exemption, and floors so it cannot pass without having looked.

**A pinned fixture against a live component clock passes for the wrong reason, and then stops.**
`dayLabel` reads a *future* instant as "Today" (clock skew, by design), so `ProfilePage` — which
reads the clock at `ProfilePage.tsx:73` — went green on a 2027 fixture while the component sat in
the real present, and would have begun failing on **17 January 2027**. A fixture ahead of the
runner's clock is not a pinned test; it is an unpinned one with a two-month head start. Hence the
rule is "pins the clock", not "avoids `Date.now()`", and the pin must cover the **whole suite** —
one `it` setting its own instant says nothing about its neighbours, and `SkaterMapCanvas.test.tsx`
legitimately holds both a suite-wide pin and a per-test one (Greptile, #103).

**A pinned instant pins the clock, not the day** — amended 2026-11-10, after this decision's own
guard turned main red at `f5d070a0`. `accessFixtures`' `ACCESS_NOW` was a fixed UTC instant
(`Date.UTC(2027, 0, 16, 16, 52)`, Saturday 11:52 AM in Hanover) and `accessModel` labels its times
with `reportWhen` **without** passing a `timeZone`, so the weekday comes out of the *runner's*
zone. That instant is Saturday from UTC−11 to about UTC+7 and Sunday beyond it, so `reported Thu`
became `reported Fri` at UTC+11 — nothing to do with the live clock this decision is about, and
invisible to every zone the founder or a UTC runner sits in. So the rule has a second half:
**a fixture whose label reads the local date anchors on `BOARD_NOON`, built from local parts; only
a fixture that passes its zone explicitly may use `BOARD_NOW_NH`.** Choosing between them is
choosing whether the *day* is pinned, and pointing `ACCESS_NOW` at the absolute anchor preserved a
bug that predated the anchor entirely.

**Related:** D3, D40, D236; B03 §8.4.

## D244 — A row's corner counts hours across midnight (B03, amends D237)
**Decided** 2026-11-09. `ageLabel`'s hour branch used to require `diff < DAY` **and** the same
calendar day, so a report that ended at 11 PM read **"Fri"** to anyone looking at 12:30 AM —
ninety minutes old, cornered as though it were days old, on the one signal the card exists to carry
(D3: age is confidence, and a stale-looking fresh report understates what a skater knows). The
calendar condition is dropped: anything under 24 hours is counted in hours, whatever the date.

The day *words* stay calendar-true — `dayLabel` still says "Yesterday" and `whenLabel` still says
"Fri · 11:00 PM" for that same report, which is the honest answer to "which day". Only the corner,
whose job is the age, changed. Found while fixing D243: the midnight flake was pointing at a real
product bug, and `panelTime.test.ts` now pins the boundary deliberately rather than leaving it to
be sampled at whatever hour CI happens to run.

**Related:** D3, D237, D243.

## D245 — A saved put-in keeps a body active through the standing rollover (B01 review)

*Minted on the `fix/standing-putins-summary-sweep` branch as D228; renumbered on porting into B01,
because D228–D231 belong to Phase B02.*

**2026-10-17, founder call, reversing the put-in half of D177:** *"We should not make bodies dormant
if they have saved put-ins … we should change the logic."* The July rollover now keeps an active
body with at least one saved put-in, as it keeps a curated boost or a favorite.

**Why:** the seed (D177, option b) kept every body with evidence of *access or use*, and a put-in
was most of it — on dev, ~1,250 of the ~1,412 active bodies were kept on a put-in and nothing else.
D177's rollover counted only *use*, so the first live July would have shelved all of them: the seed
undone on a timer, a year after it ran, with no new evidence about any of those lakes. A way onto
the ice that we have saved is a reason to keep pushing a lake, and the rollover now agrees with the
seed that made the active set.

**What counts as saved** (`hasSavedPutIn`): a `visible` `putIns` row — an operator's `official`
marker, an `osm` launch from the access pass, a persisted `derived` one — that no moderator's hidden
coordinate suppresses (the `isSuppressed` rule every put-in reader applies). That is narrower than
the seed's test, which counted any `putIns` row, hidden ones included: a hide is a moderator saying
"not a way in", and a body whose every launch is hidden is not kept on them. Report-derived markers
are not saved (they are clustered from reports at read time); their reports retain the body while
they are inside the window. The read is one bounded index read per body (≤ 25 rows), like the
favorite probe beside it.

**The tally:** the rollover's dry run and its run row report `retainedBy` — the first reason that
held, in the order use, curated boost, favorite, put-in — so `retainedBy.put_in` is exactly the
bodies only a put-in kept. Run it dry before the first live July.

Unchanged: a put-in placed or imported on a dormant body still re-activates it (D177), and
`includedByRequest` still does not retain.

**Related:** D176, D177, D178, A06d, [`phase-A07b`](./phases/A07b-corpus-by-request.md),
[`docs/corpus-lifecycle.md`](../docs/corpus-lifecycle.md).

## D246 — The season page counts the active bodies the season's bake missed (B01)

**2026-11-11, founder call.** `/admin/season` carries a **bake staleness counter**: how many active
corpus bodies are missing from this season's imagery bake, with the re-bake command beside it. The
same comparison read the other way — bodies in the bake that have since gone dormant or been
removed — rides the same card, so one surface answers both "who is not getting imagery" and "who is
still getting it for free".

**Why:** the reveal masks and the search plan are baked once per season (A06i), and the cutter clips
against that artifact — so a body that joins or rejoins the corpus after the bake (an approved
*activate*, *admit* or *restore*) silently gets no imagery for the rest of the season, and a body
shelved after the bake keeps being cut. Both happened in the first live month: two unnamed ponds
near Mascoma went dormant in the 2026-10-16 inactivity sweep and were still being revealed a month
later, and the fix (PR #107's corpus pre-filter work) only holds until the next corpus change. The
counter makes the drift visible where the *Start imagery* button already lives; the re-bake stays a
deliberate act (`bake-masks --upload`, then `publish-search-plan` — the poll's interlock needs
both). Automating the re-bake was considered and declined for now: `bake-masks` is a local CLI
doing heavy geometry, so automation means a credentialed CI job, which is new infrastructure for a
drift this counter makes visible for a day's work.

**The read:** the bake sidecar already records its body count and the bake date; the counter needs
the active-corpus count at read time and the bake's member list for the two set differences. How
the member list is read (the `.fgb` is in R2, not Convex) is a build choice for the Seasons
workstream — a baked id manifest beside the sidecar is the obvious shape.

**Related:** D213, D214, A06i, [`phase-B01`](./phases/B01-admin-console.md) §5.6.

## D247 — A Post is never shown with none of its Reports; its restore takes chosen Reports with it (B01)

**2026-11-13, founder call** (the #108 review). D186 says a Post requires a Report, and the
Report→Post direction already kept "zero visible Reports ⇒ the Post is not shown" as a stored fact
(`derivePostVisibility`). The Post→ direction had a hole: a Post restore, or an undo back to visible,
stored the Post visible without checking any member would be.

- **The rule.** A Post is never stored `visible` unless at least one of its Reports is visible after
  the same mutation. One plan (`planPostRestore`) decides it for both writers, before anything is
  written.
- **A restore that would show it empty is refused with a message** — every Report was hidden or
  removed on its own, so choose at least one to restore with it; or, when every Report was deleted by
  its author, the Post can't be restored.
- **Restore takes a choice.** A Post restore accepts the members to bring back with it, in one
  mutation, each with its own audit row naming the Post and listed on the Post's row, so the
  restore's undo is the exact inverse. The chooser lists the Reports — what each is, why it is down —
  with nothing pre-selected: each takedown was a decision, and bringing one back is a conscious
  override. A Report brought back by choice and put down again by that undo stays down on its own
  decision; a plain restore never revives it.
- **Undo stays a pure inverse.** An undo that would show the Post empty is refused and points at
  Restore, where the choice lives; an undo never chooses.
- **Reports their author deleted never come back through a Post** (the 2026-09-21 call: people
  control what they shared). They are shown in the chooser, not choosable. A moderator's per-Report
  restore of an author-deleted Report is untouched by this decision.

**Why:** a visible Post with nothing in it is a card with no observation behind it — the feed's
index returns it and the card is dropped, so pages come back short — and a moderator restoring a
Post should not have to leave the flow to restore a Report first.

**Related:** D186, D226, [`phase-B01`](./phases/B01-admin-console.md) §7 (2026-11-13).

## D248 — An author's deletion is final; a moderator's verdict outlives the content; deleted content is erased after 30 days unless held; a filed request can be retracted until it is decided (B01)

**2026-11-13, founder rulings** (the #108 review), in the founder's words:

1. "Any author-deleted content should not be able to come back, no moderator should be able to
   restore it."
2. "If a user was being rude and their post/comment got restricted by a moderator, they shouldn't be
   able to delete their comment and thereby remove evidence of their bad behavior, which would
   influence future penalties."
3. An author's deletion is honored for real after 30 days "if no moderator action is taken during
   that time" — so a data dump holds what the person expects, a complaint that arrives after a
   harasser deletes their comment can still be assessed, and "people's mistakes don't live on for
   perpetuity."
4. "If a user reports an access issue, asks for a body to be included in the corpus, reports a body
   as not accessible to the public, or any of those kinds of actions, they should be able to retract
   them at any time (up until the action is determined/taken). So if they request a body and that
   body is added by a moderator, their request cannot be retracted."

- **Final — built in #108 (Part A).** Posts, Reports and Comments carry `authorDeletedAt`, set by the
  author's delete and never cleared. No restore, Post choice (D247) or undo brings one back, and no
  other verdict moves it; everything inside a Post its author deleted is withdrawn with it, a member a
  moderator removed earlier included. Deleting something a moderator already removed still registers
  as the author's withdrawal, and a comment's deletion is audited like a Report's or a Post's.
  Content withdrawn before the stamp existed is stamped by two backfills after deploy.
- **The verdict is the person's — built in the next PR (Part B).** A moderator's top-level hide or
  remove is kept with the person whose content it was (`contentVerdicts`) and stands until a
  moderator reverses it (a restore, an undo, or, on content its author has since deleted, an overturn
  that clears the verdict without bringing the content back). The author's deletion does not clear
  it; a moderator can record a verdict on content its author already deleted, which keeps it as
  evidence. Staff-only: it never reaches a skater-facing read or reputation (D17/D50 stay
  boost-only).
- **Erased at 30 days unless held — built in the next PR (Part C).** Held means a standing verdict or
  an open flag; a cleared hold erases at the later of the deletion + 30 days and the moment it
  cleared. Erased means gone, observation included — unlike account deletion's "erase the person,
  keep the observation" (D62), because here the author withdrew the item from the community. The
  clock is its own constant (`WITHDRAWN_ERASE_DAYS`), pinned equal to the account-deletion grace.
- **Retraction until decided — built in the next PR (Part D).** A request or report a person files
  for a moderator to decide can be retracted by them until it is decided or acted on, and is final
  once retracted, like any author withdrawal: a request while open, a flag while open or picked up,
  an access alert by its author while it is a live community claim (a moderator's pin is the claim
  acted on).

**2026-11-13, the founder's answers to the erasure's three open calls, and two more rulings:**

5. **A Report's erasure leaves its hazards.** A hazard drawn in a Report has its own life — other
   skaters confirm it, it may be a live warning (D3) — so it stays exactly as it is, with only its
   link to the erased Report removed; nothing about it may change in a way that reads as an
   all-clear. Its author withdraws it separately (ruling 7).
6. **The linked recording returns to the author's private recordings** — they deleted the Report,
   not the recording (in the data: the link goes both ways and the prompt is settled, which is D58's
   "not linked to a visible report", the predicate account deletion uses). **Point events stay**:
   they carry none of the Report's content, and removing them would penalize deleting.
7. **A hazard can be withdrawn by its author until another skater has said it is there:** "any
   hazard that has confirmations from other users shouldn't be able to be deleted, only hazards that
   are either disputed or have no interactions at all." Another skater's `still_there` or
   `healing_unsafe` counts as saying it is there; no votes, or only others' `fully_healed`, leaves
   it withdrawable; the author's own votes never count. A withdrawal says "never here" (the D65
   sense), never "healed": the pin goes as if not posted.
8. **An access alert's author's "it's open" wins.** The founder's case: a skater reports an unplowed
   lot, a moderator pins it, the skater later sees it plowed. The author's own `open` vote resolves
   the alert at once, pinned or not — `resolved`, it was true and no longer is, never `retracted` —
   releasing a pin with a history entry so the moderator who pinned it can see it and re-pin.
   Everyone else's votes work as before. The author's *retraction* ("it never existed") is still
   refused once a moderator has pinned; their *resolution* ("it's over") is always allowed.

**2026-11-13, two more rulings** (on what the build held for a call):

9. **A pin joined to other people's records is a shared record, and stays up.** A hazard folded
   together with other skaters' pins by merge, counted in a cross-season pattern, or made a
   permanent feature by a moderator can't be withdrawn by its author — the same principle as
   another skater confirming it — and the refusal says so in plain words.
10. **A past pin counts as acted on.** If a moderator ever pinned an access alert, its author can no
    longer retract it ("this never existed") even after the pin is released: a moderator confirmed
    it existed. It is read from the alert's history, not its current status (a pin a moderator
    undid does not count). The author's "it's open" stays available, as always — and both clients
    now offer it to the author on their own pinned alert.

11. **An alert its author retracted is erased after 30 days, like every other withdrawal:** "we should
    go with your recommendation here to follow the 30-day pattern." A moderator's own retraction of
    someone's alert is a moderator action, not the author's withdrawal, and is not on this clock.
    Other skaters' votes on an erased alert stay theirs. A moderator who cares about a pattern of bad
    claims keeps one as evidence the way content is kept: a retraction recorded on the withdrawn
    alert is a verdict on the author's record, and holds it until a moderator overturns it.

**Related:** D3, D17, D33, D50, D58, D62, D65, D73, D179, D186, D226, D247, [`phase-B01`](./phases/B01-admin-console.md) §7.

## D249 — The season's identity flips on 1 July; its Metrics window opens on 1 October, empty until then (B01)

**2026-11-13, founder calls** (the Overview's Metrics build and the B01-2 integration). "The data
season resets on 1 July, and only for data cleanliness; the season as any skater thinks of it starts
in late fall — the watch opens 1 October, and ice rarely comes before November." And: "We should
show empty new season state from Jul 1 -> Oct 1. The user should have to explicitly choose a previous
season in order to see its data."

- **Identity** is D63's: `seasonOf` flips on 1 July, and from that day the console shows the new
  season.
- **The window** of every season-ranged read and chart runs from 1 October through today, or a past
  season whole to 30 June — one rule, `seasonRecordWindow` in `@skating/core`, read by the server's
  reads and the page alike.
- **Between the two the window is empty**: each season-ranged block says when the record begins and
  nothing about the ice (D3). A past season is shown only when it is chosen, so every season-ranged
  read takes the season as an argument.

**Why:** the watch is what the dashboard shows, and a window opening on 1 July would chart three
months of nothing as though they were the season; keeping the last season on screen through the
summer would show old data under the new season's name.

**Related:** D3, D63, D220, [`phase-B01`](./phases/B01-admin-console.md) §7 (2026-11-13).

## D250 — Kudos are positive reactions; a helpful rating is one, and a thumbs-down never subtracts (B01)

**2026-11-13, founder call.** Reports keep thumbs up and down for helpfulness, and the door stays open
for social-style reactions on posts later, kudos being the easy starter. A thumbs-up (*helpful*) is a
kudos; a thumbs-down is not an anti-kudos and never lowers a post's kudos count.

- The console counts **positive reactions** by kind (`POSITIVE_REACTION_KINDS`, the
  `positive_reactions` rollup): today the helpful ratings in `reportRatings`. A later reaction kind is
  a new kind under the same metric, not a rename.
- A thumbs-down is never counted toward kudos, and never subtracted from them.

**Why:** a helpfulness vote and a social reaction are different acts; counting only the positive one
keeps kudos meaning "people liked this", and naming the metric for reactions in general lets the next
kind join without migrating a series.

**Related:** D50, [`phase-B01`](./phases/B01-admin-console.md) §7 (2026-11-13).

## D251 — A flag under review is still open, in every count (B01)

**2026-11-13, the governor's ruling at the Overview's integration** (the founder may overturn it). A
flag a moderator has opened but not decided — `reviewing` — is still open: it counts on the
Overview's Inbox card and heads row, Metrics' *Open flags* and *Oldest open flag*, and the
`flag_queue_depth` rollup. Every count reads one definition (`lib/openFlags.ts`).

**Why:** a flag someone has looked at and not decided still waits on a person; leaving it out made
the Overview and the rollup disagree about the same queue.

**Related:** D37, [`phase-B01`](./phases/B01-admin-console.md) §7 (2026-11-13).

## D252 — Discipline never leaves the ledger without an editor (B01, extends D227)

**2026-11-13, the governor's ruling** (the founder may overturn it). D227's *never no holder* holds
through discipline as well as demotion: suspending or banning the last ledger editor who can still
act is refused, with the same message a demotion gets ("They are the last person who can edit the
ledger; give another admin ledger editing first"). A suspended or banned holder can neither edit nor
pass the grant on, so a suspension strands the ledger exactly as a demotion would.

The rule is `disciplineRefusal` (`lib/peopleCan.ts`), which the suspend and ban paths, and the undo
that puts a suspension or ban back, refuse by. (It began as `refuseDisciplineOfLastLedgerEditor` in
`lib/ledgerEditors.ts` and moved into People's one rule for what may be done to a person, B01-4.)

**Related:** D37, D226, D227, [`phase-B01`](./phases/B01-admin-console.md) §7.

## D253 — A contribution is an original, top-level piece of data that still stands (B01)

**2026-11-13, founder call.** "My definition of a contribution is an original thought/piece of data
that is top-level discoverable within its domain. So like a report is top-level in the newsfeed, a
hazard is top-level in a body, a temporary blockage is top-level in a put-in. But a comment is just
chatter on a report that may or may not hold value." And: "reporting that a put-in or parking area is
temporarily out of commission or that a body of water isn't accessible to the public or things like
that absolutely should count as contributions."

- **Counts:** a report; a hazard; an access alert; a "not publicly accessible" report (the
  `no_public_access` flag on a body); a put-in a person added; a request about the corpus (add or
  activate a body); a proposed bay or landmark name.
- **Does not count:** comments, hazard confirmations and alert votes, ratings and kudos, photos (they
  belong to a report), and flags on other people's content.
- **Only while it stands:** an item its author withdrew or retracted, or a moderator removed, hid,
  declined or dismissed, does not count.
- Defined once — `CONTRIBUTION_KINDS` and `contributionStands` in `@skating/core` — and read by every
  contributors figure: Metrics' contributors and first-timers, the daily strip, the season's
  contributors and Coverage's per-state column, and the older `active_contributors` rollup. A report
  is dated by its skate's end (the date every report count uses), every other kind by when it was made.
  By state, only reports are attributed: the other kinds sit on bodies, put-ins and lots that can span
  states.

**Why:** a contributors figure answers "who is adding to what the app knows"; chatter and votes on
someone else's data are participation, not contribution, and a withdrawn item added nothing that
remains.

**Related:** D17, D50, D186, D248, D250, [`phase-B01`](./phases/B01-admin-console.md) §7.

## D254 — The sign-in record keeps the current season and one past season (B01)

**2026-11-13, founder call.** "One past season seems like it should be fine." `signInDays` keeps every
day from the previous season's 1 July on; a daily sweep (`analyticsRollup.pruneSignInDays`, riding the
client-signal prune, bounded per transaction) erases the rest. The `signed_in` day counts the rollup
already wrote outlive the rows.

**Why:** the record is one person's behavior; the current season's figures and a chosen past season
are what the console reads, and nothing reads further back.

**Related:** D33, D62, D249, [`phase-B01`](./phases/B01-admin-console.md) §12.8.

## D255 — A body's completeness is ten things, defined once (B01)

**2026-11-13, the founder's list** (Review 13). Ten things count, in this order: **outline, name,
access, depth, elevation, wind, put-ins, lots, landmarks, bathymetry** — the mock notes' twelve,
minus posted rules (optional: most bodies rightly have none) and weather sample points (they default
to the interior point, so every body has them). `bodyCompleteness` in `@skating/core` returns
`{ have, of: 10, missing }` in that order from the body's fields and three counts beside it; the pages
adopt it at integration, and storing it per body is a later server batch.

**Why:** two page builders guessed at it and guessed differently; one rule makes every page count the
same ten.

**Related:** D60, D72, D202, [`phase-B01`](./phases/B01-admin-console.md) §5.4.

## D256 — A write made through a script names the person and the script (B01)

**2026-11-14, the founder's ruling.** When a script or an agent makes a write as a person, the person
stays the actor and the audit row records what it was done through: an optional `via` on the row, the
tool's short name (lowercase letters and digits in hyphen-joined words, at most 40 characters,
`isAuditVia` in `@skating/core`). The console's History and audit feed read it as **"Teagan via
seed-destinations"**: the person's name, the word "via", no comma, the script's name in the mono face.
`CONVEX_RUN_AS` is the operator's own account, never just any admin's.

**How it travels.** A script writes as a person with `convex run --identity`, which needs the
deployment's admin credentials; `@skating/run-log`'s `convexRun` requires a `via` for every such
call, refuses one that fails the rule, and puts it beside the `subject` in that identity.
`lib/audit.ts`, the one writer of audit rows, copies the identity's `via` claim onto rows that have a
person as actor, and drops one that fails the rule. No mutation takes it as an argument.

**It is a label, never a permission.** Nothing reads `via` to decide anything, and the actor is still
the signed-in person, so a forged claim could at most relabel the forger's own row. Undo of such a row
behaves as any other; the undo's own row carries the undoer's marker or none. Old rows stay unmarked,
with no backfill.

**Why:** dev has three admin profiles, so "run it as the admin" was ambiguous, and every script-made
row so far read as the founder acting by hand. The row now says both who and how.

**Related:** D37, D80, D226, [`05-accounts-and-credentials.md`](./05-accounts-and-credentials.md)
(the seed operator row), [`phase-B01`](./phases/B01-admin-console.md).

## D257 — People reads a light row per person; flagged means the person or their content; a staffer's figures are defined once (B01)

**2026-11-14, the founder's rulings on the People pages** (boards 8.1, 8.2, 8.5, 8.6), and the build
call that carries them.

- **A stored row per person.** The lists read `peopleRows`, one light row per profile written only by
  `lib/peopleRows` from the profile at every write that moves a fact a list shows, never a page of
  `profiles`: a profile can weigh a whole document (its cached drive isochrones are polygons), so a
  page of fifty could pass a transaction's read limit. The lanes that are pure facts of the row
  (Everyone, Staff, Banned, Restricted, Leaving, Deleted) are counted in `peopleCounts`, moved with
  the row in the same transaction, so a count is the tally of its rows by construction; the lanes the
  clock moves (Suspended — still running — and Newest — the last seven days) are counted from the
  very index range their list reads; the queue lanes (Flagged, Appeals open) group the open queue
  their list reads. Appeals open is a support read (PII): a moderator's lanes lack it.
- **Flagged means the person or their content.** A flag names its subject at filing — the person, or
  the author of what was flagged; nobody behind a body — and the Overview's flagged figure and the
  People lane group the open queue by it, one rule.
- **A staffer's figures.** *Decisions* are the audit rows they made, minus their own skater actions
  (deleting their own content, resolving their own alert); *Time to decide* is the median, over this
  week's decisions on filed items (flags, requests, drawn bodies), from filed to decided — support
  tickets wait until their resolutions are audited; *Overturned this season* counts their decisions
  someone else reversed (an undo, or a restore or overturn that ended the verdict); *Staff since* is
  the grant row, *not recorded* when none exists. Moderators see them on an admin's page too.
- **The person's strip says *Reports*** — total, hidden, edited — beside a monthly kept-versus-hidden
  trend; months before the account existed are absent, not zero.
- **No "Restore all"**: restores stay one at a time. **No photo moderation** on People yet.
- **A reason only when something is taken away** (D226, made true at the writes): a lift, a restored
  right, a raised bounty limit and a promotion ask none and get a default reason, marked so History
  can leave it out; a demotion asks one, and an undo asks one exactly when it takes something away.
- **A deletion is never overwritten.** Suspend, ban and lift are refused on an account in its
  deletion window, being finalized or deleted, through the rule People's `can` reads, so a status
  write never overwrites a deletion and a lapsing suspension never unlocks one; the lapsed-suspension
  sweep (D222's) never touches such an account.

**Why:** the lists have to be safe to page at the worst a row can weigh, and every figure on the page
has to be the same number its list or its write would give.

**Related:** D3, D37, D50, D57, D62, D222, D226, D227, D248, D251, D252,
[`phase-B01`](./phases/B01-admin-console.md) §12.8.

## D258 — One failing item never blocks a recurring job (B01)

**2026-11-14, the server follow-up to the recurring-jobs audit** (B01 §12.8). Every cron-driven job
that walks a queue, laps a table or pages the corpus fails the way the erasure sweep does (D248): each
item runs in its own nested transaction under limits of its own (`lib/recurringWork`), the walk asks the
transaction's real metrics before each item, and a failure is counted by the one rule (`lib/attempts`
— a failure counts, progress clears, three in a row park, held is neither) and the walk moves on in
the same run. Work with a row of its own keeps its state there, because its due range must leave a
parked row out (the notification queue, the recorder's activities, the map-card refreshes); work
without one keeps it in `jobFailures`. A walk that laps a table keeps its place in `jobPositions`, so an
item that keeps failing, or keeps being kept, takes only its own turn.

- **A notification is sent only fresh: within twelve hours of when its row first fell due.** Past that
  it is expired — deleted, counted, never delivered — whether it was parked, retried or simply left
  behind by a flush that was down. The row's due clock is set once, when the row is written, and
  nothing moves it, nor its due time but for a failure (just past the run that tried it); a new event
  joins only a row whose clock has not started — unparked, still settling and due no later than the
  event would be alone, never one that has failed — otherwise it starts a row of its own, so an old row never makes a fresh event expire and a fresh event never makes
  an old row look fresh. A digest names each body once, however many rows carry it. A row from before this rule has no clock of its own: it is read by its
  earliest one (`createdAt` for an actor row, `flushAfter` for a report notice), never as fresh, and
  never takes a new event — a fresh event on it would expire with it — so the event gets its own row.
  (Not a one-time backfill: it could only stamp the same guess, and the code would need the branch until
  it finished; old rows drain within a day.) A
  parked notification is retried hourly, not daily, so a fault fixed within the morning still delivers.
- **"Newest" follows the content, not the row.** A digest links, for each lake, the report created
  last (`latestAt`, the report's own time) — never by a row's creation time, which a later event
  joining the row does not move, nor by when a notice arrived, since a fan-out page for an older
  report can land after a newer one's (a join moves a row's report only forward). A deadline never
  moves; which report is newest does.
- **A dry run writes nothing.** A failure is recorded or cleared only by a run that applies its
  decisions; a dry rollover's only write is its own run row, and it schedules nothing.
- **A fallback never repeats the read that failed.** A page is sized from its worst-case row in the
  first place (or bounded by weight); a page that still fails is retried smaller from the same place,
  down to one document, which always fits.
- **The orphan-photo walk owes; the photo settlement decides.** "Is this photo still shown anywhere"
  has one complete check — the settlement's (D248) — and the walk passes only what that check would
  keep without reading anyone's history (a Report's back-link, an access point).
- **What fails toward caution stays as it was.** A parked map card keeps what it showed, hazards
  included; a hazard whose weather refresh throws keeps its last multiplier; a rollover body that can't
  be decided stays active; a registry walk with failures prunes nothing.
- **Some work is counted but never parked**, because parking would stop what must keep going: the
  season watch's tick (all or nothing by design), a hazard's weather (the cadence gate spaces its
  tries), a state's NWS alerts, a registry walk's rows. For the walks that lap once a day (orphan
  photos, weather gaps), the lap is the daily retry, and parking is a marker the Machinery read shows.
- **Account deletion is never parked.** Each tick of the finalize and redaction sweeps takes its turn
  after the last one's and wraps, so a failing account delays nobody else's; how many accounts are past
  their date is on the Machinery read.

**Why:** the audit found jobs on main that one poison item blocked for ever (the flush, the prompt
sweep, the card sweep), one stuck already (the orphan sweep re-read the same oldest 500 photos), walks
that died at the same page every run, and sweeps that a pile of failing items would freeze — the
account deletion among them, a promise with a date.

**Related:** D3, D33, D62, D161, D248, [`phase-B01`](./phases/B01-admin-console.md) §12.8.

## D259 — The audit log reaches its bodies through a link table, not a field on the row (B01)

**2026-11-14, built in B01-3b.** A body's History read every target related to the body (each bay,
landmark, put-in, request, flag, lot) and their audit rows, one range each, then merged them: the read
grew with the body's relatives and was capped by how many targets it could visit, not by how many rows
the page asked for. The brief asked for an optional `waterBodyId` on each audit row. One row can
concern **several** bodies — an audit row on a lot concerns every body the lot serves — and a Convex
index can't range over an array, so a single field would drop all but one of them.

**The rule.** `auditBodyLinks` holds one row per (audit row, body it concerns), with the verb, whether
the row is on the body itself (`self`), and the row's time. `lib/audit.ts`'s `writeAudit` writes the
links beside the row, from the same resolver the library refresh uses (`bodiesOfTarget`); the
`auditLinks:backfill` job links the rows written before, oldest first, chained and budgeted, a row it
can't resolve counted and skipped. History is one indexed range per body in the merge chain
(`by_body_time`, `by_body_action_time` for a verb, `by_body_self_time` for the body's own rows),
merged newest first; `capped` means only that more rows exist than returned.

**Why:** the read's cost is now the page it returns, and a lot's row is in every body's history it
concerns. `moderation.listActions` keeps reading `moderationActions` by target; for a body nothing was
merged into, its rows equal History's body-only rows (tested) — History also holds the merged-away
bodies' own rows.

**Related:** D226, D256, [`phase-B01`](./phases/B01-admin-console.md) §12.8.

## D261 — An audit reason is at most 2,000 characters (B01)

**2026-11-15, the founder's ruling.** A reason a person types — or a script or job writes — into the
audit log is at most 2,000 characters, refused past that with a plain message ("A reason can be at most
2,000 characters."). The cap is enforced at `lib/audit.writeAudit`, the one place a row enters the log,
so no writer can miss it; rows written before are left as they are.

**Why:** an uncapped reason made every audit row's worst case the document limit, which every read of
the log has to plan for; and a reason is a line of accountability, not a document.

**Related:** D226, D257, [`phase-B01`](./phases/B01-admin-console.md) §12.8.

## D265 — A pressed save always reaches the body it was written for; its result names that body (B01)

**2026-11-15, built in B01-3e.** The Body console's first rule bound every write to the console that
sent it and dropped a save whose console had gone — a tab switch, another body, an uncached body
loading, leaving the Bodies area. A save the moderator pressed could vanish without a word, and a
receipt still showing after a switch read as the next body's ("Links saved", its Undo for another).

**The rule.** A draft — a pick, an open dialog, a typed reason — dies with its console. A **pressed
save** does not: it carries the body it was composed for and completes against that body wherever the
page goes. Every write goes through one path (`sendFor`), which always sends and refuses only a write
naming another body than its console's own (a missed reset). Whole-list saves queue above the
consoles, per body, in the admin shell; each names the list it was built on, and a list that moved is
re-applied on top or the queue says plainly that it couldn't be. **Every result names its body:** a
receipt is "Links saved · Mascoma Lake" (a `subject` on the shared undo receipt), so its Undo is
unambiguous on any page; a refusal is said in place while its console is on screen, otherwise in a
toast naming the body and what failed. A refused write is never taken for a landed one.

**Why:** a save is the moderator's decision, not page state; losing it silently is worse than saying
it landed elsewhere. Proved by a model-based test over navigation, late answers and other moderators'
writes: every pressed save sent exactly once to its body, none dropped, no draft travels, no result
unnamed off its console, nothing resurrected.

**Related:** D3, D216, [`phase-B01`](./phases/B01-admin-console.md) §12.8.

## D266 — A body is in a town when 25 m of its shoreline is; states and region follow (B01)

**2026-11-15, built in B01-3g.** Region membership, a body's towns, counties and states came from
three rules: the merge tested 256 sampled points against the state outlines, the import filled a
missing answer from the loader's `--state` tag, and the geometry facts read 13 sampled points. Seven
bodies outside the five states carried a state; a big lake listed a third of its towns.

**The rule.** A body is in a loaded town (a TIGER county subdivision) when at least 25 m of its
shoreline — every ring, clipped exactly, measured on the ground — lies inside it; a shore on a town's
edge counts for both sides; open water alone lists no town; a body with less than 25 m outside every
town and none holding 25 m is in the town holding the most of its shore. In region means in at least
one loaded town; states follow from the towns, counties from each town's GEOID. One function
(`@skating/core` `createReach`) answers it for the merge and the facts. The import takes `states`
from the record alone: absent throws, empty is out of region (a new body not inserted, a stored one
kept and named). A moderator's pinned towns (`moderatorTownKeys`) outrank the rule.

**Why:** the question is access from the land — whether a put-in can be in the state — so the founder
set the measure as shoreline, not reach; one rule on one layer means the merge, the import and the
console cannot disagree; a missing answer must fail loudly, never read as a corpus out of region.

**Related:** D48, D226, [`phase-B01`](./phases/B01-admin-console.md) *The region rule (B01-3g)*.



## D267 — The record sheet's levers and lists: one rule, each item once (B01)

**2026-11-15, the coordinator's rulings on the People record sheet's server (B01-4d).** The sheet's
four levers and three lists follow these rules, decided once in `lib/recordRules` (the writes refuse by
it; every read's `can` answers by it):

- **Restore** takes a reason only if one is given — a give-back (D226) — otherwise a default the row
  marks `reasonDefaulted`, on every row the restore writes. **Restoring what is already up is refused**
  and writes nothing — unless a decision still stands on it (a history rebuilt from before the record
  can leave one), which the restore ends: with no reason asked, a second press would otherwise write a
  second row.
- **Overturn** takes a reason only if one is given (the same default and mark), and returns when the
  words are now due to be erased. It is the one lever an erased comment's shell still offers: its
  words are gone, but a decision standing on it can come off the record.
- **Keep on the record** is its own write (`moderation.keepOnRecord`): a removal on the person's record
  (an alert's, a retraction), marked `keptOnRecord`, holding the content from erasure until a moderator
  overturns it. A takeaway, so a reason is required; refused on content its author still has up, and on
  content a decision already holds (nothing would change).
- **Reversed shows each item once, as its newest ended decision**: a hide that later became a removal
  is the removal, never also a Reversed hide. It rests on a stored flag, `contentVerdicts.superseded`,
  kept by every verdict writer and the replay. The founder has not yet ruled whether superseded
  decisions should also show; the predicate `isReversed` in `lib/contentVerdicts` is the one place that
  changes, with the index the reads range over beside it.
- **A Post its author didn't delete** answers Restore with *Open it to see what can be done with it* on
  a list row — its Reports decide between Restore and Overturn, and a page can't read ten Reports a row
  — and exactly in the item pane, which reads them.
- **The counts are their own read** (`contentRecord.recordCounts`); Standing stays the person page's
  `hidden`. A count that couldn't read every row is a floor (`capped`), never a guess.

**Why:** a lever drawn that its write refuses is a lie the page tells (D217); an item listed twice, or a
number that guesses, is the same lie in the lists.

**Related:** D3, D217, D226, D248, [`phase-B01`](./phases/B01-admin-console.md) §12.8.

## D268 — A server's refusal is never buried by navigation: always a toast (B01)

**2026-11-16, the founder:** server-side errors and refusals show as toasts, so they arrive wherever
the moderator is when they come; an issue is never buried by navigation. **And, asked again the same
day once the first footing had failed three times: "Always a toast."** The rule, for every admin
write in the console and on the Legacy pages: a write the server refuses, that throws, or whose send
fails produces exactly one toast, naming its subject and what was not changed ("Not saved · Mascoma
Lake" — "The ruling: …", "Not changed · ‹person›", "Not undone", a Legacy page's "Not saved"), in the
server's own words, that stays until it is dismissed. It is never also printed in place. A dialog
whose write is refused stays open with what was typed, to correct and send again; one whose write
landed closes; a dialog still disables its submit while its write is out. What stays in place is
what never reached the server — a form's own checks (a required reason, a length cap) and the page's
own notes ("another change is still on its way") — and the states of reads (loading, failed, nothing
recorded, a value), which are not a write's answer.

- **One write helper** (`said`, `components/admin/said.ts`) is the only code that reads a refusal's
  words, and it puts them only in the toast; its caller learns *that* a write was refused (`{ landed:
  false }`), never why, so no component has anything to print. `sendFor`, the pick store, the list
  queues, the People write paths, Undo and the Legacy net (`useSaidMutation`, which then throws a
  word-less `Refused`) all go through it. A guard (`packages/guards/src/adminWriters.test.ts`) holds
  the console to it: a direct mutation must be in its inventory, and no other file reads an error's
  message or draws a toast in the failure's tone.
- **The toast is drawn over everything**, a modal's scrim included, outside anything inert, reached by
  keyboard from inside a dialog (`F6`), announced once, dismissed by its own *Dismiss* (or Esc inside it,
  which never closes the dialog under it); it carries no Undo. The dock draws one plate at a time, as
  it always has: several refusals wait behind the front one and none is lost.
- **One dock at the app's root** (`AppToaster`), placed by surface, so the console's loading splash
  and the skater app draw an answer too; the skater surface draws its own toasts as well
  (`SKATER_SURFACE_TOASTS` is `all`, the founder's call of 2026-11-16).
- **The queues' owners outlive the splash** (the pick store, the list writers, Undo): ordering and "the
  latest press wins" are a separate rule, kept.

**Why:** a refusal said into a page that has gone is a write the moderator believes landed. The first
footing (said in place while the place that asked is still there, else in a toast) had to *predict*
whether the in-place words would be seen, and three predictions on #138 were three defects: a hook
mounted while its component drew nothing; a "drawn place" ref standing in for it; and a row whose
buttons a new read took away while its block stayed drawn, so a refusal was said into a row that
showed none. Saying every answer in the one place that is always there needs no prediction.

**Related:** D3, D226, D265, D267, [`phase-B01`](./phases/B01-admin-console.md) *B01-3m*.

## D269 — A moderator may not act on their own content (B01)

**2026-11-16, the founder's call (asked in B01-4d).** No one decides on content they wrote: a hide, a
removal, a restore, an overturn or a keep on the record of their own Report, Post, comment or hazard; a
pin or release of their own access alert; a ruling on a flag about them or their content; and every
undo of such a decision — rows written before the rule, where a moderator did act on their own
content, included (their undo is a decision on it too, so another moderator undoes it). One rule
(`lib/ownContent`) is asked by the record sheet's levers and writes alike (`lib/recordRules`), by the
Inbox's flag ruling, by the alert pin, and by the undo engine, so no lever or Undo is offered that its
write refuses; the lever shows the write's own plain sentence. Person writes aimed at oneself were
already refused (discipline, roles; a ledger grant to a holder), except stepping down from the ledger.

**Admins are bound too** (the founder, 2026-11-16: there are two more admins, and there will always
be more than one). No role is exempt (`OWN_CONTENT_EXEMPT_ROLES` is empty). It rests on one condition:
if the console were ever down to a single admin with no moderators, that admin's own flagged content
and their alerts would wait for a second staff member.

**Why:** a decision on one's own content is no decision — the record it writes is evidence only when
someone else made it.

**Extended 2026-11-20 (D289):** no staffer decides an ask or a flag they filed themselves either.

**Related:** D37, D217, D226, D248, D267, D289, [`phase-B01`](./phases/B01-admin-console.md) *B01-4f*.

## D270 — A write that changes nothing writes nothing; a refused write leaves nothing (B01)

**2026-11-16, the founder's call ("failed writes should not write to the log", on #125).** A person
write that would leave the person exactly as they were — a right set to the value it has, a bounty
limit set to the one in force, a ban or suspension with the same terms, a lift of an active account,
the same pinned towns — writes no audit row, offers no undo and answers `changed: false`, and the
console says nothing changed; role and ledger no-ops were already refused. A write that is refused or
throws leaves no audit row and no partial write (Convex rolls the mutation back; a guard holds every
People, record and alert writer to deciding before it writes the log). Rows written before that
changed nothing offer no undo, and an undo whose write would change nothing is refused.

**The whole effect, the mirror included.** A ban, suspension or lift with unchanged terms still
resends Clerk's lock or unlock (the mirror isn't tracked), with no audit row and no undo; and every
Clerk sync reads what Convex says before each request and after each answer, sending again when it
moved, so overlapping syncs end where Convex is.

**Content writes too** (as D267's restore of what is up): a hide or removal of what a decision of
that kind already holds, a pin of a pinned alert and a release of one that isn't pinned are refused
with a plain sentence and write nothing; a moderator's word on an alert retraction already held as
evidence writes no second verdict.

**A typed reason is normalized at the write** (`lib/audit.checkedReason`: trimmed, then held to D261's
cap; `typed()` and the person writes go through it), so a trailing space is never a change.

**A person's terms** are their status, its reason and a suspension's end. A ban or suspension whose
reason or end differs is a real change: audited, and what both the person page's status note and
their list row then show — the note dates, names and quotes the write that set the terms as they
stand, and the row's `statusSince` is that write's time (the founder's "Sure" to one reason after a
repeat ban). Rows written before this rule are stamped by the rows backfill. An undo of a terms
change puts the prior terms back whole — the reason on file included; the undo's own reason is its
audit row's, never the person's — and, like its redo, dates the terms anew.

**Why:** the log is a record of what happened; a row for something that didn't happen, or two places
giving two reasons for one ban, is the record lying.

**Related:** D226, D257, D261, [`phase-B01`](./phases/B01-admin-console.md) *B01-4f*.

## D271 — An undo puts back a write's whole effect, the record's included; a reason is one text however it is spelled (B01)

**2026-11-16, built in B01-4h.** A content write has two effects — on the item and on the person's
record — and its undo puts back both. A takedown that left the item as it found it (a hide of what its
Post's hide took down, with no decision of its own) still put a decision on the record, so its undo
takes that decision off and leaves the item as it was; it is offered exactly when that write lands,
read from the verdict rows, and its redo puts the decision back (a takeaway, so it asks a reason). A
restore that ended a decision on content already up is not undone: no write stands a decision on
content that is up, and the refusal says to hide it again. A takedown of what a decision of that kind
already holds is refused by the record's one rule (D267), which the lever and the write both ask.

Every audit reason — typed, composed or a plain string — is stored with its outer whitespace off, at the
one writer, and every comparison of reasons reads both sides that way, so rows written before still
match with no backfill. A person's words quoted inside a composed reason are checked where they are
quoted (`checkedReason`): the type holds `composedOf`'s fixed words to that, and a guard holds the
templates.

**Why:** an undo that leaves the record changed, or says nothing changed when it did, is the record
lying (D270); a reason that differs only by a space is the same reason.

**Related:** D226, D261, D267, D270, [`phase-B01`](./phases/B01-admin-console.md) *B01-4h*.

## D275 — Moderators read the sentinels' overnight lows; one named capability decides it (B01)

**2026-11-17, built in B01-2b.** The Overview's Home draws the Seasons board's *Overnight Lows at the
Sentinels* row (the founder, 2026-11-16), and moderators read it: `season.summary` widens from the
season's state at a glance to include each sentinel's overnight low this season, night by night, and
the two lines the row draws over them — the watch's freezing line and the imagery line. No other
setting and no other stored series reaches a moderator; of the ordinary sites, nothing. The founder:
"Totally fine."

The read (`sentinelLows.forSeason`) and the Home tab both ask one named constant,
`SENTINEL_LOWS_CAPABILITY` (`@skating/core`), so keeping the row to admins is one line —
`'season.read'` — and nothing else moves: the server refuses a moderator, the page never asks, and the
row is absent, as the Machinery card is. A test of each side flips it.

**Why:** the lows are public weather at three named summit ponds, with no person in them; the row sits
on the page every staffer opens. What stays admin is what tunes the watch — its settings, the sample,
the replay.

**Related:** D3, D212, D213, D217, [`phase-B01`](./phases/B01-admin-console.md) *B01-2b*.

## D277 — Clerk's ban lock is reconciled daily against Convex, and repaired only through the sync (B01)

**2026-11-17, built in B01-4k.** Once a day a job checks the two sets that could be out of step —
every profile Convex has banned must be locked in Clerk, every user Clerk has locked must be banned
in Convex — with no mirror state stored: Clerk's side (the harmful direction, first) is paged by its
own banned filter and creation time, Convex's by its status index. A mismatch is repaired by asking for a run of `clerkAdmin.setBanned`, the one
sender, which reads Convex before it sends and after every answer, so a reconcile that read a stale
value can never undo a newer change; it never locks someone active or suspended, never unlocks someone
banned, and leaves alone anyone being deleted and any Clerk user with no profile. A repair changes no
one's terms, so it writes no audit row and offers no undo (D270). Each run's counts are its log line;
each repair is counted on Machinery for a week and a run that repaired anything mails the operator
once — counts only, never a person. A dry run reads both sides and sends nothing.

**Why:** a sync that dies after Clerk answers, or a lost answer Clerk applies after its retry, leaves
a lifted person locked out of sign-in with no alert; a verifier per sync would cost a Clerk read per
status write and still miss the second case, while one bounded daily pass finds both within a day.

**Related:** D37, D38, D258, D270, [`phase-B01`](./phases/B01-admin-console.md) *B01-4k*.

## D278 — Trial Effect v4 in the manual 3DEP snapshot only

**2026-11-18, trial.** `snapshot-elevation` composes the existing per-attempt deadline, retry
schedule, and point concurrency with Effect. Keep the CLI, archive, RunLogger, and downstream
consumers as they are; no Effect types cross into core, Convex, or either app. Periodic disk
checkpoints still own resume, and a graceful stop aborts outstanding work and saves completed
readings. A hard kill still relies on the last checkpoint.

**Why:** a small plain-async helper would be enough for retry alone. This batch lets us evaluate
retry, deadlines, cancellation, and partial progress together, outside a shipped runtime. Keep the
trial only if those behaviors are easier to review and test than the worker loop it replaces.

**Observability:** opt in with `SCRIPT_SENTRY_DSN` for one aggregate, coordinate-free Sentry trace
per fetch batch. Pin the alpha SDK to the script; don't enable automatic request tracing or error
events, and keep RunLogger as the operator record for archive writes and interruption.

**Related:** D101, D104, D127, [`lake-depth`](../scripts/lake-depth/README.md).

## D279 — Trial an Effect schedule for WIND Toolkit retries

**2026-11-18, trial.** After D278, use Effect for one more fetch boundary: the manual wind
snapshot's cell-year request. Keep the four-attempt normal budget, the eight-attempt budget once
a 429 occurs, and both forms of `Retry-After` with the existing four-minute cap. HTTP refusals
other than 429 and 5xx still stop immediately, as do failed reads of an otherwise successful CSV
response. The CLI still owns serial pacing, RunLogger, and checkpoints. Keep Effect out of
`derive`, the archive, the apps, and Convex; this trial doesn't add Sentry to wind.

**Why:** this is a more demanding test of Effect than a fixed backoff. The budget depends on prior
responses, while the next wait depends on the current one. Compare whether that policy is easier
to read alongside deterministic tests of delays and mixed failures before adopting it elsewhere.

**Related:** D134, D278, [`wind-climate`](../scripts/wind-climate/README.md).

## D280 — Use Effect for the ORS approach request, not the route cache

**2026-11-18.** The manual access transform uses Effect to schedule the existing three
20-second retries on `429`. A router per run owns the three-`403` quota breaker. The CLI still
paces legs serially, owns its on-disk cache, and only replaces a cached routed leg with another
routed leg. A transient straight-line fallback must never become a cached answer.

**Why:** the rate-limit wait and the decision to cache a result need separate tests. Timing and
response classification can be exercised without spending the shared directions quota or running
the corpus transform.

**Related:** D87, D278, [`access ETL`](../scripts/etl/README.md).

## D281 — Stage direct archive downloads before replacing the saved file

**2026-11-18.** Direct bathymetry file transfers and the USGS 3DHP source ZIP share a scoped
download. Node streams and hashes the bytes; Effect owns abort and staging cleanup. Verify 3DHP
against its registry size; for other direct downloads, check the declared length when it describes
the saved bytes. Only then rename the staged file into place. Interrupted or failed transfers leave
the previous file and manifest intact. ArcGIS pages, the 3DHP clip step, and automatic retries are
out of scope. A hard kill can leave staging on disk but does not publish it.

**Why:** both lanes were streaming directly into the final path. A failed refresh could replace
valid bytes with a prefix while the old manifest still said the archive was complete.

**Related:** D278, [`bathymetry`](../scripts/bathymetry/README.md), [`water ETL`](../scripts/etl/README.md).

## D282 — Two derived facts stored by one writer each: withdrawal rows and a body's names

**2026-11-20 (B01-4m, B01-3u; founder call 6 of 2026-11-17).** Two figures the console read by
walking whole documents are now small stored rows, each kept by one helper beside every write of
what it is derived from, each held to its writer list by a guard in `packages/guards`, each built
for existing data by a paged backfill:

- **`contentWithdrawals`** — one row per item its author took back (a deleted Report, Post, comment
  or hazard; an access alert its author retracted with a time), dropped by the eraser (an erased
  comment's shell has none). It carries a stored `held`: whether a moderator's decision stands on
  that item — the same question the Deleted list asked of each row before — re-read by the one
  writer (`lib/withdrawals`) beside every verdict write. The Deleted list reads one index range of
  the unheld rows; the count is exact to 500 and says `capped` past it. The fifth People backfill
  (`peopleJobs:backfillWithdrawals`) builds the rows; the Deleted reads say `pending` until it
  concludes. A Post read as withdrawn only because every member was erased gets no row: the list
  never showed one.
- **`bodyNameLists`** — one row per body: each live landmark's id, kind, point and names, and each
  live bay's names, rebuilt whole by `lib/bodyNames` beside every write of a landmark's or a bay's
  names, kind, point, removal or body. Bounded at the write at 256 KiB by an estimate that never
  undercounts (about a thousand typical landmarks; a body near the 1,500-landmark cap always
  passes it); past it the row is `capped` and empty. A rebuild reads the body's rows by real size,
  to 4 MiB, and caps past that, so no rebuild (a writer's or the backfill's) reads a giant whole.
  Every rebuild in one transaction draws from one read allowance; one it can't cover is deferred —
  the row made `capped` at once, rebuilt in a transaction of its own — so a write never rolls back
  for the names list's sake.
  A list page of History checks the landmark undo's whole rule from it: a duplicate exactly, word
  for word. **A bay answering to an old name is a deliberate conservative answer on the list**: the
  undo is not offered there, and the line points to the landmark, though the single-landmark view
  may offer it — the bay's outline decides, and the list holds none (governor ruling, 2026-11-20:
  no stored outlines). The whole rule runs where one landmark is in view (the toast, its own
  history) and in `runUndo`'s write. A body with no row, or a capped one, keeps the spellings-only
  check on the list.

**Why:** both were reads that could not be both exact and bounded — a floor past a few heavy items
and erased shells counted, or a per-line read of up to 1,500 rows and every bay outline — and each
answer is a pure function of rows that a known, short list of writers changes. Storing it beside
those writes, rebuilt rather than patched, makes the read one bounded row (or range) and keeps the
answer the same on every path. A maintained counter was set aside for the count: it would add a
contended write to every withdrawal and verdict, where 500 small rows read in one call already
cover any realistic person.

**Related:** D226, D248, D267, D202, [B01 phase doc](./phases/B01-admin-console.md) *The two stored
facts built (B01-4m, B01-3u)*.

## D283 — The Inbox's colleague lock is decided-only; the flag status `reviewing` is retired (B01)

**2026-11-20, the founder's call** (asked at the Inbox's design, B01-5). An Inbox item a colleague
has **decided** locks for everyone else who has it open — "Sarah decided this" with when, what, and
the way back to the queue — and nothing else locks. There is **no claim**: no "Sarah is looking at
this", no presence-based lock that lapses after two minutes, no *Take over*. Two people may read the
same item; the first decision wins, and the second sees what it was. The lock generalizes what
`corpusRequests.reviewState` and `useReviewWatch` already do for the old landmark tool (a decided
request, named by who decided it) to every kind the Inbox lists, read off the item's own stored
decision.

**`reviewing` is retired.** Nothing has ever written it (B01 §2's diagnosis, item 9), and nothing
will: no claim exists to record. Its readers keep reading it — `lib/openFlags`, `lib/autoFlag`,
`lib/eraseClock`, core's `flagRetraction`, `moderation.listFlags` until the old flags page goes — so
D251's rule ("a flag under review is still open") stays true trivially and no count can disagree. The
enum member is **narrowed out at B01's close**, once a dev read confirms no row carries it (prod has
never been initialized); until then the schema keeps it, so the narrowing is one step with no
backfill.

**Why:** a claim lock is presence, and presence is wrong exactly when it matters — a moderator who
opened an item and walked away holds it until a timer runs out, and *Take over* turns a decision into
a negotiation. Moderation here is a handful of staff working the same small queue; a decision is the
only fact worth broadcasting, and the server already enforces it (a decided item's writes are
refused). A status no code writes is a trap for the next reader of the enum.

**Related:** D202, D216, D251, D269, [`phase-B01`](./phases/B01-admin-console.md) §7 (2026-11-20),
*The Inbox (B01-5, the design)*.

## D284 — Support has no assignee and no "in progress"; staff notes and outbound replies are audited (B01)
> **Amended by [D431](#d431--every-support-reply-can-be-answered-by-email-b06-amends-d284) (2026-12-14, B06).** Replies are no longer outbound only: each carries
> a per-ticket reply address, a person's emailed answer joins the ticket, and the footer stops saying
> replies aren't read. The first bullet is stale: replies send from `support@skate.report`, and
> the earlier sending domain is gone from Resend. The no-assignee rule and the audit trail stand.

**2026-11-20, the founder's call** (B01-5; the assignee half first said 2026-10-19). The console's
support lane builds **no assignee and no `in_progress`**: anyone pitches in, and a ticket is open
until someone resolves it. What a ticket gains is a trail: a **staff note** (seen only by staff with
support's read, D37's PII line) and a **reply by email** to the person who filed it, each an audited
action with its own undo — a note's undo removes it; a reply's undo cancels it while it is still
settling, and once sent it can't be unsent (History says so). Resolving and reopening are audited too,
so support joins the undo registry (§11's "outside the audit table today" row closes).

- **Replies go out from an address at the earlier sending domain**, the one Resend then verified,
  until a real domain is bought; the address is its own environment variable beside the
  existing sender's, registered in `05-accounts-and-credentials.md`.
- **Replies are outbound only.** A person's emailed answer is not threaded back into the ticket; the
  domain has no inbound mail on purpose. **Every reply's footer** says replies to the email aren't
  read and to write back from the app's Help (the founder's answer, 2026-11-20).
- **Existing rows keep reading.** `assignedToUserId` and the `in_progress` status stay in the schema
  for rows already written and are drawn as open; nothing new writes either. The old page's *Assign to
  me* goes with the old page.

**Why:** with two or three admins, an assignee is a claim (D283's reasoning) and `in_progress` is a
second "open" that every count has to remember. What was missing was not ownership but a record:
today a ticket is assigned and resolved with no audit row, no note and no way to answer the person.

**Related:** D35, D37, D38, D226, D283, [`phase-B01`](./phases/B01-admin-console.md) §7 (2026-11-20).

## D285 — A skater who asked hears the answer, and an alert's author hears a retraction: one notification type, through the settle queue (B01)

**2026-11-20, the founder's call**, closing §11's call 3 (2026-10-14) and reversing D179's deferral
("not a notification type … deferred"). A person who filed **any of the seven request kinds**
(`activate`, `admit`, `restore`, `contest_access`, `takedown`, `name_bay`, `name_landmark`) or **drew
a body** hears the decision — approved, declined with the moderator's note, a drawn body approved,
rejected or merged into a known body — in the in-app notifications page, by push, and by email, under
the person's own toggles. Every asker a decision closes hears it (siblings included, D179's "one
decision answers all four"). **Access reporters already hear** through the flag verdict
(`content_flag_resolved`), and nothing about that changes.

**Amended the same day (the founder's answer to the design's fork 9):** **an access alert's author is
told when a moderator retracts their alert**, as the Inbox's board 2.6 draws — a second kind under the
same type, through the same settle queue, so an undo inside the window cancels it. Never for a verdict
recorded on an alert its author had already retracted (they withdrew it themselves), and the message
names the alert, not the moderator's reason. The type is named for both: `moderator_decision`, its
toggle "A moderator decides something I asked for or posted" (wording for the copy pass), with two
queue kinds, `request_decided` and `alert_retracted`.

- **One new type** on the A08 pipeline, with its own preference toggle (D16's one-to-one mirror) and
  email-eligible (a decision is worth an email, as a flag verdict is).
- **Through the settle queue** (D169, `SETTLE_MS`), re-read at flush: the decision must still stand
  as it was made. An undo inside the window cancels the message; after it has gone out, an undo
  changes the state and sends nothing on its own (§11).
- **What it says is the decision, never a verdict on the ice** (D3): "approved", "added to the map",
  "declined — ‹note›", "taken down", never "skateable" or "safe".

**Why:** a request is a question a person asked a moderator; silence after a decision reads as being
ignored, and the drawer's read-back (D179) only reaches someone who goes looking.

**Related:** D16, D167, D169, D179, D202, D226, [`phase-B01`](./phases/B01-admin-console.md) §7
(2026-11-20).

## D286 — A link to a console mode that isn't built is drawn, and says "Coming soon" (B01)

**2026-11-20, the governor's pick between two the founder offered.** Where a board draws a link into
a mode the console doesn't have yet — *Open in Reports →*, a *History →* that names Reports, Inbox
zero's *Corpus →* and *Machinery →*, the Stefan estimate's *How it is calculated →* to Tuning (D288)
— the link is drawn exactly as the board draws it and is
**unavailable**: it stays focusable, says **"Coming soon"** on hover and focus (a tooltip) and on
press (a toast), and does nothing else. It reuses the console's existing pattern for unbuilt tools
(the kit's `UnavailableButton`, whose words for a tool are "Not available yet"); a mode that isn't
built yet is the one place the words differ. When the mode lands, the link goes live and the words go.

**Why:** a link left out makes the board and the page disagree, and the page reads as finished when it
isn't; a link to a 404 is a dead end. One honest, consistent sentence keeps the layout the founder
reviewed and tells the operator the truth.

**Related:** D216, D223, [`phase-B01`](./phases/B01-admin-console.md) §7 (2026-11-13, ruling 6;
2026-11-20).

## D287 — The dev inbox seed files through the real mutations as fake people named "Test-…", who are never mailed, pushed or synced to Clerk (B01)

**2026-11-20, the founder's call**, lifting the hold of 2026-11-17. The dev seed (B01 §8 §2) may
create **fake users**, and **every fake user's last name starts with "Test-"** ("Ada Test-Lindqvist"),
so no screen, export or count can mistake one for a person. They have profiles and no Clerk account:
the seed files their flags, asks, alerts, drawn bodies and tickets through the same public mutations a
skater's app calls, signed as them, so the Inbox is designed against exactly what the real paths
write.

- **Never contacted.** A fake person's notification toggles and channels are off, and every sender
  that reaches outside Convex — Clerk's ban lock and its daily reconcile (D277), account deletion's
  Clerk delete, the email fallback lookup — skips a fake profile by one predicate, so seeding a
  suspension or a ban never calls Clerk and never pages the operator.
- **Dev only, idempotent, and clearable.** A second run files nothing new; a clear removes every row
  the fake people wrote and every row written about them, then the people.

**Why:** every person-filed queue is empty on dev (B01 §2, item 10), and the Inbox, the People record
sheet and the status-terms backfill (Pe26) can't be checked against nothing. Real mutations keep the
seed honest; a surname no real person carries keeps it from ever reading as one.

**Related:** D33, D62, D256, D277, [`phase-B01`](./phases/B01-admin-console.md) §7 (2026-11-20).

## D288 — A moderator sees the Stefan thickness estimate beside a flagged ice claim, labeled as a model's figure (B01, amends D160)

**2026-11-20, the founder's answer** to the Inbox design's fork 4: *"Let's still show it, but make it
clear that estimate is the Stefan thickness (with an eventual link to the Tuning page with that
function explained)"*. D160 shipped the estimate as a dark calibration instrument that "never feeds
anything". This amends it in one place and no other.

- **What it now permits:** on the console's Inbox, in the handler of a flag on a report (board 2.1,
  *That night, at the body*), the Stefan thickness estimate for that report's body and skate day,
  computed exactly as the Ice calibration instrument computes its *predicted* figure (the same 60-day
  window, coefficient and thaw and minimum-cold refusals, one rule in `lib/stefanWindow.ts`), labeled
  **Stefan thickness estimate** with a sub-line that it is a model's figure from air temperatures
  only, context and not a verdict, and a link to the page that explains the function (Tuning, not
  built yet, so *Coming soon*, D286). The read is staff-only (`content.read`); a refused estimate says
  why ("Too much thaw in the last 60 days for the estimate").
- **What it still forbids:** any skater-facing payload or surface; any automatic use — no score,
  ranking, lane, auto-flag, decay, trust or decision reads it, and nothing stores it; any wording that
  makes it a verdict ("thick enough", "safe", "solid", "the report is wrong") or puts it in a sentence
  with the claim as a comparison. A moderator weighs it with the reports around it and the weather;
  the figure itself decides nothing.
- **Graduating it anywhere else** still needs its own decision (D160's third guardrail stands).

**Why:** the moderator ruling on "black ice, 3½ inches, held fine" in early October is better served
knowing what the cold could have grown than guessing, and D160's own reason for keeping it dark — that
a reader takes inches as a safety verdict — applies to skaters, not to staff who see it labeled for
what it is beside the community's own measurements.

**Related:** D3, D150, D160, D226, D286, [`phase-B01`](./phases/B01-admin-console.md) §7 (2026-11-20),
*The Inbox (B01-5, the design)*.

## D289 — Staff change the corpus directly; the Inbox is for what skaters file, and no staffer decides what they filed (B01, extends D269)

**2026-11-20, the founder's answer** to the Inbox design's fork 12: *"If we want to make a change
without going through the request flow with the other's approval, we can just make the change
manually in the admin dashboard, which is how we'd probably do it anyway. Admin dashboard
modifications should not go through the Inbox"*.

- **No staffer decides an ask or a flag they filed themselves.** Every Inbox verb on an item one of
  whose members the viewer filed is refused, by the same rule the lever asks (`lib/inboxRules`) and
  the write enforces, with a plain sentence; another staffer decides it. It extends D269 (no decision
  on your own content, or on a flag about you) to what you asked for; admins are bound too.
- **The principle:** staff change the corpus directly in the console — the Body console's tabs, a
  merge, a ruling, People's levers. The Inbox is the queue for what skaters file; a staffer who wants
  a change makes it, and doesn't file an ask for a colleague to approve.
- **Asks a script filed are not Inbox items** (the governor's ruling, 2026-11-20, from D216 and this
  decision). `corpusRequests.seedBayRequests` files the corpus's destination bays as asks under a
  staff requester. `waterBodyRequests` gains an optional `origin` (`app` | `seed`; absent reads as
  `app`), written `seed` by that function and backfilled on the rows it already wrote. A seed-origin
  ask files no Inbox item and counts in no lane and not on the Overview's Inbox card; it stays
  decidable where it is today (the old editor's bay queue, the Bodies preview's asks) until Corpus
  (§4) takes it; and the own-filing refusal above doesn't apply to it — no person asked, so any staffer
  holding the capability decides it.

**Why:** a decision on your own ask is no decision — the same reason as D269 — and a second path for
staff changes (file, then approve) would split the audit trail of one act across two rows and two
people.

**Related:** D37, D216, D217, D269, [`phase-B01`](./phases/B01-admin-console.md) §7 (2026-11-20).

## D290 — Winter region-wide sets in on 10 of the last 14 nights, and can end (A06i)

**Decided (2026-11-20, founder).** A **winter night** is still one on which at least half the
ordinary lakes are at or below the freezing line. Winter sets in region-wide on the winter night
that brings the last 14 nights to 10 winter nights, and has ended once they hold 4 or fewer. Both
counts and the window are versioned settings (D213); a version saved before this reads as 14, 10
and 4. The watch's end is still `thawClose`, measured from the night winter set in; when winter
ends, the console says so, but the watch runs on to its own reluctant end, because ice goes out
weeks after the air turns. Winter-2026-27's 7 October winter, set in by the old rule, is cleared
and decided again (`imageryIngest.redecideWinter`), so no opening email is re-sent.

**Why:** one winter night set winter in between 10 October and 9 November in every season on
record, weeks before the region froze, and the end was measured from it: 3–10 November 2026 had no
freeze at any ordinary lake, two nights short of ending the watch, imagery and the weather sweep
with it. The Overview's *One night* read as "one cold night all season" while the sentinels sat at
20–32 °F. Backtested over ten seasons of stored lows, the window sets winter in between 13 November
and 9 December and ends it mid-April to early May, restarting once (a real cold snap in late April
2020). Counting runs of nights instead (three cold to set in, three warm to end) restarted in eight
seasons, including a December thaw that ended 2023-24's winter for five days.

**Related:** D3, D149, D212, D213, [`phase-A06i`](./phases/A06i-season-watch.md).

## D291 — An inverse may restore the fields the forward write changed, from before-values it recorded, through the forward paths' side effects (B01)

**Decided (2026-11-22, governor; the founder is told and may overturn).** An undo still runs its
verb's inverse through the same internal paths the forward action uses, so every side effect runs
again. What changes: an inverse **may restore the fields the forward write changed, from
before-values it recorded** (`auditSnapshots`), through the forward paths' side effects, and never
by patching a row back to its snapshot bare. The unmerge (`unmerge_waterbody`, B01-5d) restores
from the change set the merge recorded. It re-points each moved row through the same re-pointing,
re-keys the Inbox, re-syncs cells, rebuilds the name lists and the library, and restamps.
- **Fields, not rows.** For a bay or landmark, it puts back only the fields the merge wrote
  (`rowsAfter`), and only while each still holds the merge's value.
- **Judged by value.** A later edit of a field the merge didn't write (a rename, a counter) survives
  the unmerge, and `updatedAt` decides nothing. *Amended 2026-11-22 (R10): the decision first read
  "may restore from a before-image", which allowed whole-row restores.*

It takes the survivor's unioned lists apart by difference: it removes what came only from the loser and is still there, and keeps what
the survivor gained since. A merge recorded before its change set was complete (`version: 2`) has
nothing to restore from and is refused, saying so before it runs.

**Why:** the founder ruled that the unmerge is built in this wave (B01 §7, *the founder's answers
to the Inbox design's forks*, 2026-11-20, answer 5). A merge's inverse has no forward verb to call:
the rows it moved, the bays it re-clipped and the flags it cleared can only come back from what the
merge recorded. The registry's old line ("nothing here patches a row back from a snapshot") ruled
that out as written. A sub-area redraw already restored its outline from a snapshot through the
setter (`redraw_sub_area`). This decision names that shape and its limit, so a restore never skips
the side effects a forward write would run.

**Related:** D15, D33, D226, D36, [`phase-B01`](./phases/B01-admin-console.md) *Briefs (B01-5d)*.

## D292 — Favorites lead their own recency section, never the page; each section header is drawn once (amends Phase 04)

**Decided (2026-11-22, founder).** The feed stays **newest skate first** from the server:
`posts.listFeed` no longer reorders a page favorites-first. The client splits the list into
recency sections (Today, Yesterday, Earlier this week, Earlier this month, Older than a month),
each header at most once and the newest section first, and the viewer's favorites lead **their own**
section, newest first, ahead of the rest. A favorite never moves above a newer section. One core
function (`latestFeedSections`) owns the rule for web and mobile; `groupFeedSections` buckets by
key rather than by run, so no input order can repeat a header.
- **Only a favorite known before its section draws is lifted.** One paged in later would land at
  the top of a section the reader had already scrolled past, unseen. `posts.listFavoritePosts`
  reads them up front, under `listFeed`'s season, moderation and filter rules: up to 5 per section,
  from the viewer's 25 newest favorites, ranked by each Post's newest member, building no more
  cards than about two pages of the feed.
  Each is admitted once the scroll reaches its section. The list waits for that read, the matched
  lakes and the recommended strip before it first draws, but never more than 1.5 s once its first
  page is in: past that it draws with what has answered and lifts nothing for that filter set, so a
  late answer can't lift a favorite above a section already drawn. A favorite past the cap keeps its time slot
  and its star. The read is live: on a busy day a newer favorite can push an older lifted one out of
  its section's five; it leaves the head, and shows in its time slot once its page is loaded. A
  favorite matched lake is in the lake list from the start, so it is admitted and lifted the same
  way. If the read fails, no favorite Post is lifted (a favorite lake still is) and Latest stays up.
- **A list that says "newest first" lifts nothing:** a search, and one skater's list.
- A Post whose only favorite member went to the recommended strip (D50) is not lifted.

**Why:** Phase 04 boosted favorites to the top of each page on the server, and the client then cut
the page into sections by time, assuming it was still newest first. After the dev seed, one
account's two favorites (one from today, one 128 days old) led the page, and Latest read "Today /
Older than a month / Today / Older than a month". The per-page boost also put page 2's favorites in
the middle of a scroll, and misplaced weather-matched lakes, which `interleaveLatest` slots in by
time. The alternatives were dropping the boost (favorites keep only the badge) or a separate
"Your lakes" block (new UI). The founder chose to keep the boost within each section, and then to
read the favorites up front rather than lift only those already loaded, which made order depend on
scroll history. A cap is unavoidable in a bounded read, so the rule says what happens past it. A
client-side carry that kept an evicted favorite lifted was built and dropped: it held a stale copy
(a Post a moderator hid could stay on screen) and only delayed the jump to when its page loaded.

**Related:** D28, D50, D165, [`phase-04`](./phases/04-drive-time-and-filtering.md).

## D293 — The console section built as "Bodies" is Corpus, at `/admin/corpus`; the Body console sits under it (B01)

**Decided (2026-11-23, founder; the governor's rulings on what he didn't spell out are marked).**
Corpus is the console's library of every water body and, later, of the tasks the machines leave
on them. The section B01-3 built as "Bodies" (the list by lane, its facets, search and preview)
is that library, and is renamed Corpus everywhere an operator sees it:
- **The list lives at `/admin/corpus`**; its rail item is *Corpus*, and G then C goes there. It
  opens on the Active lane, as before.
- **`/admin/bodies` is not redirected.** The old address stops existing; nobody outside the
  console knew it.
- **The Body console stays at `/admin/body/$id`** — a body is still a body — and sits under
  Corpus: the rail stays on Corpus inside a body, and the console's way back says *Corpus* and
  goes to `/admin/corpus` (the governor's ruling).
- **No new lanes or groups yet.** The Tasks group and the pre-season pass join Corpus's sidebar
  when they are built; until then Home's Corpus task links keep opening the old pages that do each
  task, and Inbox Zero's *Corpus →* stays *Coming soon* (the governor's ruling).
- **Names about bodies stay.** The code's `bodies` folder, `bodyLanes`, `bodySearch`, the Convex
  `bodies.*` functions, the `body.read` capability, and the palette's *Bodies* results group (it
  lists bodies) keep their names (the governor's ruling).

**Why:** D216 named the console's modes with Corpus and the Body console as separate things, and
no decision ever made a "Bodies" mode: the library was built under a working name while Corpus's
tasks waited. Two names for one library would leave the rail with an item the plan never had and
a Corpus item still to come that would duplicate it. Renaming now, while the URL is known only
inside the console, costs one route and no redirect.

**Related:** D216, D217, [`phase-B01`](./phases/B01-admin-console.md) §5.3.

## D294 — The minimum age is 18: nobody under 18 holds an account (amends D41)

**Decided (2026-11-22, founder).** `MINIMUM_SIGNUP_AGE` is **18**, up from D41's 16. Web, mobile
and `profiles.upsertFromClerk` read the one constant, so the gate, its message and the server's
refusal moved together; `TERMS.md` §3 and `PRIVACY.md` say 18 and drop the under-18 passages.
- **The gate errs toward refusing.** `meetsMinimumAge` evaluates age at `now − 12 h` (UTC−12, the
  last calendar on Earth to reach a date), where under D41 it evaluated at `now + 14 h` to admit a
  16-year-old early. At 18 the old direction admitted a 17-year-old for up to the last 19 hours
  before a birthday (in US Eastern) and left that new account a minor, forced private, until UTC
  caught up. Now whoever passes the gate is an adult on every calendar and by `isMinor`'s clock,
  held as a property test. A skater waits at most until noon UTC on their 18th birthday.
- **The under-18 protections stay, dormant.** `isMinor`, the authoring gates (reports, hazards,
  confirmations, comments, photos, bounties) and the forced-private profile are untouched and
  still apply to any row that is a minor. Onboarding's own "force a minor private" branches can no
  longer be reached, so `profilesMinorSignup.test.ts` runs it with the gate held open: lowering
  the minimum again is the constant plus policy work, and can never mint a public 17-year-old.
- **Nobody is grandfathered, because nobody is there.** Dev held no under-18 account on
  2026-11-22 (15 profiles, checked), and production has never been initialized. An under-18 row,
  were one to exist, keeps its account under the read-only rules but cannot re-run onboarding.
- **No re-acknowledgment.** `RISK_ACK_VERSION` is not bumped: the acknowledgment's words are
  unchanged and every existing account already meets the new minimum.

**Why:** Gli's posture rests on each skater accepting, for themselves, that reports are peer
observations and that the choice and the risk on the ice are theirs (D3, D45). An agreement made
by a minor is the weakest link in that: read-only (D41) kept a 16-year-old from *authoring* safety
content, but they still had to accept the terms to read it. At 18 everyone who accepts is of age
to. It also clears the ground for the onboarding being designed now, which records a scrolled-and-
accepted terms and a per-season set of acknowledged statements; those records are only worth
keeping if the person who made them could. D41 chose 16 so the occasional independent teen skater
could take part. That is still wanted, and it is now a question for counsel (Q10, L2) with a
built answer waiting, not a default we ship first.

**Related:** D41, D45, D13, D37, Q10, [`minors-and-age-policy`](../docs/minors-and-age-policy.md).

## D295 — The Terms of Use are read to the end and their acceptance recorded; it replaces the risk acknowledgment (amends D45)

**Decided (2026-11-22 to 2026-11-24, founder; the governor's rulings on what he didn't spell out are
marked).** A skater accepts the Terms of Use by reading them, not by ticking a box beside a link:
- **Read to the end first.** The terms are shown in full in the app; the checkbox unlocks only once
  the end of the text has been on screen. On a desk an *Open in full-screen* reader exists, and
  reaching its end counts. On a phone the page is the reader.
- **One line agrees to both documents:** *"I have read and agree to the Terms of Use and the Privacy
  Notice."* The Privacy Notice is a link in that line and is never scroll-gated. The button is
  *Record acceptance*.
- **The server stamps three moments** — the terms opened, their end reached (and in which reader), the
  acceptance — and **none of them is ever shown on a screen**. They are evidence, not interface.
  Each is when the server heard of that moment, **not a measure of reading time**: an end reached
  while the opening is still on its way is stamped when the opening answers, so a device offline for
  the whole read lands its opening and its end together on reconnect (the governor's ruling,
  2026-11-24). They prove the order and the words, not how long anyone read.
  After the acceptance the skater sees *Acceptance recorded* and that a copy of the accepted terms was
  emailed to them (sent through the existing Resend transport; the line changes only when the send is
  known not to have happened — the governor's ruling).
- **The text accepted in the app is versioned data in `packages/core`**, with a committed SHA-256; the
  record stores the version and the hash, and `TERMS.md` is held to core's rendering by a
  `packages/guards` test, so the file and the app cannot say different things. The Privacy Notice's
  version and hash are pinned beside it (the governor's ruling). **A terms version change re-asks
  everyone** at their next sign-in, as `TERMS.md` §9 says; a privacy-notice change alone does not
  (the governor's recommendation, the founder to confirm). An app carrying other words than the
  server's — an old phone build, a tab open across a deploy — is told it is out of date and asked to
  reload or update, never sent round the same text again (the governor's ruling, 2026-11-24).
- **D45's acknowledgment retires.** `RISK_ACK_VERSION`, `upsertFromClerk`'s acknowledgment,
  `acceptCurrentRiskAck` and `/reack` are removed by the build's last stage; existing accounts pass
  through the terms (and the questions, D296) at their next sign-in. The profile's
  `riskAckVersion`/`riskAckAt` stay in the schema, unread (nothing narrows).

**Why:** Gli's posture rests on each skater accepting, for themselves, that reports are peers'
observations and that the decision and the risk on the ice are theirs (D3). D45's single checkbox
was the right interim and is weak evidence: it shows a box was ticked, not that anything was read or
which words were agreed to. Making the text read to its end, pinning its exact version, keeping the
moments and sending the skater their own copy turns the acceptance into a record that can stand on
its own — which is also why the stamps stay off the screen: they are kept for the record, not to
make the skater feel watched. One line for both documents keeps the moment short; the notice is
informational, so gating it on a scroll would add friction without adding meaning.

**Amended 2026-11-24 (founder call) — the terms name no Code of Conduct; its rules are written into
them, corrected in place.** The terms told a skater to "follow Gli's Code of Conduct" and let the
operator act on breaking it. That document was the repo's `CODE_OF_CONDUCT.md`, the contributors'
covenant: no app links to it and the recorded hash doesn't cover it, so a skater would have been held
to words they never read. Both references are gone, and the conduct rules they stood for are now in
the terms themselves: *Your account and conduct* names the content not to post ("sexual, hateful,
violent, or otherwise inappropriate" — what the apps' *inappropriate* flag reason is for), and *Your
content* keeps the operator's discretion to remove content and suspend or ban accounts "that the
operator believes are harmful to other skaters". The correction was made **in place under version
2026-11-24**, its `TERMS_HASHES` line re-hashed, as a **one-time, pre-launch exception** to the
ledger's append-only rule: production had never been initialized, and the only acceptance of the
earlier words was the founder's own test on dev, whose record keeps the earlier hash (the ledger
line's comment names it, and where the earlier words can be read). That account isn't asked again —
the route compares versions — and every change after this one is a new version, on the next free
date when one was already published that day.

**Related:** D3, D45, D37, D294, D296, D297, D298, Q10, L1, B03 §9.

## D296 — Know Before You Go: seven questions at sign-up and again each season, keyed to the Ice Watch's opening

**Decided (2026-11-22 to 2026-11-24, founder; the governor's rulings marked).**
- **Seven questions, one at a time**, each answered by picking one of two first-person sentences; the
  order of the two varies by question (fixed in the data and editable, the governor's ruling). A wrong
  pick says why and waits for the right one. **Wrong picks are never stored** — not in our tables, not
  in product analytics, and autocapture is kept off the answers.
- **The name is Know Before You Go**, never "ground rules" or a "safety check": the tone is "you know
  this, we're just making sure", not "you must obey". Gli checks nothing about the ice (D3).
- **The questions live in one versioned source in `packages/core`**, with a committed hash, so the
  founder can rewrite them each summer in one file; a new version applies from the next season's
  asking and never re-asks anyone mid-season (the governor's ruling). A completion of **any
  published version** counts and names the words answered, so an older app keeps working after the
  yearly edit (the governor's ruling, 2026-11-24).
- **Every season, again.** A skater answers them at their first sign-in after the Ice Watch opens a new
  season. The anchor is the instant the system recorded the opening (`imageryIngestSeasons.detectedAt`
  on the live row; a reset postpones an opening, so a superseded row never anchors — the governor's
  ruling). **Answers given in the 30 days before that instant count** toward the season. Before any
  season has opened, only a skater who has never answered is asked.
- Each completion is a record (D297): who, which version, when, which season was current, and the IP.

**Why:** the reports are only as safe to use as the reader's habits — reading a report as one person's
look at one spot, checking the ice yourself, telling someone your plan, bringing the gear. A skater
who has done this for years knows every answer; a minute at the start of a winter is a cheap reminder
when it matters most, and the same seven for every skater keeps it fair. The 30-day window means
someone who joins in early November isn't asked again a fortnight later. Not storing misses keeps the
point on learning rather than grading, and avoids building a list of who once picked a wrong answer
to a safety question.

**Related:** D3, D63, D149, D212, D213, D243, D295, D297, B03 §9.

## D297 — The consent record: sealed, severed from the account at deletion, kept six years, then purged (amends D62)

**Decided (2026-11-24, founder; the governor's rulings marked).**
- **One sealed, append-only record per terms acceptance and per Know Before You Go completion**
  (`consentRecords`). Each holds an identity snapshot as attested — full name, email, date of birth —
  the version and hash of what was accepted or answered, the server's stamps, the season current at
  a completion, the IP address, and the client-reported device and user agent, labeled as such. Not
  stored: wrong picks. After the insert, only named fill-once fields may be written (the IP, the
  copy's send outcome, an email the token lacked) and the deletion's sever; a guard holds that.
- **The IP comes from the sign-in provider, server to server** (the governor's ruling, revised against
  the code): Convex gives a mutation no caller address, and the session id is not in our token, so a
  scheduled action reads the caller's Clerk session — the one the client names, verified as theirs,
  else their most recently active one — and stores its latest-activity IP with a field saying how it
  was matched. It is never allowed to delay or fail the acceptance; without the key or a session it
  records why it has none.
- **Six years past a deletion.** At finalization each record's links to the account (profile and Clerk
  subject) are severed, so it cannot re-identify the anonymized public ice record, and a purge time
  six calendar years on is set; a bounded daily cron deletes due records. A canceled deletion
  re-onboards and writes new records beside the old ones. While the account lives, its records are
  kept.
- **The skater's own data export includes their records** (without the email or internal ids, by the
  export's existing rule). No staff screen reads them in this build; a CLI lookup by account or email
  exists for when a record is needed.
- `PRIVACY.md` and both apps' delete screens say this plainly.

**Why:** the record exists for one situation — someone is hurt on the ice and the question becomes
what they had read and agreed to — and that question can arrive years after the skater left the app.
Six years is Maine's limitation period for an injury claim, the longest in the coverage area (the
founder's figure; counsel confirms it, and tolling). Severing keeps D62's promise that the departed
skater's observations are not tied back to them; keeping the identity snapshot inside the record is
what makes it worth keeping, and is disclosed rather than hidden. Purging on a clock keeps it from
becoming a permanent file on someone who left.

**Related:** D33, D62, D248, D295, D296, Q10, L1, L3, B03 §9.

## D298 — The onboarding: five steps, the profile made at Record acceptance, existing accounts through terms and questions, both apps now

**Decided (2026-11-22 to 2026-11-24, founder; the governor's rulings marked).**
- **The order is Account → Terms → Know Before You Go → Home → Profile.** No Garmin step. Account takes
  the full name, a username and a date of birth (the month picked by name, day and year typed); 18 and
  over (D294). Home is the address with the provider's suggestions, or the current location, and can
  be skipped. Profile is all optional: a photo, bio and town, with **Public profile on** and **Show my
  town on** by default. **A canceled deletion's account keeps the visibility it has when it is
  re-introduced** — private, as the request left it — and its Profile step shows the switch off (the
  governor's ruling, 2026-11-24): someone who asked to be deleted should never be made public by a
  default, only by their own switch.
- **The profile row is created at *Record acceptance*, not before** (the governor's ruling). The Account
  step validates without writing; the server refuses the acceptance unless the terms' end was
  reached. So every profile that exists has an acceptance on record, and the server's existing gates
  and every test fixture stand unchanged.
- **Routing stays one shared pure rule in core** for both apps: no profile → the Account and Terms
  steps; terms missing or stale → the terms; the questions never answered or stale for the season →
  the questions (a first-run screen, or *A new season on the ice* for a returning skater); a new
  account's Home and Profile pending → those; otherwise the app. A pending deletion is never routed
  through any of it (the governor's ruling), nor is an account the server refuses right now —
  banned, being finalized, or suspended — which goes to the read-only app and its support screen
  until it can act again (the governor's ruling, 2026-11-24; a suspension's end is judged at the
  instant, as the server judges it, with no margin. A refusal heard on a way-in step routes
  nothing: it is a toast in the server's words. The accepted limit: a device clock running ahead
  of the server's shows the consent step that early at a suspension's end, and its button says
  "Account is suspended" until the suspension really ends, then works, with no reload, B03 §9.3,
  §9.17). Stale terms and questions are client-routed, as the acknowledgment was.
- **Existing accounts** see the terms and the questions at their next sign-in, and never the Home and
  Profile steps.
- **Built on the web and in the Android/iOS app in the same PR**, the phone on its existing design
  tokens as an approximation of the mocks; a re-skin comes later. The 18+ change (D294) ships in the
  same PR, recorded as an addition to Phase B03, not a new phase.

**Why:** the order puts who you are and what you agree to before anything else, and the questions
before the map; home and profile come last because they are useful, optional and easy to change in
Settings. Public on by default because every account is an adult (D294) and reports are public
anyway. Creating the row only at acceptance keeps "a profile means consent was recorded" true by
construction rather than by a check someone has to remember. One PR because the age line and the
acceptance it protects (D294's reasoning) belong together, and one rule for both apps because two
gates drift.

**Related:** D13, D26, D41, D45, D294, D295, D296, D297, B03 §9.

## D299 — The console draws and places on its own map; hazards are marked only from the skater apps (B01)

**Decided (2026-11-25, founder; the governor's rulings on what he didn't spell out are marked).**
Every drawing and placing action a moderator takes on a body happens in the Body console, on its map,
never in the old editor (`/admin/water/$id`):
- **In scope: drawing and placing.** Bays by chord, freehand or pasted GeoJSON, a bay redrawn or its
  mouth edited; a landmark dropped or moved, an emailed name or a skater's proposal placed, a landmark
  drawn as a bay; a put-in or a lot placed, a lot linked to a put-in; a known feature drawn or its
  shape redrawn; the weather sample points. The Inbox's *Draw in Body →* opens the Body console with
  its tool armed.
- **Not in scope: the non-map edits** (aliases, class, depth, survey filing, the imagery override,
  posted rules) and deleting the old editor. The Body console's link to the old editor stays, for
  those, until they move (the governor's ruling).
- **A hazard is marked only from the skater apps.** The console offers no *Mark a hazard*: no server
  write exists for a moderator-authored hazard, and one would need its own answers to whose name it
  carries, whether it decays like a skater's, and how it is worded under D3. The Hazards tab's
  *Not available yet* button comes out.
- **A landmark drawn as a bay goes away.** A bay and a landmark pin for the same water would be two
  answers to one question; the bay retires the landmark in the same write (D202's
  `promoteLandmarkId`, already built).

**Why.** The B01 brief re-homes every lever, none lost; the founder's test pass found the Shape tab's
*Draw by chord* sending him to the old editor. Moderator-marked hazards were never a lever the old
editor had, so leaving them out loses nothing.

**Related:** D3, D51, D201, D202, D215, D221, D226, B01's *The map's tools (B01-6, the design)*.

## D300 — Corpus's tasks land lane by lane, each whole, and a sidebar entry appears only for a built lane (B01)

**Decided (2026-11-24, founder).** The whole Corpus task design (§4) is built, one lane at a time:
- **A lane lands whole** — its read, its writes, what *done* means and what it clears, the undo of
  every decision, and the retirement of the old page (or part of one) it replaces — in one PR.
- **No placeholders.** A lane appears in Corpus's sidebar only once it is built; no entry opens an old
  page, and there is no *Coming soon* lane. The Overview's Corpus links (`consolePathFor`) and Inbox
  Zero's *Corpus →* move to each lane as it lands, so the first PR carries at least one real lane.
- **The build model is §12's**: a governor, Opus 5.5 builders at high effort in their own worktrees
  with disjoint territories, sequential PRs each closed on its own branch, the founder merging — in the
  fewest coherent PRs, since Greptile is metered per request.

**Why:** a lane half-built (a list with no decision, a decision with no undo) is a queue that can't be
emptied, which is how the intake queue reached 2,010 rows; and an entry that opens an old page makes
the console look finished where it isn't (D286's reasoning, applied to navigation).

**Related:** D216, D226, D286, D293, D305, [`phase-B01`](./phases/B01-admin-console.md) §5.3, §8 §4,
*The Corpus tasks (B01-7, the design)*.

**Amended 2026-11-24 (founder call) — built whole at its measured size.** Told that the wave measures
about 90,000–100,000 lines by the Inbox wave's ratio (its six designed PRs landed at 4.9× their
designs), against the 35,000–60,000 he first agreed to, the founder: *"Actually let's go with A, build
the whole thing."* All four PRs go ahead, and **B01-7a is one PR** at its measured size, not a
server-then-web pair as the Inbox's first two were. (7a was measured at ~28,000–32,000 lines; with
Contested as water moved to 7b by D307 it is re-estimated at ~25,000–28,000.) **Why** (the founder
gave no reason beyond the choice; this is the design's reading): a lane lands whole or not at all,
and a server PR with no lane to show is a second Greptile round for a review that reads worse apart.

## D301 — "Pre-Season Pass" is the visible name of the pass that was "the pre-ice pass" (B01)

**Decided (2026-11-24, founder).** Every visible label says *Pre-Season Pass*: Corpus's sidebar group,
the Overview's Corpus card, the status bar's line, the Body console Hazards tab's words, and the
capability's description. Internal names (`corpus.preIce`, `corpusCounts.preIcePass`, `PreIcePass`)
stay.

**Why** (the founder's call gave no reason; this is the design's reading): the pass opens at the
season's turn in July, months before any ice, and is a review of what was reported, not of conditions —
a name about the season rather than the ice keeps it clear of D3.

**Related:** D3, D302, [`phase-B01`](./phases/B01-admin-console.md) §5.3.

## D302 — The Pre-Season Pass group is seasonal, and dressed apart from the sidebar's other groups (B01)

**Decided (2026-11-24, founder; the design's forks on its edges are open).** In the founder's words:
*"this nav group should only appear after the July season start, and should stick around until all
issues within are resolved, then it should disappear for the remainder of the season, until the next
July."*
- **Shown from the season's start (1 July, D63) until every task in this season's pass is decided**;
  then gone until next July. What the pass holds is Recurrence and Promotion candidates; the meter
  counts those (Known features is a record, not a queue). The pass is a stored record per season, so
  "decided" and "done" are facts, not inferences.
- **Dressed to look applied — stuck on, temporary — while urgent.** The design describes four
  candidate treatments built from the kit and tokens (an inverted plate, a bracketed card, a taped
  outline, an amber edge), rendered as Storybook variants; **the founder picks one**.
- The edges (whether a mid-season pattern brings the group back, where Known features lives once the
  group is gone, how a done pass is read, the July days before it is computed, an undo after it is
  done) are the design's forks 8–13, ruled separately.

**Why** (the design's reading of the call): the pass is a once-a-year task with a deadline (first ice); a group that stays when there is
nothing in it teaches the eye to skip it, and one that looks like the rest of the sidebar doesn't say
it is due.

**Related:** D3, D63, D78, D301, [`phase-B01`](./phases/B01-admin-console.md) *The Corpus tasks (B01-7,
the design)*.

**Amended 2026-11-24 (the founder's answers to the design's forks 8, 9, 11, 12, 13 and 18) — a done
pass collapses; it does not disappear.** What changed:
- **A done pass stays, collapsed and undressed** (fork 11). In the founder's words: *"It's probably
  wise to allow any pre-season pass decision to be viewed in retrospect, maybe even changed, but at
  least no disappeared forever. But it should look dismissed/complete/normal, not highlighted like
  when they're urgent. And collapsed feels even better."* When the pass's last task is decided, the
  group loses its dress and collapses to one plain line that can be expanded; its lanes then open
  their decided tabs, and a decision can still be undone or changed from there. This replaces *"then
  it should disappear for the remainder of the season"*: the call's point — nothing looks urgent once
  nothing is — holds; what changed is that a season's decisions are never out of reach. The group
  still first appears in July.
- **The dress is the bracketed card** (fork 18: *"I prefer the bracketed card, #2!"*): the group in
  the kit's `Plate` card with the warn tone — a hairline box with amber corner ticks, the console's
  mark for the thing being worked on — and the meter inside at its foot. The other three candidates
  (the inverted plate, the taped outline, the amber edge) were offered as Storybook variants and are
  deleted with the pick.
- **The group is first in the sidebar** (fork 18, *"At the top!"*): Pre-Season Pass, Tasks, Views,
  Standing.
- **The edges**, each the design's recommendation, agreed: the pass is what the July rollover found,
  and a pattern found mid-season waits on its body's Hazards tab and next July's pass (fork 8); the
  meter counts patterns seen in two or more winters, and *1 winter* is read-only (fork 9, D78); the
  group appears on 1 July saying the pass is being computed, red past 7 July if the run hasn't
  finished (fork 12); an undo after the pass is done reopens it — the group takes its dress back and
  expands until that task is decided (fork 13).
- Where Known features lives is D309.

**Why:** the collapse is the founder's reason above. The edges are the design's reading (he agreed
without giving one): the meter must never say *done* with work open, a failed run must not read as
nothing to do, and a pattern seen in one winter isn't advisable (D78), so it can't be owed a decision.

**Amended 2026-11-25 (founder call, the governor's recommendation) — a done pass's line sits at the
foot of the sidebar.** What changed: the group is first in the sidebar only while the pass is open
(or before it is computed). Once its last task is decided, the collapsed plain line moves to the
bottom of the sidebar, below *Standing*. It goes back to the top, as the bracketed card, when a pass
opens (next July) or reopens (an undo, fork 13). **Why** (the governor's recommendation, which the
founder answered *"Agreed"*): *a finished line doesn't need the top slot for nine months, and the
card's reappearance at the top in July is then a visible change.*

## D303 — Enrichment gaps and script-filed bay asks are deferred out of Corpus's first wave (B01)

**Decided (2026-11-24, founder).** Two things the plan put in Corpus are not built in this wave, and are
recorded in the roadmap's deferred register so they aren't lost — the founder: *"let's not forget that
we will want this functionality eventually so we should record this deferral."*
- **Enrichment gaps** ("awaiting elevation, wind, depth"): the plan's own *done* is an enrichment run,
  which is Machinery's (§5). The Overview's *Awaiting enrichment* stays unrecorded until then.
- **Script-filed bay asks** (`waterBodyRequests.origin: 'seed'`, D289's amendment): they stay decidable
  where they are today (the old editor's bay queue, the Bodies preview's asks) until a later Corpus
  lane takes them.

**Why** (the design's reading of the call): neither is a machine-found question this wave's lanes answer: one completes in another mode,
and the other is a staff-filed queue of sixteen destination bays with a working home.

**Related:** D201, D218, D289, D300, [`phase-B01`](./phases/B01-admin-console.md) §5.3.

## D304 — Task modes stay their own wave; Corpus draws their hand-offs unavailable (B01)

**Decided (2026-11-24, founder).** Place names' *Place it in Body →* and Chord re-fits' *Redraw in Body
→* hand off to Body console tools that don't exist yet; they are drawn with the kit's
`UnavailableButton` (*Not available yet*). Everything else those two lanes do is built. Task modes and
the map's editing tools remain owed as their own wave (the register's Bo23–Bo25).

**Why:** the hand-offs need the map's edit mode, which is a wave of its own; drawing them as the boards
do, unavailable, keeps the board and the page in agreement (D286's reasoning for tools) without holding
the rest of the lanes back.

**Amended 2026-11-28 (D326, the founder's FQ4):** B01-6 built both tools, so both hand-offs are live
links from B01-7c — *Redraw in Body →* to the Shape tab with the mouth tool armed, *Place it in Body →*
to the Places tab with the name lit. The rest stands: task modes are still their own wave.

**Related:** D216, D286, D300, [`phase-B01`](./phases/B01-admin-console.md) *Task modes and the map's
editing tools*.

## D305 — An old admin page retires, and its code is deleted, in the PR that replaces it (B01; amends §12.7)

**Decided (2026-11-24, founder; the governor's wording).** §12.7 said each mode's integration narrows
the old-shell predicate and redirects an old route when its replacement lands, but deletes the old
components only at B01's close. Now: **the PR that lands the last lane an old page serves retires the
page and deletes its code** — the route (or a redirect, where links in the wild may hold it), its
components, its `OLD_SHELL_TREES` and `LEGACY_PAGES` entries, the init script's copy, `AdminLayout`'s
nav entry, and the tests and stories that pinned them, together. A page that still serves something no
lane has replaced stays until something does.

**Why:** the founder asked (2026-11-24) for the Legacy pages already replaced to be stripped out, and
the Inbox's close-out (#177) already deleted its retired pages' code at the wave's end; dead pages kept
to the phase's close are a second surface to maintain and a second place for a moderator to act.

**Related:** D300, [`phase-B01`](./phases/B01-admin-console.md) §12.7, *The Inbox (B01-5, the design)*'s
*Legacy retirement*, *The Corpus tasks (B01-7, the design)*'s *Legacy retirement*.

## D306 — A settled Corpus question holds until the evidence behind it changes, then is asked again (B01)

**Decided (2026-11-24, founder: the Corpus design's fork 2, option (b)).** A moderator's decision on an
intake question — keeping the shown name or choosing another, keeping a class or changing it — holds
through every later campaign **until the evidence it was made on changes**. Then the next campaign
asks it again, and its task reopens saying the catalogs changed.
- **The evidence is one rule in core** (`reviewEvidence`), used by the settle and by the import, so
  the two can't drift: a name conflict's catalog name claims (never a moderator's own `user` claim);
  a class conflict's class claims, with each catalog's own token. It is stored with the decision on
  the body (`reviewSettled`).
- **A question settled before its evidence is stored** — every class conflict on a body imported
  before B01-3d's claims — is settled on *not recorded* evidence, so the first campaign that records
  the claims asks it again, once (the governor's ruling, building what the briefs proposed): the
  decision wasn't made on the facts that campaign brings. The alternative, adopting the first
  recorded evidence silently, was not taken.
- Every such decision has an undo that puts the question back (D226).

**Why** (the founder's call gave no reason; this is the design's reading): a decision holds against
the facts it was made on, and new facts deserve a look. Today every campaign re-raises every reason
whatever a moderator decided, which is how the intake queue reached 2,010 rows; settling for good
would hide a catalog's real change.

**Related:** D110, D226, D300, D307, [`phase-B01`](./phases/B01-admin-console.md) *The Corpus tasks
(B01-7, the design)*.

## D307 — Contested as water leaves the first Corpus PR: its refusals are stored first, and the founder rules its shape on real rows (B01)

**Decided (2026-11-24, founder; the governor's recommendation).**
- **B01-7a ships Name conflicts and Class conflicts only.** Bodies a catalog refuses as water while
  another classes it (`class-dissent`) stay on the old review page, and the Overview keeps today's
  count for them.
- **B01-7a still stores what the lane will need**: each refusing catalog's own token and that
  feature's area (`classRefusals`), and each class claim's token and area, written from the next
  campaign on.
- **After that campaign the founder looks at the real rows and rules the lane's shape** — its tabs,
  its words, whether it is one lane — and it lands in B01-7b.
- **When it lands, every moderator can finish it** (fork 4, option (b)): moderators get *Set dormant*
  (off the map, kept, reversible), admins *Remove*.

**Why:** the last merge queued 20 dissents — 18 refusals by OpenStreetMap's bare `natural=water` and 2
tidal flats — and none of the board's examples, so its *Built* tab would stay empty and *Not water*
would hold water. A lane designed before anyone has seen what it holds risks answering a different
question from the one the queue asks; storing the refusals now costs two optional fields and lets
the next campaign show them. *Set dormant* is the design's reading of fork 4 (the founder agreed
without giving one): every moderator can finish every task, and removal stays with admins, where D37
and the capability map (D217) put it.

**Related:** D37, D217, D300, D306, [`phase-B01`](./phases/B01-admin-console.md) *The Corpus tasks
(B01-7, the design)*.

## D308 — The community's email mentions are loaded as counts, never text, for Place names and Name conflicts (B01-7c)

**Decided (2026-11-24, founder: the Corpus design's fork 5, revised).** The founder first agreed to
leave the email facts out of the wave. Told that leaving them out also takes *Suggested* off Name
conflicts — the board's suggested name is the one the community's emails use — he revised it: they
are loaded.
- **What loads:** the mention counts from the private corpus extraction's mention inventory (L5a),
  **by body, by name and by winter — counts only**, never message text, a sender or a date finer than
  the winter.
- **Where they show:** Place names' counts by winter; Name conflicts' emails strip and its
  *Suggested* — the name the emails use most, where they decide it, and otherwise no suggestion.
- **When:** B01-7c. B01-7a's Name conflicts ships with no email facts and no suggestion; its default
  pick is the shown name (*Now*).

**Why:** the founder's revision follows the board: the emails are the evidence for which name the
community actually uses, and without them nothing names a suggestion. Counts only, because L5a's
line — derived labels and counts in the tree, no message text out of `training_data/` — holds for
the deployment as for the repo.

**Amended 2026-11-28 (D325, the founder's FQ3, option (b)):** the counts are stored by spelling,
parent, state and winter, not by body, and tied to a body at read only when the spelling names one
body in its state. Name conflicts draw each name's total, its last winter and *Suggested*, with **no
strip by winter**; Place names draw each spelling's count and **no counts by winter** (their board
draws none). The inventory holds three winters, 2023–24 to 2025–26.

**Related:** D202, D300, [`08`](./08-legal-feasibility-checklist.md) L5a,
[`phase-B01`](./phases/B01-admin-console.md) *The Corpus tasks (B01-7, the design)*.

## D309 — Known features are reviewed in the Pre-Season Pass, not browsed across lakes year-round (B01)

**Decided (2026-11-24, founder: the Corpus design's fork 10, option (c)); its reading confirmed
2026-11-25.** In his words: *"known features don't need to be found/browsed in aggregate unless the
point is to authorize/clean them up between seasons."*
- **Where it lives** (the governor's reading, which the founder confirmed on 2026-11-25: *"Yes"*):
  Known features is never a lane in *Views*. It is a lane inside the Pre-Season Pass group, as board
  4.10 draws it, outside the pass's meter (a record, not a queue); otherwise a body's known features
  are reached on that body, in the Body console's Hazards tab. When the pass is done the lane
  collapses with its group, still reachable there, at the sidebar's foot (D302, amended).
- **The other reading** — no cross-lake lane at all, with board 4.10 not built — was not taken.

**Why:** the founder's, above: a known feature is looked over between seasons, and browsing them in
aggregate has no purpose outside that review.

**Related:** D53, D302, [`phase-B01`](./phases/B01-admin-console.md) *The Corpus tasks (B01-7, the
design)*.

## D310 — The campaign after B01-7a is the first with a complete record: its record-only changes join B01-7a, and it runs right after the merge (B01)

**Decided (2026-11-25, founder; the governor's recommendations).**
- **Record-only changes join B01-7a** (the founder: *"Yes"*). None changes what a moderator decides
  or sees in a lane; each makes a corpus campaign's record complete:
  - the run's **scope** stored on its `importRuns` row (D218's vocabulary), so a full campaign is
    read, not inferred from `kind` and `label`;
  - a **heartbeat**, `importRuns.progressAt`, stamped server-side as a run reports progress, so a
    live run can be told from a dead one (D218);
  - **timestamps** on every line of `run-corpus.sh`'s log (`.scratch/merge/run-<campaign>.log`);
  - **run rows for the three passes that write none today**: `build-region`
    (`scripts/admin-areas`), the landmark match (`scripts/etl`'s `landmarks`) and `prune-floor`;
  - **`retire-absorbed` no longer logged as a campaign load** — today its row is
    `kind: 'canonical_water'` under the campaign's id, the same as the bodies load;
  - the **`absorbedFeatures`** record on `waterBodies` — what a `same-source-duplicate` fold
    absorbed — designed for B01-7b, now stored from 7a so the campaign writes it.

  A sixth builder, **R**, builds them (the phase doc's *Briefs (B01-7a)*). Unmeasured: the scout's
  guess is ~3,000–6,000 lines more in 7a.
- **The campaign runs right after B01-7a merges** (the founder: *"Okay"*), accepting that the
  yearly 3DHP refresh (the founder expects it in January; the ETL's runbook says early in the
  federal fiscal year) will be a second full load.

**Why** (the governor's reading; the founder agreed without giving his own): the founder wants as few
full campaigns as possible. Machinery › Corpus (§5) needs each campaign's scope, liveness, timeline
and every pass's row; if the campaign after 7a records them, that page can be built later from this
campaign's record, with no campaign run just to produce one. Running it straight after 7a gives
Class conflicts its claims and Contested as water its real rows (D307) without waiting on the 3DHP
release.

**Related:** D218, D300, D306, D307, D311, [`phase-B01`](./phases/B01-admin-console.md) *Briefs
(B01-7a)*.

## D311 — Corpus decisions made on dev carry to prod at the cutover, re-attributed to their makers' prod accounts (B01)
> **Amended by [D464](#d464--production-is-seeded-once-from-a-filtered-dev-snapshot-and-is-the-only-writer-of-shared-data-after-every-table-carries-a-ruling-b07-amends-d311) (2026-12-17, B07).** The carry is a filtered snapshot seed, and
> its "how" is settled: only the founder's dev profile carries, and every other staff id in a
> carried row is re-pointed to his. The audit rows carry for corpus and ledger targets only; a
> skater's decided request stays on dev (only the machine-filed bay asks carry); put-ins, lots and
> known features carry, while access alerts and recurrence decisions stay.

**Decided (2026-11-25, founder).** In his words: *"Yes, but only for corpus changes. No sense in
making me or other admins re-do our work, even if we were only doing it for testing purposes. We will
all make new accounts though (Clerk in prod doesn't carry over users from dev) so we will need to
re-attribute the changes somehow"*.
- **What carries: staff's corpus decisions on dev.** As the code stores them (2026-11-25): on
  `waterBodies`, a chosen name (a `user` claim in `nameClaims`), `moderatorAliases`,
  `moderatorClass`, `moderatorTownKeys`, settled intake questions (`reviewSettled`, from B01-7a),
  merges (`mergedIntoId`, `unmergeActionId`), dismissed duplicates (`dedupStatus`,
  `duplicateCandidateIds`), removals (`removedAt`, `removedByUserId`, `removalReason`), standing
  (`dormant`, `activatedAt`), `curatedBoost`, `includedByRequest`, the depth choice (`depthChoice`),
  `weatherSamplePoints`, `referenceLinks` and `satelliteImagery`; bays (`waterBodySubAreas`: drawn,
  redrawn, renamed); landmarks (`bodyLandmarks`: created, edited, promoted, removed); place names
  (`corpusPlaceNames`: placed, dismissed, filed as a spelling); imagery pass overrides
  (`imageryPassOverrides`); bodies admitted or declined from a request (`waterBodyRequests`); and the
  audit rows (`moderationActions`) that record each, which History and every undo read.
- **Not yet drawn: where the line falls for a body's other parts** — put-ins and lots (`putIns`,
  `parkingAreas`), access alerts, `postedAccess` and `publicAccess`, known features (`bodyFeatures`)
  and recurrence decisions (`hazardRecurrence`) — which mix staff decisions with skaters' content.
  The carry's design draws it and asks the founder.
- **What doesn't carry:** everything else on dev — profiles, reports, posts, comments, photos,
  hazards, flags, support tickets, the Inbox's items, notifications, analytics.
- **Who did it.** Prod's staff are new Clerk accounts, so every carried decision's actor
  (`moderationActions`' actor, `removedByUserId`, `createdByUserId`, `decidedByUserId`, the corpus
  tasks' `decidedByUserId` — all dev `profiles` ids) is re-attributed to the same person's prod
  profile by a dev→prod mapping. **How is an open founder question** (by matching email, by a list
  written by hand, or otherwise); the mapping is undesigned. Carried rows also point at one another by
  dev ids (`reviewSettled`'s `actionId`, `mergedIntoId`, a bay's `waterBodyId`), which prod mints
  afresh.
- **Consequences.** (a) Dev's corpus state is no longer disposable: the snapshot export of dev before
  the campaign after B01-7a (D310) is a must, not a nicety, and so is one before anything that would
  reset dev. (b) The carry and the actor mapping are **owed and undesigned**: a row in the roadmap's
  deferred register, beside the prod cutover, whose runbook (`docs/deployment-and-release.md` § Prod
  cutover) today rebuilds prod's corpus from the catalogs and carries nothing from dev.

**Why:** the founder's, above: corpus work already done shouldn't be done again, even if it was done
for testing. *Only for corpus changes* is his line; the governor's reading of it is that the corpus is
the shared reference prod rebuilds from the same catalogs, so a decision about it still holds there,
while the rest of dev is test traffic prod starts without.

**Related:** D37, D226, D306, D310, [`07-roadmap`](./07-roadmap.md) deferred register (*The prod
cutover*; *Dev's corpus decisions carried to prod*), [`phase-B01`](./phases/B01-admin-console.md)
*The Corpus tasks (B01-7, the design)*.

## D312 — The console map has an unmasked summer aerial, switched by any console staffer on every Body console tab (B01)

**Decided (2026-11-25, founder; the governor's rulings on what he didn't spell out are marked).** In
his words: *"Yes we need an unmasked summer aerial satellite layer in our map component. Side note:
we should have that layer toggleable for admins in the Body Console at any time, that will help with
marking & verifying the placement of marks so much!"*; and, on who gets the switch: *"I meant all
admin dashboard staff – admins and moderators! Sorry for the confusion. If I say "for admins"
there's a good chance I just don't want the average skater to see it"*.
- **The layer.** One raster for every console map: USGS NAIP (0.3 m, flown leaf-on), from
  `USGSNAIPPlus`'s `exportImage` on `imagery.nationalmap.gov`, no key, every request a grid cell so
  the service's CDN answers a repeat (A06e's `useImageryReveal`, in its unmasked mode, the old lake
  editor's). **Unmasked**: the whole view, not clipped to the body, so the shore and the ground
  round it (a put-in, a lot, whether a mark sits on the water) can be read. It goes in the console's
  raster band, over the body's fill and under the hazard fields, every line and any winter pass, in
  full color and lightly dimmed, under the dark map's inks in either theme (amended 2026-11-26,
  below). Its credit names the program and, when the service's identify call answers, the month it
  was flown.
- **The Body console's switch.** A *Summer aerial* row at the foot of the map's rack, on every tab,
  for anyone who can open the Body console — moderators and admins, no capability gate. It is never
  disabled and never reset by a tab change; it is remembered per viewer in this browser's local
  storage (a blocked store reads as off).
- **Where it is drawn without a switch** (the governor's): on, under the outlines, on Class
  conflicts' head map (board 4.3's *Aerial · NAIP*). Corpus's head maps frame closer so a small body
  fills the photograph (a 100 m least frame in place of the Inbox's 400 m, and a zoom ceiling of 19
  in place of the console's 17). Not on Name conflicts' head map, which board 4.2 draws without one;
  not yet on the Inbox's embeds (the register's In30).
- **The lake on Google Maps** (the founder's second aside: *"I'd like a quick link to open the lake
  in Google Maps in a new tab (probably from the Links panel of the Body Console)"*). A last row in
  the Links tab's *Built from the lake*, for staff only (never in the skater's lake sheet): Google
  Maps' documented map URL, no key, nothing about the viewer, centered on the body's stored interior
  point (the box's middle without one), zoomed to frame the whole body, opened in a new tab.

**Why.** Placing and checking marks (put-ins, lots, landmarks, bays) against the shore is the
console's daily work, and the vector basemap can't show where a path meets the water; the old lake
editor already drew NAIP unmasked for that. D146 is untouched: the skater apps still reveal imagery
one body at a time, clipped to it, and nothing a skater sees changes. NAIP is a summer photograph on a
two-to-three-year cycle and never evidence about ice (D147); the layer and its credit say only what was
flown and when (D3). Both asides were built in B01-7a, the governor's call, since they sit in the
Corpus domain and the aerial was already joining 7a for board 4.3.

**Amended 2026-11-26 (founder, after the merge of B01-7a).** As built, the photograph was "dimmed
toward the mode's ground" (a 0.42 brightness cap in the dark, a 0.58 floor in the light, saturation
cut 40%); the founder found it *"super faded out"*, worst in the light. His rulings, in order:
- **Full color, lightly dimmed.** No saturation cut; the brightest pixel capped at 0.85, a quarter of
  the old step. One paint in both themes, since the inks over it are light in both (the light
  theme's floor would gray the ground under light lines: 1.5–1.8:1 for the shore at the
  photograph's brightest twentieth, against 2.3–3.0:1 with the cap).
- **The dark map's inks over the photograph, in both themes.** A photograph is dark ground whatever
  the theme, so while the aerial is on, everything the map draws on itself (the shore and outlines,
  bay and scene lines, hazard fields, a tool's drafting lines, the graticule and the scene's labels)
  takes the dark map's colors. From the switch, not the photograph's arrival: a ground of the dark
  map's earth goes under the console's layers, so a cell still loading, or one that didn't come,
  never leaves light inks on light ground. The chrome on its own plate keeps the page's theme.
- **The credit and the scale on plates.** While the aerial is on, the credit (the imagery date,
  which must read everywhere) and the scale each sit on the kit's opaque map plate, in the page's
  theme: 8.0:1 on it in both themes, whatever the ground.
- **Deferred:** halos and edged lines (the fallback if the lines don't read). The scene's labels and
  the graticule's still read 1.6–3.4:1 over the photograph (Co16); the founder wants to see this
  first.

**Amended again 2026-11-27 (founder, on the plated corner).** In his words: *"Can we just put 'NAIP
Jun 2023' underneath the Summer Aerial switch in the top left, instead of using more space in the
bottom right? And I'd like to keep the scale (0.5mi with the bracket) without the plate. Or at the
very least come up with a way to reduce its overall size"*. The plates above are replaced:
- **The date under the switch.** In the Body console the credit is the *Summer aerial* row's
  sub-line while the switch is on, on the row's own plate in the page's theme: *NAIP Jun 2023* (no
  "Aerial ·", the row names it; *NAIP* alone when the identify call didn't answer), the state on a
  line under it (*Loading…*, *Didn't load*, *Part didn't load*, which replaces the longer *Part of
  it didn't load* so each line fits the 9rem rack), and *Try again* under that. The switch is
  described by it. Its behaviors stand: Try again asks only for the missing cells, focus on the
  button moves to the words when it goes, and the words are a polite live region.
- **The scale without a plate.** Over the photograph it draws in the dark map's ink ringed in its
  ground (the kit's `map-halo` on the label, a casing under the bracket); with the aerial off it
  draws exactly as before. The other form, a compact plate no taller than the zoom pair's − button
  with the label tucked into the bracket, was rendered for the founder to compare and is one constant
  away (`AERIAL_SCALE` in `BodyMapPane.tsx`). He kept the unplated one (2026-11-28): *"Stick with no
  plate now, we can always come back"*. Measured over the NAIP cells (Mascoma and Groton, 600
  placements), the label holds 7.8:1 against its own ring, 5.9:1 at the median against the ground
  within 2 px of the ink and 2.1:1 at the worst 5% there (the bar 7.7:1 and 1.7:1); bare it held
  2.4:1 and 1.5:1. Against the whole box (the measure the plated words were held to) it reads 3.3:1
  at the median and 1.7:1 at the worst 5%; on the rendered Mascoma console 3.6:1 and 2.8:1.
- **The head map keeps a credit** (the governor's, under the founder's rule that the date shows on
  every map that draws the photograph). Class conflicts' head map has no rack and gets no new
  control: its credit stays in the dock, one line, *NAIP Jun 2023*, drawn bare and haloed like the
  scale (5.4:1 at the median within 2 px of the ink, 1.6:1 at the worst 5%), its scale unplated the
  same way.

Measured on Mascoma and Groton (NAIP June 2023), the same in both themes now: the shore holds 6.2:1
at the median beside it and 3.4:1 at the worst tenth (9.4:1 on the water side, 4.3:1 on the land
side); the gray paint held 8.0–11.1:1 at the median and 6.7–8.5:1 at the worst tenth. The numbers live in `consoleAerial.ts`'s
`AERIAL_PAINT`; the rule in `mapInks.ts`.

**Related:** D3, D146, D147, D217, [`04-integrations`](./04-integrations.md) (NAIP),
[`phase-B01`](./phases/B01-admin-console.md) *What the build found (B01-7a)*, the register's In30
and Co15–Co18.

> **Source amended by D314, its credit by D318 (2026-11-25, Phase B05).** The layer's behavior above
> stands — the rack row, the head map, the dimming, the band, staff only (D316). Its source changes,
> once B05's app PR merges, from `USGSNAIPPlus`'s `exportImage` to our own region-wide NAIP archive;
> its date from the identify call (*"when the service's identify call answers"*) to the archive's
> per-cell date index, which always answers (D318). The rack's row keeps the name *Summer aerial*,
> and the winter pass's row beside it becomes *Winter satellite* (the founder, 2026-11-25).
>
> **As built: D367 (2026-11-29, B05-2).** The source is our own archive, dated from its index; the
> USGS path is deleted, and a deployment with no archive shows no row. The old lake editor's aerial
> goes (D368).

## D313 — A lot linked in the console is walked fresh, in the background; B01-6b's placing calls (amends D87, B01)

**Decided (2026-11-25, founder; the governor's rulings on what he didn't spell out are marked).**
- **A link's walk is routed when it is made** (amends D87's "never from a request path"). A lot
  linked to a put-in in the Body console, and a link put back by an undo, schedule one ORS
  `foot-hiking` leg in the background; the straight line, flagged, stands until it lands and stays
  if ORS refuses or the quota is spent (never cached as if routed). D87's rule was about quota: a
  skater's request path could spend it at the public's rate. A staff link is a handful a day against
  ~2,000, so the reason doesn't reach it. A link's undo restores only which lot, and re-walks.
- **Placing has an undo, every one (D226).** A put-in placed by hand is removed by its undo. A lot
  placed by hand is deleted with its lake links by its undo, refused once a put-in links to it.
  *After the merge (founder, 2026-11-25):* a skater's report naming the put-in counts as a use, so
  its undo is refused as a photo or an access alert of it refuses it (`reports.by_put_in`).
- **A known feature is drawn as any of its three shapes**: a polygon, a point with a radius, a line
  with a width, and each is redrawn the same way. `bodyFeatures.create` checks the shape as
  `updateShape` does (on the lake, under the position cap).
- **A landmark moves by a click or a drag**, in move mode, each saved with Undo.
- **The map's cursor is a crosshair whenever a click will place something**; a mark that can be
  dragged shows the grab cursor only under the pointer. (The skater web map's placing mode already
  does; the phone has no cursor.)
- **The weather sample points stay the old tool's** (the governor's ruling): suggest a grid, save,
  clear; points placed one by one are later.
- **The governor's rulings:** a put-in's spot is shown snapped to the shore while hovering; placing
  an emailed name or a proposal also needs the capability the Places tab gates it on, on the server
  too; a landmark's undo doesn't reopen the ask or the emailed name it answered, as a bay's doesn't;
  removing a landmark is in; an Inbox landmark ask's *Draw in Body →* opens Places and returns to the
  Inbox after the save.

**Why.** The founder's answers to B01-6b's forks (the phase doc's *B01-6b, the calls*).

**Related:** D87, D202, D226, D299.

## D314 — We own the summer aerial: one region-wide NAIP archive, rebuilt on demand and offered each July (B05)

**Decided (2026-11-25, founder).** In his
words: *"I'm convinced – I want to own the imagery. Let's build it"*; on its shape, *"What if we got
the whole 5-state region (go ahead and get CT/RI while you're at it, just to complete the region) in
one go, and then render from our own tiles whatever each lake needs? Rather than storing separate
satellite layers for each of the 25,000 lakes?"* and *"I want the user to be able to render the layer
seamlessly across state lines as they pan, or if they zoom in on a lake that straddles a line"*; on
upkeep, *"could we run an every-July cron to reassess the available imagery and offer to re-build
this layer if it notices a newer suitable pass for any of our region?"* and *"This should also become
part of a standard machinery pipeline that can be called on demand or via a cron!"*

- **One archive of the region** — NY, VT, NH, ME and MA, plus CT and RI (*"better to grab all the
  data now and we can crop it later"*), each state covered whole: one raster PMTiles cut from NAIP's
  own COGs (Microsoft Planetary Computer, anonymous), frames picked per quarter-quad by D315, to z18
  everywhere (D317), with a manifest and a per-cell date index (D318). Built on Fly, stored in R2
  under a dated immutable key, every stage a run row with scope and heartbeat (D218, D310).
- **The pipeline is a standard one, callable on demand**: one entry point runs it whole, one stage,
  or one area; a partial rebuild re-tiles only the cells whose frames changed and copies the rest
  from the live archive.
- **Dev only for now.** It is built to dev's key; at the prod cutover, prod points at the same dated
  object. No prod copy is made.
- **The console reads it** as one `pmtiles://` raster source in place of `USGSNAIPPlus`'s
  `exportImage` (D312's behavior kept, staff only, D316), its credit dated by D318; the USGS code
  path is deleted in the same PR.
- **A July reassessment** in Convex applies the same rule to the live catalog, diffs it against the
  published manifest and **offers** a rebuild. It only offers: it never starts a Machine and never
  spends; a person runs the rebuild with the one entry point.
- **Where the offer lands** (the founder: *"I think this belongs in the Machinery pages eventually,
  where we manage the rest of the imagery runs"*; not an Overview card, not the Inbox; and, on an
  interim surface, *"Don't worry about the interim, I'll have the Machinery built long before
  July."*). The check **only stores its result**: its run row, and a durable *newer suitable flight
  available* record holding the cells, their flight dates, what the live layer was built from, and
  the command to run — shaped so Machinery's imagery page can draw it. No email, no other surface;
  the page is owed to B01's Machinery mode.

**Why:** the founder's. A cold view of the USGS service takes 3–45 s and its flight date often never
arrives (the register's Co15, Co18); which frame we see is the service's choice. Owning the tiles
costs roughly $70 a year (~$5.80 a month at z18) and buys about a second for a first view, the choice
of frame, and independence. **What does not change:** D147 (free sources only — NAIP is public
domain, and still a photograph flown in summer, never evidence about ice, D3). The archive is console staff's
alone (D316).

**Related:** D3, D84, D146, D147, D148, D218, D310, D312, D315, D316, D317, D318,
[`phase-B05`](./phases/B05-summer-aerial.md).

## D315 — The summer aerial's frames are picked per quarter-quad: leaf-on, newest, 0.3 m within two years, clouds struck by review (B05)

**Decided (2026-11-25, founder: *"These are great rules, thanks!"*; the cloud step's mechanics are
the governor's design, from the founder's *"Also prioritize minimal cloud cover, if that's even an
issue."*).** Per NAIP quarter-quad, over every state's frames of it:

1. **Leaf-on only** — acquired 1 June–30 September, plus from 20 May south of 43.5°N. The founder:
   *"I value recency, but not if it shows dead trees and snow/ice."*
2. **The newest** of those.
3. **A 0.3 m frame beats a newer 0.6 m frame when it is at most two years older** (*"I value high
   resolution/quality, but only in combination with recency"*). So NH, MA, CT and RI take 2023 at
   0.3 m over 2025 at 0.6 m (*"Agreed"*).
4. **Minimal cloud** — NAIP publishes no cloud measure, so frames are scored from their thumbnails;
   the builder pre-screens the high scores on a contact sheet, and **the founder confirms only the
   frames that would change a pick**. Those confirmed as cloud or glare go on a committed exclusion
   list, struck before step 1 so the cell falls back to its next leaf-on frame. A threshold alone
   never strikes a frame.

Cells whose newer flights are all October or later take older summer frames (ME 2018, NY 2019), not
foliage frames: *"Sure, let's see how it looks and re-address in the future"* (to be revisited once
he has seen it). **The six cells with no leaf-on frame at 0.6 m or better** (Maine's western
mountains, north of Rumford) take **the 2 October 2023 frame at 0.3 m** (the founder, 2026-11-25): the
rule's off-season step, which picks a cell's newest frame at 0.6 m or better whatever its season, and
which the build refuses to apply to any cell not on the committed list of the six, so a seventh is a
look, never a silent pick. Frames coarser than 0.6 m are not candidates; an item whose quarter-quad
lies outside its labeled state is dropped by geometry (the catalog's "Maine 2025" items are
Massachusetts quarter-quads). Each cell keeps a fallback stack — its other leaf-on frames in the
rule's order — which shows through wherever the pick has no pixels. The rule lives in
`packages/core`, so the build and the July check run the same code.

**Why:** the founder's, in his words above.

**Amended 2026-11-27 by D319:** step 1's calendar now has a reviewed exception — frames flown leaf-on
by the calendar but already in autumn color or brown, struck by the founder's review of flight days —
and the off-season step is the rule's, not a committed list of six: a cell with no leaf-on frame left
that isn't struck keeps its newest sharpest leaf-on frame (or, flown only off-season, its newest
sharpest frame), and every run names it. The six October cells keep their 2 October 2023 frames.

**Related:** D3, D147, D314, D318, D319, [`phase-B05`](./phases/B05-summer-aerial.md).

## D316 — The summer aerial is for console staff only: not offered to skaters (amends D84 and D146, B05)

**Decided (2026-11-25, founder).** *"I don't want summer for skaters at all. This is purely to help
admins place landmarks on the map properly."* And on the older clipped reveal, a skater's summer
cutout of one lake: not that either, *"at least not for now (I'm not sure if they currently can or
not)"*. "Admins" here is console staff — admins and moderators alike, as D312 already reads him
(*"If I say "for admins" there's a good chance I just don't want the average skater to see it"*).

- **The summer aerial is drawn only in the admin console** — the Body console, the Corpus head maps,
  the Inbox's maps, the old lake editor while it stands — for anyone who can open them. Not in the
  skater web app, not on the phone, in no mode, clipped to a lake or unclipped. **Revisited only on
  the founder's word**; no phase plans it.
- **They can't today** (checked 2026-11-25 at `11290f1f9`): no skater route, component or toggle on
  the web or the phone draws a summer aerial. The skater web's reveal went with the old `MapView` in
  B03-4; `useImageryReveal`'s only callers are the console's aerial and the old lake editor. What
  is left on the skater side is dormant: the skater map's `imagery-loading` wash layer
  (`skater/map/mapLayers.ts`, filtered to match nothing, no writer) and comments; B05's app PR
  deletes the layer with the hook. The phone never had a summer tier.
- **No skater feature is planned from the archive**, and nothing goes on B04's running list for it.
- **The archive's URL** is still in the web bundle (the console is a route of the same app), so it is
  readable by anyone who looks; that is cost exposure on public-domain imagery, not a skater
  surface (B05 §5.3).

**What this amends.** **D84** made the summer aerial a skater tier: *"Tier 1 — aerial base map.
USGS/NAIP orthoimagery, ~0.6 m … Answers where's the pull-off, where's the point, is that an island.
Ships in v1."* **D146** kept imagery for skaters as content: *"satellite is content, revealed one body
at a time, clipped to that body and its access"*. For the **summer** tier both now read: staff only,
no skater reveal, for now and until the founder says otherwise. D84's Tier 2 and D146's body-scoped
reveal stand for the **winter** passes (D148), which skaters still see one body at a time.

**Why:** the founder's. The layer's job is placing and checking marks against the shore (D312); a
skater's imagery is the winter passes, whose date is the content (D84's honesty point).

**Related:** D3, D84, D146, D148, D312, D314, [`phase-B05`](./phases/B05-summer-aerial.md).

## D317 — The summer aerial goes to z18 everywhere: one archive, one layer (B05)

**Decided (2026-11-25, founder: z18 everywhere, over z17 everywhere with z18 only where the source is
0.3 m).** Every cell is tiled to z18 (0.43 m a pixel at 44°N), whatever its source's resolution: one
archive, one raster source, ~387 GB (±30%), ~$5.80 a month in R2. No two-band stacking and no second
archive by zoom band.

**Why.** At z17 the 0.6 m sources (all of New York, about 40% of Maine) would lose about half of what
the camera recorded; at z18 they are shown whole, a 1.4× upscale, which is not upscaling *"for no real
reason"* (the founder's line). The other choice also needed two stacked layers, because MapLibre draws
a tile missing inside a source's zoom range blank rather than showing the coarser one beneath. z19 is
finer than every source and stays out; the head maps overzoom z18 instead.

**Related:** D314, [`phase-B05`](./phases/B05-summer-aerial.md) §6.1.

## D318 — The summer aerial always shows the date it was flown, wherever it is drawn (B05)

> **Amended by D368 (2026-11-29).** The old lake editor no longer draws the summer aerial, so it
> leaves the list of maps below; built for every other map by D367.

**Decided (2026-11-25, founder).** *"we should always show the date of the imagery, regardless of
which tile/region."*

- **Every map that draws the summer aerial shows its flight date** — at least the month and year —
  for the imagery under the view: the Body console, the Corpus head maps, the Inbox's maps and the old
  lake editor alike.
- **When the view spans several flights**, the credit gives their range, earliest to latest
  (*Jun 2021 – Aug 2023*), so no imagery on screen is misdated by a single cell's date.
- **The date comes from a per-cell date index** the pipeline builds beside every archive, recording
  for each cell the flights that actually contribute pixels to it. The build refuses to publish an
  archive with any tile whose cell the index can't date, and the map never draws the layer before its
  index has loaded: **an undated aerial is never a shipped state.** Where the view holds no cell (past
  the coverage) the layer draws nothing, and the credit says so rather than standing there undated.

**Why:** the founder's. It is also D3's and D84's honesty rule in raster form: a photograph's date is
part of the photograph, and a summer frame from 2019 next to one from 2025 reads as one picture
unless the date says otherwise. D312's credit dated only the center when the service's identify call
answered; this dates the whole view, every time.

**Related:** D3, D84, D312, D314, D315, [`phase-B05`](./phases/B05-summer-aerial.md) §2.7, §4.2.

## D319 — The summer aerial's turned frames are struck by the founder's review of flight days, never by a score (amends D315, B05)

> **Amended by D354 (2026-11-28).** The score is the wider green measure (turned defined positively),
> the threshold still 0.6; strikes are decided frame by frame by the founder's strike rule, never by
> flight day, and the list it makes is the reviewed list; kept-but-turned picks are recorded in the
> review file. Rulings 2 to 4 stand; ruling 1's review by flight day is replaced.

**Decided (2026-11-27, founder), four rulings on the pilot's finding** that D315's calendar test for
leaf-on (to 30 September) lets through frames in full autumn color or brown — northern Maine on
27 September 2023, New York on 16 September 2024, Vermont on 20 September 2025 — while a year can
matter more than a date (New York's 18 September 2019 is green), so a stricter cutoff is the wrong
tool. His order of preference stands: no dead trees, snow or ice first; then recency; sharpness only
together with recency.

1. **The measured rule, with his review of flight days.** The calendar stays. Every candidate frame
   flown from 1 September is scored from its catalog thumbnail for how green its vegetation is; a
   frame that reads as turned is a **candidate** for striking, and the pipeline builds a review sheet
   grouped by flight day (labeled state and date). He confirms, mostly whole days at a time. Confirmed
   strikes go on a committed reviewed list in core (`NAIP_FOLIAGE_STRIKES`), the cloud review's
   mechanism: one entry strikes a whole flight day, with per-frame exceptions either way (a day's
   `keep`; a frame entry on a day not struck). **The selection reads only that list** — a screen for
   review, never an automatic rule.
2. **The threshold is 0.6**: a frame whose vegetation is under 60% clearly green reads as turned.
3. **Where striking leaves a cell nothing green at 0.6 m or better, the cell keeps the newest sharpest
   frame** and is recorded as a known off-season cell — not the 2015 1 m frames. About 80 cells in
   western Maine (around Rangeley, Rumford and Kingfield) keep their 27 September 2023 frames at 0.3 m
   in autumn color. It is a rule, not a hand list: the six-cell exception of D315 is generalized, and
   every run and manifest names the cells, so the July check can revisit them.
4. **The six October cells north of Rumford keep their 2 October 2023 frames** at 0.3 m, not the
   5 October 2018 ones.

How the build reads it (B05 §2.1, §2.1.4): a struck frame is demoted below every green leaf-on frame in
the fallback stack, never dropped, so it shows only where nothing green has pixels — autumn imagery
rather than a hole. The off-season step has two reasons, both named: `allTurned` (every leaf-on frame
struck: keep the newest sharpest of them) and `noLeafOn` (nothing flown leaf-on at 0.6 m or better:
the newest sharpest of every season). The select stage refuses to build with an entry he hasn't
confirmed; the screen never proposes a frame the cloud review kept (the Long Island and New York City
picks, D315 step 4) or one not leaf-on by the calendar.

**Known limits, stated on the sheet:** cities read as not green; some partly yellowed frames pass;
dull July frames aren't judged at all (only frames from 1 September are scored); and the USDA stitches
some quarter-quads from more than one flight under one date (about 130 picks probably hold such a
strip), so the date shown for that strip is the frame's stated date and can be wrong for the strip.
Not chased: fixing it would need the USDA's seamline files.

**Why:** the founder's. A score is evidence, not a judgment: the same number means a turned forest in
Maine and a city in July, so a person looks, by the flight day he can recognize. D3 is untouched: a
summer photograph, its date shown (D318), never a claim about ice.

**Related:** D3, D314, D315, D318, [`phase-B05`](./phases/B05-summer-aerial.md) §2.1.4.

## D320 — A Corpus duplicate is a pair, fed by both systems, its partners recorded by the merge (B01-7b)

**Decided (2026-11-28, governor, rulings GR1–GR5 of B01-7b's interrogation).** One task per pair of
bodies, keyed by both (`dup:<lesser id>:<greater id>`, filed under the lesser with the greater as
`pairedWaterBodyId`, read through either body); a group is its pairs, and the lane counts pairs. The
merge carries each overlap partner as catalog ids (`duplicateOf`), the import flags the pair unless
both halves hold a settled answer (D306), and the pairs queued before that campaign are stamped once
from that campaign's own merge output, never re-measured. Each flag stores its reason and overlap
(`dedupEvidence`), so no list or import clips a polygon. A row reads the partner's library row, never
its body. A pair with a skater's drawing in review stays the Inbox's (D289).

**Why:** the boards decide pairs; a group key moves with every decision; the merge already made the
verdict, and a second measure in Convex would cost the large lakes' outlines to reach a possibly
different answer.

**Related:** D36, D289, D306, D307, [`phase-B01`](./phases/B01-admin-console.md) *B01-7b*.

## D321 — Making a bay, or a landmark, of an orphan is a merge with its child, undone as one unmerge (B01-7b)

**Decided (2026-11-28, governor, rulings GR6–GR8).** *Make a bay of …* and *Demote to landmark* create
the child first, through its own write and its own audit row, then merge the orphan into the parent
with the fold recorded on the merge row (`metadata.fold`) and the task decided by that row
(`mergeBodyInto({ decides })`). The merge's undo is the unmerge as built: its first transaction removes
the child when it stands as created, and leaves it, counted on the unmerge's row, when it was edited
or removed since. No `make_bay` / `unmake_bay` verb pair. An undo that re-files a task a row decided
reopens that task rather than filing a twin.

**Why:** the merge's change set, paging, receipts, resume and abandonment are built and proved; a
second verb pair would rebuild them.

**Related:** D226, D291, D320, [`phase-B01`](./phases/B01-admin-console.md) *B01-7b*.

## D322 — An orphan bay's holders are measured in Convex, and a settled orphan bay holds until its own outline changes (B01-7b)

**Decided (2026-11-28, governor, rulings GR9–GR10).** A job (`corpusTaskJobs:measureBay`) measures each
candidate holder's share of the bay with core's `coveredFraction`, within the bay's box grown by its
diagonal, and stores the top three on the body (`bayHolders`) with the outline they were measured
against (`bayHoldersFor`); the task reads *not recorded* until then. A bay's settle is held to its
own outline's fingerprint (D306's evidence for `bay-without-parent`).

**Why:** the facet and the floor need one area measure, the import can't afford a clip per bay, and
the import can only compare evidence its record carries.

**Related:** D306, D321, [`phase-B01`](./phases/B01-admin-console.md) *B01-7b*.

## D323 — An orphan bay its lake already holds folds into that bay (B01-7b)

**Decided (2026-11-28, founder: FQ1, option (a)).** Where the lake already holds a bay overlapping the
orphan's clip, or of the same name (*Melvin Bay* on Winnipesaukee), the Orphan bays lane offers a
fourth way out, *Fold into <lake>'s <bay>*, drawn only then: the same merge as *Make a bay*, with no
new sub-area — the orphan's reports re-filed under the existing bay — decided `folded` and undone as
the other folds are (D321). It takes `corpus.duplicates` alone, since nothing is created.

**Why:** *Make a bay* would draw a second Melvin Bay, *Demote to landmark* a point beside the bay, and
*Not a bay* would keep a duplicate body; the fold is the merge *Make a bay* already runs, minus the
sub-area.

**Related:** D321, [`phase-B01`](./phases/B01-admin-console.md) *B01-7b*.

## D324 — A chord re-fit is a task on the bay, its other outline kept beside it, and a bay kept as drawn holds until its lake's shore moves again (B01-7c)

**Decided (2026-11-28, governor, rulings GR17–GR22 and GR24 of B01-7c's interrogation).**
- **One task per bay under review** (`refit:<subAreaId>`, on the bay's lake), filed, re-homed and left
  by the bay's own sync, never by its lake's: a lake's merge moves the task with the bay to the
  survivor. The lake's own sync reads only its own kinds, by index, so no number of re-fits on a lake
  can hide its intake questions.
- **The campaign, merge or restore that re-fits a bay records what it didn't keep**
  (`subAreaRefits`): the outline the bay doesn't have now, the drawn mouth's side, the cause and its
  date, the area ratio, the overlap, how far the mouth moved, and the lake's old shore near the bay
  where the caller has it. No read clips a polygon.
- **What each review offers:** a review that kept the drawing offers the re-fit or the drawing; one
  that applied the re-fit is confirmed, never undone back to a drawing that no longer fits the lake
  (D10); a stale mouth's re-clip is kept by dropping the mouth. A redraw or mouth save in the Body
  console decides the task too, and its undo puts the question back.
- **A bay kept as drawn holds until its lake's shore moves again** (`refitSettled`, D306's rule for
  bays): a merge into a lake whose shore didn't move re-asks nothing.

**Why:** the bay is the question, not the lake; the drawing and the re-fit can't be compared once one
is overwritten; and a decision must hold against the shore it was made on. No bay is under review on
dev and prod has never been initialized, so the design's derive-at-read path for reviews recorded
before this (fork 7) was not built.

**Related:** D10, D201, D215, D306, D320, [`phase-B01`](./phases/B01-admin-console.md) *B01-7c*.

## D325 — The email mention counts are stored by spelling, parent, state and winter, and tied to a body only when the spelling names one body in its state (B01-7c; amends D308)

**Decided (2026-11-28; the founder's FQ3, option (b), and the governor's rulings GR27–GR29).**
- **Stored** (`mentionCounts`): one row per spelling, parent body's name, state and winter, with a
  count of messages — never text, a sender, a message id or a date finer than the winter (L5a).
  Loaded by hand from the extraction's per-message inventory by a dry-by-default loader, a derived
  run (`mention_counts`), never a campaign pass.
- **Name conflicts** draw each name's email total and the last winter it was mentioned in, and
  *Suggested* on the name with strictly the most — only when no other listed body in that state
  carries the spelling; otherwise they say the emails can't tell which body they mean. **No strip by
  winter** (the founder's (b)): the inventory holds three winters (2023–24 to 2025–26), and the
  suggestion, not the history, is what the board's emails are for.
- **Place names** draw each spelling's email count and *Suggested* on the most used. They draw **no
  counts by winter**: their board draws none (D308's "Place names' counts by winter" is amended).
- A count is never a settle's evidence, so no load re-asks a settled name (D306); only a new load
  changes a count or a suggestion.

**Why:** no row of the inventory names a body, and tying it to one at load would put one pond's
emails on another's name; three winters is what exists. On the 2026-11-28 snapshot the emails speak
to 23 of 436 open name conflicts and pick a name on 22, so the founder kept *Suggested* and the
counts and dropped the strip.

**Amended (2026-11-29, governor, on review).** "Another listed body in that state carries the
spelling" is asked by the key the counts are stored under (`mentionKey`, which folds case, a leading
*the*, apostrophes and punctuation), over every name a body goes by — its shown name, each claim and
alias — not by its displayed name alone. Each listed body's keys are stored by state (`bodyNameKeys`),
kept with its library row; a read past its cap reads ambiguous, and until the keys are backfilled no
claim is credited. And a load is shown whole or not at all: each load's rows are written beside the
one on show, published once every batch landed (`mentionLoads`), and only the published load is
counted.

**Confirmed (2026-11-29, the founder: *"As built"*).** A dormant body counts as listed for that
check: it keeps its name keys, which only a removed, rejected, merged-away or deleted body loses. The
amendment above stands.

**Related:** D202, D306, D308, [`08`](./08-legal-feasibility-checklist.md) L5a,
[`phase-B01`](./phases/B01-admin-console.md) *B01-7c*.

## D326 — Corpus's hand-offs to the Body console are live once its tools exist (B01-7c; amends D304)

**Decided (2026-11-28, founder: FQ4, option (a)).** D304 drew Chord re-fits' *Redraw in Body →* and
Place names' *Place it in Body →* unavailable because the Body console's tools didn't exist; B01-6
built them. Both are now links: *Redraw in Body →* opens the bay's lake on the Shape tab with the bay
lit and the mouth tool armed (a new arrival, `?mouth=<bay id>`); *Place it in Body →* opens the
name's lake on the Places tab with the name lit, drawn only when the name has a lake. Task modes
remain their own wave (D304 otherwise stands).

**Why:** the reason they were unavailable is gone, and a stale mouth's only real fix is the mouth
tool.

**Related:** D304, [`phase-B01`](./phases/B01-admin-console.md) *B01-7c*.

## D328 — A Pre-Season Pass still open when the next July comes ends, and says what it left (B01-7d)

**Decided (2026-11-28, founder: FQ6, option (a)).** When a season's Pre-Season Pass opens, every
earlier pass not yet finished — still open, or still computing — ends: it reads *Ended with N
undecided*, its record keeping when it ended and how many of its tasks were still undecided, so
nothing reads as finished that wasn't. Its open tasks leave the queue; a pass already done stays done.
Every pattern still waiting is asked again by the new pass anyway (the July run recomputes every
body); last winter's pins no one decided drop out of every cross-lake queue, each keeping its record
(until the old editor retires, its PromotionTool still promotes a single pin). The rule lives in one
place, `corpusPasses.endPriorPasses`, run in the new pass's first transaction. Not taken: carrying the
old pass's open pins into the new Promotion lane (b), or holding the new pass until the old one is done
(c).

**Why:** a pattern that recurs is asked again by construction; a single sighting nobody judged in a
full year, and that didn't recur, is the weakest signal the pass carries; and holding this July's
review until last year's is finished would make the newer, more useful review wait on the older.

**Related:** D302, [`phase-B01`](./phases/B01-admin-console.md) *B01-7d*.

## D329 — An orphan bay that only touches its lake can be a landmark on that lake's shore (B01-7b)

**Decided (2026-11-28, founder: the open Orphan bays question, option (a)).** *Demote to landmark*
counts a lake the orphan touches as its holder, even at 0 % of its area: the lake holds some of the
bay, or its shore lies within the corpus's one touching rule (30 m edge to edge, the rule a body's
touching neighbors use — `TOUCH_METERS`, now in core and read by both). The landmark goes on the lake:
the orphan's interior point where the lake holds it, else a point in the part it holds, else the
point on the lake's shore nearest the bay. *Make a bay of …* keeps its floor (a quarter of the bay
inside the lake, fork 6), and a lake the orphan only touches is told so in its own words; the fold
into an existing bay (D323) is unchanged. `bayParents` answers each candidate's verbs by the same
rule, so a touching lake draws *Demote to landmark* and says once why it can't take the bay; the
undo is the fold's (D321).

**Why:** on dev's 14 orphan bays only one lay inside a lake, while several sat a few meters off one
(S5's read); a bay beside a lake isn't an arm of it, but it is a named place on its shore, and *Not
a bay* alone would lose the name.

**Related:** D321, D322, D323, [`phase-B01`](./phases/B01-admin-console.md) *B01-7b*.

## D330 — A refusal says what refused it, and our own name rule raises no Contested question against catalogs that agree it is still water (B01-7b)

**Decided (2026-11-28, founder: Contested as water — "B", fix the rule; then, on how wide: "C, might
as well settle all that we can as part of the process, right?").** Every stored refusal
(`classRefusals`) carries its basis: `catalog` (the catalog's own class refused it) or `name` (our
name rule refused the catalog's copy, with the `NAME_DROP` word it matched — `pit`, `brook` — while the
catalog itself was silent; its `token` is then the catalog's plain tag). A name-rule refusal raises no
`class-dissent` when NHD and 3DHP both class the body and every catalog that classed it says lake/pond
or reservoir — whatever the word, a flowing or built name included (Little River, Wastewater Treatment
Basin). A refusal a catalog made that no family settles still raises it (OSM's inland `tidalflat`).
The rule settles more, never less: every dissent the families settled stays settled. The basis is in
no evidence fingerprint: `class-dissent` has none yet, and no other reason reads the refusals, so the
campaign that first carries it asks nothing again. With no Contested lane (the old review page retired,
Co22), a contested body says so on its Body console's Names tab, each refusal by its basis.

**Why:** 18 of n7-4's 20 dissents were our rule wearing OSM's tag, and read as "OSM says not water";
the lane can't word a row honestly without the basis, and a word in one catalog's name against two
federal "lake"s is not a question worth a queue — the founder settled all of them.

**Related:** D96, D306, D307, [`phase-B01`](./phases/B01-admin-console.md) *B01-7b*, §4.8.

## D331 — On a survivor's own campaign line, its merged-away half is the survivor; a merge moves no catalog id (B01-7b)

**Decided (2026-11-28, founder on Divol Pond: "What will prevent this from continuing to happen in the
future?").** `importCanonical` follows a matched tombstone's `mergedIntoId` chain (at most 8 hops,
cycle-safe; a chain that dead-ends stays a refusal) and counts the tombstone as its survivor **when the
line names the survivor itself by another id**: the two are one row, the survivor is patched, and an id
found only on the tombstone moves onto it, so each catalog id lives on one row. A line naming only
tombstones — the loser's own line, a pair a moderator merged that the catalogs still publish apart — is
left as before and lands on its tombstone. A merge (`mergeBodyInto`, behind every merge path) moves no
catalog id, for the same reason. A line naming two live bodies is still declined and filed as a pair
(D320); no flag names a body merged away. A body already flagged against its own tombstone is cleared
once by `waterBodies:repairMergedAway`, dry by default.

**Why:** Divol Pond's survivor never held the folded row's 3DHP id, so the merge's line — the
survivor's own, carrying both features' ids — resolved to the survivor and its tombstone, was declined
as two rows, and flagged the pair (n7-4). Moving ids at merge time, or following a tombstone a line
names alone, would let a loser's own line overwrite its survivor's outline every campaign after a
moderator's *Keep A / Keep B*.

**Related:** D36, D93, D226, D320, [`phase-B01`](./phases/B01-admin-console.md) *B01-7b*, §4.8.

## D332 — `backfillCells` is the corpus campaign's last pass (B01-7b)

**Decided (2026-11-28, governor).** The import carries each body's stored richness term onto its new
area instead of resetting the score to area and boost (it can't afford to read it; the score is
additive), and every writer of a body's score keeps its open Corpus tasks' rank true in the same
transaction (`rankFollowsScore`). `run-corpus.sh` runs `waterBodies:backfillCells` as its last pass,
after the landmark load (`pnpm --filter @skating/etl backfill-cells`, a run row of its own kind,
`prominence_backfill`), failing the campaign if it fails and safe to re-run whole: only the backfill
re-reads the richness term (put-ins, depth, contours, activity), and it ends by checking that every
open task ranks by its body's score, repairing any that don't. Its closing steps also print
`waterBodies:pruneNotInCampaign` as a dry run with its apply form (the founder's ruling on bodies a
campaign stops emitting): dormant, never deleted, protected bodies skipped.

**Why:** n7-4 left the backfill to a hand that never ran it: 14,199 scores fell and 1,253 bodies drew
a zoom or two later; when it ran, 499 open tasks kept ranking by the lowered scores for ~3 hours, the
backfill telling no task; and nothing touched the stored bodies its merge no longer emitted.

**Related:** D353, [`phase-B01`](./phases/B01-admin-console.md) *B01-7b*, §4.8.

## D340 — Machinery is built as B01-8: sequential PRs, watching the campaign first, a page in the sidebar only once built, real triggers pressed only by the founder (B01)

**Decided (2026-11-26 and 2026-11-27, founder).** Machinery (§5.5, D218, D219) is the wave B01-8,
built alongside the Corpus wave's last PRs (B01-7b–7d).
- **Sequential PRs off `origin/main`**, each rebased onto main just before it opens. **The order:**
  the Machinery frame and the "watch the campaign" slice of Machinery › Corpus (B01-8a); the cron-run
  backbone and Imagery; Weather; the rest of Corpus and Enrichment; Health; the Cost Ledger. Imagery
  and Weather take two PRs, three if needed. Notifications, Rollovers, Analytics and Retention are
  not in this batch.
- **A page joins Machinery's sidebar only when it is built** (the Corpus precedent, D300); until
  Health lands, `/admin/machinery` opens on the first built page. No *Cost ledger* entry and no
  dollar figure anywhere until the ledger lands.
- **Dev deploys are asked of the founder one at a time** (a deploy from this wave's branch would drop
  the Corpus wave's unmerged indexes), and **only the founder presses a real trigger on dev** — *Run
  now*, *Retry failed*, *Repair gaps now*, starting a campaign. Delegates prove with `convex-test` and
  a throwaway local backend, and each PR lists the buttons awaiting his first press.
- An old page retires in the PR that replaces it (D305): `/admin/imports` with the rest of Corpus and
  Enrichment (B01-8d, since it also lists the enrichment runs); the Open-Meteo meter on
  `/admin/ice-calibration` with Weather; the imagery panel on `/admin/seasons` with Imagery, the season
  settings staying and the operator emails re-pointed.

**Why:** the founder wants to watch the next corpus campaign on the console, so the page that shows
it comes first; and two waves sharing one dev deployment can't each push when they like.

**Related:** D218, D219, D300, D305, D310, [`phase-B01`](./phases/B01-admin-console.md) *Machinery
(B01-8, the design)*.

## D341 — The corpus campaign's live record: its run logger's lines, a row for the campaign, beats from every silent pass, and one stall rule (B01-8a)

**Decided (2026-11-26 and 2026-11-27, founder; the mechanics are the design's).** The founder runs the
next corpus campaign only after B01-8a is merged, deployed to dev and pulled to his laptop, to watch
it on Machinery › Corpus. So everything that page draws is written by the campaign itself, from 8a
(D310's reasoning: a page built later can't replay what a campaign didn't write):
- **The live log**: the run logger sends its own lines — start, stages, the counts at each flush,
  failures, close — to a capped table (`runEvents`) at each flush. No loader is edited for the log.
- **A row for the campaign itself** (`importRuns` kind `corpus_campaign`), opened and closed by
  `run-corpus.sh`: its flags, its planned passes, its exit status and the pass it stopped at, and a
  heartbeat between passes. Each pass records the campaign row as its parent.
- **The silent passes beat**: the merge, the landmark match and its export, the region masks and
  the small loads get progress flushes, about once a minute, so a stall rule on `progressAt` is
  honest.
- **One stall rule, in core** (`runLiveness`): late past twice a run kind's expected quiet gap,
  stalled past ten times it (board `live-v5`). The gaps are provisional until the campaign's own
  lines measure them.
- Every addition degrades on a dev that hasn't been deployed: the run is recorded as before, and
  only the new lines or the campaign row are lost, with a warning.

**Why:** today a campaign leaves a log file on the laptop and rows that say `running` after the
process died; the merge, the longest pass, says nothing for its whole run.

**Related:** D218, D310, D342, [`phase-B01`](./phases/B01-admin-console.md) *Machinery (B01-8, the
design)*.

## D342 — Mark failed and Wait 30 minutes are stored server writes, each with an undo; Stop is built and not drawn (B01-8a)

**Decided (2026-11-26 and 2026-11-27, founder).**
- **Mark failed** is a real write under a new capability (`machinery.corpus`, admin): who, when and
  why, an audit row, and an undo that reopens the run. **A late `finish` from the laptop never
  erases it**: the loader's own close is kept beside the mark, and the undo restores it.
- **Wait 30 minutes** (the stalled alarm held for half an hour; §5.5's "Keep waiting", renamed by the
  boards) is stored on the run, so every admin and the Overview see it; its undo ends the wait.
- **Stop** (the plan's *Cancel*) is built and hidden: a request stored on the run, which the run
  logger sees at its next flush and stops on, closing its row; no control is drawn. The founder
  expects the campaign to run on Fly eventually.

**Why:** a mark made on one admin's screen that another can't see, or that the laptop can overwrite
later, would be a second, quieter version of the problem the page exists to solve.

**Related:** D217, D226, D341, [`phase-B01`](./phases/B01-admin-console.md) *Machinery (B01-8, the
design)*.

## D343 — One run record for every cron: a heartbeat per job, a compact day of ticks, and per-run logs in their own capped table (B01-8b)

**Decided (2026-11-26 and 2026-11-27, founder).** Not one table per pipeline. Each cron keeps a
heartbeat row and a compact per-day list of its ticks (the imagery pump ticks 480 times a day; no
row is written per quiet tick); a run that did work gets a run row, and its log lives in a capped
table with a retention sweep. A new capability, `machinery.weather`, sits beside `machinery.imagery`
for the weather triggers.

**Why:** every pipeline page and Health read one shape; register Sh4 (a job's last run) is paid by
the same table.

**Related:** D218, D340, [`phase-B01`](./phases/B01-admin-console.md) *Machinery (B01-8, the
design)*.

## D344 — An imagery cutter's log comes from both the cutter and the pump (B01-8b)

**Decided (2026-11-26 and 2026-11-27, founder).** The cutter uploads its own log to R2 as it runs, so
a killed machine leaves all but its last seconds; and the pump captures the machine's exit event and
exit code, and Fly's own log lines, when it settles the cut — the only place an out-of-memory kill is
named (today the exit code is usually lost, because the machine is destroyed first). A succeeded
attempt's log is drawn collapsed and a failed one open. An executor delegate may build and pin the
new cutter image.

**Why:** either source alone misses a failure the other sees: the cutter can't report its own kill,
and Fly's logs age out within hours.

**Related:** A06i, D214, D343.

## D345 — A pipeline page draws what the pipeline does, and answers five questions in order (B01-8c)

**Decided (2026-11-26 and 2026-11-27, founder).** Weather draws one run as the code runs it — cells
done, cells failed, and that the gap repair picks the failures up — not the board's batch-retry
ladder; no pipeline behavior changes for the page. It adds the failures grouped by cause (timeout,
rate limit, server error, one sample each), which today are only written to the logs. Every
pipeline page answers, in order: is it on time; did the last run do its job (output against what
was expected); what is still broken (open gaps, and the oldest); why (failures by cause); what do I
press. What the founder wants beyond visibility is kept as a follow-up register.

**Why:** a page that draws machinery the code doesn't have would mislead the person reading it at
the moment it matters.

**Amended 2026-11-28 (founder call, B01-8c's fork 2, option b) — the gap repair now catches a
partially filled past day.** *The gap repair picks the failures up* was not true when it was written:
the repair counted a day as present if any row existed, so a cell that failed an append kept a
partial day the repair never touched, and only the next day's append (its three-day overlap) filled
it. From B01-8c-1 the repair treats a past day (on or before yesterday) with fewer than 23 hours as a
gap and re-fetches it — at most one request of up to ~32 days per affected cell per run, the same
request it already makes for a missing day — and counts what it repaired. This is the one pipeline
behavior B01-8c changes; the page then draws it as it runs. As built (B01-8c-1), the reach back for
a partial day is bounded per run: 2,000 weighted Open-Meteo calls (80 % the filter tier's, 20 %
browse's), and never more than leaves the day's meter at 7,000 (D158); the oldest partial days go
first and the rest wait for the next run. A day a refetch of the finished day still leaves short is
left as it is, never asked for again.

**Related:** D3, D218, D349, [`phase-B01`](./phases/B01-admin-console.md) *Machinery follow-ups*.

## D346 — Machine-minutes before dollars, and next-run times only where a cron has a fixed time (B01-8b, B01-8c)

**Decided (2026-11-26 and 2026-11-27, founder).**
- Fly's cost is shown as machine-minutes, with no dollar figure, until the Cost Ledger lands (D219's
  "never invent a dollar").
- The daily and weekly weather and watch crons move to fixed UTC times, so their next run can be
  shown; an interval cron shows its interval and its last run, never a next-run clock time (an
  interval's phase is set at deploy and no function can read it).
- *Pause* and *Try again now* stay on the Imagery page, though its board omits them; the waiting
  state draws no *Run now* on the poll, which does nothing before imagery is started.

**Why:** each is the honest version of what the boards drew.

**Related:** D219, D340, D343.

## D347 — Every cron runs through one recorder, kept true by a registry and a guard (B01-8b)

**Decided (2026-11-27, B01-8b's design, ruled by the governor; the founder ruled its forks the same
day).** The crons are entries in one registry (`convex/cronJobs.ts`); two dispatchers run each job (a
mutation as a nested transaction with a reserve, an action's handler in-process), record a tick per
execution in a heartbeat and an hourly or daily tick row, and a run row with its log for a tick that
did work or failed. A job says it did work through its return value. A test fails when a cron is
registered outside the registry. Each entry carries its recording mode: the five crons that tick
every one to three minutes record their failures and work as they happen and their quiet ticks once
an hour (the founder's fork 1, option c: the app stays well inside Convex's free plan); every other
cron records every tick.

**Why:** a record every pipeline page and Health can read, which no job can forget to write.

**Related:** D343, D346, [`phase-B01`](./phases/B01-admin-console.md) *B01-8b — The design*.

## D348 — A cut's log is the cutter's own upload merged with Fly's word at settle, kept in Convex; finished Machines wait for the pump (B01-8b)

**Decided (2026-11-27, B01-8b's design, ruled by the governor; the founder ruled fork 2 the same
day).** The cutter stamps every line it writes and uploads its log to R2 while it runs, to a key the
pump hands it (`logs/cuts/<season>/<granule>/a<attempt>.log`). Machines are created with
`auto_destroy: false` and kept stopped until the pump reads them (fork 3, the governor): at settle
the pump reads the Machine's exit event (code, out of memory, times) and, for a cut that didn't
land, Fly's own log lines; merges them with the upload (one pure function in core, ordered by each
line's own clock, Fly's app lines kept only past the upload's last, capped with the end kept);
stores the lines in Convex under the attempt; deletes the R2 object; and destroys the Machine. A
stopped cut Machine the pump finds while listing is destroyed then: one whose attempt is settled
(its exit read first if the settle couldn't), or one no attempt claims once stopped an hour; never
one whose attempt is open, and never another app's Machine. Past 50 stopped cut Machines it can't
clear, no new cut starts and the admins are emailed once a day; while any are left stopped the pump
lists and sweeps even with nothing queued. One attempt is one row (`imageryAttempts`), numbered past
the granule's highest (never reused), kept with its granule; its lines are kept 200 days when it
failed, 30 otherwise. The bucket is public, so the object lives minutes and a 30-day lifecycle rule
on `logs/` is the net; the bucket's public base is `r2.dev`, not a custom domain, so no rule blocks
`/logs/*` (fork 2, the founder: (b) on a custom domain, else (a) — (a), as built).

**Why:** D344's two sources, made capturable: the exit is otherwise destroyed before anything reads
it, and the page reads only Convex, never a signed URL in a browser.

**Related:** D344, D346, D347, [`phase-B01`](./phases/B01-admin-console.md) *B01-8b — The design*.

## D349 — A run that continues past its tick is one run (B01-8c)

**Decided (2026-11-28, B01-8c's design, ruled by the governor).** A job that schedules its own
continuations opens its run before its first batch; every continuation carries the run's id and
adds its counts, failures by cause and lines as it ends; the run closes when its last branch ends,
and a run with no word past the action limit is closed as killed by the next one. The dispatcher's
tick and the run are merged, not doubled.

**Why:** a weather append is ~77 batches and the backbone saw one; a page can only answer *did the
last run do its job* for a run it can see whole.

**Related:** D343, D345, D347, [`phase-B01`](./phases/B01-admin-console.md) *B01-8c — The design*.

## D350 — The weather crons run at fixed UTC times ordered by what they depend on, and Machinery › Weather holds the Open-Meteo meter (B01-8c)

**Decided (2026-11-28, B01-8c's design, ruled by the governor).** The registry walk weekly on Sunday
at 05:00, the appends daily at 07:00 and 07:15 (two hours past the lake's midnight), the gap repair
at 10:00 (after both); the meter reads against Open-Meteo's published 10,000 a day with D158's
7,000 marked, and leaves `/admin/ice-calibration`.

**Why:** D346's fixed times, chosen so a day is complete before it is stored and repaired after it
is written.

**Related:** D158, D346, [`phase-B01`](./phases/B01-admin-console.md) *B01-8c — The design*.

## D351 — Every recorded run lists on exactly one Machinery page; Enrichment takes what the campaign doesn't, and `/admin/imports` retires into Corpus and Enrichment (B01-8d)

**Decided (2026-11-28, B01-8d's design, the founder's fork 1 ruled (a); the aerial stages placed by
the founder the same day).** A run kind's page is one exhaustive table in core (`RUN_LISTING`), and a
kind added without one fails a test. Corpus takes the campaign's kinds, the season's standing
rollover and the TIGER areas load; Enrichment takes everything else — the depth, elevation, wind,
contour and access loaders and region stats — and the leftovers under a chip: the archive fetches
and the R2 mirrors as *archive*, the map summary backfill and the summer aerial's three stages as
*derived*. A campaign's passes draw in their campaign. The stored `listedIn` holds exactly the two
pages, and the listing backfill lists the old rows. *Mark failed* and *Wait* on a run are gated by
the page it lists on (`machinery.corpus`, `machinery.enrichment`; both admin-only). `/admin/imports`
and its run detail leave with their replacement; a redirect keeps the URLs printed in old logs
working.

**Why:** D305's rule that a legacy page leaves with its replacement, and a page that can't show a
run is a run nobody sees.

**Related:** D305, D341, D342, [`phase-B01`](./phases/B01-admin-console.md) *B01-8d — The design*.

## D352 — Enrichment coverage is counted in the Bodies library's stored counts (B01-8d)

**Decided (2026-11-28, B01-8d's design; the founder's fork 3 ruled (b), and the fill ruled the
same day).** Elevation, wind, depth, contours and each depth source are count keys in
`bodyLibraryCounts`, moved by the same refresh that keeps the library, and versioned on the row
(`coverageV`) so a row is counted once: an older row claims none of them until a refresh stamps it.
The keys fill through the existing drift repair over about four days after the deploy (no one-shot
backfill); Enrichment's head reads *Counting* until every row is in and draws no share before then.
A depth load records its moves onto and off each rung of the ladder in its run's counts, so the
ladder says what that run changed; what the loads write is unchanged. A body the drift repair can't
refresh (parked, or failing) is counted from its rows as stored when the repair passes it, as every
other facet of such a row already is, so the head reaches whole; its next successful refresh moves
the keys to the body's truth (B01-8d-2's build).

**Why:** the facts are already on the library's row, and a corpus-wide read per view is what the
free-plan aim rules out. The first fill is a one-time cost of up to ~600,000 count writes over the
four days, watched on Convex's usage page.

**Related:** D3, D303, D345, [`phase-B01`](./phases/B01-admin-console.md) *B01-8d — The design*.

## D353 — The console presses none of the steps after a load: it shows each one's state and the command to run it (B01-8d)

**Decided (2026-11-28, B01-8d's design, the founder's fork 2 ruled (c)).** Machinery's *Afterwards
on Convex* reads the weather-cell walk a load asked for (synced, waiting, or not asked, and why),
region stats' newest run and catalog coverage's newest measure, and draws no button for any of
them: the walk stays on its schedule and the loads' own requests (D350, B01-8c's fork 1), and region
stats (`convex run regionStats:recompute`) and catalog coverage (`etl measure-3dhp`) are commands to
copy. *Your machine* prints, from a stopped campaign's recorded flags, the commands that finish it
(`run-corpus.sh` has no resume flag), and a pass's *Run it again* its own command with its
campaign's flags; every command is core's, checked safe to paste, or none is printed. The console
runs none of them. Region stats' recompute beats once a page so its run reads *running* or
*stalled* like any other.

**Why:** a corpus-wide read (a recompute measured at 85.3 MB over a 25,000-body synthetic table,
B01-8d-1; ~170 MB a walk) is the founder's to start, and a button for a laptop job is a lie.

**Related:** D341, D345, D350, [`phase-B01`](./phases/B01-admin-console.md) *B01-8d — The design*.

## D354 — The summer aerial's turned frames are struck by the founder's rule, frame by frame, under a wider green measure (amends D319, B05)

**Decided (2026-11-28, founder), on the analyst's recalibration** of D319's score: frames he would
call green enough scored 0.2–0.4, mostly olive and yellow-green hardwood (red about equal to green)
and the hazy 2021 Maine flights, which the first measure (green only when `(G − R) / (G + R) > 0.02`)
counted against the frame.

1. **The wider green measure; the threshold stays 0.6.** A vegetation pixel counts against a frame
   only when it is positively autumn-colored: red brighter than green, and a hue from pink round to
   50° (orange, red, brown, the pinkish gray of bare canopy) or a strong yellow-gold (chroma at least
   25) — `r > g && (6·(g − b) < 5·(r − b) || r − min(g, b) ≥ 25)`. The score is one minus that share
   of the vegetation; olive, khaki and dull yellow count as green. The pixel classes and the
   no-verdict rule are D319's. No frame scores lower than under the first measure.
2. **Frame by frame on every flight day.** No whole-day strike, on earlier judgment or otherwise —
   Vermont 20 September 2025, New York 16 September 2024 and Maine 27 September 2023 included. The
   whole-day entry stays in the list's format for a ruling a person writes; the screen never makes
   one.
3. **The strike rule.** A frame reading turned (under 0.6) that is a cell's pick is struck only if
   its score is under 0.4, or the cell's replacement — what the selection picks with every turned
   frame of the cell struck — is no lower in resolution **and** less than two calendar years older.
   Otherwise it is kept. Struck, the cell's next pick is weighed the same way against the same
   replacement; a turned frame that is a pick nowhere is struck too (demoted in its cell's fill
   stack); a cell that keeps its pick strikes only the frames walked past. Cells never interact, so
   the answer doesn't depend on the order anything is visited.
4. **Kept-but-turned picks are recorded in the committed review file and on the sheet only** —
   each with its cell, score, the replacement it would have had and why it stayed (coarser, two or
   more years older, or both). Core's off-season reasons and the manifest are unchanged. The ~80
   western Maine cells D319 ruling 3 named and the six October cells stay known off-season cells: 37
   of the 80 still reach the off-season step; the other 43 now read summer on the **same frame** and
   are carried by name in the review file (`FOLIAGE_RULED_OFF_SEASON`).
5. **Approved as a rule, not frame by frame.** The list the rule makes is the reviewed list
   (`NAIP_FOLIAGE_STRIKES`, `reviewedBy: 'founder'`, 2026-11-28) once committed; the select stage's
   refusal of an unconfirmed entry still stands. The list is the rule's answer for the catalog walk
   and the cloud review it was made from (`NAIP_FOLIAGE_STRIKES_WALK`), and the select stage refuses
   to build it on any other: a new campaign builds on that walk, copied in, or runs the review on its
   own walk and commits the list it makes, confirmed by this ruling (the independent review,
   2026-11-28). The approval is of the rule at 0.6: a review at another threshold only proposes. The cloud review's two strikes and 23 kept frames
   are untouched: the rule never strikes a kept frame.

For `naip-20261127`: 436 frames struck, 163 turned picks kept (113 two or more years older, 45 both,
5 coarser), 211 of 9,168 cells change (Maine 100, New York 75, Vermont 36), 52 from 0.3 m to 0.6 m,
all in Maine — against D319's first proposal's 1,074 and 264.

**Why:** the founder's. The first measure called summer olive autumn, and striking every turned
frame cost sharpness and years where the autumn was mild; a fully brown frame is still struck
whatever the replacement costs. The score stays evidence (D319's *why*); what changed is that he
ruled on the rule, so the list follows from it.

**Related:** D3, D315, D318, D319, [`phase-B05`](./phases/B05-summer-aerial.md) §2.1.4.

## D355 — The app reaches Open-Meteo through its own Cloudflare Worker when one is configured (B01)

**Decided (2026-11-28, the founder's ruling on the dev 429s).** Every Open-Meteo request goes through
one door (`convex/lib/openMeteo.ts`, core's `openMeteoRoute`). With `OPEN_METEO_PROXY_URL` unset or
blank it is the direct request it always was. With it set (and `OPEN_METEO_PROXY_KEY`), the request
goes to our Worker (`packages/open-meteo-proxy`), which forwards GET on exactly `/v1/forecast` and
`/v1/archive` to Open-Meteo's two hosts behind a shared key compared in constant time, forwards none
of the caller's headers, relays Open-Meteo's status, body and rate-limit headers, follows no
redirect and caches nothing; anything else is refused without contacting anything. An address set
wrong (not `https`, credentials, a query, a short key) fails every request as a misconfiguration and
is never quietly sent direct; loopback `http` is accepted only on a local deployment. A refusal is
recorded with Open-Meteo's own reason and its `Retry-After` / `X-RateLimit-*`; a run's pacer waits
a minutely 429's `Retry-After` (or a short jittered backoff) and stops the run's asking on an hourly or daily limit, three 429s in a row, or a minute of waiting. Rollback: unset
`OPEN_METEO_PROXY_URL`.

**Why:** since 2026-11-28 ~11:37 UTC every call from dev was refused with HTTP 429 while the same
request from a laptop succeeded and the app's own volume was ~2.5% of the daily limit. Open-Meteo
counts its free limits per IP address and Convex sends every deployment's requests from shared
addresses, so the likeliest cause is a neighbor's traffic on the same address — **inferred, not
proven**. Open-Meteo's terms suggest Cloudflare Workers for shared platforms; the Worker's free plan
(100,000 requests a day) covers the app's ~1,000–2,100 a day in season. The free tier stays
non-commercial (L13, D158): whether launch needs the paid key is open.

**Related:** D74, D158, D345, D349, D350, L13,
[`phase-B01`](./phases/B01-admin-console.md) *Open-Meteo through a Worker*.

## D356 — One state rule for every Machinery reading: red needs a person, amber retries on its own (B01-8e)

**Decided (2026-11-28, B01-8e's design, the founder's ruling 2).** A cron reads **red** when it has
stalled, failed three ticks in a row, or holds parked work (its retries spent, so only the daily
retry or a person moves it); **amber** when it is late, has failed once or twice (*retrying*), has
failing work still in its walk, or recovered within a day (*retried*); **running**, **ok**, or
**not recorded yet** otherwise. One function in core (`healthState`) decides it, with one tone per
word; Health, the Machinery lanes, the Imagery and Weather cards and the Overview's card all read it,
and their words follow (*retrying* where a first or second failure used to read *failed*). The
heartbeat counts its failures in a row (`cronHeartbeats.failStreak`), written in the patch the
recorder already makes; a row from before reads 1 or 0 from its last outcome. **Any good tick resets
the streak, except a tick in which the job reports that it held back** (the imagery pump inside its
backoff), which leaves it as it was (fork 10, ruled (c) by the founder, 2026-11-28). A running tick
never hides parked work or a streak of three; a tick dead past the action limit counts as one more
failure; a stopped chain reads *stalled*; a chained run that closed failed after its tick worked
reads *retrying*. A laptop run never retries itself, so a failed, marked or stalled one is red (core's
`runHealth`). The old card states (`cronJobState`, `cronCardState`, `worstCronJob`) retired with
8e-1. The rule is about a job, never the ice.

**Why:** the founder's review-3 color rule, and one cron must read the same on every page; a single
failure that a daily job retries tomorrow isn't yet a person's problem.

**Amended 2026-12-01 (D373).** *A stopped chain reads stalled* no longer holds: a chained run that
died reads as a run cut off — *retrying*, amber — and a chain's own failures in a row count toward
the three that read red.

**Related:** D3, D258, D341, D343, D349, D373, [`phase-B01`](./phases/B01-admin-console.md) *B01-8e — The design*.

> **Amended (2026-12-01, B01-8g-1's truth check).** The photo purge's and the orphan walk's parked rows
> count as failing, not parked: each walk retries them on its own daily pass whatever `parkedAt` says
> (the purge moves a failed photo's clock a day on and reads it again; the orphan walk's lap visits
> every photo), exactly as the Inbox drift repair's do — so Health reads them *retrying* (amber), with
> their age on the Retention page, never *parked* (red) for work no person is needed to move.

## D357 — Every cron belongs to one family, and every family is a Machinery page, built or to come (B01-8e)

**Decided (2026-11-28, B01-8e's design, the founder's rulings 1 and 8).** One exhaustive table in
core files each of the 53 registered crons under a family and gives it a title, and a test fails a
cron without one (or a table entry for a cron that is gone). There is no catch-all: Weather and
Imagery are built pages; Notifications, Rollovers, Analytics and Retention are drawn and not yet
built; **Privacy** (the erasure and consent crons; account deletions stay on Retention), **Lists**,
**People** and **Geometry** are named as future pages, each owed a mock; the backbone's own upkeep is
Health's. A family without a built page has no link, and its crons open the runs drawer on Health.

**Why:** nothing hidden in a catch-all, and each family's page is the plan.

**Related:** D343, D347, [`phase-B01`](./phases/B01-admin-console.md) *B01-8e — The design*.

## D358 — Health reads heartbeats only, paced to ten minutes, keeps its day rollup inside an existing daily tick, and states a monthly cost for everything new (B01-8e)

**Decided (2026-11-28, B01-8e's design, the founder's rulings 3, 4 and 7, and his call on cost).**
One summary read, shared by the Machinery frame and the Overview, reads a heartbeat per cron (a last
run only where it's needed, work counts capped at 20) on Machinery's ten-minute read clock, paced so
churning rows cost at most one execution a pace; the Overview leaves the minute clock for it. Seven
days of failures and late spells come from a once-a-day rollup that runs inside *prune cron records*'
own tick (no new cron), never stopping the prune if it fails. Every read, write and cron 8e adds
states its monthly cost in calls and bytes, measured on dev after the deploy. No cron's cadence is
cut here: the founder stays on the current plan and judges from real expenses once the Cost Ledger
holds them.

**Why:** the free plan's 1 GB, and a dead cron writes no failure — only its silence shows, so the
silence has to be counted somewhere cheap.

**Related:** D219, D343, D347, [`phase-B01`](./phases/B01-admin-console.md) *B01-8e — The design*.

## D359 — The neighbor search reads a slim shape row per body, never the outline (B01)

**Decided (2026-11-29, the founder's call on dev's November database reads).** `bodyGeo.candidates`
ranks a tile's bodies from the cell rows as before, then reads each from `waterBodyShapes` — name,
prominence, box, outline stamp, vertex count, kept ring — instead of the whole `waterBodies` document.
A row exists exactly while its body is listed and is written only by `lib/bodyShapes`'s
`syncWaterBodyShape`: from `syncWaterBodyCells` (its `shape` argument is required, so no caller can
move the cells and leave the row) and from the rename paths, the one write of a shape field that
moves no cell. A listed body with no row is read whole and cut to the same shape, so the search's
answer never depends on the backfill (`bodyGeo:backfillShapes`). The drift repair mends a row from
the body it already reads; a computation whose tested candidate's row is behind its body mends it
before failing the attempt. Every other caller of `bodiesCoveringBox` — the skater map, coordinate
resolution, bay holders — is unchanged.

**Why:** in November `bodyGeo.candidates` read 123.66 GB on dev — 74% of all database I/O, ≈0.94 MB a
call — because Convex has no projection: learning a body's box meant reading its outline, and the
largest lakes (60–290 KB) rank first in every nearby tile. On a local backend with 3,000 synthetic
bodies the read fell from 672 KB to 26 KB a call and a full recompute's candidate reads from 2.02 GB
to 79 MB, the computed facts identical. The trade: a second copy of five fields, kept true by one
writer, a suite-wide audit and the drift repair; and the old search's defense in depth (a body found
through a stale cell row re-checked for listing) now rests on the cell rows and shape rows moving
together, which the one writer guarantees.

**Related:** D5, D48, D258, [`phase-B01`](./phases/B01-admin-console.md) *B01-3v*.

## D360 — The ledger counts in integer cents and micro-dollars, prices at read, and lets an invoice replace an estimate (B01-8f)

**Decided (2026-11-29, the founder's rulings 1 and 4 and his standing rules for B01-8f).** An invoice
is integer cents; a rate is integer micro-dollars per unit; a meter's day is an integer base quantity
(Open-Meteo's weighted calls in tenths, Fly's machine time in ms, R2's bytes). An estimate is
computed when it is read — `quantity × price` summed as one integer per provider-month, divided once
and rounded half to even to cents — so no dollar is ever stored, a backdated rate reprices every day
since by being read (D227), and history is never rewritten. When a provider-month has both an
estimate and an invoice, **the invoice replaces the estimate in every total**, and the estimate stays
visible beside it. Monthly figures come from a month rollup (`ledgerMonths`, each meter's days in the
month) written by a job the six-hourly *roll up operator metrics* tick fans out — no new cron, up to
six hours behind. Every dollar-bearing read gates on `machinery.read` (admin); the history reads drop
the ledger's rows for anyone else, so dollars never reach a moderator; the Overview's cost block has
a *withheld* state.

**Why:** the founder judges real costs, and rounding scattered across days or a float in a total
makes a season's months stop adding up; an invoice is real money where an estimate is only a rate's
guess, and the gap between them is how a rate is checked.

**Related:** D219, D227, D358, D361, D362, D363, [`phase-B01`](./phases/B01-admin-console.md) *B01-8f — The design*.

## D361 — A cost is anything the founder pays for, from a fixed list; an invoice is a provider, a month and an amount he types; five meters count (B01-8f)

**Decided (2026-11-29, the founder's rulings 2, 3, 7 and 8).** The ledger's providers are a fixed
list in core (`LEDGER_PROVIDERS`): the app's running providers (Convex, Vercel, Cloudflare, Clerk,
Fly, Resend, Open-Meteo, OpenRouteService, Expo, Sentry, PostHog, Geoapify, TypeSafe) and the
founder's tooling (Anthropic, Apple Developer, Google Play, Font Awesome, Greptile, Zed, Claude, Paper,
Figma, GitHub), plus **Other**, named on the invoice; each is tagged *running* or *tooling* (Other's
tag is the invoice's) and mapped to an Overview group. An invoice is a provider, the first month it
covers, how many months it covers, and a dollar amount the founder types, accepted as typed, with an
optional invoice number and note — **no link, no file, no storage**. Anthropic and TypeSafe are
invoice-only: the deployed app never calls them, and no Anthropic rate rows exist until something in
the app meters tokens. Five meters count: Open-Meteo and ORS (as before), Resend (one per email
Resend accepted; every send must carry the meter's context), Fly (machine time per UTC day, in the
pump's own flush) and R2 (bytes stored, read once a rollup tick from Cloudflare's analytics with a
read-only token — each bucket's newest sample summed, the day keeping its latest reading, a level —
inert — no row, no error — until its env vars are set).

**Amended 2026-12-01 (B01-8 follow-ups).** Anthropic is tooling, not a running provider: only the
founder's laptop evaluation harness calls it, so its bills count with his tooling (the Overview's
*Tooling* group, and the ledger's tooling columns) rather than with what the app costs to run.

**Why:** the founder pays for both the app and the tools that build it and wants real numbers for
each, while "what the app costs to run" stays answerable by its tag; a stored bill PDF would carry a
billing address and card digits onto dev's storage for every admin to read.

**Related:** D219, D360, D362, D363, [`05-accounts-and-credentials`](./05-accounts-and-credentials.md) § 2a.

## D362 — Prices and free-tier limits are typed versions with history, each limit in its own period, and nothing is drawn or seeded that the founder hasn't typed (B01-8f)

**Decided (2026-11-29, the founder's ruling 6, D219's "never invents a dollar").** A meter's price
(micro-dollars per unit) and its free-tier limit (base units over a period: per minute, hour, day or
month, or *stored* for a level) are rows in `ledgerRates`, each a version from an effective UTC day,
append-only; the version in force on a day is the newest with that day or earlier, and a version can
stop a price or limit from its day. A limit is drawn the way the provider enforces it, with its own
period. Every page that draws a limit reads these rows and draws none where the founder hasn't typed
one; no price or limit ships in code, and the seed mutation takes every number as an argument. A
price applies to every metered unit (no free allowance subtracted): a provider inside its free tier
has no price row.

**Why:** the board's limits were invented or unverified (Ma5, Ma92); the founder reads each from the
provider's own dashboard, and a limit he typed with a date is checkable where a constant isn't.

**Related:** D158, D219, D227, D360, D361.

## D363 — A bill that covers several months is spread evenly across them, to the cent (B01-8f)

**Decided (2026-11-29, the founder's ruling 5).** An annual or one-off bill is entered once, with
*covers N months* (1–36, default 1), and its amount is spread across those months: an even share each,
the leftover cents one apiece to the earliest months, so the parts add to the bill exactly. Totals,
the months and the chart read the parts; the invoice stays one row with one history.

**Why:** a $99 annual bill in one month dwarfs the running costs the founder wants to judge month by
month, and a spread that lost or invented a cent would make the season stop adding up.

**Related:** D360, D361.

## D364 — A geometry facts change marks the bodies it can reach, not the corpus (B01)

**Decided (2026-11-29, the founder's B01-3v follow-up).** A change marks a body's geometry facts
stale only where it can change them, found through the cell indexes and walked by one paged job
(`bodyGeo.drainMarks`). **A boundary change** — a town or county inserted, redrawn, renamed, given a
new full name or deleted — marks the bodies whose box meets its old or new box padded as the places
rule reads towns (`REACH_PAD_DEG`; a county a kilometer wider, for its towns' simplification), the
bodies near every town sharing a changed town's name in its state (namesakes decide a town's label
from anywhere in the state), and the bodies pinning a changed town by key or a changed county's towns
by prefix (a new `bodyGeoPins` index). A state's row feeds no body's facts and marks nothing. **A
body's candidate change** — what another body's neighbor search reads of it — marks: its holders when
it is renamed or unlisted (they store its name; it leaves every search); every search whose padded box
meets its box when it is listed or its outline moves; capped searches (`neighborsCapped`) around its
box when its prominence moves and around every cell, old and new, when its cells or their
`minVisibleZoom` move (only a capped search is cut short by a cell's rows or their rank); and every
search around a cell its row tips past the scan's take of fourteen (the cell then truncates every scan
that reads it) — and the body itself where its own rows decide its own capped search. An import that rewrites bodies or boundaries as they were marks nothing. A rule bump
(`PLACES_RULE`) still reaches every row through the drift repair, as before; `seedAll` still marks
everyone. The global places mark (`geoInputMarks`) is still written but governs only what no cell
index reaches — an unlisted body's row — and rows computed before this rule (`marksV` absent), which
the drift also treats as behind when capped; `bodyGeo:backfillGeoMarks` marks those capped rows once
and fills the pin index.

**Why:** one town's fix recomputed all ~25,000 bodies; and a capped search's stored neighbors depend on
other bodies' rank, names and listing, which marked nothing — Lake Winnipesaukee read `differs:
["neighbors"]`, not stale, after a corpus load moved scores (dev, 2026-11-29). Writers only insert into
a queue and schedule the walker once a transaction, so parallel loads never contend; one run holds the
walk under a lease, folds queued changes into one walk with overlapping boxes merged, and skips a body
already marked since it first read the change, so a state's load of thousands of areas walks the state
once. **The trade:** an unlisted body is reached by no cell index, so its neighbors are not re-marked
by others' changes (as before) and its places only by the drift against the global mark; a scan whose
1,500-row budget binds before a cell's take is not covered by the tipping rule (named in the phase
doc's *not proven*).

**Related:** D3, D258, D266, D359, [`phase-B01`](./phases/B01-admin-console.md) *B01-3w*.

## D365 — A summer aerial build is drawn whole from its stage rows, grouped by campaign id, on its own Machinery entry (B05-3)

**Decided (2026-11-29; where the build lives, the founder: *"B for now, maybe C eventually"*; the
rest the governor's rulings G-11, G-16 and G-17).** Machinery gains a *Summer aerial* entry under
Pipelines, beside Imagery: a list of builds, newest first, and the build page, one self-contained
component that a later mode of the Imagery page could mount instead. A build is a campaign id
(`naip-YYYYMMDD`, a pilot's `naip-pilot-YYYYMMDD`) and the `importRuns` rows its four stages wrote
under it, with no parent row: each stage's newest row is the stage and earlier rows its attempts, and
a later stage's row counts only if it started after the newest row of every earlier stage (core's
`aerialBuildState`). Verify, which writes the assemble kind, is told apart by its label. The three
aerial kinds list on the entry (`importRuns.listedIn: 'aerial'`), no longer on Enrichment, and every
link to an aerial row lands there. A stage refused before its row opened writes nothing to the console
(its reason stays in the terminal and the log); one refused after carries a note, so the page says
*Refused*. The July check's offer (B05-2) will live on this entry; nothing holds its place until then.

**Why:** the founder wants the summer aerial managed in Machinery as its own pipeline, and a run of
7–9 hours over four stages has to be readable as one thing before it can be left alone. Grouping the
rows the stages already write needs one schema literal and no parent row; a parent row would add the
script's flags and a heartbeat between stages for about twice the work, which the run doesn't need.

**Related:** D218, D310, D341, D342, D351, D366, [`phase-B05`](./phases/B05-summer-aerial.md) §11.

## D366 — The aerial stages are paced; Mark failed stops nothing on Fly; Stop stays hidden; the winter pump keeps its own count (B05-3)

**Decided (2026-11-29, the governor's rulings G-12 to G-15).** Each aerial run kind has a quiet gap in
`RUN_QUIET_MS` — `aerial_select` 5 minutes, `aerial_tiles` 10, `aerial_assemble` (assemble and
verify) 10 — late at twice it and stalled at ten times, as every paced kind. Each gap is a named
constant in core that the stage's own beats import (the tiles stage's read cadence, the assembler's
heartbeat, verify's every-25-work-tiles beat), so the verdict and the cadence it rests on are one
number; provisional until the region run's own lines measure them. *Mark failed* and *Wait 30
minutes* work as on Enrichment's laptop runs (gated `machinery.enrichment`): a mark closes the stage's
row in the console and stops neither the laptop's process nor any Fly Machine, and the page says so
where it is pressed. Stop isn't drawn (D342). The winter imagery pump keeps counting only its own cuts:
the build yields to it, so the Fly app can sit a few Machines over 25 while both run. A beat a stage
writes is bookkeeping, not a write the stage decided (§2.8's allowance).

**Why:** a dead stage read *running* forever before this; a gap with no beat behind it would read a
healthy stage as stalled. Stopping the build from the console would stop spawning but leave running
Machines landing their shards — Ctrl-C does that, nearer to hand — and making the pump count the
build's Machines would hold winter cuts for hours.

**Related:** D341, D342, D351, D356, D365, [`phase-B05`](./phases/B05-summer-aerial.md) §11.3.

## D367 — The console's summer aerial is read from our own archive, dated from its index; the USGS live path is deleted (amends D312, applies D318; B05)

**Decided (2026-11-29; the governor's rulings G-19 to G-24 and G-27 to G-29, the founder's F-13 as
amended and *Zoom in*).** Every console map that draws it — the Body console on every tab and the
Corpus head maps — reads the summer aerial as one 512-px raster PMTiles source from
`VITE_NAIP_PMTILES_URL` (our own region archive, D314), through one hook, with `USDA NAIP` as its
attribution. The credit dates the cells under the view from the archive's date index, a range when
they span flights (D318); in the rack it is one line under the *Summer aerial* switch — whole, else
a range in short years (*NAIP Jun ’21 – Aug ’23*), else cut by an ellipsis, whole on hover or focus
— and in a dock one line beside the scale. **The layer is never drawn before its index has loaded**:
an index that fails is the layer failing (*Didn't load*, with *Try again*), never an undated
photograph. Its states are read from MapLibre's events: loading until the first view's tiles are in,
*Part didn't load*, *Didn't load*, *Zoom in* below the archive's widest level, *None in view* where
the index holds no cell under the view. **A blank URL shows no row and no credit** (not a disabled
row; D312's *never disabled* holds for a row that exists). Past the coverage the dark map's ground
shows. The rack's winter row is *Winter satellite*. **The USGS live path is deleted whole**, in
the PR that replaces it (D305's rule) — the browser's per-view `exportImage` fetch, its cache,
canvas and reveal: a guard holds `apps/` and `packages/` free of the service's host and name, and
every skater surface (web and phone) free of the summer aerial's modules, words and URL (D316).

**Why:** the USGS service rendered each view on demand — up to 45 seconds for a first look, its date
often never arriving — which is why the founder chose to own the imagery (D314). With the archive
live, keeping the old path as a fallback would mean two sources, two credits and an undated state
for one layer; one PR swaps and deletes, and the rollback is Vercel's instant one.

**Related:** D3, D146, D305, D312, D314, D316, D317, D318, D368,
[`phase-B05`](./phases/B05-summer-aerial.md) §10.8–§10.20, *What the build found (B05-2)*.

## D368 — The old lake editor loses the summer aerial (amends D318's list of maps; B05)

**Decided (2026-11-29, the governor's G-25 under the founder's rule on retiring pages).** The old
lake editor's *Aerial* checkbox and its undated USGS photograph go with the live path (D367), and no
dated credit is built there: the founder's rule (2026-11-25) is that the pre-console pages are being
retired and their gaps are reported, not built. D318's list of maps that show the flight date no
longer names the old lake editor. The Body console draws the summer aerial, dated, on every tab.

**Why:** moving the editor to the new layer would mean D318's dated credit on a legacy page — new
work on a page being retired — and leaving it on the USGS path would keep the very path D367
deletes. What the page loses is an undated photograph, off by default.

**Related:** D312, D318, D367, [`phase-B05`](./phases/B05-summer-aerial.md) §10.10 (G-25).

## D369 — Every run row closes itself when its process ends; every `convex run` is bounded; an interrupted aerial stage stops the build (B05)

**Decided (2026-11-30, the governor's rulings after the first full summer-aerial run).** Once a
`RunLogger` row is open, the logger watches the process's `exit`: a row still open then is closed
**failed** by at most two synchronous calls (the close, then its log line), each bounded to 20
seconds — *Stopped by a signal: SIGINT, a Ctrl-C (exit code 130)* (SIGTERM 143, SIGHUP 129) when a
handler turned a signal into the exit, *The process ended without closing its row (exit code N)*
otherwise. While that close runs, a repeated Ctrl-C is taken and dropped and its calls run outside the
terminal's process group, so a second press can't leave the row open. A row already closed, or marked
failed in the console, is left alone; a row never opened writes nothing. Until the process is ending,
the logger adds no signal listener of its own. Every `convexRun` call has a time limit: one beat (60 s) for the logger's bookkeeping, swallowed
with a warning like any failed call, and ten minutes (an action's own limit) for every other call,
which throws; a call given up is killed with its whole process group. Every aerial stage CLI runs its
`main` through one wrapper that exits 1, saying it *ended without finishing*, if the event loop empties
before `main` settles, and the stage scripts run as `node --import tsx` rather than under the tsx CLI,
which SIGKILLs a child that hasn't answered a signal within about 60 ms; a stage's signal handlers
stay registered and act once, since `pnpm` forwards a Ctrl-C the terminal already sent. `run-aerial.sh` traps SIGINT,
SIGTERM and SIGHUP and, once the interrupted stage returns, stops with the signal's status, running
nothing after it.

**Why:** the first full run's first launch, stopped with a Ctrl-C during select, left select's row
open for good — so the console read the finished build as stalled — and the laptop's `pnpm` launcher
reported 0 for the interrupted stage, so the script went on to tiles. A row that only its loader's own
close can end is one crash away from reading *running* forever, and a stage's status that passes
through `pnpm` can't be the only word on an interrupt. A synchronous `convex run` with no limit could
also stall a stage outright. What still escapes: SIGKILL, a power cut, and a signal a loader leaves to
Node's default (no `exit` is emitted) — the stall rule still calls those; a signal listener in the
logger would make a synchronous loader deaf to Ctrl-C.

**Amended 2026-11-30 (the same day, the loaders' follow-up).** `run-corpus.sh` stops the same way:
it traps SIGINT, SIGTERM and SIGHUP, and once the interrupted pass returns it says so, closes the
campaign's row with the signal's status (130, 143, 129) and runs nothing after it. It already
stopped on a Ctrl-C — a pass through a `pnpm` that reports 0 included — but a SIGTERM or a hang-up
closed the campaign's row **succeeded** (its `EXIT` trap read 0), and its log writer died on all
three: on SIGTERM and SIGHUP for want of a trap, and on a Ctrl-C *because of* one (an explicit
`trap '' INT` in a process substitution lets its `tee` die on the Ctrl-C, measured on bash 5.3), so
the next line the script wrote ended it by SIGPIPE. Measured too, correcting the text above: a
loader under the tsx CLI with no signal handler of its own is **not** left to Node's default — tsx's
child preflight turns the signal into `process.exit(128 + n)`, so its row closes whenever the event
loop is free; only a loader inside a synchronous call is killed (SIGKILL, ~60 ms). Under `node
--import tsx` the same loader is left to Node's default and its row never closes. So the other
loaders stay on the tsx CLI until a way to close their rows that doesn't make them deaf is ruled on
(`phase-B05` *What the full run found*).

**Extended 2026-11-30 (the same day, the campaign row's close).** `run-corpus.sh`'s own row can't be
left open by a signal's timing. Its open and close run outside the terminal's process group, as the
logger's exit close does: a background job under `set -m` gets a group of its own (bash 3.2 and 5),
and Node resets any signal a shell ignores, so ignoring alone wouldn't shield the call. The campaign
CLI bounds each of its calls to one beat (60 s), as the logger's bookkeeping is, and prints the row's
id the moment the start answers, before its log line. The script's own limit, 210 s, is a backstop
past the CLI's worst case (three calls a verb): reached, the call's group gets a SIGTERM, which the
CLI's tee passes on to the `convex` command it started in a group of its own, and a SIGKILL 5 s
later, so nothing is left running. While the close runs, every further signal is ignored, so a second Ctrl-C no longer kills it
(before, the traps were reset and it died with the script); once the close is done, a signal ends the
wait for the log's writer as before. A signal that lands during the open is held, said once, until
the row's id is read, then honored: the script stops with its status and closes the row it made.
Before, the open could make the row and die before printing its id, which left a row the script
never learned of. `run-aerial.sh` keeps no row of
its own (each stage's logger opens and closes its row), so neither hole is there.

**Related:** D218, D341, D365, D366, [`phase-B05`](./phases/B05-summer-aerial.md) *What the full run
found*, *What the loose ends found*.

## D370 — An attempt left open that a later success of its stage outlived no longer holds the build; a refused build reads refused everywhere (amends D365; B05)

**Decided (2026-11-30, the founder: *"B"*, and a refused stage reads *Refused* in the sidebar and
Health as on the page).** A summer aerial stage row still open is **abandoned** when a later row of
the same stage, in the same build, started after the open row was last heard from (its newest beat,
else its start) and succeeded unmarked. An abandoned row holds nothing: the build page, the sidebar's
tail, Health and the rail read the build as they would without it, so a build re-run to the end after
a killed attempt reads *Built and checked*. It stays listed under its stage as *Abandoned*, and
*Mark failed* stays available on it once picked (audited), but nothing raises it and *Wait* is never
offered on it. A later run that hasn't succeeded lets nothing go, nor does a later stage's success,
and a row heard from after the later run started — two processes at once — holds the build as before.
One function in core (`aerialAbandoned`, inside `aerialBuildState`) decides it for every surface. A
refused build (its stage's refused note, unmarked) reads *refused* in the sidebar's tail and in
Health, as the page says *Refused*; a mark reads *failed* everywhere.

**Extended 2026-11-30 (the same day, the governor's loose end).** A build whose verify's checks failed
reads *Checks failed* on the page, in the *Stages* table's verify row and in Health, and *checks
failed* in the sidebar's tail and the builds list, rather than a bare *failed* off the page. The page's
rule stands: only a failed verify that closed with its report counts as a checks verdict, so a verify
that crashed (no report) reads *failed*, and a mark reads *failed*. One function in core
(`aerialFailedStateOf`) says how a failed row ended (*refused*, *checks failed* or *failed*) for the
table and the phase alike, and `aerialFailedAs` hands the phase's word to the lane and to Health
(`runHealth`'s `failedAs`). Health's word is red, ranked beside *refused*, never a cron's, and a count
of it reads *1 failed its checks*. The day rollup and the 7-day bars keep counting it among *failed*
(`cronDays.local` has no count of its own; red either way). Read at query time, so nothing is stored.

**Why:** the first full run's first launch was stopped with a Ctrl-C a second into select, and its
open row read the finished, verified build as stalled for hours. D369 has a process close its own row
on exit, but a SIGKILL or a power cut still can't, and a later run of the same stage that finished is
the record's own proof that the old attempt's work was done again. Letting go only on a later
**success** of the **same** stage, and never a row still beating, keeps a stage genuinely running
twice — or one whose only run never closed — flagged; D3's spirit holds for the machinery too: a
quiet row never reads as all clear on a guess.

**Related:** D341, D356, D365, D366, D369, [`phase-B05`](./phases/B05-summer-aerial.md) §11.3,
*What the follow-up found*.

## D371 — A contour coverage row is filed under its lake's own catalog, and a refresh adds before it clears (B01)

**Decided (2026-11-30, the governor's rulings on register row Bo42).** Three rules for
`bathymetryCoverage` and the run that writes it (`scripts/bathymetry`'s `coverage`):

1. **A row is the lake's own (catalog, external id) pair.** The contour tiles carry an external id
   alone, so the run asks the corpus which catalog holds each id (`contourCoverage.catalogs`, 50 ids
   a call, three exact `by_external_id` probes each, stopping on its own read budget and handing the
   rest back) and writes a row under every catalog that holds it — both, for an id two catalogs
   hold, since the tiles draw for both. An id no catalog holds is counted *unmatched*, named in the
   run's log and written nowhere; a body merged away, removed or dormant still gets its row. Every
   reader asks a body's own pair through one helper (`lib/contourCoverage.ts`): the Body console's
   Bathy switch, the Bodies library, the ranking's richness term and the merge and prune guards.
2. **A refresh is a difference, every add before any clear.** The run reads the rows the table
   holds, adds the pairs it lacks (`add` probes each pair first, so a pair is one row), then clears
   the pairs the tiles no longer draw. No schema field: a generation stamp would have needed the
   widen-deploy-backfill-narrow cycle to say what the diff says from the rows themselves.
3. **A search is recorded with the day its dataset was captured** — the `.raw` manifests'
   `fetchedAt` for the dataset's states' sources, or the flag's `@YYYY-MM-DD`, which wins — stored as
   that day's UTC midnight and shown in UTC; a run with neither refuses rather than stamping today.
   It is written before any coverage write, once per (dataset, state, day).

**Why:** the old loader filed every row under `osm`, so the 36 contoured lakes the corpus holds from
NHD (Chain of Ponds, Crystal Lake and Beau Lake in Maine, Sessions Pond in New Hampshire, Flint Pond
in Massachusetts, …) read as having no contours: their Bathy switch was off though the tiles drew
their lines, they missed the ranking's `hasContours` term, and nothing stopped a corpus merge or
prune from deleting them. An NHD and a 3DHP id can both look like a GUID, so the catalog can't be
read off the id. The same loader replaced the set by clearing it in its first batch, so every lake
past the first 400 read as uncovered until the last batch landed, and a run that died left them so;
added first, a reader sees a superset of the old or the new set at every instant, a dead run leaves
the old coverage standing, and a re-run finishes from wherever it stopped. And it stamped the run's
own time as the search time, which says nothing about the data.

**Related:** D91, D93, [`phase-B01`](./phases/B01-admin-console.md) register row Bo42.

## D372 — A reclass off bay answers an orphan bay; a decision drawn on evidence since changed is refused; a cron never ticked turns late (B01)

**Decided (2026-11-30, the founder's answers on register rows Co39, Co40 and Ma157).** Three rules:

1. **A person's reclass off bay answers the body's orphan-bay question.** Every class a person sets
   that says what the body is instead (a lake or pond, a reservoir, a wetland or a river — what *Not
   a bay* offers; never unclassified) — from the Body console, a Class conflicts decision, *Not a
   bay* or an undo — settles the body's open
   `bay-without-parent` task with that write's own audit row, in that person's name: `reclassed` from
   *Not a bay*, `reclassed_elsewhere` from anywhere else, as a Body console redraw answers a re-fit
   `redrawn` (GR24). The reclass's undo reopens it, and so does a later reclass back to bay or to
   unclassified. A campaign never decides one: its class comes
   with its own reasons, so it asks or leaves the question itself (Review 11 rule 7).
2. **A decision is drawn against the task's evidence, and refused once it has changed.** Every
   decision that settles on D306 evidence (Name conflicts, Class conflicts, *Not a bay*, Duplicates)
   sends the evidence the task held when its lever was drawn — the fingerprint its settle would
   record — and a task whose evidence moved since is refused before any write (*This task has new
   information. Look again, then decide.*). The inspectors draw no lever after a refresh, or after a
   load that moves the default lever, until a new pick. One refusal order for every lever: the
   capability, *Decided by …*, the body gone, what the lever was drawn against, then the lane's
   preconditions.
3. **A cron that has never ticked turns late once its first due time since recording began for it
   has passed** (with the grace any cron gets), then stalled by the same thresholds; until then it
   reads *not recorded yet*. Recording begins for a cron when the cron records' daily tick first
   finds it registered with no heartbeat (`cronHeartbeats.watchedSince`).

**Why:** a reclassed orphan bay had no lever left that didn't write over the newer class, and its
refusal called a Wetland a bay. A decision checked only the value shown, so a catalog load arriving
while a task was open was settled under a choice made before it, and D306 then never asked again.
And a cron that never runs read *not recorded yet* forever, so a schedule that silently never fires
could never turn amber. No fact already stored says when a never-ticked cron's schedule began: the
first recorded tick predates the coverage sweep's Saturday schedule, and would have read it late
before its first Saturday.

**Related:** D306, D356, GR24, [`phase-B01`](./phases/B01-admin-console.md) register rows Co39, Co40,
Co41, Co42, Ma157.


## D373 — A chained run that died reads as a run cut off, retried on its own; three in a row are red; the daily prune closes it (B01)

**Decided (2026-12-01, the founder's call on the B01-8 follow-ups, register row Ma93).** A chained
run (D349) whose closing step never arrives — its chain open past the action limit, so no batch of
it can still be alive — is no longer the job's live state. Core's one rule (`healthState`, D356)
reads it as the finished run it is, cut off (`killed`), and a last run that failed **or was cut
off** where the heartbeat never saw it fail reads *retrying* (amber: it tries again on its own at
its next run), never *ok* and never *stalled*. A chain's death never moves the heartbeat's streak
(its head's tick worked), so every read that draws a chained job carries the chain's own streak —
its closed runs in a row, newest first, that failed or were cut off — and the dead one still open
counts one more: three in a row are *cut off* (or *failed*), red, by D356's existing threshold. A good
tick of the job after the dead run (the next day's quiet tick with the season shut, say) settles it:
the job tried again on its own. The runs list agrees within a day: *prune cron records*' own daily
tick schedules a sweep, in its own transaction, that closes each chained job's dead open run
`killed` (no new cron; one indexed `by_job_started` take per chained job), and the reading doesn't
move when it does. Chained jobs are flagged in the cron registry, and opening a chained run
for an unflagged job is refused, so a new chain can't be missed by the sweep.

**Why:** a weekly job whose batch Convex killed read red for up to a week and then, once its next
run closed the row, *ok* — wrong both ways: one dead run is something the job retries itself
(D356's amber), and a dead run is never fine. The rule is about a job, never the ice (D3).

**Related:** D3, D343, D349, D356, D358, [`phase-B01`](./phases/B01-admin-console.md) *B01-8
follow-ups*, register row Ma93.

## D374 — A price or limit version's note is edited in place; its number, period and dates never are (B01)

**Decided (2026-12-01, the founder's call on register row Ma139).** A rate version's note is the one
field that may change after it is set: `ledger.setRateNote` (`machinery.ledger`) edits the note of a
live version in place — no new version, no repricing — and records one `note_rate` audit row on the
version (its old and new note), whose undo puts the old note back. The price or limit, its period,
its stop, its effective day and when it was set stay as typed (D362's append-only versions). A
version taken back can't be annotated; the same note is refused as changing nothing. The row is
part of the ledger's own record, so it never reaches a moderator. Because the undo engine offers an
undo only while its row is the newest on its target, a version's note edited after it was set
leaves that set without an undo: its number changes only by a new version.

**Why:** a note says where a number came from (the provider's page, the day it was read), which is
often known only after the number is typed; making a new version for it spent a slot and an undo on
nothing, so the server refused it. Money stays exactly as it was: totals, the season and the
reprice preview read no note.

**Related:** D219, D227, D360, D362, [`phase-B01`](./phases/B01-admin-console.md) *B01-8
follow-ups*, register row Ma139.
## D375 — A cron family's page is one scaffold over Health's summary, and a family turns built in one table (B01-8g)

**Decided (2026-12-01, B01-8g's design; renumbered from a provisional number at B01-8g-1a's PR).** Every family page
after Weather and Imagery is built on one scaffold: the family's crons in the board's groups, each
row's state from the console's one Health summary by the one rule (D356), a week of bars and the last
30 days' totals from the day rollup, and a detail with the cron's runs and its action bar. A family's
own words, groups, stats, sections and action come in through its page spec; nothing in the scaffold
is one family's. Where a page is lives in one core table (`HEALTH_FAMILY_PATH`) read by the sidebar,
Health's row links and the Overview's links; a family turns built by `HEALTH_FAMILY_PAGE` and its
route landing together, and Health's `?job=` for its cron lands on its page.

**Why:** eight family pages are owed (D357); drawn one by one they would grow eight list panes, eight
detail heads and eight answers to *where does this cron's link go*.

**Related:** D356, D357, D358, [`phase-B01`](./phases/B01-admin-console.md) *B01-8g — The design*.

## D376 — A cron tick is a run only when it changed something; a family page totals the last 30 days (B01-8g)

**Decided (2026-12-01, the founder's rulings on B01-8g's drafts).** A family cron reports its counts
by kind and which of them are changes (core's `CronCountSpec`); its tick is a run — a `cronRuns` row,
drawn in its runs list — exactly when one of those is above zero (`cronReportOf`), never because it
looked at a row. Starting a chain that will change rows counts as a change (a deletion's chain, the
departed sweep's accounts). A continuation of the tick adds its counts to the tick's run; one that
changes something after a tick that wrote none opens the run that tick would have written
(B01-8g-1a). The day
rollup keeps each counted cron's worked ticks and summed counts in its own field (`cronDays.work`),
apart from the day's trouble, so Health's bars never count a cron that merely worked. Every total on
a family page is the last 30 days, never a season; a day the rollup didn't write makes a total a
floor, never a silent zero.

**Why:** none of the crons a family page draws reported what it did, so every count on those boards
was invented; and a run row for every tick that touched a row would bury the runs that mattered.

**Related:** D343, D347, D358, D375.

## D377 — No Retention cron can be pressed by hand (B01-8g-1)

**Decided (2026-12-01, the founder's ruling R1).** None of Retention's thirteen crons has *Run now*,
on its page or on Health: each action bar is the dashed *Runs on schedule only*, with the cron's
reason as its tooltip. `HEALTH_RUNNABLE` is unchanged.

**Why:** every one of them deletes or expires something for good, none is ever more than a day from
its next run, and a backlog is a schedule's job (D380), not a button's.

**Related:** D356, D380.

## D378 — Account deletions show who is waiting while their account exists, and each chain is recorded with no identity past finalization (B01-8g-1)

**Decided (2026-12-01, the founder's rulings R2 and R3).** Retention's *Account deletions* lists the
handles of the people who asked to be deleted and the date each asked, with the counts: waiting out
their 30 days and the first due day, in progress, overdue, finalized in the last 30 days. Handles are
read live from the account while it exists (pending or mid-chain), drawn only for a viewer who also
holds `people.read`, with *Leaving →* People for that viewer. Each account's chain is recorded as one
small `deletionRecords` row — asked, started, finished, and each of the seven stages' times, pages and
counts — opened at the lock and sealed at the tombstone. **It never holds a handle, name, email or
Clerk subject; its one pointer to the account is cleared when the tombstone is written**, so a
finalized record reads as a deleted account with dates and counts. Sealed records are kept 30 days,
then deleted by the finalize cron's own tick. The record is listed in the account deletion doc's
*What survives*.

**Why:** the founder's reason — without names and dates it is too hard to catch a deletion that
shouldn't happen or to confirm one that should; and a record that outlived the deletion with a name
on it would be the very register the deletion exists to stop keeping. Deletions are rare: the record
costs nothing worth counting.

**Related:** D33, D62 (and its amendments), D297, D377.

## D379 — Retention's five daily sweeps run at fixed UTC times (B01-8g-1)

**Decided (2026-12-01, the founder's ruling R4; D346's rule).** *Purge last season's notifications*
06:00, *Expire departed skaters' photos* 06:10, *Purge removed photos* 06:20, *Sweep orphan photos*
06:30, *Sweep photo files* 06:40 UTC (were 24-hour intervals from the deploy's phase), so the page can
say when each next runs: an hour after the weekly 05:00 corpus walks, before the 07:00 weather
appends, ten minutes apart, the files sweep last since the three before it leave files on its ledger.
Each may run once more on the deploy day. **Amended at B01-8g-1a (the governor's call):** the five
six-hourly prunes — *Prune OAuth states* 02:05, *Prune the weather cache* 02:10, *Prune the forecast
cache* 02:15, *Expire bounties* 02:20, *Expire access alerts* 02:25 UTC, and six, twelve and eighteen
hours after each (were six-hour intervals from one deploy's phase, so they ticked together and their
chains contended); core's `RETENTION_SIX_HOURLY_TIMES`, no minute shared with any fixed-time cron.

**Why:** an interval's next run can't be shown (D346).

**Related:** D346, D350.

## D380 — The six one-page prunes continue themselves to the end, bounded, and give up on a page that can't move (B01-8g-1)

**Decided (2026-12-01, the founder's ruling R5).** *Prune photo picker sessions*, *Prune OAuth
states*, *Prune the weather cache*, *Prune the forecast cache*, *Expire bounties* and *Expire access
alerts* schedule their next page while a page comes back full: one page an execution (each delete
or patch counting its row read against the 4,096 index ranges, no `.paginate()`), at most 40 passes
after the tick's own, each pass's counts added to the tick's run. A full page that changed nothing,
or a page that threw, ends the chain and marks the tick's run failed with its reason; Health reads
that as retrying (D356) and the cron's next tick is its retry. A pass that dies outside its own catch
(an execution limit, write conflicts, a kill) is caught by the next tick: each run keeps the pass it
still owes a report, and a tick that finds that pass failed, canceled or gone closes the run cut off
(`killed`), as D373 closes a dead weather chain's (B01-8g-1a; these chains write no `chain` record,
so the daily sweep can't see them). Each is proven on a throwaway local backend at the edge of its limits before its PR
opens.

**Why:** a backlog drained one page a tick sat for days; a chain that could reschedule a page that
never moves would loop for ever.

**Related:** D258, D356, D376, D377.

## D381 — The skater map reads shared tiles of slim map rows, never whole bodies; `listInViewport` is retired (B01)

**Decided (2026-12-01, the founder's rulings on the skater map's cost: *"do this correctly up-front,
since we still haven't launched"*; renumbered from a provisional number at B01-3x's PR).** Both skater maps
(web and mobile, in one slice) read a body as a **map row** (`waterBodyMapRows`, core's `mapRow.ts`):
name, class, standing as `active`/`dormant`/`removed`, the public-access verdict, label anchor,
centroid, area, max depth, states, box, the outline's stamp and its two vertex counts — about half a
kilobyte, one row a listed body. They subscribe to **tiles**, not viewports: a tile is a square of
the A01 cell grid at level `zoom − 2` for integer map zooms 6–16 (`mapTileKeys`), and
`mapTiles.mapTile` returns the tile's bodies that draw at that zoom, most prominent first, by the same
cell walk, ranking, box test and listing rule `listInViewport` used, at most 1,000 a tile. The query
reads no identity, so one answer serves every viewer of the tile; the viewer's favorites, pinned at
every zoom (D49), are a separate small per-person read (`waterBodyFavorites.mapRowsForUser`). Every
client caller of `listInViewport` moves in the same PR, and the query is deleted.

**Why:** `listInViewport` read up to a thousand whole bodies a settled pan (1.3–2.8 MB measured on
the real corpus at z10–z12), could never be shared (it read the viewer, and every pan was a new
key), and re-ran for every open map whenever a body in view was patched — and every report, hazard
and confirmation patches its body's `summary`. A tile of map rows reads 0.05–0.39 MB at the densest
tiles, is shared across viewers, and re-runs only when a body on it changes what the map draws.
**A per-tile limit replaces the global ranking** without thinning: the tiles of a viewport hold every
body the viewport read held (property-tested), and no tile of the real corpus reaches the limit (the
densest, 617 bodies at z10). Staging it (whole bodies over tile keys first) was ruled out: it would
have kept the summary fan-out and the old path both.

**Related:** D49, D359, D382, D383, D384, D385, [`phase-B01`](./phases/B01-admin-console.md) *The
skater map reads tiles (B01-3x)*.

## D382 — Outlines are stored apart at two levels of detail and fetched once per `(id, stamp, lod)` (B01)

**Decided (2026-12-01, the founder: geometry lives in Convex, not R2; no public file of outlines).**
Each listed body has two `waterBodyOutlines` rows: `coarse` (core's `coarseOutline` at 25 m — under a
pixel wherever it is drawn, z6–z10 — never crossing itself more than the source, every island kept, no
ring emptied) and `full` (the body's own outline, copied). The map rows carry the outline's stamp; a
client fetches a tile's outlines once (`mapTiles.mapOutlines`, the tile zoom's level of detail), keeps
each by `(id, stamp, lod)` on the device, and asks again only for a stamp it lacks. An outline past
2,000 positions at that level is left out of tiles and fetched alone (`mapTiles.outline`), so a great
lake is not repeated in every tile it spans. **The one-outline read sits behind one client function
keyed by id and stamp**, so its source could later be an immutable file without touching anything
else — registered, not built.

**Why:** a stamp names one outline for ever, so an outline is fetched once a device and never goes
stale; a tile's rows stay small enough to subscribe to; the side list's silhouettes and the zoomed-out
map draw the coarse cut. Storing outlines apart from the body is what lets a report's summary patch
reach no map read. The full copy doubles outline storage (≈33 MB on the real corpus) and fits wherever
the body does.

**Related:** D381, D383, [`08`](./08-legal-feasibility-checklist.md) L10.

## D383 — One writer for the map rows and outlines, proven by the compiler, an audit and the drift repair (B01)

**Decided (2026-12-01).** `lib/mapRows.ts` is the only code that writes `waterBodyMapRows` or
`waterBodyOutlines`. It runs from the shape writer (D359), which every write of a body's cells,
listing, prominence, outline, box or name already reaches, and directly from each write of a field
only the map draws (a class, a pinned town's states, a depth, a representative point). It writes
nothing when the row already agrees, and rewrites outlines only when the stamp moves. Three nets hold
it: `packages/guards`' `mapRowWriters.test.ts` type-checks the convex sources against a probe in which
a mutation cannot write a body at all, so **every body write is found by the compiler** and must be
inventoried as reaching the writer or as writing nothing the map draws; the convex suite's `afterEach`
audit fails any test that leaves a map row or outline disagreeing with its body; and the drift repair
mends a row from the body it already reads.

**Why:** a map row behind its body is a map drawing a takedown as active or a lake under its old
name — the D3/D48 failure — and a regex lint misses a write through a variable or a helper. The
compiler doesn't.

**Related:** D359, D364, D381.

## D384 — What a signed-out visitor may read of the map (B01)

**Decided (2026-12-01).** The map's reads need no sign-in and return only listed bodies, each as its
map row: standing as `active`, `dormant` or `removed` — never the reason, a moderator's note, who
decided, a review state, a duplicate suspicion or any person's id — the public-access verdict alone,
and outlines. `listInViewport` handed signed-out callers whole body documents (moderator ids, notes,
claims); this is narrower.

**Why:** the tiles are shared by construction, so whatever they return is public; the body page
already shows the standing and the verdict to anyone.

**Related:** D48, D381, A07b.

## D385 — Mobile moves onto tiles in the same slice, and on-ice detection works offline exactly as before (B01)

**Decided (2026-12-01, the founder: web and mobile change together, *"it could get lost when catching
mobile up to web"*).** Mobile subscribes to the same tiles and favorites, draws from map rows and
cached outlines, and feeds its offline body cache (`cacheBody`, on-ice detection's source with no
signal) from a map row and the **full** outline at map zoom 11 and up, as it did from whole bodies.
The cache's schema, cap, eviction and the on-ice resolver are unchanged; the founder's device pass on
an EAS `preview` build gates the merge.

**Related:** D381, D382, 09b.

## D386 — Notifications' three crons report what they changed, counts and kinds only; the flush stays out of the rollup (B01-8g-2)

**Decided (2026-12-02, the founder's rulings N1 (a) and N2 (a); renumbered from a provisional number
at B01-8g-2a's PR).** *Flush the notification queue*, *Retry parked notifications* and *Prompt
unreported skates* return a `cronReport` by core's `cronReportOf` over `NOTIFICATIONS_COUNTS`: a tick
is a run only when it changed something (D376) — for the flush, wrote to inboxes, dropped at the
re-check or expired. The flush's counts are its rows taken off the queue, written, dropped, expired,
failed, parked, delivery batches, reads and the same written and dropped per notification type; a
continuation adds its counts to its tick's run with `passes`. Every count, line and record is a count
or a kind: never a recipient's name, handle or id, a message, a read time or a device. A run row for
every flush tick that worked is measured on dev a day after deploy; the fallback, *a row only when
something went wrong*, is core's `NOTIFICATIONS_FLUSH_CHANGED_FALLBACK` swapped into the flush's
`changed`, the one place the rule lives. The flush is not in `FAMILY_COUNTED`: the rollup reads at
most 48 runs a cron a day and the flush has hundreds; its totals are the day counter's (D388).

**Why:** every successful tick of the three was recorded quiet and its counts thrown away, so
nothing could say whether the app told people what it promised. The page answers whether the
machinery delivered, not who got what, and run logs are copied out.

**Related:** D168, D258, D376, D387, D388, [`phase-B01`](./phases/B01-admin-console.md) *B01-8g-2 —
Notifications*.

## D387 — A flush's or a retry's run follows its messages through Expo, Resend and the receipts (B01-8g-2)

**Decided (2026-12-02, the founder's ruling N4 (b); renumbered at B01-8g-2a's PR).** The two jobs are
`passesTick`: the dispatcher hands them their run's start as `tickAt`, and every continuation,
delivery batch and receipt check carries it, so each finds the run by exact equality on its start
(`addToTickRun`'s `exact`; a minute cron's previous run sits inside the window) and adds its counts and
lines without moving the run's clock (`followUp`). A run keeps what it still owes (`owed`, `owedUntil`):
`+n` as it schedules work that will report back, `-1` as each reports — a delivery is owed 31 minutes,
its receipts 46 (`deliveryOwedUntil`, `receiptsOwedUntil`, from core's 30-minute action limit). A run
waiting on its receipts never reads as cut off. The job's own next tick stops waiting on what never
came (`cronRuns.settleOwedRuns`, ten a tick): an `unreported` count, one line saying so, the outcome
untouched — an unreported delivery leaves the run `ok` (the founder's Health rule: a job's trouble
that clears itself stays amber, and no new red). A report that lands after takes its `unreported`
back, so nothing is counted twice. A delivery's record is its own mutation, the action's last call,
tried again after a write conflict; a record that still fails is logged and settles as
`unreported`, never breaking or repeating a send.

**Why:** the board's tick detail joins the flush to its delivery and to the receipts a quarter hour
later; without the run's identity carried through, delivery's outcome could only be a day's total.

**Related:** D356, D373, D376, D386, D388.

## D388 — The day counter: one row a UTC day and writer, summed on read, equal to its runs (B01-8g-2)

**Decided (2026-12-02, the founder's ruling N3 (a); keyed by writer at B01-8g-2a's integration;
renumbered at its PR).** Notifications' head numbers come from `notificationDays` or one bounded queue
read, never from anything about how people behave (no *read*, no *live phones*, no *people who take
email*). A day's row holds the sums of its delivering runs' counts under core's
`NOTIFICATION_DAY_KEYS`, and is written only by `lib/notificationDays.ts`, only with counts that
reached a run — a tick's when the tick is a run, an addition's when `addToTickRun` took it — so a day
equals its runs (a property test over ticks, passes, deliveries, receipts and a UTC midnight). The day
is the tick's, never the delivery's. **One row per day and writer** (core's
`NOTIFICATION_DAY_WRITERS`: the flush's and the retry's own ticks with what their settle stops waiting
on, their continuations, the prompt sweep, delivery's records), summed on read (`dayTotalsOf`): on one
row a day the flush tick and the records of the minute before it patched the same document, and a
tick that lost its retries to them failed whole (measured on a local backend, below). "Today" is the
UTC day, pending the founder's choice of the New York day; the page's one key function
(`machineryNotifications.pageDayOf`) and the counter's change together. Kept 35 days, swept by *prune
cron records*.

**Why:** a per-minute cron's totals can't come from reading its runs (hundreds a day), and an
unbounded scan of inbox rows or tokens reads people.

**Related:** D376, D386, D387.

## D389 — *Send a test to me*: admin-only, audited, one a minute, straight through the transports (B01-8g-2)

**Decided (2026-12-02, the founder's ruling N5 (a); renumbered at B01-8g-2a's PR; the minute made the
presser's own at B01-8g-2b's).** A new capability,
`machinery.notifications` (admin). The press is refused, as a toast, within a minute of the presser's
own last press (`TEST_SEND_COOLDOWN_MS`; another admin's press never refuses it: the founder's ruling at
8g-2b, read through `staffEmails.pressedBy`, a profile id on test rows only, never returned or drawn)
and when the presser has no live push token and no email on file;
otherwise it writes one audit row (`send_test_notification`, on the presser's own `user`), a pending
`staffEmails` record (`kind: 'test'`), and schedules one push per live token through `lib/expoPush` and
one email through `lib/resend` to the presser's own address — never a skater's device or address, read
by the presser's id. Receipts are checked as any push's, so a dead token still retires. It goes
through the transports directly, not the queue: a queue row needs a notification type, and a type
needs a producer, an inbox rendering and a toggle in both apps (D168); so it writes no inbox row — the
direct path is the founder's ruling at 8g-2b (it stands). A real trigger: on dev, only the founder
presses it.

**Why:** the only way to prove Expo and Resend are wired without waiting for a real event, touching
nobody else's devices.

**Related:** D168, D268, D340, D390.

## D390 — Every staff email is recorded: its kind, when, how many staff, how many accepted, a reference (B01-8g-2)

**Decided (2026-12-02, the founder's ruling N6 (b); renumbered at B01-8g-2a's PR).** `staffEmails`, one
row a staff email, written through `lib/staffEmails.ts` by `operatorAlerts.send` (support tickets,
safety flags, the contradiction pattern, Clerk's daily lock check, a Clerk sync that gave up, a stuck
export) and `operatorAlerts.broadcastToStaff` (the season watch, the live imagery alert) after Resend
answers, and by the test send. Its kind is core's `STAFF_EMAIL_KINDS` (a guard holds every call site to
pass one), its counts how many staff it was meant for (zero when nobody is configured: *was the alert
sent?* is the question) and how many Resend accepted, and a reference that is never a name, handle,
address, Clerk subject or storage id. No body, no addresses. A failed record never fails or repeats the
email. Kept 35 days, swept by *prune cron records*.

**Why:** the safety-flag and support alerts were fire-and-forget; nothing could say whether one went.

**Related:** D386, D389.

## D391 — Notifications lands as two PRs: the record, then the page (B01-8g-2)

**Decided (2026-12-02, the governor, as Retention did, 8e's ruling 3; renumbered at B01-8g-2a's PR).**
B01-8g-2a is the server: the reports, the run that follows its messages, the day counter, staff mail,
the test send and the page's reads — nothing linked, `HEALTH_FAMILY_PAGE.notifications` still `mocked`.
B01-8g-2b, the page, is cut after it merges, so a day of history accrues on dev before the page reads
it.

**Related:** D375, D386–D390.

## D392 — The neighbor search reads its own zoom-free index, behind a gate (B01)

**Decided (2026-12-02; renumbered from a provisional number at its PR).** Every listed body is filed in `waterBodyGeoCells` at its
size rung only (`GEO_LADDER` z6–z16), each row carrying the body's box, written by one function from
the shape writer and held by a compiler guard, the suite's audit and the drift repair. The neighbor
search and the mark walker read it once `geoIndex:setGeoIndexReady` has set the gate, after the
backfill, a three-pass audit reading 0 and `checkBoxes` reading no outline outside its box; until then
the old search runs unchanged. A walk keeps the index it was folded with to its end. The map keeps
`waterBodyCells`.

**Why:** the map's index files a body at the coarser of its size and zoom rungs, so prominent lakes
piled into coarse cells, and a search that took fourteen rows a cell capped 83% of dev and dropped real
neighbors. Filed by size, a rung holds bodies of comparable size and a column read never truncates. The
gate gives one PR and one deploy without a search ever reading a half-built index.

**Related:** D359, D364, D381, D383, D393, D394, D395, D396.

## D393 — The search tests the nearest T survivors of an exact prune; capped means more than T came within reach (B01)

**Decided (2026-12-02, the founder's rulings on T and the order; renumbered from a provisional number at its PR).** Candidates are
every listed body whose box meets the padded box; a candidate whose box lies farther than 30 m from the
body's outline is dropped (it can't touch, proven with fast-check); the survivors are tested nearest
first, ties by id, the first `NEIGHBOR_TESTED` (32) whole, each outline from its `full` outline row.
`neighborsCapped` is `survivors > T`. No score, standing, boost or zoom is read. The founder's rule on
T stands — 32, unless the census shows under about 1% capped at 12 — and dev's census confirms it
before the switch.

**Why:** nearest first is the only order under which score and zoom changes reach no search, and it
tests the likely touches first; the exact prune makes *capped* mean real crowding.

**Related:** D392, D394.

## D394 — What marks a neighbor search after the index, and that the marks change at the deploy (B01)

**Decided (2026-12-02; renumbered from a provisional number at its PR).** From the shape writer (`shapeMarks`): a body listed marks
every body whose box meets its padded box, and itself; unlisted, the same around its old box (its
holders by the shape writer); a moved box or redrawn outline, around both boxes; a rename, its holders.
A score, standing, boost or zoom change marks nothing. D364's capped boxes, prominence, cells-and-zoom,
tipping and own-rows rules are deleted. The marks are not gated: between the deploy and the switch an
old-path search can go unmarked by a rank change, and the switch's full recompute erases it. An answer
computed under the rule the gate no longer names is kept stale, either way.

**Why:** facts become a function of geometry, listing and names only, so the marks follow those alone;
keeping both rule sets alive for the hours before the switch isn't worth the code.

**Related:** D364, D392, D393.

## D395 — A failing mark walk halves, parks, is overtaken, and is retried daily (B01)

**Decided (2026-12-02, the founder's ruling on a stuck walk; renumbered from a provisional number at its PR).** `geoWalk.drainMarks`
is an action driving one mutation a page. A page that throws halves the page (columns, bodies, the
bytes reserve) down to one column; three failures there park the walk (`stage: 'parked'`), mirrored as
a `geoMarks` failure that reads red under *retry parked body geometry*, whose Run now counts it. Later
walks fold and run past a parked one; the daily retry un-parks it at the smallest page; a page that
goes through clears the failure and doubles the page back.

**Why:** a walk that failed the same way forever blocked every mark behind it with nothing on Health.
Marks only move `staleAt` forward and a walk's skip is its own, so overtaking never hides a mark the
parked walk owes.

**Related:** D356, D364, D392.

## D396 — The geo index holds listed bodies only (B01)

**Decided (2026-12-02, the founder's ruling; renumbered from a provisional number at its PR).** An unlisted body (removed,
rejected, merged) has no geo rows; its stored neighbors are its last computed ones, refreshed when it
is listed again, as before.

**Why:** nothing a skater reads shows an unlisted body's neighbors, and the rows would cost every
search a little.

**Related:** D364, D392.

## D397 — Machinery › Notifications' page: counts and kinds, the UTC day said once, a tick followed end to end (B01-8g-2)

**Decided (2026-12-02, the founder's rulings N1–N6 and his calls at B01-8g-2b; the governor's calls on
the page).** The page is turned on (`HEALTH_FAMILY_PAGE.notifications: 'built'`): its lane in the
Machinery sidebar (the worst of its three crons' verdicts from the console's one summary), Health's and
the Overview's rows and Health's old `?job=` links open it with the runs drawer on that cron. Its head
reads only the day counter and one bounded queue read (N3): *In the queue now*, *Today · to inboxes*,
*Push · today*, *Email · today* and *Parked*; *Today* is the UTC day, said once in the head, with the
day's math (`utcDayStart`, `pageDayOf`) kept apart from what the page says, so a console-wide move to
the viewer's own day changes the words and the key in one place each (the founder intends that pass,
and skater-facing pages are local). A 30-day total reads *at least N* while the counter's rows don't
reach back across the window. The flush's stat shows its passes, never a time (a mutation's duration
isn't measured). *To skaters* lists the flush's runs by the viewer's days, each with its channel tags,
its kinds and its counts; a tick's detail follows it through Expo's tickets, Resend and the receipts
(`owed` and `owedUntil` on the runs read), an unreported delivery an amber count on a run that stays
OK, a failed or cut-off tick red on its row. *To staff* lists `staffEmails` (counts and kinds; a
season-watch email's link goes where its own button does, `seasonEmailLink`). *Send a test to me*
floats on both tabs for an admin with `machinery.notifications`; a landed press opens *To staff* on
the test's record. No name, message, read time or device anywhere (N2).

**Why:** the boards drew people, messages and reads; the rulings keep the page to what the system did,
and every number to a read whose cost is bounded.

**Amended by D427 (2026-12-07):** the head no longer says *Today runs midnight to midnight UTC*; it
says the viewer's zone once (*Times in EST*). The *today* tiles still count the UTC day, since they sit
beside the counter's UTC-day history, and each says so on its own label.

**Related:** D268, D375, D386, D387, D388, D389, D390.

## D398 — *What we track* and every metric's home (B01-8h)

**Decided (2026-12-02, the founder's ruling 1 (b); renumbered at B01-8h-1a's PR).** Machinery ›
Analytics' *What we track* is a freshness table, one row a metric, not six charts: each metric's group,
the job or link that writes it, the day it was last written, its newest value reduced to numbers (core's
`metricDigestOf`: never a `meta` key or label, since two metrics' rows name bodies, and never the season
walk's year or day marker), *stale*, *partial*, *not recorded* or *failed* flagged — every state but
*fresh* and *never written* amber — and where else it is drawn. A metric's 14 UTC days open on demand.
Core's `METRIC_HOME` is the one table of every metric's writer, group and surfaces: a key of `METRICS`
without one fails a test, a Convex test runs each rollup link and compares the keys it writes, and a
guard holds each surface's files to what the table says it draws. The reads (`catalog`, `trend`,
`links`) are admin-only, bounded and costed in their module note.

**Why:** the page's question is whether the numbers are being written, on time and from whole reads;
answering it costs a tenth of drawing every metric's chart.

**Related:** D37, D5, D345, D399.

## D399 — A rollup is recorded in full: its tick a run that owes its links (B01-8h)

**Decided (2026-12-02, the founder's ruling 2 (a); the governor's ruling of 2026-12-03 on an outside
read; renumbered at B01-8h-1a's PR).** *Roll up operator metrics* is handed its tick's clock
(`passesTick`): the tick stops waiting on earlier runs' links that never reported (`unreported`, in the
rollup's own words), starts every link in parallel as its own scheduled transaction, reports `links` and
owes each one until core's `rollupLinkOwedUntil` (the season walk's three hours). Each link runs its
work nested, so a throw rolls back that link alone and is kept by its class, and schedules one small
record as its last act (`lib/rollupLinks.recordRollupLink`): a `metricRollupLinks` row (counts and kinds
only, kept 30 days) and an exact addition to the run — `linksDone` or `linksFailed`, metrics written,
capped scans, caps hit, one line. The heavy transactions never touch the run row; records conflict only
with each other and are retried. A link of ours that fails marks the run failed (Health: *retrying*,
amber). **A link refused by an outside service** (the R2 meter's read, `OUTSIDE_LINKS` in
`lib/rollupLinks`) is kept failed with its plain cause and counted `linksFailed`, but the run stays OK
with an amber line naming the cause, and the reading goes stale where it is drawn. A press on Health
goes through the same dispatcher and is one run.

**Why:** a stopped scan or a failed link was only a log line, and a chart drawn from a truncated scan
looks authoritative.

**Related:** D5, D356, D376, D387, D398, D405.

## D400 — Analytics' crons report what they changed (B01-8h)

**Decided (2026-12-02; renumbered at B01-8h-1a's PR).** By core's `ANALYTICS_COUNTS` (D376's rule):
the rollup its links and metrics; *sweep body summaries* the map cards it refreshed, in batches, its
mode in words; *sweep water-body coverage* quiet on its head and middle pages, its run opened on its
last page with the whole sweep's pages, bodies and two metrics (the head's clock carried through the
continuations), and a partial sweep says so in a warn line; the two prunes what they deleted.

**Related:** D376, D399, D402.

## D401 — Analytics' two daily prunes at 06:50 and 06:55 UTC (B01-8h)

**Decided (2026-12-03, the founder; renumbered at B01-8h-1a's PR).** *Prune bounty gate events* at
06:50 UTC and *prune client signal events* at 06:55 (core's `ANALYTICS_DAILY_TIMES`), after
Retention's 06:00–06:40 sweeps and before the 07:00 weather append, each its own minute among every
fixed-time cron (a Convex test). They were 24-hour intervals from the deploy's phase. Schedule-only:
neither is pressable.

**Related:** D346, D379.

## D402 — The analytics prunes page under Convex's range limit, continue themselves, and owe one pass at a time (B01-8h)

**Decided (2026-12-02; the governor's ruling of 2026-12-03 on a dead pass; renumbered at B01-8h-1a's
PR).** Each page deletes at most 1,000 rows (the sign-in days and console presence 500 of each; a page of
5,000 would be refused whole on a backlog, every delete counting its row read against 4,096 ranges),
continues while a page comes back full, at most `CHAIN_PASSES_MAX` (40) more a tick, and gives up on a
page that threw or a full page that deleted nothing (D380's rule: the run failed with its reason).
*Prune client signal events* runs its own prune, then the sign-in days and console presence, then the
text-length events, **one after another** (`NEXT_PRUNE`), so each run owes one pass at a time and keeps
it (`cronRuns.pendingPass`); a pass that dies outside its own catch leaves its run owing it, and the
cron's next tick closes that run cut off (`retentionChain.settleCutOffPass`, now for any job) rather
than leaving it reading OK. A quiet tick's counts ride the chain until a pass changes something.

**Related:** D373, D380, D400.

## D403 — No backfill button, and a backfill is no run (B01-8h)

**Decided (2026-12-02, the founder's ruling 3 (a), confirmed 2026-12-03; renumbered at B01-8h-1a's
PR).** `analyticsRollup:backfill` stays a developer's command, run after a fresh deployment or a
changed metric definition; it is never recorded as a run (its parts carry no tick). *By hand* shows the
command to copy.

**Related:** D353, D399.

## D404 — Analytics lands as two PRs: the record, then the page (B01-8h)

**Decided (2026-12-02, the governor, as Retention and Notifications did; renumbered at B01-8h-1a's
PR).** B01-8h-1a is the server — the rollup's record, the reports, the prunes, every metric's home and
the page's reads — nothing linked, `HEALTH_FAMILY_PAGE.analytics` still `mocked`. B01-8h-1b, the page,
is cut after it merges, so the rollup's runs accrue on dev before the page reads them.

**Related:** D375, D391, D398–D403.

## D405 — Every rollup link stays under half a transaction at its caps (B01-8h)

**Decided (2026-12-03, the governor, from B01-8h-1's local-backend proof).** With every scan at its
cap, the rollup's day, activity and operational chunks were refused by Convex's per-transaction limits
(29,828 documents and ~16 MiB; 31,993 documents; 94% of the documents limit), the pulse read 25,015,
and the day's confirmations joined 5,000 hazards one index range each, past the 4,096 ranges: today's
rollup carried the same latent failure at volume. The links are split by scan, 27 a tick (28 with the R2
read) — for each of yesterday and today `dayActivity`, `dayGate`, `dayHazards`, `dayFlags`,
`daySupport`, `pulse`, `pulsePeople`, `textLengths`, `bounties`; right now `distributions`,
`activeContributors`, `bountyFunnel`, `operational`, `stripCoverage`, `supportQueue`, `photoOrphans`;
the season walk and the ledger's months — so each link at all its caps reads at most core's
`ROLLUP_LINK_DOCUMENTS_BOUND` (16,000) documents, about half of 16 MiB at a ~1 KB report, at most about
half of the 4,096 ranges, and far under its second of compute; a test sums each link's caps. Where a
link still couldn't fit, a cap drops and its metric is written *partial* past it, never a slice as the
whole: strip coverage and active contributors at 8,000 rows (were 10,000), the orphaned photos' three
scans at 4,000 (were 10,000; its count can't be split), a day's confirmations joining at most 2,000
hazards. The backfill and a rollup with no tick run each part as its own transaction too. A link the
backend kills (its I/O timeout under load) never reports and is settled `unreported` by the next tick:
the run never reads failed for it.

**Why:** a scan cap is a runaway backstop, so a link must still fit a transaction with every cap
reached at once.

**Related:** D5, D37, D399.

## D406 — Machinery › Analytics' page: whether the numbers are written, on time and whole (B01-8h)

**Decided (2026-12-03, the founder's rulings 1–5 and his calls of that day; the governor's calls at
B01-8h-1b).** The page is turned on (`HEALTH_FAMILY_PAGE.analytics: 'built'`): its lane in the
Machinery sidebar between Notifications and Retention (the worst of its five crons' verdicts from the
console's one summary); Health's and the Overview's rows and Health's old `?job=` links open it with
the cron selected. Its head counts the metrics by core's `METRIC_HOME`, the rollup's last run, the
coverage sweep's next run and the elevation-derived share (the share only); days are UTC days, said
once in the head. Its list is *What we track* (the freshness table, D398), the five crons on the
scaffold's row (`familyCronItemOf`), and *By hand* (the backfill's command, no button, no date,
D403; the 3DHP catalog's releases and the laptop's command). The rollup's detail draws its last run's
parts from the record (D399): a failed part of ours amber with its class, an outside service's refusal
as *reading not recorded*, a part at its cap *partial*, parts that never reported back an amber count;
*Run now* is Health's press. The four others say *Runs on schedule only* with a reason. In the shared
runs list an OK run with parts that never reported back reads amber; a failed or cut-off run's dot
stays red (the shared rule, unchanged). A metric whose newest row came from a capped scan reads
*partial*, so the lowered caps of 8h-1a (accepted 2026-12-03) stay visible. A record whose parts are
different kinds of count (coverage by state, the season's reach) has no one-line figure, never bodies
and reports in one number (`METRIC_DIGEST_NO_TOTAL`); every metric's description is plain words.

**Why:** the page answers whether the console's numbers are being written, on time and from whole
reads, and when not, which and why, without drawing the numbers themselves again.

**Amended by D427 (2026-12-07):** the head says the viewer's zone once instead of *Days run midnight
to midnight UTC*; a metric's days, the rollup parts' days and the 14-day bars stay UTC days, each
labeled where it's drawn.

**Related:** D3, D268, D375, D397, D398, D399, D401, D403, D405.

## D407 — Work that reports back writes only its own row; one fold a lane adds it to the run (B01-8h)

**Decided (2026-12-05, the governor, from dev's read-only pass of 5 Dec).** Dev's `convex insights`
showed `analyticsRollup:recordLink` failing permanently on write conflicts on `runEvents` 4–5 times
every six-hourly tick (50 in 72 hours, each after Convex's retries, 431 retried conflicts besides):
each of the rollup's 28 link records patched the run row and read the run's last line to append after
it. Convex's scheduler ran the lost records again, so every run still summed right, but the design
leaned on that. Notifications' delivery and receipt records had the same shape, on the run row,
`runEvents` and the `delivery` day row (Ma209). Now a reporter — a rollup link's record, a delivery
batch, a receipt check — writes only its own row (`cronRunReports`: its counts, lines, change to what
the run owes, a failure) and reads its lane's row (`cronFoldLanes`). One fold per lane at a time
(`cronRunReports.fold`; the rollup has a lane, the flush and the retry share Notifications' delivery
lane because they share its day row) adds a page of reports to their runs by the rules the reporters
had (counts summed, lines after the run's own, `owed` counted down, a late report taking its
`unreported` back, a failure failing the run, a run never written dropping its reports, the
`delivery` day given only what a run took) and deletes them in the same transaction. A reporter wakes
the lane only when no fold is pending; the fold clears `pending` only in a transaction that read no
report left, so serializability leaves no report without a fold coming; a run that owes work wakes
its lane when the recorder writes it, so a burst finds a fold already pending; each run's reports
fold in a nested transaction, so one that can't be added is dropped and logged rather than holding up
the lane; and the job's own tick wakes a lane whose fold died with reports waiting, before it
settles. *Reported back* lags
its last report by about a second. Locally, 28 records a tick, three ticks: 0 conflicts, against 24–27
on main; 50 delivery records at once: 0 when the tick had woken the lane, 19 retried (none lost) when
all 50 land on an idle lane at once, against 163 and 6 given up on main.

**Also:** a cron's heartbeat keeps its schedule (`scheduleKey`) and when a change was first seen
(`scheduleChangedAt`, by the recorder's newest tick or the cron records' daily tick), and the day
rollup judges the quiet gap across that change from the change, not from the tick before it, so a
cron that never ticks again still reads late from the new schedule's first due time: on 4 Dec the Analytics prunes, moved from every 24 hours to
06:50 and 06:55 by a deploy after 06:50 on 3 Dec, read one late spell each though they ticked on time,
judged against a 3 Dec tick they could never have had.

**Why:** a burst of reporters writing one row is contention by design, and more retries only move
where it fails; reporters that never write a row another reporter writes cannot conflict (the day
counter's split, D388, was the same principle).

**Related:** D376, D386, D387, D388, D399, D405.

## D408 — Rollovers lands as two PRs: the record, then the page (B01-8h)

**Decided (2026-12-03, the governor, as Retention, Notifications and Analytics did; numbered at
B01-8h-2a's PR).** B01-8h-2a is the server — the standing walk's beat and going-dormant list, the two
daily checks at fixed times, the reads and the two presses — nothing linked,
`HEALTH_FAMILY_PAGE.rollovers` still `mocked`. B01-8h-2b, the page, is cut after it merges.

**Related:** D375, D404, D409–D419.

## D409 — *Dry run now* walks the whole corpus, as the July pass does (B01-8h)

**Decided (2026-12-05, the founder: a dry run must mimic the real call).** A dry run reads every stored
body by id and decides each active one by the July pass's own rule (`rolloverOne`, `apply: false`):
the same pages, the same reads, the same counts under `wouldDemote`. It once walked the Bodies
library's active lane (cheaper, but not the call it previews); that lane, its order and its plumbing
are gone. Every page counts what it read (`documentsRead`, `bytesRead`), so the page can warn before a
press with what the last measured walk cost — `seasons.lastMeasured` and the press's receipt
(`expected`) carry it as counts, never a verdict — and the audit row (`dry_run_rollover`, with the run
it opened) keeps who pressed; the reads say when a press happened (`lastDryRunPress`), never who.

**Why:** a preview that reads differently from the July pass can't say what July will cost or do.

**Related:** D3, D258, D410, D413, D416.

## D410 — The going-dormant list is kept whole, in pages (B01-8h)

**Decided (2026-12-02, the founder's V2 (c)).** Every body a standing walk made dormant (or, dry, would
make) is kept as `rolloverDormantPages` rows of at most 500 entries — a place's name (cut to 120
characters), states, area and the library's completeness, never a person — written by the walk each
time its buffer fills, before every continuation and at its finish, numbered without a gap; read a page
at a time when a season's detail opens (`machineryRollovers.dormantPage`). Each page is sorted largest
first within itself; the run's pages follow the walk. Kept 30 days past a dry run, 400 past the July
pass, swept by *prune cron records*.

**Why:** the founder's question is whether a lake he cares about is about to go dormant; the first
year's list is large, and the record must hold all of it.

**Related:** D48, D409, D416, D418.

## D411 — The standing walk beats once a minute and counts its pages (B01-8h)

**Decided (2026-12-03, the governor).** The walk calls `importRuns.progress` once `STANDING_BEAT_MS`
(a minute) has passed and at each continuation — by the clock, never per page — with one shape of
counts for beats and finish (`pages`, `scanned`, `active`, `demoted`/`wouldDemote`, `carried`,
`retained`, `failed`, `dormantPages`, `documentsRead`, `bytesRead`, `retainedBy.*`), so the stall rule
judges it (`RUN_QUIET_MS.standing_rollover`, three minutes, provisional with Ma1).

**Why:** a beat every few pages would re-run every reader of `importRuns` hundreds of times a July.

**Related:** D218, D341, D342.

## D412 — The two rollover checks at 03:00 and 03:05 UTC (B01-8h)

**Decided (2026-12-03, the governor, after D379's rule for daily jobs).** *Recompute hazard recurrence
at the rollover* runs at 03:00 UTC and *demote inactive bodies at the rollover* at 03:05 (were every 24
hours from the deploy's phase), so the page can say when each last checked and next will; the first
check of 1 July is the first of exactly seven and fourteen inside the windows.

**Related:** D346, D379.

## D413 — *Dry run now*: guarded, audited, refused in July, while one runs, or within a week (B01-8h)

**Decided (2026-12-02, the founder's V1 (a); 2026-12-05, a failed dry run starts no wait).** An admin's
press (`machinery.rollovers`) opens the dry run's `importRuns` row in its own transaction through the
walk's own start arguments (`standing.rolloverStartArgs`, its dry-run note included), writes one audit
row and schedules the walk on that row. Refused, each a toast in core's words: inside 1–14 July UTC;
while a dry run into the coming July or this season's July pass is still going (core's
`standingWalkGoing`, by its last beat); within seven days of the last dry run's successful finish. A
dry run that stopped answering is closed as the next press starts one. It writes nothing but its run,
its pages, the audit row and its continuations.

**Related:** D3, D268, D409, D418.

## D414 — *Resume the pass* only when this season's Pre-Season Pass has stopped (B01-8h)

**Decided (2026-12-02, the founder's V4 (a); 2026-12-05, recurrence only).** The press resumes this
season's pass through the July path (`corpusPasses.rollover`, `trigger: 'manual'`, the window waived)
only when it is `computing` and its run stopped, closed or is absent; it never begins a missing pass,
and it is the recurrence pass's alone — no press restarts a standing walk (D419).

**Related:** D327, D328, Co33.

## D415 — The recurrence half of Rollovers links to Corpus (B01-8h)

**Decided (2026-12-02, the founder's V3 (a)).** Rollovers shows the Pre-Season Pass's run — when it
opened, whether it is running, stopped or done — and links to Corpus for what it found; `seasons`
returns the pass's facts and its run's, never patterns or decisions.

**Related:** D327, D345.

## D416 — Every rollover transaction stays under half of each limit at its caps (B01-8h)

**Decided (2026-12-03, the governor, D405's rule).** A standing page spends at most an 8 MiB, 16,000
document, 2,048 range, 8,000 write ceiling (`ROLLOVER_PAGE_CEILING`), checked against
`getTransactionMetrics().*.used` before each body beside Convex's real remaining; a body's decision is
limited to 4 MiB (`ROLLOVER_BODY_ITEM`), so a page reads three worst-case rows. Today's page read about
11–12 MiB at its caps. The daily retry decides a rollover body under the same body limits and ceiling,
waiting for a fresh transaction past it. Each page logs its metrics; the proof measured the caps
(*What B01-8h-2a's build found*).

**Related:** D258, D405.

## D417 — The standing check is a run only when it starts the walk (B01-8h)

**Decided (2026-12-03, the governor, D376's rule).** The daily check reports `worked` — *Started the
July pass into '27/'28 · its run is on Corpus*, with *again, since the last try failed / stopped
answering* on a restart — only when it schedules the walk; every other tick is quiet. The walk's own
record is its `importRuns` row.

**Related:** D376, D411.

## D418 — A walk killed outright: the next try lists what it made dormant, and its row is closed (B01-8h)

**Decided (2026-12-05, the governor, from gaps the paused build named).** A walk is judged dead by its
last beat, never its start (core's `standingWalkGoing`), so a long walk that beats never gets a second
beside it. A dead row is closed (`failed`, with why) by the check that starts the pass again, by a later
check once the window has passed, or — a dry run — by any check or the next press; a continuation of a
closed run stops. The next try of a July pass lists every body this July's pass made dormant (dormant as
unused since the season's first instant: `carried`), so the newest run's list is whole however many
tries it took.

**Why:** a killed action loses the entries it held in memory, and a `running` row nobody closes reads
as alive forever.

**Related:** D342, D410, D411.

## D419 — A standing walk that fails after 14 July waits for next July (B01-8h)

**Decided (2026-12-05, the founder).** The check acts only inside 1–14 July UTC, so a July walk that
fails (or stops answering) after the window stays failed, its counts, error and pages kept; next July's
pass covers what it didn't reach. There is no press to restart it. `seasons` carries each season's
window end so the page can say so (core's `standingRetryOf`).

**Related:** D414, D418.

## D420 — Rollovers says each state by one rule, the press's own (B01-8h)

**Decided (2026-12-05, the governor, at B01-8h-2b's integration).** Every word on the page about a
Pre-Season Pass that has stopped — the job row's *Stopped*, the head's tile, the list's chip, the
season's detail — and *Resume the pass* itself come from one function (`rollovers/passRule.passStopped`,
the server's gate read on the page's clock); every word about a standing walk — the row, the tile, the
chip, the badge and the detail's stats — from one (`walkStateOf`: failed, marked failed, past the stale
bound by core's `standingWalkGoing`, or going). A season's chip and badge rank trouble first, as the
tile does. Liveness and the countdown tick on the browser's clock; `seasons`' argument stays on
Machinery's read clock.

**Why:** the builders' two copies disagreed — a stopped pass with no press beside it, a failed walk
reading *Stopped* on the detail beside *Failed* on the row, a running chip beside a failed tile.

**Related:** D414, D418, D419.

## D421 — On Rollovers a season's days are UTC days, an event's day and time are the viewer's (B01-8h)

**Decided (2026-12-05, the governor).** July's windows, the countdown, *day 3 of the window* and a
season's *1 Jul 2027* are UTC days from core; a run's day and time (a dry run, a seed, what measured
the expected time, a pass computed, the last check, the next check, a press) are in the viewer's clock.
The head says which is which, once: *July's windows and season dates are UTC days · run times are in
your time zone*. The gates name their check times in UTC, as rules.

**Amended by D427 (2026-12-07):** the head's note becomes the viewer's zone (*Times in EST*); July's
windows and a season's dates are written as named calendar days (*1–14 July*, *1 Jul 2027*), never
converted; the gates' and the next check's times are the viewer's clock with the zone, read at the
check's next occurrence.

**Related:** D406.

## D422 — A standing seed is drawn by the names its script writes (B01-8h)

**Decided (2026-12-05, the governor).** The *By hand* seed's tallies are worded only for the names
`scripts/seed-destinations`' `standing.ts` writes (`scanned`, `demoted`, `kept.<reason>`,
`keepList.<outcome>`); any other name is left out, never drawn raw. The run's label is not drawn (it
carries a build token).

**Related:** D218.

## D423 — Board 6.7 is not redrawn; the first dry run on dev is the founder's press (B01-8h)

**Decided (2026-12-05, the founder).** The page names its departures from board 6.7 in its PR and the
phase doc rather than having the board redrawn. *Dry run now* is first pressed on dev by the founder
himself, after the deploy: it reads the whole corpus (about 205 MB at 25,000 bodies) and changes
nothing.

**Related:** D340, D409, D413.

## D424 — A moved cron is judged from when its move landed, and a cron already late earns nothing by it (B01-8h)

**Decided (2026-12-07, the founder).** Health's live rule (core's `cronLiveness`) measures a cron
whose schedule changed after its last tick from when the new schedule began to apply
(`scheduleSince`), not from that tick: the heartbeat's `scheduleChangedAt` once the change is seen,
and before then the latest instant the deploy is known to have landed after — the cron's own last
tick and the cron records' last good tick, both of which kept the old key (read once a query). A
schedule counts as moved when what the rule reads differs, not the key's text. Late, stalled and the
next due time are measured from the move; the quiet shown still counts from the last tick, and
`failed` reads as before.

A cron already overdue under its old schedule by that instant gets no forgiveness: the read leaves it
judged from its last tick, and the recorder and the records' daily tick withhold the stamp (clearing
an older one), so the day rollup counts its spell too. An old key that no longer parses is judged the
same way. The old schedule is judged with the entry's current record mode: no heartbeat keeps the mode
it ran under. "Judged from its last tick" is under the new schedule, as with no move seen, since the
old one isn't kept once the key moves on: a late cron moved to a slower schedule (hourly to daily) can
still read on time until the new schedule's first due time after its last tick, as before this rule;
and the day rollup measures such a cron's gap before the move with the new schedule's thresholds, so
a faster new schedule can count it stalled where it was late. Both err no further than before this
rule, and keeping the old verdict would need a field on the heartbeat.

**The trade-off, accepted by the founder on 7 Dec 2026 for consistency with D407:** the deploy's own
time is never recorded, so a due time between the latest known bound and the moment the move is seen
can't be told apart from one the cron was never on. Judging from the move, a cron that is moved and
then misses its first run can read on time for up to about one period of its new schedule before it
reads late; a cron that went late under its old schedule after the bound but before the deploy is
forgiven the same way; and a stalled verdict comes up to ten periods after the move rather than after
the last tick. Both cases are pinned by tests named *accepted:* in `machineryCrons.test.ts`. What
remains the other way: a deploy that lands after the new due time but before the records' next tick
(10:50 UTC) still reads late until that tick or the cron's first new run.

**Stamps from before this rule** (D407's, written without the old-schedule check) are trusted as they
are. A stamp only matters while the cron hasn't ticked since it; on dev the moves D407 stamped (the
two Analytics prunes, 3 Dec) and the two rollover checks (6 Dec) have all ticked under their new
schedules since, and prod has never run.

**Related:** D343, D407.

## D425 — The daily retry's demotions join the newest July run's list once it has closed (B01-8h)

**Decided (2026-12-07, the governor, closing Ma252).** A body the July walk could not decide is
retried daily (`standing.retryRolloverOne`, under the walk's body limits). A body the retry makes
dormant is appended to the season's newest July run's going-dormant list as a page of its own, after
the run's last (never by rewriting a full page), and the run's counts move with the decision:
`demoted` and `dormantPages` up, `failed` down; a body kept active moves from `failed` to `retained`
and its reason; one no longer active, or gone, leaves `failed` and `active`. The page and the counts
are written in the decision's own transaction. A body leaves `failed` only when its failure was last
recorded at or after the run started (the run counted it). While that run's walk may still write —
running and beating inside the stale bound, or marked failed by hand with its loader not yet closed and
its last beat inside it — the retry decides nothing: the walk rewrites its counts and numbers its pages
from memory, so the failure row is left as it was and the rollover lane waits for a later day. A walk
silent past the bound is dead: a `running` row is closed first, as the daily check would close it
(D418), so a continuation the scheduler held past the bound stops at its start; the retry goes on. The page is kept as long as the
run's own (counted from its finish). A run with no `dormantPages` count (from before D410) gets no page
— one lake would read as its whole list — only its counts move. With no July run for the season, the
body is decided and nothing else is written.

**Why:** the list answers whether a lake went dormant this July; a lake the retry shelved silently,
still counted as undecided, made it wrong in both places. Waiting is cheaper than coordinating with a
walk that holds its counts in memory, and a dead walk is closed by the next daily check (D418).

**Accepted:** `failed` can read one low per body in two corners: a newest try that died before
reaching a body an earlier try failed, followed by a retry that failed it again after the try closed;
and a walk killed within a beat of failing a body (its row keeps the last beat's counts, which never
counted it). Each retried lake is a page of its own, so many retried lakes make many short pages; a
batch of them would need to read the last page back.
A restart lists a body the retry demoted again under its own run, as `carried` (D418): each run's list
has it once.

**Related:** D258, D410, D416, D418.

## D426 — Expensive runs are a per-person grant, given like ledger editing (B01, Ma253)

**Decided (2026-12-07, the founder's rulings).** Five presses start a run whose reads or calls cost
real money: Rollovers' *Dry run now* and *Resume the pass*, Season's *Fill history*, Weather's
*Repair gaps now* and Imagery's *Retry failed cuts*. Each now needs a per-person grant,
`canRunExpensive` on the profile, on top of the capability it already asked: a capability row,
`machinery.expensive`, is the admin role **and** the grant, and each of the five mutations asks it
(`requireHeld`) after its own gate — so a moderator is refused by the role exactly as before, and an
admin without the grant by the grant. Only the human press is gated: the July window's daily check
still resumes a stopped pass, the gap repair's cron still runs, and Weather's *Run now* stays under
the plan meter's guard alone — except on the gap repair itself, which is *Repair gaps now* by another
door and asks the grant too.

- **Opt-in.** An admin does not hold it unless given it; a missing field is not held. The schema
  only widens (one optional boolean on `profiles`, and its copy on `peopleRows`, `expensiveRunner`,
  written only when true); nothing is backfilled.
- **Held, given and taken exactly as ledger editing is (D227, D252)** — by one rule, not a copy:
  `lib/ledgerEditors.ts` became `lib/grantHolders.ts`, keyed by grant. Only a holder gives or takes
  it, on an admin's People page (*Expensive runs*, under *Ledger editing*); giving asks no reason,
  taking asks one; a holder steps down only once another holder can act; **never no holder** — the
  last holder who can still act can't be revoked, demoted out of admin, suspended or banned, with
  the ledger's same refusals and the same masked words for a viewer who doesn't hold it; a demotion
  clears it in the same mutation with its own audit row, and neither a promotion back nor the undo
  of the demotion restores it; give and take undo each other, and only a holder undoes either. Who
  holds it is the holders' to know, as for the ledger: the People row and the give and take rows in
  any history reach only a holder.
- **The founder holds it from day one,** seeded by `expensiveRuns:seedRunner` with his handle, as
  `ledger:seedEditor` seeds the ledger: idempotent for the same person, refused while anyone else
  holds it (a seed starts the grant, it never adds to one), audited as the system. It runs after the
  deploy; until then nobody can press the five.
- **The one exception to "a control the server would refuse is never drawn" (D217).** An admin
  without the grant sees each of the five presses where it would be, drawn disabled but still
  focusable, its tooltip — and its accessible description, so a screen reader reads it — saying the
  run is expensive and needs the expensive-runs permission, which someone who has it can give on
  People. *Resume the pass* says someone with it has to press it. The rule and this exception are
  stated together in core's `capabilities.ts` header. A press that still reaches the server (the
  grant taken while the page was open) is refused in those same words, as a toast (D268).
- **A Seasons settings save without the grant fills only the lakes its edit brings in** (the
  founder, 7 Dec, closing Ma267; the reading of "brings in" is the governor's, open to his
  narrowing). The save books its own history fill as before, but for an admin without the grant it
  plans only the lakes the edited version watches that the saved one does not, both drawn by the
  watch's own sampling at the moment of the save (`seasonWatch.lakesTheEditBringsIn`, one function
  so the rule can narrow): a lake added to the roster, the ordinary lakes a larger sample takes in,
  and the one a lake promoted out of the sample pulls in count; a lake removed, a threshold edit and
  the sample drifting since the last save don't, so a save that changes nothing fills nothing.
  Older gaps — a lake the saved version already watched with seasons missing — wait for *Fill
  history*. A holder's save fills whatever the watch lacks, as before. The fill is paced and held
  one at a time as every fill is; during a running one it books its own wait, of its lakes only
  (each followed to its survivor when it runs), never the whole re-plan's mark, and none when the
  whole re-plan is already booked. At most 80 lakes (ten sentinels, ten pinned, a sample of sixty).
  The two draws share one scan of the boost index, so the save reads each lake once. The editor's
  preview says so: a save fills the lakes the edit brings in, and older gaps need someone with the
  permission to press *Fill history* (and says the holder's words only once the role has loaded).
  **Accepted:** the comparison is with the version just before, so an admin who removes a lake and
  puts it back in a second save fills its older gaps — a deliberate two-step, not an accident; the
  grant is a cost guard among staff, and remembering every version's lakes would cost more than it
  saves. A brought-in lake whose fill fails is an older gap from then on, so it waits for the press
  too. A few saves during a running fill make a few small fills after it, each re-booking behind the
  one before, which can nudge a booked whole re-plan back by minutes.

**Why:** a dry run reads the whole corpus (about 205 MB at 25,000 bodies, D423), and the others spend
Open-Meteo calls or paid imagery jobs; who may spend that follows who pays, which no role models —
the same reason as the ledger's. Showing the press to an admin who can't use it says the run exists
and who can start it, which hiding it would not.

A seed refuses only while someone else who can still act holds the grant, so a sole holder who
leaves or is deleted never strands it: the seed can start it again.

**Related:** D217, D226, D227, D252, D268, D409, D413, D414, D423.

## D427 — Stored UTC days are labeled, instants are the viewer's, a lake's weather days are the lake's (B01)

**Decided (2026-12-07, the founder's five rulings for the console-wide time pass, Ma222).**
1. **Stored per-day counts stay UTC days, labeled *UTC days*** wherever a chart, tile or list is drawn
   from them: `metricSnapshots` (Analytics, the Overview), `signInDays`, `cronDays` (Health's and a
   family page's bars), `notificationDays`. A *today* tile beside UTC-day history is the UTC day too,
   so a page never gives two answers. Every other instant shown as a clock time or a date is in the
   viewer's zone.
2. **Season dates and July's windows are named calendar days** (*1–14 July*, *1 July*), never
   converted — a conversion would start the season on the evening of 30 June in New York. **Check
   and cron times are the viewer's clock with the zone** (*Daily at 04:50 EST*), read at the time's
   next occurrence, so a UTC-fixed cron moves an hour at daylight saving as the wall clock does; the
   crons stay registered in UTC (D346, D350, D379, D401, D412).
3. **The zone is said once in each page's head** (*Times in EST*, the viewer's short zone name),
   replacing the pages' UTC notes, except where rule 1 or 4 keeps a UTC label on a chart or tile.
4. **Provider billing days stay UTC and labeled**: the Open-Meteo meter, OpenRouteService's *today*,
   Quotas, the cost panel, the Ledger.
5. **Skater pages are the viewer's zone for every instant**: report and comment times, hazard dates,
   imagery capture days on the lake sheet. A lake's weather days and nights are the lake's: a
   `weatherDays.dayMs` is the lake's date at UTC midnight and a weather `startMs` a lake-shifted
   instant, so they keep their UTC formatter and are never re-cut to the viewer's day.

The console writes every time through one module (`components/admin/shell/timeWords.ts`), whose
three kinds of day carry distinct names: an instant's (`clock`, `dayMonth`…, the viewer's zone), a
calendar day's (`calendar…`, in no zone) and a stored UTC or lake day's (`utc…`). Day math for
storage (core's, the servers' day keys) is untouched.

**Rollovers' *Today's checks*** (the founder, 2026-12-07, at the PR): counted on the UTC day and
labeled *Today's checks, UTC*. Both checks run just after UTC midnight, so on the viewer's day in New
York the tile would read *0 of 2* until the evening.

**Why:** the founder reads the console in New York, where a UTC day turns at 7 or 8 pm; a stored
day can't be re-cut on read, so it is labeled rather than converted, and everything else follows
the reader's clock.

**Amended (2026-12-08, the local-time pass's leftovers, Ma272).** Rule 1 is about *stored* days. A
count the server works out live from timestamped rows is the viewer's day or week: the Body
console's hazard strips (`bodyConsole.dailyHazards`), a person's staff weeks (`people.staffStats`)
and a staff row's *this week* (`people.listPage`) take the viewer's IANA zone as an optional
`timeZone`, which the server checks as a zone name and never takes as an offset, and count that
zone's calendar days (a 23- or 25-hour day is one day). The read is bounded exactly as before: same
index ranges, same caps. Without the argument they count UTC days, as they did. Their labels drop
*UTC*: *Today: …*, *Decisions · 9 weeks*.

**Related:** D3, D346, D388, D397, D406, D421.

## D428 — Support has three doors and one lane (B06)

**Decided (2026-12-13, the founder's brief; the shape is the plan's, which he took on 2026-12-14).**
Every way of reaching the people who run Gli files a `supportTickets` row in the Inbox's Support
lane: the app's *Contact support* form, the Feedback button (D435) and email to the support address
(D431). A ticket's door is its `origin` (`app` or `email`, absent read as `app` through one helper)
and its topic is its `category`; they stay two fields. No second table: the Inbox item, the thread,
the reply state machine, the undo engine, the audit verbs and the Ticket handler all hang off
`supportTickets` and `supportMessages`, which widen (optional fields, no backfill, no narrow).

B06-1 builds the Feedback door; B06-2 adds `origin` and the email door.

**Why:** the brief was that nothing sits in a personal mailbox. A parallel table for email would need
every one of those pieces twice, and two rules for one ticket give two answers.

**Related:** D37, D284, D431, D435, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §2.

## D429 — Moderators read and answer support, with everything that rides on the read (B06, amends D37)

**Decided (2026-12-14, the founder's answers to the plan's Q1 and, in a second round, its question
(d)).** `inbox.support.read` and `inbox.support` drop from `admin` to `moderator`. A moderator reads
and answers the Support lane, and gets everything else that rides on the same read: People's
*Appeals open* lane, the appeal text on a person's record, the Overview's support count and Metrics'
*Keeping up* support half. The erase-this-conversation verb stays admin-only. An emailed ticket shows
its sender's raw address, which no moderator saw before; the founder approved that exposure.

B06-1 builds it (the capability rows, and every test that pins the floor: core's
`capabilities.test.ts`, the convex suites and the web's).

**Why:** the brief says every staff member handles support, and the Settings form already promises
skaters that a moderator reads every message. Splitting the read from what rides on it would make
one capability give two answers.

**Related:** D37, D217, D428, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §9.1, §12.1.

## D430 — An email's sender is a hint, never an identity (B06)

**Decided (2026-12-14, the founder's answers to the plan).** An email's `From` is whatever the
sender typed. So:

- **A match is a read-time hint, for staff only.** The ticket view looks the sender's address up
  against the accounts, **regardless of case** (a trimmed, lowercased copy of the mirrored address,
  indexed; an account whose address was never mirrored cannot match). Nothing about the match is
  stored. The ticket's head says the address is on that account, that anyone can fake a sender, the
  sender check's result, and whether the matched account is suspended or banned.
- **A match unlocks nothing.** It never sets `userId` or `clerkUserId`, never puts the email in that
  person's export or counts, never authorizes an account action (deletion, export, an address
  change, lifting a suspension, revealing anything), and never changes where a reply goes. The one
  place it counts is the Appeals lane (D438), and only with a passed sender check.
- **The one thing email proves is the round trip**: an answer that comes back carrying the ticket's
  token from the same address shows mailbox control, which staff may weigh for a low-risk request.
  It is still not a sign-in.
- **A staff member whose own account address is an emailed ticket's sender does not answer or
  resolve it** (D289's own-filing rule, read by address; the governor's call).

B06-2 builds it (the console half goes with the split's console PR if B06-2 splits).

**Why:** a forged sender must never reach an account. The hint saves staff a lookup without letting
an email speak for anyone.

**Related:** D289, D428, D431, D438, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §4,
§12.3.

## D431 — Every support reply can be answered by email (B06, amends D284)

**Decided (2026-12-14, the founder's brief and answers).** A staff reply carries a per-ticket
reply-to, the support address plus-tagged with the ticket's token, and the person's answer joins the
same ticket. The footer stops saying replies aren't read. An emailed ticket stores its sender's
address (`fromEmail`), which no ticket did before.

- **Routing is exact, per deployment.** A deployment acts on its own `SUPPORT_INBOUND_EMAIL` and on
  that address carrying a token tag, and on nothing else at the domain. Production acts on
  `support@skate.report` and `support+t-<token>@skate.report`; dev receives at
  `support+dev@skate.report` and its tokens ride the same tag (`support+dev-t-<token>@…`). Dev never
  takes the bare address. Exact routing is what keeps two deployments on one Resend account out of
  each other's mail.
- **Matching an answer:** the token first; else, with no token, a `Message-ID` in the chain whose
  ticket's sender is the same address; else a new ticket.
- **Unset, nothing changes:** with `SUPPORT_INBOUND_EMAIL` unset the old footer and reply-to stand,
  so the code deploys before the mail is wired.

B06-2 builds it.

**Why:** a person answers an email by replying to it. A footer telling them not to was right while
the domain took no mail (D284), and the domain now receives.

**Related:** D284, D428, D430, D432, D437, [`phase-B06`](./phases/B06-support-email-and-feedback.md)
§3.2, §5.

**Amended (2026-12-14, governor, on the B06-3 review).** The chain match needs the email's DMARC
check not to have failed, and reads the ledger on the `Message-ID` and the sender together, so a
forged `From` can't join a thread and rows from other senders can't hide the real one; a token joins
whatever the check said.

## D432 — Gli never answers an email by itself (B06)

**Decided (2026-12-14, the founder's answer to the plan's Q5, and the second round's (b)).** No
acknowledgment, no "we got it", no out-of-office: every email that leaves the support address was
typed by a staff member and sat through the reply window. Automated and bulk mail (one pure
classifier over the headers and the sender) never opens a ticket; on a ticket's token a bounce
joins the thread and reopens it, any other automated answer joins folded and does not.

**The one automatic thing is an in-app notice**, never an email and never a push: its own
notification type, in the in-app list only, with its own settings toggle, default on (D16's
one-to-one rule); a tap opens nothing; sent for a new emailed ticket only, never for an answer in a
thread; and only when the sender's address matches an account (regardless of case) and the sender
check passed. It says nothing of the message's content.

B06-2 builds both (the classifier, and the type with its push exclusion, which does not exist yet).

**Why:** with no automatic sender there is no mail loop to build and no quota spent on strangers.
The notice tells an account holder their email arrived without sending anything to an address that
may not be theirs.

**Amended 2026-12-14 (B06-4's review, accepted):** a passed sender check proves the sending
*domain*, not the mailbox, so at a shared domain that lets its users set any From, one user can
make the notice appear in a colleague's own list; nothing is revealed to the sender, and the sender
caps bound how often.

**Related:** D16, D167, D430, D431, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §6.1,
§12.1.

## D433 — Emailed text is text (B06)
> **Amended by [D450](#d450--an-emailed-image-is-kept-as-a-cleaned-copy-within-caps-and-goes-with-its-message-b06-amends-d433) (2026-12-14, B06).** An emailed image is no longer
> "only after its metadata is removed": it is kept as a cleaned copy, and two facts read from its
> metadata before the cleaning are kept beside it: the capture time its file claims, and the turn its
> EXIF orientation asks for. Nor is "nothing in an emailed ticket an image": staff see a kept image
> in the console on a press, served by the deployment only to staff. The text stays text, and
> nothing in an emailed ticket is a link.

**Decided (2026-12-14, the founder's answer to the plan's Q7).** An email's body is kept as plain
text: its `text` part, else text derived from its HTML by one pure function, capped at 20,000
characters with the quoted tail cut first. **No HTML is stored or rendered, and nothing in an
emailed ticket is a link or an image** in the console. Images (JPEG, PNG, WebP, HEIC; up to 10 MB
and five an email) are kept only after their metadata is removed on the server; an image whose
metadata can't be removed is not kept. Nothing else attached is kept: up to ten dropped attachments
are listed by name, type and size so staff can ask.

B06-2 builds the text; images are their own PR after a spike (B06-3, or B06-4 if B06-2 splits), and
until then every attachment is listed and none kept.

**Why:** a stranger's HTML and URLs in the staff console are an attack surface; a photo's metadata
can carry a location.

**Related:** D428, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §3.4, §3.5.

## D434 — Support is cleared at the July switchover (B06, amends D62)

**Decided (2026-12-14, the founder's answer to the plan's Q6, his own proposal, and the second
round's (a)).** One rule for every ticket, whatever its door: on 1 July, every ticket
resolved before 1 June is erased, with its messages and any kept images. A ticket resolved on or
after 1 June goes the following July. `resolvedAt` is the last activity (every verb but Reopen is
refused on a resolved ticket).

- **An open ticket is never erased by the clock.**
- **An appeal is held** (the one definition of an appeal is D438's): it is kept out of the erase for
  as long as the suspension or ban stands, and follows the ordinary rule at the next July once it
  lifts or the account is deleted. The founder chose this over a staff-written appeal decision on the
  person's History.
- **On request, sooner:** account deletion erases a person's tickets when it completes, including
  email from the account's address; an admin-only verb erases a conversation for someone with no
  account.
- Runs as a daily Retention sweep that only does anything from 1 July, in bounded batches.

The promise lands in the privacy notice with B06-2; the erase, its hold and the verb land in the
housekeeping PR (B06-4, or B06-5 if B06-2 splits). Nothing is due before 1 July 2027.

**Why:** support was kept until the account was deleted, which for someone who emailed with no
account is forever. A conversation lives one to thirteen months after it goes quiet, long enough to
read next winter's report against this winter's; an appeal outlives that while it still matters.

**Amended (2026-12-16, the housekeeping PR's build, B06-7b).** As built, and as the privacy notice
now promises:
- **The sweep runs every day at 06:35 UTC**, from a cutoff of 1 June UTC of the year the season
  starts in (core's `supportClearCutoff`). On 1 July the cutoff moves a year, so a ticket resolved
  before 1 June goes then, and one resolved on or after 1 June waits for the July after. The days
  between find only what a lifted hold lets go, and an admin's erase that stopped part-way (D453).
- **A lifted appeal goes at the next daily run**, not "at the next July": nothing about the hold is
  stored, so the first run after the suspension or ban lifts, or the account is deleted, finds the
  ticket past the cutoff it was always past (one resolved on or after the cutoff still waits for its
  July). On the governor's recommended answer to the PR's question C, confirmed by the founder
  2026-12-16.
- **Account deletion erases a person's tickets when the deletion completes**, not when it is asked
  for.
- **The erase on request is D453's**: an admin's, of the conversation pressed, and, when the admin
  asks for it on an emailed conversation whose sender check passed, every conversation from that
  address. It overrides the open rule and the hold, but only with the admin's confirmation that it's
  intentional, recorded on the audit row.
- **A ticket the sweep only partly erased is marked as being erased** (`erasingAt`, at the run's
  clock), in the same pass that stopped on it, so it is hidden and takes no mail, as D453's marked
  conversations do: an answer between passes opens a new conversation rather than reopening one
  with the start of its history gone (found by Greptile on the PR, 2026-12-16). It stays resolved,
  so the next pass finishes it, counted once as erased; if the chain dies, the next day's run does.

**Amended by [D458](#d458--an-admin-keeps-a-support-conversation-for-a-legal-reason-and-no-erase-takes-it-while-its-kept-b06) (2026-12-16).** A conversation an admin keeps for a legal reason is
passed by — before anything else is asked of it, counted as `legalHolds` — and each run also clears a
page of lifted holds' records six years past their lift (`holdRecords`). The account erase leaves a
held conversation as it is, and a pass that stops part-way through a ticket marks it, so no hold
lands on one already partly erased.

**Related:** D33, D62, D438, D453, D455, D458, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §10.2.

## D435 — Feedback is a category on the existing ticket path, signed-in only (B06)

**Decided (2026-12-14, the founder's answer to the plan's Q8).** Feedback is a new `feedback`
literal in `SUPPORT_CATEGORIES`, filed through `support.create`, with its identity gate, its
five-an-hour cap shared with tickets, its Inbox item and its replies. It is a *Send feedback* row in
the avatar menu at every width and nowhere else, opening a small dialog built from the kit; it is
absent on the console. Signed-out visitors get the support address on About instead. A feedback body
is capped at 2,000 characters, checked on the server per category. Context gains the page's path
(no query, no hash) and the viewport; never location, a screenshot or map state.

B06-1 builds it.

**Why:** feedback wants every piece a ticket already has, and an open mutation would be unbounded
rows and unbounded staff email.

**Related:** D268, D428, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §8.

## D436 — The Support lane's staff email is hourly at most, and goes to every staff member (B06, amends D38)
> **Amended by [D441](#d441--a-staff-alert-quotes-a-short-cleaned-excerpt-of-each-ticket-it-names-b06-amends-d436) (2026-12-14, B06).** The email is no longer counts and a link
> only: the lane email names up to three tickets, and a safety ticket's email its one, each with its
> topic, whether it came from a signed-in member or by email, and an excerpt of at most 200
> characters with web links, email addresses and phone numbers replaced. The new lines never carry a name, a
> username or an address (the excerpt is the person's own words, and can hold a name they wrote); a safety email still leads with its "From {display name}" line, as it always has (corrected by the founder 2026-12-16: it was written "From @username").

**Decided (2026-12-14, the founder's answer to the plan's Q4; the mechanics are the governor's).**
The Support lane emails every active moderator and admin, not one address, and at most once an hour.
No pending-count row: the first non-safety ticket after a quiet hour sends at once ("1 new in
Support") and opens an hour's window; when the window ends, the tickets created inside it are
counted from `by_created_at`, and if there are any, one email carries the count and opens the next
window. The email carries counts and a link, never a ticket's text. **Safety tickets are mailed at
once**, to every active moderator and admin as well. A person's emailed answers do not alert. Fake
"Test-" people are never mailed (D287). Push replaces the email when staff push exists.

B06-1's review pass settled the edges (2026-12-14). **At most ten safety tickets are mailed at
once in any rolling hour**, the lane as a whole: the filer picks the category, so without a bound
every account could mail every staff member five times an hour by calling each ticket safety.
Past the bound a safety ticket waits for the hourly email like any other, which counts it
and names safety first in its topic line ("3 safety · 1 bug"). **With nobody on staff to mail** (a
fresh deployment before roles are set, or no staff address found), the fan-out sends to the one
operator address instead, so a safety ticket never goes nowhere; one reachable staff member means no
operator copy. **A window's close has a ten-minute grace** past the window's end: a ticket arriving
in it waits for that close instead of opening a new window, because a slightly late close is late,
not lost, and the window it closes still holds tickets to count. Past the grace the close is taken
as lost and the next ticket opens a fresh window. A close whose read stops short always sends and
opens the next window, so it never reads as a quiet hour.

B06-1 builds it.

**Why:** an alert per ticket is a mailbox nobody reads by the third day, and only the founder heard
about tickets at all. Resend has been on Pro since 2026-12-14, so no daily cap is at stake; the hour
is for the staff's attention.

**Related:** D38, D287, D429, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §7, §12.3.

## D437 — The inbound Resend key is fenced (B06)

**Decided (2026-12-14, the founder's answer to the plan's Q9 and what he set up that day).**
Fetching received email uses a second Resend key, `RESEND_INBOUND_API_KEY`. It is **All Access**,
because Resend offers only All Access or Sending Access. So it is fenced:

- **One reader**, `packages/convex/convex/lib/resendInbound.ts`; a guard test in `packages/guards`
  fails if any other file reads it.
- **Convex only**: never in a local env file, on Vercel or in EAS.
- **The sending key is never widened**; it stays Sending Access.
- **Production gets its own** at the cutover.

An All Access key can also send and manage the account, and because dev and production share one
Resend account it can fetch any email received on it, whichever deployment it was meant for. Exact
routing by address (D431) is what keeps each deployment to its own mail.

B06-1 lands the guard and the register row; B06-2 lands the module.

**Why:** the key is broader than its job, so the code that may touch it is made as small as
possible and checked by a test rather than by memory.

**Related:** D431, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §9.3,
[`05-accounts-and-credentials.md`](./05-accounts-and-credentials.md) § 2a.

## D438 — An emailed appeal appears in the Appeals lane, under one definition of an appeal (B06)

**Decided (2026-12-14, the founder's second-round answer (a)).** **One definition of an appeal**,
read at view time and used by both the Appeals lane and the July erase's hold (D434): an app ticket
of category `account` whose filer is suspended or banned; or an emailed ticket whose sender address
matches, regardless of case, a suspended or banned account **and** whose sender check passed (DMARC
pass). An emailed appeal is listed in People's *Appeals open* lane, marked as arriving by email.

Nothing about the match is stored on the ticket: no `userId`, not in the matched account's export,
and replies still go to the ticket's own address (D430).

The housekeeping PR builds it, with the July erase (B06-4, or B06-5 if B06-2 splits), so the
definition is built once.

**Why:** a banned person cannot sign in (the ban locks the Clerk account), so email is the only door
a ban appeal has. Leaving it out of the lane would hide exactly the appeals the lane exists for.

**Related:** D37, D430, D434, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §4, §12.1.

## D439 — What the data export holds of support (B06)

**Decided (2026-12-14, the founder's agreement to the plan's sentence).** A person's export holds
their app tickets, the staff replies that reached them, and any answer they emailed back into their
own app ticket (those are their own words, on a ticket that is theirs). It never holds email matched
to them by address: a person who wants a copy of what they emailed asks, and staff send it to the
address it came from. Staff notes are never exported.

B06-2 builds it, with the privacy notice's sentence.

**Why:** a sender line isn't proof of who sent an email, so an export built from it could hand one
person another's words; an answer threaded by the token into a person's own ticket is theirs.

**Related:** D33, D430, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §10.3, §10.4.

## D440 — A support ticket's row stays app-sized, and a thread holds at most 50 emails (B06)

**Decided (2026-12-14, the governor's ruling on what B06-2's build found).** The plan stored an
emailed ticket's whole email on the ticket and let a ticket take 200 emails. Both are changed:

- **A ticket's row stays app-sized, however it arrives.** An emailed ticket's `body` is an opening
  excerpt: the email's new words (its quoted tail left out), cut to the app form's own body cap of
  5,000 characters. The email's full text, to the inbound cap of 20,000 characters with the quoted
  tail cut first (D433), lives in an **opening message** on the thread (an `inbound` message marked
  `opening`, written with the ticket), with whether it was cut and the attachments it dropped. One
  row budget covers every ticket, app or emailed.
- **A ticket holds at most 50 emailed messages**, its opening email included, counted on the ticket
  (`inboundCount`), and still at most 20 in a day. The thread view reads a ticket's newest 100
  messages in one query, so the worst case has to be readable in one: 101 messages at the row
  maximum measured about 7.55 MiB of the 12 MiB a query charges itself. Fifty emails leave the other
  fifty for staff, a reply to every answer.
- **An email from a person that would join a full thread opens a new ticket instead of being
  dropped,** under the sender and global caps any new ticket meets, with its own reply token, and
  not marked as sent to a conversation we no longer have. So a full thread never silently loses
  someone's mail. Automated mail (a bounce, an auto-reply) on a full thread is dropped
  (`threadFull`), and so is anything past a ticket's 20 a day, which is an abuse bound.
- **Every stored message id is at most 255 characters,** and a longer one is not stored: the email
  still files, and nothing threads by that id.

B06-2 builds the model and the caps' numbers; B06-3 builds the full-thread rule with email in.

**Why:** the functions that read many tickets at once (Keeping up, the day and depth rollups, the
hourly staff email's close) fetch whole rows, and a stranger's large emails on those rows would push
them past Convex's 16 MiB read limit. The cap on a thread follows from the one query that reads it.
A full thread is a long conversation, not abuse, so a person's next email still reaches staff.

**Related:** D428, D431, D432, D433, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §2.1,
§6.2, §12.4.

## D441 — A staff alert quotes a short, cleaned excerpt of each ticket it names (B06, amends D436)

**Decided (2026-12-14, the founder's call).** D436's "never a ticket's text" is lifted, within
bounds. The Support lane's hourly email (the first one, sent at once, and each window's close) and a
safety ticket's immediate email carry, for each ticket they name:

- its **topic** ("Bug"), and **how it came in**: "from a signed-in member" or "by email". These
  lines never carry a name, a username or an address. A safety email keeps the line it has always
  led with, "From {display name}" (the filer's display name; see the correction below), for a
  member's ticket; an emailed ticket has no such line, so no address is ever mailed;
- an **excerpt** of its words, drawn as a quotation (a rule down its left in the HTML, `> ` before
  it in the plain text), escaped and never formatted. It is the person's own words with web links,
  email addresses and phone numbers replaced, so it can hold a name they wrote ("thanks, Sam"); only the
  lines we add are kept free of names and addresses.

A lane email names **at most three tickets**, the window's first by filing time, and counts the rest
("And 2 more."). A safety email names its one ticket. Fake "Test-" people are still never mailed
(D287), and a person's emailed answers still do not alert.

**The excerpt** is one pure function, `staffExcerpt` in `@skating/core`, cut from the ticket row's
own words (an app ticket's text; an emailed ticket's opening excerpt, its new words without the
quoted tail, D440), so it costs no read. It reads only the words' first 512 characters, so its
work is bounded whatever a stranger sends. It turns every run of whitespace into one space; removes
every control, format and default-ignorable character (bidi overrides, zero-width characters,
variation selectors, fillers: anything drawn as nothing); replaces with **[number]** every run of
seven or more digits separated only by what Android's number finder (libphonenumber) reads a
number through: spaces, hyphens and dashes, dots, parentheses, slashes, square brackets, the minus
sign `−`, the tildes and swung dashes `~`, `∼`, `～` and `⁓`, and `ー`, full-width ones too (a phone
number, and accepted with it coordinates, order numbers, long version strings and a range of large
numbers such as `1200~1500 m`), but leaves a run as typed when it is exactly a calendar date (one
leading parenthesis or square bracket set aside) with a four-digit year from 1900 to 2099: with
slashes, one- or two-digit fields, the last at two digits when the year comes first (`1/5/2026`,
`12/15/2026`, `2026/12/01`; `2026/12/1` is seven digits and replaced), and with dashes or dots, a
two-digit month and day (`2026-12-15`, `15.12.2026`; `2026-12-1` is replaced), since when
something happened matters on a safety ticket (any other digits beside a date are judged as one
number with it: `2026-12-15 555-1234` is replaced, and `2026-12-15 08:30` reads `[number]:30`);
replaces with
**[link]** every word holding `://`, `www.`, an IPv4 address, or a host whose ending is on the
list of registered top-level domains (IANA's root-zone list, as of the version the module records;
`example.com`, `пример.рф`, but not `index.html` or `e.g.`), every word holding an `@` with
**[address]**, and a `tel:`, `sms:` or `callto:` word with **[number]**, checking each word's
compatibility form, and that form with its combining marks taken off, so full-width letters and a
mark slipped into an ending don't get past; and cuts to **200 characters**, its ellipsis included,
never inside a character. An ending also counts where a mail program's link could end inside a word,
at the line between ASCII and the rest: an ASCII ending followed straight on by a letter or mark
that is not an ASCII letter, digit or hyphen (`evil.comを`, `evil.ruпривет`, `evil.comé`) is still a
link, while `evil.com-x` and `evil.com1` stay, as a hyphen or a digit goes on with the label; and so
is another script's ending followed by an ASCII letter or digit (`пример.рфtest`). The cost is
accepted: `Sjön.Björn` and `eis.Größe` read **[link]** too (`.bj` and `.gr` are endings), as
`lake.It's` does. A line between two other scripts is not read (`пример.рф漢` stays as typed). The
slash shapes follow what is known: Android's phone-number finder (libphonenumber) sets aside a slash
date whose last field has two or four digits; other phones' detectors were not tested. A dashed or
dotted date such as `2026-12-15` is eight digits, and a phone that treats eight digits as a possible
number (Android, where eight-digit numbers exist) may offer to dial it: accepted, for the sake of
reading when something happened. Nothing left reads
"No text to quote.", in our voice rather than quoted. Running it on its own output changes nothing.
It runs in the mutation, so a scheduled email's arguments only ever hold cleaned text.

**What it costs:** a copy of up to 200 characters of what a person wrote sits in every staff
member's mailbox (or the operator address), outside Gli. The July erase (D434) and account deletion
(D62) cannot reach it, and neither can an erase on request. The privacy notice and
`docs/account-deletion.md` must say so; they are owed to the PR that lands the notice's final words.

**Why:** a count tells staff that something came in but not whether it can wait, so every email
meant opening the console to find out. Three short, inert excerpts let a staff member triage from
the email, and the cleaning means a stranger's email can't put a working link, an address or a
number to call in front of every staff member.

**Amended (2026-12-16, the housekeeping PRs, B06-7a and B06-7b).**
- **Every knob is in one settings block,** `STAFF_EXCERPT_SETTINGS` in core, pinned value by value by
  its tests: the cut (200), the longest host name (253), the read's headroom (60), the read derived
  from those three (199 + 253 + 60 = 512, so raising the cut raises the read), the fewest digits a
  phone run holds (7), how far a cut may back up to a word's start (40), the years a date may name
  (1900 to 2099), what a phone run reads through, and how an ending is read at a script's edge.
- **A text the read bound cut ends in "…", and the word the read cut is never shown.** The last word
  read is dropped once cleaned, unless the read ended on whitespace or the next unit is whitespace,
  and so is a digit run that reaches into it; with nothing else read, the excerpt is "…" alone. What
  lay past the read could make either a link or a number, so no piece of one is shown, however much
  cleaning removed ahead of it. The headroom now sizes only how much shows, not what is safe.
- **Where the notice says it:** in *Retention, deletion, and export*, as its own item after *Messages
  to support*, and in `docs/account-deletion.md`. The notice also says that a safety message sent from
  the app gives staff the filer's name.

**Corrected (2026-12-16, by the founder, his answer to B06-7b's question F).** The safety email's
first line names the filer by **display name**, "From {display name}", as the code always has
(`support.ts` passes the profile's `displayName`; `lib/staffAlerts` writes `From ${fromName}`). This
decision and D436 said "From @username"; that was wrong, and the founder chose to keep the display
name rather than switch to the username. Nothing is built, and the notice keeps "gives your name".

**Related:** D38, D62, D287, D434, D436, D440, D453, [`phase-B06`](./phases/B06-support-email-and-feedback.md)
§7, §10, §12.4.

## D442 — A group post goes to its lake's state group, and its replies go to one address the skater sets: the address they use for their email groups

**Decided (2026-12-14, the founder, on the email redesign's group-post mock).** When a skater's
report goes to an email group (the outbound bridge), its reply-to is the skater's **group address**:

- **A setting, not a per-post choice.** Settings holds one address, the one the skater uses for their
  email groups. Every share uses it; the share sheet only shows it.
- **It defaults to the address they signed up to Gli with** (their Clerk primary email).
- **The first share to a group asks.** The first time a skater shares a report to a group, the share
  step shows the reply address, already filled with their group address, and a link straight to the
  setting to change it. After that, shares to that group just use it.
- **They can add another,** and it is used only once they prove they own it with a code (the
  new-address code email the redesign already mocks). An address nobody confirmed is never set as a
  reply-to.
- **Replies always reach the skater.** A group post never goes out without a reply-to for its author;
  the post itself nudges no one to reply (its one call to action is the in-app comment link).

A report goes to the **group for its lake's state**: a Vermont lake to the Vermont group, a New
Hampshire lake to the New Hampshire group, and so on.

**Why:** cutting replies off would hurt the group, whose conversation happens by email, and the
skater has to have a say because the address they signed up to Gli with may not be the one they use
in the group. A confirmed address keeps a typo or a stranger's address from collecting a group's
replies.

**Related:** Q8;
[`backlog/email-group-bridge.md`](./backlog/email-group-bridge.md).

## D443 — Every email renders from one library in the HUD style, with a dark mode and a real reference (B08)

**Decided (2026-12-14, the founder, over the email redesign's Paper rounds).** Every email Gli sends
renders from `packages/email`: one layout in the HUD style and a set of blocks, with senders passing
data and never HTML. Group posts use a lighter version of it. Every email ships with a dark mode.
Every email we send gets a row in a send log; the row's short code is the email's REF, shown in its
meta line, sent to Resend as a tag, and searchable in the console. The log keeps no body and no
address.

**Why:** a support conversation can start from "my email said REF 4C1D-90AE", and one library keeps
seventeen kinds of email from drifting apart again, as the hand-built HTML strings did.

**Related:** D38, D174, [`phase-B08`](./phases/B08-email-redesign.md) §2, §3.

## D444 — Sign-in and account emails come from our sender, not Clerk's (B08)

**Decided (2026-12-09, confirmed 2026-12-14, the founder).** Clerk's `email.created` webhook hands
every sign-in, sign-up and new-address code, the email-changed notice and the account-locked notice
to our sender and templates. Clerk's *Sign in from new device* email is switched off: with
email-code sign-in, every sign-in already needs the inbox. The work moves from B07 §8 to B08.

**Why:** the code email is the first mail every skater gets, and it should look like the rest.

**Related:** D443, B07 §8, [`phase-B08`](./phases/B08-email-redesign.md) §6.

## D445 — A new bounty also reaches skaters who live nearby (B08)

**Decided (2026-12-14, the founder).** Besides the skaters who reported on the lake recently, a new
bounty goes to every skater whose home is within their own digest drive time of the lake and whose
bounty switch is on. There is no cap. The email and the push say which reason applies.

**Why:** a bounty exists to get someone onto the ice, and the people who live closest are the
likeliest to go; recent reporters alone are often nobody early in the season.

**Related:** decision 9 of Phase 06, D44, [`phase-B08`](./phases/B08-email-redesign.md) §7.

## D446 — A skater can share their report to their lake's state group, after a 10-minute undo window (B08)

**Decided (2026-12-14, the founder).** The outbound group bridge is built in B08. A report can go
only to the groups for its lake's states: a border lake lists each, and a lake in no group's state
can't be shared. A share waits 10 minutes, in which the skater can cancel it and a flag or removal
stops it. Any skater who isn't suspended or banned can share their own reports, at most 3 group
posts a day, and staff can turn sharing off for one person from their console page. The post comes
from "Name via Gli" and its reply-to is the skater's group address (D442). A group member who clicks
through meets the sign-in screen; there is no public report page. All four groups (Vermont, New
Hampshire, the Adirondacks and Maine) from the first day.

**Why:** the groups are where the community already talks, and a skater's report reaching them
under their own name keeps them contributing there while using Gli.

**Related:** D442, D447, Q8, [`backlog/email-group-bridge.md`](./backlog/email-group-bridge.md),
[`phase-B08`](./phases/B08-email-redesign.md) §8.

## D447 — Gli keeps the groups' mail in a private archive that nothing reads (B08)
> **Amended by [D468](#d468--gdpr-is-supported-at-launch-consent-after-sign-in-posthog-off-until-yes-and-the-notice-says-everything-we-do-the-lawyer-review-no-longer-gates-the-web-launch-b07-amends-d447) (2026-12-17, B07).** The privacy notice names the archive now (a
> short paragraph, in B07's privacy PR), rather than only once a feature uses it. The archive also
> moves to production once, at the seed (D464).

**Decided (2026-12-14, the founder).** Gli's member address receives every message each group
sends, and each is stored whole: admins only, used by no feature, and deleted at the July
switchover. It isn't named in the privacy notice while nothing uses it; the notice changes only if a
feature is built on it. A request to delete someone's messages is honored by address.

**Why:** either later bridge (posting a group's reports in Gli, or threading replies to Gli's posts)
needs the mail, and a season not kept can't be had back. Using it still waits on Q8 / L5.

**Related:** D446, Q8, L5, [`phase-B08`](./phases/B08-email-redesign.md) §9.

## D448 — The code emails have hourly limits, and sign-ins are never held by a network (B08)

**Decided (2026-12-15, the founder).** A sign-up code is held at 10 an hour to one inbox and 10 an
hour from one network (an IPv4 address, or an IPv6 /64). A sign-in or new-address code is held at
10 an hour to one inbox *from one network*: someone asking for another person's codes from
elsewhere fills only their own network's count, so nobody is kept out of an account they already
have, and the network never holds sign-ins on its own. Aliases of one inbox (a `+tag`, Gmail's dots)
count as one. The 50th code of any hour mails the operator, at most once an hour, and blocks
nothing. A code that reaches the sender after its ten minutes isn't sent. Each limit is one
setting, to be tuned from what dev and the first season show.

**Why:** each code is an email on a shared quota and an inbox someone didn't ask to fill. A cap per
person or per device can't work before an account exists, and a household or a campus shares one
network, so the network caps only new accounts. Counting a person's sign-ins by inbox alone would
let anyone who knows their address keep them out.

**Related:** D444, [`phase-B08`](./phases/B08-email-redesign.md) §6.

## D449 — An emailed image is kept only as a copy core's cleaner rebuilt and a second, strict parse passed, and the cleaner works on the container, never decoding a pixel (B06)

**Decided (2026-12-15, the founder, after the eleventh review).** "Let's ship after this round,
rather than doing more follow-up loops. We can always refine with experience." The build was the
governor's to direct, and the rules below are the governor's rulings through it. `cleanImage` in
`@skating/core` writes a JPEG, PNG, WebP or HEIC anew (a fixed layout, the numbers it read, and the
compressed picture copied as it is), and a verifier parses the output again against a grammar of
what a cleaned file may hold. The file is kept only if that passes, its type is unchanged and it is
at most 32 KiB larger; otherwise it is refused with one of six answers and a code from a closed list
of 392.

**What it promises.** *Proven by construction:* no metadata carrier the four grammars don't name can
be in a kept file. *Measured, not proven:* that it shows what the original showed, by ImageIO (and
libheif for a HEIC) on 1,183 real files and the reviews' probes. *Not promised:* that a decoder
never compared shows the same, that the differences below look alike, or that the picture and the
numbers kept to draw it carry nothing the sender chose.

**The rules of the build.** - Anything a decoder might use to choose the shown pixels, tone,
orientation or shape is refused   rather than normalized, unless honest files need it; then it keeps
exactly what ImageIO does. - A near miss of any exact form the cleaner recognizes is refused, never
trusted to be ignored. - A difference that is kept is said, in five places:   - a dropped gain map:
an HDR photo shows in standard range;   - a dropped lookup-table profile: the picture shows in sRGB;
- a JPEG's EXIF white point and primaries, not carried: the picture shows as sRGB;   - Apple's
Display P3 or BT.2020 profile rebuilt on a cropped or odd-sized HEIC: another matrix;   - a HEIC
thumbnail whose picture differs from its primary: dropped, so thumbnails show the primary. - Nothing
leaves but the picture and the numbers needed to draw it. Of the source, besides those,   only two
HEIC `ftyp` facts survive: whether its compatible brands name `miaf`, and whether any   brand names
`heic`. Returned beside the file, never written into it: its size and orientation,   and the capture
time and position its EXIF claims (the founder's ask of 2026-12-14, D450); each   caller chooses
what it stores. - Budgets: 40 MiB of typed arrays a call, input and output included; at most 17.6
MiB of V8 heap,   measured in the attack corpus's 24 MiB child (so a 64 MiB runtime); 2 s a call,
held by caps and   a 528 MiB work budget, the slowest file measured 1.79 s (a 10 MiB PNG of 15-bit
codes at the   256 MiB inflate cap, with XMP of `n` at the 4 MiB text allowance). - The cleaner
knows nothing of email or support: it is pure and does no I/O, so any photo path can   use it (the
founder asked on 2026-12-14 that these safeguards be shared infrastructure).

**The ship rule.** It ships now and is refined with experience. The pipeline (D450) stores each
refusal's rule code, so the rules that trip in real use can be counted. Owed: keeping a JPEG whose
EXIF resolution is one axis alone (six of Pillow's test files are refused); dropping a PNG's XMP in
a `tEXt` or `zTXt` chunk (refused as a near miss); building the profile a JPEG's EXIF white point
and primaries name; and a second-level table for deflate codes past 9 bits, or charging that slow
path to the work budget.

**Why:** a photo's metadata can carry where a person was, and a list of what to remove misses the
carrier nobody listed. Writing the file anew and admitting only what a grammar names closes that
gap, and copying the compressed picture keeps it as it was sent, which re-encoding would not.

**Related:** D433, D450, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §3.5, §12.4.

## D450 — An emailed image is kept as a cleaned copy, within caps, and goes with its message (B06, amends D433)

**Decided (2026-12-14, the founder's rulings on the B06-6 build, written up at its pre-PR review).**

- **A cleaned copy, by a pipeline no inbox owns.** An emailed JPEG, PNG, WebP or HEIC is fetched,
  its type decided by its bytes, cleaned on the server by core's cleaner (D449), and stored. Only the
  cleaned copy is ever stored; an image the cleaner refuses is listed as not kept. The pipeline is
  lane-neutral: support is its first inbox, and another binds to it without a second copy of the
  mechanism.
- **What is kept beside it.** Two facts read before the cleaning. The capture time its file claims:
  the camera's clock as written, with its offset when the file states one or its GPS time implies
  one, checked first (a year before 1980 is dropped, and so is a time more than an hour ahead of now
  on every clock on Earth; with no offset known, the latest zone is assumed). It is the file's claim,
  never evidence, and is shown as the camera's clock. And the turn its EXIF orientation asks for,
  kept on the image so the console can draw it upright.
- **The position is not kept for support (the founder's decision, 2026-12-15).** The founder asked on 2026-12-14 that a photo's capture time and position not be
  thrown away where they needn't be. The cleaner returns both, and a lane keeps only the facts it
  names. Support names the capture time and not the position, because the app keeps a photo's
  location only when its author opts in ([D42](#d42--photo-exif-stripping--opt-in-geotag-placement),
  and its A10-7 amendment), and a person emailing support has not opted in. Turning it on would take
  the founder's decision first, then the lane naming the position as a fact it stores, the attach
  accepting it, the export listing it and the privacy notice saying so.
- **Inline photos count.** An inline part of 50 KB or more, or one with no size, is sorted like an
  attachment; a smaller one (a signature's logo) is neither kept nor listed.
- **The caps.** Five an email, 10 MiB each; ten from one sender, and fifty and 100 MiB from
  everyone, in any rolling 24 hours (past them an image is listed *Too many images today*); and a
  ceiling of 5 GiB kept at once, counted exactly and sized for the file storage the Professional plan
  includes (past it, *No room left to keep it*). The ceiling is the one number to change if the plan
  changes; the day caps stay.
- **Staff can delete a kept image.** Any staff member, on an open or a resolved ticket, never on one
  emailed from their own address. It is permanent, the image is listed *Deleted by staff* in its
  slot of the ten, and the audit row names the staffer and the message, never the file.
- **The export lists them.** A person's export names each kept image of theirs by name, type and size,
  with its capture time when it has one; never the file.
- **Erasure reaches them.** A kept image goes with its message. Built today: account deletion, and
  the daily sweep for any image whose message is gone. The July erase (D434) and the admin erase are
  held to the same rule when they are built: the guard over every deleter of a message fails on one
  that deletes messages without erasing their images.
- **Staff hear once a day.** When a kept image fills everyone's day cap or the ceiling, or one is
  refused for it, whichever comes first, every staff member is told once that New York day, each
  cap on its own throttle (the founder's choice, 2026-12-15); one sender's cap tells no one.
- **And before it fills.** When a kept image takes everyone's day cap (by count or bytes) or the
  ceiling to three-quarters, staff get an early email that day saying images are still being kept,
  and how full it is: the founder, 2026-12-15, "I'd like to get alerted if we ever get close, not
  once we've hit the limit and photos start getting lost." Once a New York day per cap, on
  throttles apart from the full ones', so a day brings at most one of each, and never after that
  cap's full email; an image that fills a cap sends only the full email. All four emails end with a prompt to paste into a coding assistant to raise
  that limit.

**The trade-off, known.** On a new email, `From` is the sender's word: nothing
authenticates it. Five forged addresses at ten images each use the day's fifty for everyone, and a
sustained run of that fills the 5 GiB ceiling in about 51 days (5 GiB at 100 MiB a day). The daily
caps are the brake, the ceiling is the backstop, and the staff alert is the signal: a day that hits
the everyone cap tells staff the same day, long before the ceiling. **Accepted by the founder,
2026-12-15**: the caps stay as they are, to be raised if we ever get close, and the early alert is
how we'll know.

**Why:** report emails carry photos that matter, inline as often as attached, and staff need to see
them. A photo's metadata can carry where a person was, so nothing is stored before it is cleaned, and
support keeps nothing of where; and a stranger's mail must never fill the storage skaters' photos share.

**Related:** D42, D433, D434, D439, D449, [`phase-B06`](./phases/B06-support-email-and-feedback.md)
§3.5.

## D451 — A shared post goes whole to every group its lakes' states have, and the skater offers it from their post or the New Report sheet (B08, amends D442, D446)

**Decided (2026-12-15 and 2026-12-16, the founder's B08-3 rulings).**

- **The whole post, to every group.** A share sends the whole post, every report in it, to each group
  whose states hold one of its lakes: the union, so a post with a Vermont lake and a New Hampshire
  lake goes to both groups ("Share to 2 groups"). D446's "a report goes only to its lake's states'
  groups" now reads per post.
- **Where it's offered.** On the skater's own post, and in the New Report sheet's footer: "Also share
  to NHNordicSkating", unticked every time the sheet opens, one box for the whole post (B08-3b: it
  was to be set per report tab, but the share is the post's, so one box); ticked, the button reads
  "Post and share". The designs are the Paper file *Gli · Web app · Review 3*, page
  *Sharing to groups*, boards 9.1–9.8.
- **A flag inside the 10-minute window cancels the share.** The skater sees that it couldn't be
  shared, with no reason given.
- **What the email carries.** The skate's date and time, a caution line, and only the report's own
  hazards (none from the lake's other reports).
- **The reply address is on the skater's account.** The group address a skater confirms (D442) is
  added to their Clerk account as a secondary email.

Built in B08-3b.

**Why:** a post is what a skater made, and splitting it by group would send a group half a day's
skate. Offering the share where the report is written, unticked each time, keeps it a choice made
per report rather than a habit nobody notices. A flag that names its reason would tell the skater
who flagged them.

**Related:** D3, D442, D446, D452, [`phase-B08`](./phases/B08-email-redesign.md) §1, §8.

## D452 — Gli joins the four groups as gli@post.skate.report, the groups are one list in core, and the archive starts on dev (B08, amends D446, D447)

**Decided (2026-12-15 and 2026-12-16, the founder's B08-3 rulings).**

- **Gli's member address** is `gli@post.skate.report`. It joins all four groups and is the sender
  group posts come from. Each deployment names its own in `GROUP_MEMBER_EMAIL`; unset, nothing is
  archived and the log says so.
- **The groups are one list in core** (`SKATING_GROUPS`): the lake page's community link and the
  staff-edited groups table are both built from it, so the group a lake's link searches and the group
  its posts reach can't disagree. Staff edit the table on Machinery › Notifications › Groups.
- **The Adirondacks group covers all of New York**, not only the Adirondack Park.
- **Maine's group is the Google Group** `menordicskating@googlegroups.com`. The lake page's link for
  Maine searches it, in place of the Facebook group it pointed at before.
- **The archive starts on dev now, with the real groups.** Dev's test groups go in on dev only, never
  in core's list.
- **Two PRs:** B08-3a (the groups, the archive, the sign-in code box), then B08-3b (sharing).

**Why:** one list can't drift, and an archive that starts now keeps this season, which can't be had
back later (D447).

**Related:** D446, D447, D451, [`phase-B08`](./phases/B08-email-redesign.md) §8, §9, §16.

## D453 — An admin erases a support conversation for good, and, asked to, a confirmed sender's whole address (B06)

**Decided (2026-12-16, a build decision of the housekeeping PR, B06-7b; confirmed by the founder
2026-12-16, who chose this rule, his option (c) of its question B, over the built (b), and added the
extra confirmation and the audit detail).** *Erase this conversation* on the Ticket handler is how a
person with no account has their support conversations erased when they ask (D434's "on request,
sooner"). It replaces the by-hand erase in the Convex dashboard.

- **Who: admins only** (`inbox.support.erase`). Moderators read and answer support (D429) but don't
  erase. An admin can't erase a conversation they filed or one emailed from their own address.
- **What one press takes** (`lib/supportErase.eraseSetOf`, the one rule the confirm, the press and
  every pass ask):
  - **By default, the conversation pressed, alone:** the ticket, its messages, their kept images, its
    own ledger rows and its Inbox item. The address's other conversations and its ledger rows with no
    ticket stay.
  - **The address, when the admin ticks for it** (`includeAddress`), and only on **an emailed
    conversation whose sender check passed**: every conversation emailed from that address that
    existed at the press, including ones whose own check failed or was unknown, because the person
    asking owns the address, and that address's ledger rows that never became a ticket (mail set
    aside at the door, mail still waiting on its fetch).
  - **Asked for on any other conversation, it is refused** and erases nothing
    (`support_erase_address_unconfirmed`), never quietly narrowed: an emailed one whose check failed,
    was unknown or wasn't recorded, and every app ticket. Anyone can write a `From` line, so a forged
    sender must never be a lever on someone else's mail. The confirm doesn't offer it there, and says
    why when the address has sent others: "We couldn't confirm who sent this, so only this
    conversation can go, not the others from this address."
  - **Only what existed at the press.** A ticket created after it, or a ledger row received after
    it, is never touched; a new email from the address opens an ordinary conversation. A ledger row
    that belongs to a conversation outside the set (an answer from the address on someone else's
    ticket) stays with that conversation. When the press read the whole address (50 or fewer
    conversations, the pressed one included; a read that comes back with 51 counts as past the
    bound), it checked and marked every conversation it takes, and its passes take only marked
    ones: mail whose filing began before the press and landed after it, dated at or before the
    press, was never checked, so it stays an ordinary conversation with its ledger rows. The passes
    find them by the press's millisecond (`by_erasing_at`), not by address, so they also take any
    ticket marked in that same millisecond, by another press or by the July clear part-way through
    it (D434). That's harmless: only an erase writes `erasingAt`, so each such ticket is already
    being erased, was checked by whatever marked it, and the end state comes out exact; a ticket
    two erases share is counted by the one that deletes it. Past the bound, both yeses were given
    outright and the passes take the address's tail as they find it.
- **An open conversation, or an appeal the July clear keeps, can be erased, but only on purpose.**
  The July rule's "never an open ticket" and its appeal hold (D434) are about the clock, not about a
  person asking, so the founder kept both erasable, with a confirmation from the admin that it's
  intentional:
  - **The server is the enforcement.** The press reads, at press time, what it would take — the one
    pressed and, for the address, at most 51 of its conversations — and asks of each whether it is
    still open (not resolved) and whether the July clear would hold it as an appeal (the clear's own
    question, `heldByTheClear`, asked of an open one too). A condition present without its flag
    (`confirmOpen`, `confirmHeldAppeal`) refuses the whole press (`support_erase_changed`, "This
    changed while you were looking. Check it and try again."), and nothing is erased. So a reopen or
    a suspension between the confirm and the press is caught. A set larger than that one read can
    check needs both flags outright. A conversation an earlier press is already erasing counts toward
    neither.
  - **The confirm asks.** An unticked box adds the address's others where it is offered, with a
    sub-line when some are open or kept; a required box stands for each condition in what is
    selected; the action stays off until each is ticked, and ticking the address box asks again.
- **The audit row says who and what** (the founder's "blame log"): the admin, and with no content
  its scope (`one` or `address`), how many conversations went, whether the one pressed was open,
  whether it was a kept appeal, and for the address how many of the others were open or kept, or
  that some lay past what the press could read. The history line says so in words ("Erased an open
  support conversation", "Erased an appeal that was being kept", "…, and 3 others from the address
  (2 open, 1 appeal being kept)"). **It can't be undone**: the undo refuses, "An erased conversation
  can't be brought back."
- **Each conversation goes whole** through the one shared erase (`lib/supportThread.eraseTicket`):
  its messages (our replies and notes included), their kept images, its ledger rows and its Inbox
  item. The confirm counts conversations up to 50 and says "50+" past that.
- **The marker.** Every conversation the press takes is stamped `erasingAt` (the press's time) before
  anything is deleted: the press marks the first 50 and each pass marks the next 50 ahead of its
  erase. A marked conversation is gone from the Inbox (its item left in the press), the Appeals
  lane, a person's record and the Support lane's hourly email. A staff write on it is refused,
  coded, as being erased; mail aimed at it is filed as mail to a conversation no longer here; a
  reply still settling when the press lands is never sent; a second press on it is refused as being
  erased.
- **The passes.** Each deletes at most 200 rows and schedules the next until nothing is left.
- **A press whose passes stopped part-way is finished by the daily support clear** (06:35 UTC,
  D434's sweep), one conversation's or an address's alike: every ticket still marked an hour after
  its press is erased, in a chain of its own, counted as finished and logged. A stray that fails is
  rolled back alone and marks that day's run failed (Health reads it *retrying*) without holding back
  the July work, and it is tried again the next day.

**The limits, known:**
- **A dead chain's unmarked tail.** An address press whose passes stopped part-way leaves the
  address's conversations it never reached unmarked, so they stay ordinary conversations in the
  Inbox; a new press takes them. The daily finish takes only what was marked: the address itself
  isn't recorded on the tickets.
- **A dead chain's ticketless ledger rows** are left to the ledger's own 30-day purge.
- **A conversation an earlier press already marked** is left to that press's chain or the daily
  finish, but an address press may take its ledger rows first, so for up to a day a hidden, marked
  conversation can exist with its email records gone.
- **Two ledger rows of an address are left to the purge by design:** one that belongs to someone
  else's conversation, which survives the press, and one received before the press but written
  behind a pass's ledger cursor (the same class of limit as mail arriving after the account erase's
  stage has run).
- **A reply already claimed** (handed to the provider) before the press can't be recalled.
- **The confirm's count is a snapshot; its conditions are not.** The press re-checks whether what it
  takes is open or a kept appeal and refuses on any change it wasn't told yes to, but a conversation
  the address opened between the confirm and the press joins the set (it existed at the press), and
  the success toast counts it. Past the 51 the press reads, the open and kept-appeal conditions are
  confirmed outright rather than read.
- **Health doesn't flag a stray the daily run finished**: it is logged and counted, not alerted.

**Why:** someone who emailed without an account has no deletion of their own, and asking is their only
way out. One press takes one conversation unless the admin asks for more, so the common request
("delete what I sent you") can't take a whole address by accident; the address goes together only
when asked, and only when the sender check proved the address sent it. An open conversation or a kept
appeal is erasable because a person asking outranks the clock, but an admin never erases one without
saying so, and the history says who did.

**Amended by [D458](#d458--an-admin-keeps-a-support-conversation-for-a-legal-reason-and-no-erase-takes-it-while-its-kept-b06) (2026-12-16).** A press on a conversation kept for a legal reason is
refused (`support_conversation_held`), and an address's Erase reads only its conversations with no
hold, at the index, so it leaves every held one, with its ledger rows; its confirm and its audit row
say how many it left (`othersKept`).

**Related:** D429, D430, D434, D441, D450, D454, D455, D458,
[`phase-B06`](./phases/B06-support-email-and-feedback.md) §10.3, §12.4.

## D454 — A bounced reply says so on its row, and never counts as waiting (B06)

**Decided (2026-12-16, a build decision of the housekeeping PR, B06-7b, on the governor's
recommended answer to its question E; confirmed by the founder 2026-12-16).** When a bounce of our
reply is filed on a ticket, the ticket stamps it (`lastBounceAt`, kept at its newest). While that
bounce is the last word (it came after the newest sent reply was written, and no answer has been
filed since that reply), the Inbox row says **"Our reply bounced · 2 h ago"** in place of "Replied".
It never makes the ticket wait on staff and is never counted as waiting
(`lib/supportWaiting.bouncedAt`; `waitsOnStaff` doesn't read it).

**The limits, known:**
- **It can't tell which reply bounced**, only that one did after the newest was written. A bounce
  finds its ticket by the reply-to token, which every reply on a ticket shares; our replies don't
  keep the `Message-ID` they were sent with; and a bounce report seldom names the failed message in
  its own headers. So a bounce of an earlier reply that arrives after a newer one was written is said
  against the newer one. That takes two replies inside a mail server's bounce time, usually minutes.
- **A ticket bounced before the stamp existed has none**, and no backfill writes one: its row says
  "Replied" as before, and the bounce is in the thread.

**Why:** a bounce was seen only by opening the ticket. The row now tells staff their reply didn't
arrive. It doesn't wait, because a bounce is no answer: the person hasn't written, and counting it
would put a mail server's report in the waiting count.

**Related:** D432, D436, D453, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §6.1, §12.4.

## D455 — One rule for an appeal, on every screen that shows one (B06)

**Decided (2026-12-16, a build decision of the housekeeping PR, B06-7b, on the governor's
recommended answer to its question A; confirmed by the founder 2026-12-16).** D438's one definition
of an appeal is read by every surface that names one:

- **People's *Appeals open* lane**, its list and its count, and the Overview's *open appeals*
  (`lib/peopleFigures.readWaitingAppeals`);
- **a person's record**, its *Open about this person* section (`readPersonAppeals`), which until
  this PR listed every open `account` ticket the person filed whatever their standing, and never an
  emailed one;
- **the July hold** (D434, `supportClear`, through `isAppeal`).

The lane and the record ask through one seam (`laneAppealOf`), so a different answer to what the lane
lists changes both together; the hold keeps D438's definition either way. **An emailed appeal is
listed** with what the person wrote, marked **"By email"**. **Any other `account` ticket** (one from
someone not suspended or banned) is support's: it stays in the Inbox's Support lane and isn't shown as
an appeal anywhere.

**Why:** the lane and the record gave two answers about the same person: the record called an active
person's account question an appeal, and missed a banned person's emailed one, which is the appeal a
ban leaves them.

**Related:** D37, D434, D438, D453, [`phase-B06`](./phases/B06-support-email-and-feedback.md) §4.

## D456 — The four last cron families keep a day counter; a rolled-up day says which families it counted (B01-8i)

**Decided (2026-12-11, B01-8i's build of Machinery's Privacy, Lists, People and Geometry pages,
Ma86–Ma89).** The drains and drift repairs of these four families tick every one to five minutes,
so a busy day holds more run rows than the day rollup sums (48 a cron, D376). Their days are kept
instead by a counter, `cronDayCounts`: one row a UTC day and cron, whose one writer
(`lib/cronDayCounts`) is called by the recorder as it writes a run row and by `addToTickRun` as a
continuation adds to its tick's run, so a day's row always equals its run rows (runs, worked, and
the counts under the cron's spec; a property test holds it). The rollup copies the row into
`cronDays.work` (never capped) and `machineryFamily.today` reads it with one point read. A
continuation of one of these crons opens a run only when its spec says it changed something, as the
earlier families' do.

A rolled-up day now carries `counted`, the families whose work it holds. A day without it counted
only Retention, Notifications and Analytics, so for the four families every day before their reports
existed reads as missing history, and their 30-day totals read as a floor (*at least N*) until 30
days of reports exist, rather than as zero.

**Why:** a run-row sum would cap the drains' days within hours, and one row a cron keeps a tick
contending only with its own continuations (the lesson of D388's one row a writer).

**Related:** D375, D376, D388, D407, D427.

## D457 — A body's History splits *Names* from *Data*, and the import leaves off a lot link a staffer took off (B01)

**Decided (2026-12-16, the founder's rulings on the pins, lots and History filters build).**

- **Names and Data.** A body's History offers *Names* for what the body is called (its name,
  aliases, class and pinned towns) and, beside it, *Data* for what is known about it (depth and its
  source, imagery and the satellite link, reference links, weather sample points).
- **The import remembers a removed lot link.** When a staffer takes a link off a lot — a body on the
  lot card's *Serves*, or a put-in unlinked or moved to another lot — the parking and put-in imports
  don't make that link again for that lot. A staffer linking them again, the removal's undo included,
  lets the import keep it up to date again. Held in `lotLinkHolds`, one small row per lot and body or
  lot and put-in, no person stored.
- **A lot removal's undo stays refused whole** while a put-in's walk would come back past the
  hike-in line unasserted (D144), as built.
- **Follow-ups, registered:** a body's History holds its hazard, report and access-alert rows (new
  link writes and a backfill; *Hazards* stays hidden on a body until then); the Hazards tab shows
  staff the pins taken down.

**Why:** *Names* had grown to hold everything about a body, so a rename was hard to find among depth
and imagery changes. A staffer who takes a guessed link off has said the lot doesn't serve it; an
import that puts it back the next night makes them say it again, unseen.

**Related:** D3, D144, D226, D313, [`phase-B01`](./phases/B01-admin-console.md) *Pins, lots and
History filters*.

## D458 — An admin keeps a support conversation for a legal reason, and no erase takes it while it's kept (B06)

**Decided (2026-12-16, the founder's rule and his answers L1–L8).** An admin can keep one support
conversation for a legal reason — a legal claim, or a request we're required to answer — with a
required note saying why (at most 500 characters), audit-logged. Moderators read the hold and its
note; only an admin places or lifts one, and never on a conversation from their own address.

- **While it's kept**, nothing erases it: the July clear passes it by, an Erase on it is refused, an
  address's Erase leaves it and says so in its confirm and its history (L6, not refused), its images
  can't be deleted, admins included (L4), and the person's account deletion leaves it as it is.
- **It keeps exactly what it has** (L1): no original email, nothing re-fetched. Past the account, an
  emailed one still has its sender line; an app one shows the deleted account, so the place dialog
  asks the admin to say who it's from and why.
- **Past its account it is a closed record** (L3): the account erase stamps it `accountGone`; no reply
  can be sent, mail aimed at it is read as mail to a conversation no longer here (a person's opens a
  new one, a bounce or an auto-reply is dropped), and notes, resolve and reopen still work.
- **Lifting** puts it back under the usual rules. Lifted past its account, it is erased at once
  (L2), through the one-conversation erase: the lift dialog says so, and its yes stands in for the
  open and kept-appeal yeses an Erase asks for.
- **The record** (L5): who placed it and when, the note, who lifted it and when live on the hold's
  own row, kept six years after the lift (one setting), then cleared by the daily support clear. The
  audit rows keep who and when for good, under fixed reasons, and never the note.
- **The person is told only by the notice** (L7, L8): the privacy notice says a conversation may be
  kept for a legal reason and what that means — the hold's record (who placed it, when, the reason,
  and who the conversation was with, since the note may name them) for six years after the lift, and
  the staff log's who and when for good, never the reason; their export carries a held conversation
  as any other, with no mark.

**As built.** `supportTickets.legalHold` (`held` | `accountGone`) with two indexes every erase door
reads through, `eq` on the hold's absence — `by_from_email_hold_created` and
`by_clerk_user_hold_created` — since the shared erase deletes as it reads, with no cursor, and a held
ticket read and skipped would stop it for good. The account erase stamps each `held` ticket its
doors would reach (which moves it out of the range that read it, so the stage converges) and counts
it as `kept`. `eraseTicket` throws on a held ticket, the backstop. The note lives in
`supportLegalHolds`, off the app-sized ticket row. The verbs are `supportHold.place` and
`supportHold.lift`, through the Inbox's one rule (`hold`, `liftHold`; capability
`inbox.support.hold`). Settings in core's `LEGAL_HOLD_SETTINGS`.

**Not yet:** the six-year keep and the notice's sentence want a legal read before production. A
hold reaches only the conversations the account's doors can see: an emailed one from an address the
account never went by stays `held` after the deletion, and a lift then puts it back under the usual
rules rather than erasing it at once.

**Why:** a legal claim or a required request can need a conversation that the July clear, an erase
on request or an account deletion would otherwise take. A hold on the one conversation, by an admin,
with a reason on record and a lift that puts everything back, keeps only what we'd already kept, for
only as long as the reason lasts.

**Related:** D62, D428, D430, D434, D438, D453, D455,
[`phase-B06`](./phases/B06-support-email-and-feedback.md) §15.

## D459 — Gli's own shared posts coming back through a group are kept by their id alone (B08)

**Decided (2026-12-16, the founder's B08-3b ruling).** A group sends every member's post to every
member, Gli included, so each shared post comes back to the archive (D447). One is recognized by its
sender: its `From`, or the original sender a group that rewrites `From` keeps, being this
deployment's member address. Nothing of it is kept but its Resend id, as a tombstone, so a
redelivery is still a duplicate; it is never counted toward a group's day cap. One whose `From` a
group rewrote that arrives on a day already at its cap is kept as capped, by id alone, like any
other message then.

Built in B08-3b.

**Why:** the archive is for what the groups say, and a copy of our own email says nothing new; its id
alone is enough to keep it from coming back.

**Related:** D447, D451, D461, [`phase-B08`](./phases/B08-email-redesign.md) §9, §17.

## D460 — The group reply address starts as the sign-in address and changes by a code to a second address on the account (B08, settles D442)

**Decided (2026-12-16, the founder's B08-3b rulings).**

- **Stored as nothing.** The default is "use my sign-in address", stored as no address at all, so a
  change of sign-in address carries it along.
- **A change is a code.** The new address is added to the skater's Clerk account as a second address
  and confirmed by a six-digit code; it is stored only once Clerk says it is verified on their
  account, and it can sign in too. It never becomes the primary address, and the old one is kept.
- **Not another account's.** An address another account holds is refused, with a toast.
- **The code email** reads "Confirm your group reply address", for 30 minutes after the change
  starts. The code is never logged or stored.
- **At send time** a chosen address goes out while Clerk still holds it verified; otherwise the
  sign-in address; with neither, the share fails.
- **Gone at the deletion request,** with the pending change.

Built in B08-3b.

**Why:** a group member's reply belongs in the skater's own inbox, and an address they proved they
read is the only one Gli should put on their behalf in front of a group.

**Related:** D26, D442, D444, D451, D461, [`phase-B08`](./phases/B08-email-redesign.md) §8, §17.

## D461 — A share waits ten minutes, is checked again as it goes, and a skater shares three posts a day (B08)

**Decided (2026-12-16, the founder's B08-3b rulings, with the build's calls).** Sharing a post to the
skating groups (D451) is the author's alone and works like a support reply's send:

- **The window.** A share waits ten minutes, then the send claims it; until the claim the skater can
  cancel, and an edit made in the window goes out. Once claimed, a cancel is refused with words for a
  toast. A send that never answers is watched and, past the longest an action can run, marked
  *outcome unknown*; it is never sent again.
- **Checked again at the claim.** An open flag on the post, any of its reports, a report's hazard or
  photo; a moderator's hide or removal; anything deleted; or an author no longer allowed — each fails
  the share, and the skater reads only that it couldn't be shared.
- **Who may.** The author, through the contributor check: not leaving, suspended, banned or barred from
  posting reports, and their *Can share to groups* switch on. The switch is a person's right like the
  others (absent ⇒ on), staff included, switched off with a reason and an audit row.
- **How many.** Three posts a day, counted by US Eastern day; a canceled or failed share gives its slot
  back. One post has one live share (waiting or sent); after a cancel or a failure it can be shared
  again. Twenty share rows a person a day is the hard bound, canceled ones included.
- **"Post and share."** A share refused at the post keeps the post, and the refusal is a toast. A
  retried post (its answer lost) answers with the share its first try started.
- **Where it goes.** The union of active groups whose states hold one of the post's lakes; on dev,
  only test groups. With `GROUP_MEMBER_EMAIL` unset, sharing is off and nothing offers it.
- **The send.** From "Name via Gli" at the member address, reply-to the skater's group reply address
  (D460), to each group, one idempotent send per group. A send that reached at least one group counts
  as sent. Each is logged in the send log as a group post, on the author's record.

Built in B08-3b.

**Why:** the ten minutes is the only undo an email allows, and the claim is where a cancel stops being
true. Checking again at the claim means a post flagged or hidden in the window never reaches a group
under the skater's name. Counting posts rather than emails keeps a two-lake post from costing two of
the day's three.

**Related:** D3, D226, D268, D442, D446, D451, D460, D462,
[`phase-B08`](./phases/B08-email-redesign.md) §8, §17.

## D462 — Each lake's map in a shared post is drawn on the server, framed on the skate, and kept with the share (B08)

**Decided (2026-12-16, the founder's B08-3b rulings, with the build's calls).** Each section of a
shared post's email carries a map of that report:

- **Framing.** The track and pins, never shrunk to the whole lake; else the report's sub-area; else the
  whole lake.
- **Privacy.** The track's ends are clipped as the app clips them, and the put-in is not drawn when the
  report hides it.
- **Only a placed put-in** (the founder, 2026-12-17, after the live test). A report records whether its
  author placed its point (a pin or a GPS start); a pinless one keeps its lake's default point, and
  that is drawn as no put-in, here or in the app's derived put-in clusters.
- **What's drawn.** The outline, the track, the put-in, the report's own hazards and numbered photo
  pins (seven-segment digits, so the renderer needs no font), in one light palette for both modes.
  The lake's and the put-in's names sit just outside the image, in the email's own text. A report
  whose map would show nothing but the outline gets no map; the legend lists only what's there.
- **How.** The claim reads what each map shows; the send reads the lake's outline and draws the SVG
  (core's), off the claim mutation's one-second clock, rasterizes it with resvg (WebAssembly, an
  external package, not bundled) and stores one PNG per report, once per share. A map that won't draw
  leaves its hazards named in the section's facts. The maps go with their report, the post and the
  account; a share that fails sending nothing drops them, and one whose outcome is unknown keeps them.

Built in B08-3b. The proof: a two-lake map about 34 KB, drawn in about 50 ms after a 13 ms start.

**Why:** an email can't run a map, and a picture drawn in the email client would leak where the
skater put in. Drawing on the server keeps D3's caution and the put-in rule where the code can test
them.

**Related:** D3, D451, D461, [`phase-B08`](./phases/B08-email-redesign.md) §8, §17.

## D463 — Held back is its own small table, written by the erase clock's writer alone (B01, Ma284)

**Decided (2026-12-17, Ma284's build; the founder approved the separate table the same day). This
replaces the register's sketch** — widen
`contentWithdrawals` with the erase clock and reorder its writers after the clock — for the reasons
under *Why not the sketch* below. Privacy's *Held back* (the
head's stat and *By kind*'s column) counts rows of `erasureHolds` (`targetType`, `targetId`), one per
withdrawn item whose 30-day erasure is stopped because a standing verdict or an open flag keeps it:

- **One writer.** `lib/eraseClock`'s `refreshClockOf` keeps the row in the same transaction that
  sets or clears the clock, so the mirror can't drift from the clock. Every other clock writer
  (`recordEraseFailure`, `unparkOnProgress`, `eraseComment`) acts only on an item that has no row.
  Content deleted outside erasure (the Inbox seed's clear) drops its row through the same module
  (`dropHeldRow`); erasure itself erases only an item whose clock ran, which has none. A guard
  (`eraseClockWriters.test.ts`) fails on a new clock writer that doesn't keep the row, on any other
  file that names the table, and on a new hard delete of a Report, Post, comment, hazard or access
  alert that isn't inventoried with how its row goes.
- **What counts.** A Post still waiting on its Reports is not held back: its Reports are, each with
  its own row, so an item is counted once. A parked item is not held; it is parked.
- **Not counted until the backfill ends.** Existing held items get their rows from a chained
  backfill (`erasureHolds:backfill`, one `.paginate()` a pass, bounded in rows and bytes, idempotent).
  Until its run row reads `done`, the head returns `held: null` and the page reads *Not counted
  yet*, never a short number.
- **Widen only.** Two new tables; no field on an item changes, and what is erased, and when, is
  unchanged (`erasureOutcome.test.ts`, written on the code before the change, passes unchanged).

**Why not the sketch (why this replaces it):** `contentWithdrawals` holds rows only for listed withdrawals while the author
exists, so it misses emptied Posts and alerts; its `held` means a verdict only; its writers are not the
clock's, so they'd need reordering and could drift; and an index on a new optional field sorts
un-backfilled rows first, so they would read as held. A flag on the item itself would make the count
read the heavy rows.

**Related:** D248, D282, D456, [`phase-B01`](./phases/B01-admin-console.md) Privacy (6.11).

## D464 — Production is seeded once from a filtered dev snapshot and is the only writer of shared data after; every table carries a ruling (B07, amends D311)

**Decided (2026-12-15 and 2026-12-17, the founder's answers to the B07 governor's questions; the
seed rehearsed on two throwaway cloud deployments on 2026-12-15).**

- **The seed.** Production is seeded from a snapshot export of dev, filtered by editing the snapshot
  ZIP (neither export nor import filters by table): ids, creation times and table numbers intact,
  imported into the empty deployment **before** its first deploy, so the deploy checks every carried
  row against the schema and no cron runs on an empty production. A full import followed by
  deleting what doesn't carry stays in the runbook as the fallback only.
- **Every table carries one ruling**, in code beside the schema and held by a type check and a
  test: *carry* (seeded and refreshed into dev), *seed-only* (carried once, never refreshed: tables
  that mix staff curation with rows dev keeps of its own), *rebuild* (refilled by its own job) or
  *leave* (people's content and the deployment's own state; never copied). Tables no longer in the
  schema are deleted on dev before the snapshot.
- **What D311 left undrawn is drawn:** put-ins, lots and known features carry; access alerts,
  recurrence decisions and the Pre-Season Pass stay (July's pass rebuilds them from production's
  own hazards). Import runs and imagery attempts carry (their log lines stay). The ledger's invoices,
  rates and months carry; the usage meters carry once.
- **The audit history carries once, for the corpus and the ledger only:** `moderationActions` rows
  on corpus and ledger targets, with the snapshots and body links of those rows, never a body
  merge's change set and never the Inbox seed's rows. A merge made before the seed can't be undone
  on production.
- **Requests:** only the machine-filed bay asks (`origin: seed`) carry. A skater's decided request
  stays on dev; its decision lives on the body and in its carried audit row. This amends D311's
  "bodies admitted or declined from a request".
- **People:** only the founder's dev profile carries, with its id, scrubbed of its consent and
  Clerk-mirrored fields, and its `clerkUserId` re-pointed to the production Clerk id before his
  first acceptance there. Every other staff id in a carried row (every field that holds a profile
  id, `any`-typed metadata included) is re-pointed to the founder's. Matt signs up fresh and is made
  admin from the console. This settles D311's "how" (the mapping is a re-point to the one carried
  profile) and replaces "the founder's and Matt's rows carry".
- **The group archive carries once,** the one exception to "people's content never crosses": the
  real groups (no test groups), their archived mail and day counts, at the seed only. Dev's archive
  is then deleted and nothing of it syncs back. No snapshot is taken while a message is still being
  fetched.
- **After the seed, production alone fetches, cuts and curates.** Dev is refreshed from production
  (D465), and a refresh overwrites curation made on dev.

**Why:** the corpus, the weather archive and the imagery ledger were paid for once on dev, and
rebuilding them on production would pay again (the whole reason for B07). A snapshot carries them
with their ids, so every reference between carried rows survives and D311's actor mapping becomes
one re-point. The seed-only ruling exists because an import replaces a whole table, and the audit
history, requests and profiles hold dev's own rows beside the curation. The archive is the one
exception because D452 started it on dev only so this season's mail wouldn't be lost.

**Related:** D311, D447, D452, D465, [`phase-B07`](./phases/B07-web-launch.md) §2, §3.

## D465 — A deployment states its tier; what fetches, spends or writes shared data runs on production only; dev is refreshed by a staff button (B07)

**Decided (2026-12-15, the founder's answers; the drift repairs' cadence answers Ma91).**

- **The tier.** Each deployment states `production` or `dev` in a variable that replaces the URL
  check. Only an explicit `production` counts as production: an unknown tier marks mail as dev's,
  shares only to test groups, and never runs a production-only cron; the Inbox seed runs only on an
  explicit `dev`; a run row's `isProd` comes from the tier, never from its caller.
- **Crons carry a required mark,** production-only or both. Production only: the weather archive,
  the season watch and imagery, and the corpus walks (the coverage sweep, the July standing demotion,
  geometry's four, and the drift repairs of the Bodies library and the Corpus tasks). Everything
  that works on a deployment's own rows runs on both.
- **Until the cutover, dev writes the shared data** (2026-12-17, the governor's ruling on a gap the
  build found: production has no corpus yet, so "production only" would have stopped the weather
  archive and imagery the day B07-1 deployed). A deployment *writes shared data* on `production`, or
  on `dev` while `DEV_WRITES_SHARED_DATA` is exactly `until-cutover` and the deployment is dev's
  own. Only the production-only crons, their presses and continuations, and production's bucket
  and app names read it; the mark, the test groups, the Inbox seed and `isProd` read the tier
  alone. Unset at the cutover, when dev's own names are set; its code goes in B07's last PR. A job
  that doesn't run where it is reads *not run here*, never late or failed.
- **The drift repairs' cadence:** the Bodies library repair laps the corpus every 7 days and the
  Corpus tasks repair runs hourly, both on production only; the Inbox repair runs hourly on both.
  As built: the Bodies library repair ticks every 4 minutes and sizes its batch from the corpus
  count (10 to 20 a tick: a 6.9-day lap at 24,961 bodies, held to 7 days up to 50,400, slower
  only past that); the hourly repairs keep their page sizes, so their laps run 20 times longer —
  the Corpus tasks lap roughly a month (its 8 bodies a tick is a cap; it takes about 2 on dev),
  which delays only a question whose task was missed when it was written.
- **Dev keeps its keys** (ORS, Geoapify, Resend, Fly and R2) for testing, under names of its own: its
  own R2 bucket and its own Fly app, with a guard that refuses production's names, defaults
  included, off a deployment that writes shared data. The guard is Convex's; a cut runs on the Fly
  app's own secrets, which Convex can't override, so the cutter itself refuses a bucket other than
  the one the deployment that started it writes (2026-12-17), and dev's R2 and Fly tokens are
  scoped to dev's own bucket and app.
- **The refresh** is a console page on dev that any staff member can use: its button starts a GitHub
  Actions workflow that reads production one table at a time through Convex's data sync endpoint
  with a view-only key, never a person's table, prints counts only, clears and re-applies dev's Inbox
  seed around the import, and runs the post-refresh rebuilds. Only when someone presses it; no
  schedule. The page and its server call don't exist on production.
- **Dev is marked:** an amber banner on every page, its own title and icon, `noindex`, and sign-up by
  allowlist.

**Why:** the founder's rule is that nothing is paid for twice, and dev still needs to test every
feature. A `dev/` prefix in a shared bucket would not keep dev's imagery pump off production's
Machines and index, so dev's writes go to names production never uses. The tier fails toward dev
because the costly mistakes are a real group post or an unmarked email from a test deployment.

**Related:** D343, D452, D464, Ma76, Ma91, [`phase-B07`](./phases/B07-web-launch.md) §2.3, §5.

## D466 — Production deploys only from an approved workflow, backend before website; dev deploys on every merge; one Vercel project (B07)
> **Amended (2026-12-17, B07-5).** Dev's website, like production's, follows its backend by a branch:
> the dev workflow moves a `dev` branch to the commit its backend took, forward only, and Vercel's
> Preview environment builds `dev` for dev's address instead of main. Until the founder makes the
> branch and switches it on (`DEPLOY_DEV_WEBSITE`), Vercel builds main by itself as before, and the
> website can go live before its backend. Every workflow is inert until its switch is on; the rules
> they keep are D469. The GitHub environments are `convex-production` and `convex-dev`: the
> repository already holds Vercel's **Production** and **Preview**, and GitHub's environment names
> ignore case.

**Decided (2026-12-13 and 2026-12-15, the founder).**

- **Production** deploys from a GitHub workflow the founder approves (a protected environment):
  the backend first, the website only if the backend succeeded. The workflow moves the `production`
  branch, Vercel's production branch, so no Vercel token sits in GitHub.
- **Dev** deploys on every merge to `main`, backend then website. A branch pushed to dev for testing
  is overwritten by the next merge.
- **One Vercel project:** `skate.report` serves the `production` branch; `main` is the preview branch
  that serves dev at `skating-app-eight.vercel.app`. At the cutover dev's address is reassigned
  before the production branch changes.
- Both workflows install fresh, so `packages/convex`'s `postinstall` links the external packages,
  and check the link before deploying.

**Why:** the backend has no rollback, so a person approves what reaches production, and backend
first keeps the website from calling functions that don't exist yet. One project is the founder's
strong preference over two. D231 says this for the store builds; it is minted in Phase B02's
unpushed tree, and B02 reconciles the two when it lands.

**Related:** D231 (Phase B02), D464, D465, D469, [`phase-B07`](./phases/B07-web-launch.md) §4.

## D467 — One per-person limiter and a global ceiling per shared provider, never blocking a sign-in code; public reads need sign-in (B07)

**Decided (2026-12-14 and 2026-12-15, the founder; the numbers as proposed).**

- **One limiter**, keyed by person and action, on every public function that reaches an outside
  service or fills storage, and **a global ceiling** per shared provider. A guard fails when such a
  function declares neither. Staff are exempt from the per-person limits, not from the ceilings.
- **The numbers:** home or travel base changes 10 a day (ORS 1,500 a day); address suggestions 100 a
  day (Geoapify 2,500 a day); weather fetched on a cache miss 200 a day (Open-Meteo 7,000 a day);
  reports 20 a day; photo uploads 60 an hour; comments 30 an hour; flags 20 a day; data export 1 a
  day. Each is one setting.
- **Covered as well:** bounties, corpus requests, the terms copy at signup, the export email, the
  Google Photos actions and the group reply address's confirm. What its own phase already caps
  isn't limited again: support tickets, group shares (D461), the code emails (D448) and inbound mail.
- **A sign-in code is never refused by it** (D448's caps are the code emails' own, exempt from every
  ceiling).
- **A refusal reaches the skater as a toast** (D268); a ceiling also alerts staff.
- **Public reads need sign-in:** visible reports, their photo addresses and profile names and
  avatars no longer answer a caller without an account.
- Every limit blocks launch.

**Why:** signup is open from the first day and accounts are free, so a per-person limit alone
doesn't protect a shared quota; a ceiling does. Reads behind sign-in make a scraper hold an account
that can be banned.

**Related:** D268, D448, D461, [`phase-B07`](./phases/B07-web-launch.md) §6.

## D468 — GDPR is supported at launch: consent after sign-in, PostHog off until yes, and the notice says everything we do; the lawyer review no longer gates the web launch (B07, amends D447)

**Decided (2026-12-15 and 2026-12-17, the founder).**

- **Consent** is asked after sign-in (a welcome step), with a Settings switch, and PostHog stays off
  until yes. Nothing else depends on the answer: PostHog's feature flags move to Convex, so a refusal
  turns no feature off. Deleting an account reaches PostHog. PostHog stays in the US; its and
  Sentry's agreements are accepted and IP storage is off on both. The privacy contact stays
  `support@skate.report`.
- **The privacy notice gains** what it lacks (read 2026-12-17): sharing a post to a Google Group,
  **the group archive** (a short paragraph), Vercel among the processors, the lawful bases,
  transfers out of the EEA, the right to complain, cookies and local storage, and the retention of
  the code emails' records and the send log.
- **D447 amended:** the archive is named in the notice now, not only once a feature uses it.
- **Q10 stays open,** but the lawyer review no longer gates the web launch; the terms and notice
  revised on 2026-12-13 launch as they are, with the additions above.

**Why:** Swedish and Norwegian skaters are expected, and the founder wants GDPR supported from the
first day rather than retrofitted. Under it, keeping a group's mail is something a person should be
able to read about, whether or not a feature reads it yet.

**Related:** D235, D447, D452, Q10, [`phase-B07`](./phases/B07-web-launch.md) §7.2.

## D469 — A deploy takes only a commit that passed CI, never moves backward, confirms which deployment answered, and writes a public log with nothing in it but what is safe to print (B07)

**Decided (2026-12-17, the governor, on B07-5's build; the founder holds the switches).**

- **CI passed.** Production deploys only a commit on main whose `CI` check, the job that gathers
  CI's shards and the one a ruleset requires, finished green for that exact commit. A commit main
  has since moved past may still go; one that never passed may not.
- **Forward only, measured against what the backend runs.** Each deploy writes the commit it takes
  into a small module (`lib/deployedCommit`, committed as `null`) from its `--cmd` step, before the
  push, so the record lands with the code and needs no other write; `deployment.current` answers
  it. The gate, and the backend step again just before it pushes, refuse a commit older than, or
  off the line of, the one the backend answers. When the backend answers without one (a hand push,
  or an error of the function's own), they measure against its branch (`production`, or dev's
  `dev`) and say so in the summary. When it can't be reached at all (a timeout, a network error, a
  5xx), they refuse while the branch exists, since the branch can lag behind the backend, and say
  to try again; with no branch, nothing was deployed from here and the first deploy goes. The
  branch moves forward or not at all. Dev deploys main's newest commit only; a run for a commit main
  has moved past deploys nothing. An emergency goes forward too: a revert on main by pull request,
  its CI, then a deploy of that commit; the website alone may be rolled back in Vercel; never a
  `convex deploy` by hand.
- **No stale gate deploys.** The gate outputs the attempt it answered in, and the backend step
  refuses when its own attempt differs: **Re-run failed jobs** keeps an earlier gate's outputs and
  is refused; **Re-run all jobs** runs the gate again and may deploy. The backend step also reads
  the hold again after the approval, as a second line: GitHub doesn't document whether that reads
  the variable as it is then or as it was when the run was queued, so a hold set while a run waits
  or runs is stopped by hand too (the waiting run rejected, a queued one canceled; one whose backend step has started is let finish before the campaign loads). A re-run of a failed branch move alone is fine: the backend
  isn't repeated.
- **A refused branch move is said plainly.** If GitHub refuses the run's own token a move (403 or
  422: past a workflow change, say), the summary says the backend is deployed and the website
  isn't, and gives the exact command that moves the branch by hand; any other failure says to re-run
  the failed job. The founder proves it on dev first; if it is
  refused, a fine-grained token with Contents and Workflows write goes to the website jobs alone.
- **Which deployment answered.** A deploy key's prefix names its deployment and the workflow refuses
  any other. Nothing else that could choose a deployment may be present: `CONVEX_DEPLOYMENT`,
  `CONVEX_DEPLOYMENT_TOKEN`, the self-hosted pair, or a `.env` or `.env.local` in the checkout. Then,
  before anything is written, the deployment is asked for its own address: `convex deploy --cmd`
  stops the push on another, and every refresh step asks dev (`devRefresh:answering`).
- **A filtered, public log.** The repository and its run logs are public. A deploy's output passes a
  filter that masks the key and withholds a schema error's document; a refresh prints counts and
  table names only, every other command's output going to a file on the runner that is never
  printed or uploaded, and its ZIP never becomes an artifact and is deleted however the job ends.
  GitHub prints a step's variables in its log and masks only secrets, so a repository variable is a
  switch or a hold and nothing else; the refresh's staff list (`REFRESH_STAFF_IDS`) is a secret of
  `convex-dev`, and the summary names a hold's variable, never its text.
- **Off until switched on.** Each workflow reads a repository variable and does nothing without it.
  A hold stops a deployment's workflows while a campaign loads it: `DEV_DEPLOY_HOLD` (a campaign on
  dev, or the cutover) stops dev's deploys and its refresh alike, and the two share one lock so
  they never overlap; `PRODUCTION_DEPLOY_HOLD` (a campaign against production, after the cutover)
  stops the production workflow the same way. The keys live in the GitHub environments
  `convex-dev` and `convex-production`, which only a run on main can enter.

**Why:** the backend can't be rolled back, so what reaches a deployment has to have passed, has to
be newer than what is there, and has to reach the deployment it was meant for: a stray `.env` or a
token in the job's environment could otherwise send production's code, or a refresh's import, to
another. A public log is read by anyone, so it carries only what anyone may read.

**Related:** D236, D464, D465, D466, [`phase-B07`](./phases/B07-web-launch.md) §4, §5;
`docs/deploy-settings.md`, `docs/deployment-and-release.md`.

## D470 — The analytics ask docks below the page and never covers it, with a Not now that answers nothing for the visit (B07)

**Decided (2026-12-18, as built in B07-4; the founder reviews it on the PR).**

- **A new account** is asked as the first page of `/welcome`, after the terms.
- **An account past the welcome** that was never asked, or answered older wording, sees the same
  question as a strip docked at the foot of the page. The skater frame gives it room of its own, so
  it never sits over the map's controls, a hazard mark or the end of a list.
- **Not now** (a quiet ✕) answers nothing and keeps the strip away for the rest of that tab's visit;
  it comes back on the next. It isn't shown to a banned account or one waiting out its deletion.
- *Yes* and *No thanks* weigh the same: one button style, one size, neither preselected. A build
  with no PostHog token never asks.

**Why:** consent has to be as easy to refuse as to give, and a question that covers the map could
hide a hazard. Docking keeps everything readable while it waits, and *Not now* lets someone get on
with their visit without being pushed into an answer either way.

**Related:** D3, D468, [`phase-B07`](./phases/B07-web-launch.md) §7.2.

## D471 — Every finalized account deletion asks PostHog to delete the person, whatever their analytics answer was (B07)

**Decided (2026-12-18, as built in B07-4; the founder reviews it on the PR).**

- When a deletion is final, the tombstone queues a PostHog person delete by the Clerk id, with its
  events, for every account: one that said yes, one that said no, and one never asked.
- Unset PostHog names make it *owed*, never failed or done, and staff get one email;
  `analyticsErasure:sendOwed` sends what is owed once they are set. A refusal past its retries is
  *failed*, and staff are emailed.

**Why:** an answer can change, an older build may have counted someone before it asked, and the
record of a past yes goes with the account. Asking PostHog every time costs one request, and an id
it never saw is simply nothing found.

**Related:** D468, [`phase-B07`](./phases/B07-web-launch.md) §7.2, [`account-deletion`](../docs/account-deletion.md).

## D472 — The feature flags live in Convex, and a missing or failing read falls back to each flag's default (B07)

**Decided (2026-12-18, as built in B07-4; the founder reviews it on the PR).**

- PostHog's three flags (`latest-text-search`, `latest-skater-filter`, `gpx-import`) become rows in
  `featureFlags`, set by staff with `featureFlags:set`; no row is off.
- The website reads them signed in. A read that is missing or throws, as when the website deploys
  before the backend, gives each flag its default instead of taking a page down.
- Each deployment keeps its own flags; none carries at the seed or on a refresh.

**Why:** a feature can't depend on whether someone said yes to analytics, and a flag is never worth
an error page.

**Related:** D466, D468, [`phase-B07`](./phases/B07-web-launch.md) §7.2.

## D473 — Every loader opens its target once, proves tier and name before its first write, and stays pinned to it (B07)

**Decided (2026-12-18, as built in B07-6; the founder ruled the root's `convex-deploy` script the
same day).**

- **One way to a deployment.** Every script that writes to Convex (the loaders, the corpus
  campaign, the mirrors' receipts, the basemap's upload, the aerial, the seeds) opens its target
  through `@skating/run-log`'s `openTarget`: `--prod` or not, and the variables the Convex CLI
  would choose by, are read once and frozen into every call after.
- **Proven before the first write.** The deployment is asked `deployment:current` before anything
  else: without `--prod` it must answer dev, with it production, by its own `DEPLOYMENT_TIER` and
  its own name. With `--prod` that name must be this project's production (`diligent-guanaco-965`),
  so a production that gives none, or another project's, is refused; a choice that names this
  project's dev must be answered by dev's name. No tier, another name, or the other tier is refused
  with nothing written. A local or rehearsal backend states `DEPLOYMENT_TIER=dev` to be loaded and
  is judged by its tier. A run that acts as a person (`--identity`) is refused with `--prod`.
- **Pinned.** Every call after goes through the opened target, so a retry, a resumed page or an
  edited `.env.local` can't move it. A campaign's shell proves its target once and holds every
  pass to that tier and name.
- **No script in the repository deploys Convex by hand**: the root `convex-deploy` script is gone,
  and production deploys only from the approved workflow (D466, D469).

**Why:** dev is refreshed from production and the cutover seeds production from dev, so a label, a
key or a row can name the wrong deployment in either direction. Only the deployment's own answer
says where a write lands, and a target chosen once can't drift between the check and the write.

**Related:** D3, D465, D466, D469, [`phase-B07`](./phases/B07-web-launch.md) §3.7, §11;
`scripts/run-log/README.md`.

## D474 — A command is offered, and a build's imagery written, only for the deployment it reaches; the aerial records on production with `--prod` (B07)

**Decided (2026-12-18, as built in B07-6's second part; the founder ruled the aerial's `--prod`
and both imagery checks the same day).**

- **The console offers a copyable command only for its own deployment.** A campaign's resume and
  pass lines, Health's owed pass, an enrichment's *Afterwards*, *Run it again* and step commands,
  an aerial build's run lines and the analytics' by-hand commands appear only on the console of the
  deployment they would write to, with `--prod` there on production's. A campaign copied from
  another deployment says where to carry it on instead, and a console that can't tell which
  deployment it is on offers none.
- **The aerial records on production with `--prod`** (superseding B05's F-4 a, dev only), proven
  and pinned as every loader is (D473).
- **Its imagery follows the deployment it records on.** With `--prod`, `R2_BUCKET` and `FLY_APP`
  must name production's imagery. Without it, once dev says it no longer writes the shared data
  (after the cutover's handover), they must not, and an unset `FLY_APP` (production's by default)
  is refused; an answer that doesn't say is refused the same way, never guessed.
- The archive's `dev/naip/` prefix stays: it is historical and names no deployment.

**Why:** dev is refreshed from production, so a console can show another deployment's rows, and a
command copied from it would write to the wrong place. The bucket and the Fly app are chosen by
the laptop's environment, not by the deployment, so only a check against the deployment's own
answer keeps a build's tiles beside its rows.

**Related:** D3, D465, D473, [`phase-B07`](./phases/B07-web-launch.md) §3.7, §11;
`scripts/aerial/README.md`, `docs/deployment-and-release.md` step 4.1.

## D475 — The ways in on the web: an emailed code, Google, Apple, a passkey, and a texted code to a number added in Settings; every account keeps its email (B07)

**Decided (2026-12-19, the founder's rulings that day; built in B07-7, §8.1).**

- **Five ways in.** The sign-in card takes an email for a code, or a phone number for a texted
  code; *Continue with Google* and *Continue with Apple* sit below it; *Sign in with a passkey*
  shows where the browser can use one. The sign-up card has the email and the two providers. Both
  cards start Google and Apple as a sign-in, so an existing account gets in from either card and a
  new one becomes a sign-up after the trip.
- **Every account keeps a required email.** Clerk requires one at sign-up, by whichever way the
  person came. A phone number is optional, US and Canada only (Clerk's SMS allowlist), added and
  confirmed in Settings by a texted code, then a way in on the sign-in card. Sign-up never takes a
  number. The number stays with Clerk: it never reaches Convex, PostHog, Sentry or a log line.
- **Passkeys** are added, renamed and removed in Settings, ten at most; Clerk holds the public key,
  and the private key stays with the person's device or password manager. The card has a button only, no autofill.
- **Microsoft is off.** The providers are one closed list (Google, Apple); taking Apple away is one
  entry. The founder switched it off on production's and dev's Clerk (read off on both,
  2026-12-19).
- **Clerk's enumeration protection is Strict** (*the founder's ruling, 2026-12-19: "switch on
  Clerk's enumeration protection and make the line neutral"*), set by him on production's and dev's
  Clerk that day (read `true` on both from outside that afternoon). The web's code steps that
  follow an address or number someone could type (signing in by email or by number, signing up,
  adding a number, changing the email or the group-reply address in Settings) and the phone app's
  code lines (signing in, signing up, changing the email) are worded to be true whether or not a
  code went out, with a way out for a typo; the wrong-code line no longer points to an email or
  text that may never have come. The phone app's refusals are not yet reworded (B04's running
  list). The lines that state a fact about an account (no account for that email, none with that
  number, one already there) stay as what Clerk's Bulk level returns; they are not expected under
  Strict, and the by-hand walk in B07 §8.1 checks that. The group-reply address says it is another
  account's only after a right code. A right code that ends in a
  sign-up transfer, which the cards never ask for (`signUpIfMissing` is not used), says the address
  or number isn't on an account: the code has proved it is theirs.
- **Last used.** Both cards mark the way in this device used last (*the founder's request,
  2026-12-19*), from Clerk's own record on the client, read through one closed list; nothing of
  ours is stored. The mark is a small badge on the button's top-right corner, straddling its top
  edge, always shown, lying over the button's focus ring (*the founder's choice, the same day*).
- **Clerk is on Pro** (confirmed by the founder, 2026-12-19).
- **The name is ours, not Clerk's.** Clerk's first and last name stay on and are not required; the
  name is asked in onboarding, as one field prefilled from what Google or Apple gave; the code keeps
  the given and family parts apart, ready for the split into two fields, which follows in its own
  decision and PR. A Google sign-up's picture
  becomes the profile photo through the existing mirror, with no copy made.
- Every refusal says our own words, never Clerk's text; on the cards it is the card's line, in
  Settings a toast, except a person-fixable address in *Change email*, which stays on its field.

**Why:** a skater can come in the way they already sign in elsewhere, and the emailed code stays
the one way that works for everyone. The email is what support, the notifications and the group
mail match on, so it is never optional. Each text costs money and a number can change hands, so a
number is a second way in, added once the person is signed in by email, never the way an account
starts.

**Related:** D26, D444, D448, D467, D468, [`phase-B07`](./phases/B07-web-launch.md) §8.1;
`docs/deployment-and-release.md` step 1.1.

## D476 — A person's name is a given name and a family name, stored apart; the display name is the two joined by the server (B07)

**Decided (2026-12-19, the founder's rulings that day: "given/family instead of first/last", the
labels *Given name* and *Family name*, the split of the existing names, the 50-character line kept,
and a name changed only by staff on request; built in B07 §8.2).**

- **Two fields, both required for a new profile.** Onboarding asks *Given name* and *Family name*,
  on the web and the phone, each prefilled from what Google or Apple gave Clerk. The rule for a
  part: after it is normalized (Unicode's composed form; control characters, the format marks
  and the Hangul fillers taken out, but the two joiners a script spells with; whitespace, the
  next-line control U+0085 included, trimmed and collapsed to one space), it is not empty and at least one of its characters is a letter. Nothing else is
  refused: spaces, hyphens, apostrophes, digits and any other character may stand beside the letter
  ("Mary Ann", "van der Berg", "O’Neil"). The two joined may be at most 50 characters, the display
  name's bound, which keeps its meaning, and may not be "Deleted skater" in any case, the name a
  deleted author reads as. A refusal is `name_invalid` with one of six closed reasons beside it (a
  part missing, a part with no letter, the two too long, the two not allowed), in our words: the
  two fields' words, or one field's for an older client that sent one full name.
- **`profiles.givenName` and `profiles.familyName` are stored; `displayName` stays, stored, as the
  two joined given first by the server.** Every reader, the search index and the People rows keep
  reading `displayName` unchanged. One function in core (`storedName`) makes all three, and each
  writer writes them together, so they can't disagree; a deletion clears both parts as it sets
  "Deleted skater". The consent record keeps the joined name as `fullName`.
- **The two parts stay optional in the schema for good.** A tombstone holds neither, and a one-word
  legacy name holds only a given name, so the schema can't require them. The guarantee that a
  living profile has both comes from its three writers (the acceptance, a staff change on request,
  and the dev seed's fake people), each through `lib/profileName`'s helpers, and a guard
  (`packages/guards`' `profileNameWriters`) fails on a write of the three fields by any function it
  doesn't list. No narrow is owed.
- **Existing names are split at the last space.** On dev every real person's name is a first and
  last name with one space between (the founder, 2026-12-19, who confirmed the split and the
  one-word names are fine for the real people there; a test account that splits oddly is
  accepted); production has no users yet. A
  profile from before gets its parts from a backfill that never rewrites `displayName`; a one-word
  name gets a given name and no family name, and keeps working as it is. Backfilled parts are
  legacy: they are what the split gives and are not held to the rule ("- Smith" keeps "-").
- **An older client is still taken.** One that sends one full name has it cut at its last space,
  and a one-word name is refused for its missing family name exactly as a two-field client's
  would be, in words for its one field.
- **A greeting or a signature uses the given name** where one is stored ("Welcome back, Mary
  Ann.", a group share's "See Mary Ann’s report"), and the display name's first word where it
  isn't.
- **A name is changed only by staff, on the person's request.** Not in Settings: the web's
  Settings › Account says where to ask under the name ("Need to change your name? Write to
  support@skate.report.", the address a link to write to), beside a name that can still change,
  never one leaving or gone. The phone doesn't say it: its only settings are the You tab, where the
  line read too loud (the founder, 2026-12-19). The change is an operator one-off: whoever holds the
  deployment (the founder, today) runs `profileNameChange:changeName` by the runbook's command and
  names the staffer who took the request, who must hold `people.name` (moderators and admins) and
  be active; that check catches a mistyped or wrong username and is not an authorization. A
  moderator can't run it until the console has an action for it (owed, B07 §8.2). It is held to
  onboarding's rule, moves the People row and the search in the same transaction, refuses an
  account that is leaving or gone, may change a staffer's own name (the founder, 2026-12-19), and
  leaves one `change_name` audit row with fixed words and neither name in it. Once that has
  committed it sets Clerk's first and last name to the two parts, so a deletion canceled later
  doesn't bring the old name back at onboarding, and its result says whether Clerk took it. The
  consent records keep the name as it was attested.

**Why:** "first" and "last" assume an order many names don't have; given and family say what each
part is. A name changes only through staff because reports carry real names: other skaters weigh a
report by who wrote it, so a name is not something to change on a whim, and a real change (a
marriage, a transition, a mistake) is rare enough to ask for. The audit row keeps no name
because a log that kept the old one would keep it forever. Keeping `displayName` stored and joined
by the server means the roughly 580 places that read it, the search index and the People rows
change nothing, and the widen-then-backfill order leaves no profile unreadable in between.

**Related:** D13, D37, D297, D298, D475, [`phase-B07`](./phases/B07-web-launch.md) §8.2;
`docs/deployment-and-release.md` step 4.5 and *Changing a person's name*.

## D477 — Google and Apple are connected and disconnected from Settings, so any account can add the provider button as a way in (B07)

**Decided (2026-12-19, the founder's ruling that day; built in B07-9, §8.3).**

- **Settings › Account has a *Sign in with* block**, beside Passkeys and the phone number: one row
  per provider on the cards (Google, Apple), connected or not. *Connect* takes the person to the
  provider and back to Settings; from then on that provider's button on the sign-in card reaches
  the same account, whatever address the provider account uses. *Disconnect* asks first.
- **The link the account's email belongs to stays.** Clerk ties the address to it (`linkedTo`) and
  won't remove the address while the link stands, so the row says why it stays instead of offering
  *Disconnect*; changing the email first frees it. Every other link can go: the emailed code to the
  account's email always remains.
- **The way back reads this trip's link alone**, noted in the tab when the trip starts; a return
  with no trip behind it says nothing.
- **Nothing is said about another account before a trip, nor for a removal.** Only on the way back,
  once the person has signed in to the provider account on the provider's own page, is it refused
  in those words: the provider account linked to another Gli account, or its address another Gli
  account's own, each its own line. Every other line names only the provider.
- Both calls go through Clerk's reverification; every refusal is a toast, in our words.
- **Web only** for now; the phone app is on B04's running list. Microsoft stays off.

**Why:** with sign-up open, a person who picks a provider whose address differs from their
account's would otherwise start a second account; with Apple's hidden address it always differs.

**Related:** D268, D475, [`phase-B07`](./phases/B07-web-launch.md) §8.3.

## D478 — Photos are placed along the track on both apps, Google Photos picks included, by an exact capture time or one read in the time zone of the lake (A10-10, amends D207)

**Decided (2026-12-19, the founder, in two steps on the same day).** First, his request, accepted
knowing it reverses D207's line on Google Photos picks: every way a photo gets its place on the
lake, on both apps. Then, after the first build, his rulings on what it had left open:

- **A.** Google Photos picks are placed along the track, every one, and a time with no zone is
  read in the time zone of the lake itself ("I think we can assume the time zone of the lake
  itself"), never the browser's or the phone's.
- **B.** With the put-in hidden, a photo the track would place inside the trimmed first or last
  stretch stays unplaced ("the user can choose where to drop it, or not include it").
- **C.** A GPX imported on the phone places photos, as a recording does.
- **D.** Timed tracks stay on the device, never on the server, and survive a reload on the web.
  Per-point times on the server are out of A10-10.

A photo on a report gets its place on the lake one of three ways, on both apps: from the file's
own location, from the report's track at the minute the photo was taken, or by the person's hand.
The phone had all three; the web gains the track. Both go through one rule in core, not two copies.

- **Which wins.** The photo's own location when it is on the water (D42 amendment); else, with a
  capture time that names one instant, where the track was then, when that point is on the water
  too; else unplaced, its own location kept for a hand. The track beats a location off the water.
  A hand placement and a *Take it off the map* are the person's: a track imported later, an outline
  or a zone arriving, the put-in switch, or anything else automatic never moves either
  (`placement: 'hand' | 'off'`). A hand pin moved to a lake whose outline is still loading is
  held unplaced, and placed when the outline shows it on that water. A coordinate the track gave
  is not the photo's (`placement: 'track'`): moved to another report, the rule runs again without it.
  Nothing automatic places a photo that is unplaced unless the app can show it was the app, not
  the person, that unplaced it (`unplacedByApp`: the rule found no place for it, a lake change took
  its pin away, or the hidden put-in's rule took back a track placement). An unplaced photo without
  the mark is the person's call and stays off, a draft saved before the mark existed included: the
  phone's chip there took a photo off with no `off`, its own location kept.
- **One time rule (`placementInstant`), both apps, every source.** A time with its offset (EXIF's
  `OffsetTimeOriginal`, or `CreateDate` with `OffsetTimeDigitized`) is exact. A wall clock with no
  zone is read in the report's lake's IANA zone (`wallClockInstant`), and counts only when it names
  exactly one instant: the hour skipped at the spring change never existed and places nothing; the
  hour repeated at the fall change is two instants and places nothing. Times count only within the
  image cleaner's bounds (1980 through 2100, an offset within ±14:00 in 15-minute steps). Until the
  device knows the lake's zone, such a photo is not placed; it is placed when the zone arrives.
- **Which report and which day (`takenAtMs`), against main.** A Google Photos pick goes by Google's
  time whenever it has one, as before. On the web, an uploaded file whose EXIF time carries its
  offset now goes by that true instant, where main read the clock in the browser's zone. On the
  phone nothing changed, except a file whose only time is `DateTimeDigitized` with
  `OffsetTimeDigitized`, now read with that offset.
- **Where the lake's zone comes from.** Its own query, `waterBodies.timeZone`, subscribed only by
  the report sheet on each app: the IANA zone Open-Meteo names for the lake's weather cell
  (`weatherDays.timeZone`), read from the newest week of rows for the lake's browse cell, then its
  filter cell, and only a region's zone (`isRegionTimeZone`: a bare `GMT` or `UTC` is Open-Meteo's
  lookup missing, never a lake's zone). Not a field on `waterBodies.get`, which every lake page
  holds, so a weather write for the cell never re-runs it. It is null for a lake whose weather
  nobody has read yet; the sheet's own weather read writes those rows, and the zone then arrives.
  The phone's sheet remembers each lake's zone for a sheet opened later with no signal.
- **Google Photos picks.** The downloaded file's own EXIF time places it (with its offset, exact,
  carried beside Google's as `takenAtInstantMs`; without, the lake's zone). Google's `createTime`
  places only a file with no time at all; it names its zone, so it is exact. A file whose own time
  is refused (outside the cleaner's bounds, or an offset tag that isn't one) has a time, and places
  nothing: Google's never stands in for it. A pick still carries no
  location and none is asked for or invented (D207). Unverified: whether Google's download keeps
  the EXIF time tags.
- **The phone follows the same rule.** A zone-less EXIF time is read in the lake's zone, not the
  phone's. The photo library's own capture time (an instant, not a wall clock) is exact for a file
  with no EXIF time, and never for one whose EXIF time was refused.
- **A GPX file with any time that names no zone** still imports (its start and end, as before),
  but keeps no point for placing: all of a file's points or none, so the points placement trims
  are the ones the stored path is drawn from.
- **The hidden put-in, fail closed.** With `showPutIn` off, the track placement reads is clipped
  by `PUT_IN_CLIP_M` at both ends (`clipTrackEnds`, one rule with the map's trimming,
  `clipPathEnds`), and it hides at least what the map hides: a track stored thinned (past 8,192
  points) is cut at the stored path's own kept vertices too. A photo the track placed inside the
  trimmed stretch is unplaced, left free for a hand; one the person placed is never touched.
  Showing the put-in again places them again. A track placement the device can't judge again
  right now (no outline, no track, no zone for its clock) is unplaced too, outline or no outline
  (`hiddenPutInPlacement`), and placed again when the missing piece arrives, if it falls outside
  the trim. And the same judgment runs as each upload is built, on both apps' creates and edits
  (`sendablePlacement`): a coordinate for a track placement on a hidden put-in goes up only when
  judged again then against the trimmed track; one that can't be judged goes without a
  coordinate, and the send never waits. A photo row an earlier attempt made before the Post was
  sent is reused only while what it stores still matches that judgment; else the photo is
  uploaded again and the old row deleted, so no row carries an old placement into a Post. The old
  row goes only where nothing can have attached it: before the create, or on an edit once the
  update that replaces it has landed; a launch row an earlier build made with no record is replaced
  and left for the orphan sweep, never deleted. Fast-checked: with the put-in hidden, no track-placed
  photo lies within `PUT_IN_CLIP_M` of either end along the track, no upload carries one, and none
  carries any when the track, the outline or a zone-less clock's zone is missing. A photo's own
  location near a hidden put-in is an older gap, not this rule's.
- **Never outside the track, never across a gap it can't speak for.** No clamp to the first or
  last fix (the launch, or where the skater stepped off; D58), and no interpolation between two
  fixes more than 15 minutes or 100 meters apart (`PHOTO_TRACK_MAX_GAP_MS`,
  `PHOTO_TRACK_MAX_SPAN_M`, one settings block). A stop to take a photo is minutes between two
  fixes a few meters apart, and places; a lost signal is a jump, and doesn't.
- **The timed track stays on the device.** The server keeps a track as a line with a start and an
  end and no time on any point, so a track only the server has places nothing. The web's timed
  track is a GPX file imported in the sheet, held in IndexedDB beside the sheet's photos and
  under the same claim, so it survives a reload; the phone's is its own recording, or an imported
  GPX's points in its drafts database. Neither is sent. Photos are placed when they are added with
  the track there, and again when the track, the lake's outline or its zone arrives after them,
  or the put-in switch changes. A new report only; an edit's photos are placed by hand.
- **Privacy is D42's.** A photo the track places is placed (`placeOnMap`), pre-answered by the water
  as on the phone; its mark says it came from the track, and the photo's menu moves it or takes it
  off the map. Taken off, a track placement loses the track's point, so placing it again is a tap
  on the lake. The coordinate is sent only while it is placed. The capture time is still never
  sent: the placement is worked out on the device.

**Why:** the founder wants every photo that can be placed honestly to be placed, on both apps.
Reading a zone-less clock in the device's zone is an hour or more off for a photo taken anywhere
else, and an hour is a kilometer of ice; the lake's own zone is right for any camera set to the
local time where it skated. The repo has been bitten by this class of bug twice (Open-Meteo's
fixed-offset labels, a local-shifted start time), and a photo placed an hour along the track is a
hazard photo published in the wrong place.

**Cost:** a camera whose clock was never set to the lake's local time (a trip's camera still on
home time, a factory default) is misread by the lake's zone, and the track places its photos by
that error; the mark says the track placed it, and the menu moves it or takes it off. A lake
nobody has read the weather for has no zone yet, and its zone-less photos wait. A photo taken in
the repeated fall-back hour, with no offset, is not placed. A track only the server has places
nothing new. With the put-in hidden, a photo waits unplaced whenever a piece is missing, and goes
without its coordinate if it is sent before the piece arrives.

**Related:** D3, D42, D58, D207, [`phase-A10`](./phases/A10-reporting-flow.md) §8 and A10-10.
