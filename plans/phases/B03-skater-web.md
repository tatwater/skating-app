# Phase B03 — The skater web app

> **Status:** complete, 2026-11-07; **reopened 2026-11-24** for the onboarding and the season check, §9
> (with the 18+ change, D294), built in PR #180 and complete again 2026-11-24. PRs #95–#98 built it; #100–#104 are the close-out and the live-test
> fixes that followed, and §8 is their record. The build model held: one governor and parallel agents in
> their own worktrees, cut from main on `phase-b03-skater-web`. The deferred and owed rows live in the
> roadmap entry (`07-roadmap.md`, Phase B03). Mocks: Paper *Gli · Web app · Review 3* (157 boards), rules
> in `skating-mockups/skater-web/README.md`.

It covers the seven route pages of *Gli · Web app · Review 3* (157 boards,
`skating-mockups/skater-web/boards-all.tsv`), built on the kit (`apps/web/src/components/kit/`, merged with
PR #90) and the tokens (`packages/design`, `data-surface="skater"` × `data-mode`).

Sources read: `CLAUDE.md`, `plans/README.md`, `plans/research/web-frontend-stack-2026-10-30.md` (untracked in the
b01-admin worktree), `skater-web/README.md` (Reviews 2–4 and the founder's calls after Review 4), `BRIEF.md`, every
`boards-*.tsv`, `chrome.js`, `lat.js` and the page HTML, `web-stack-research/skater-web-audit.md` §1–§2 and §9,
`apps/web/src` today, the public Convex surface, the B01 kit checklist, D24 (with its 2026-11-06 amendment), D29,
D166, D199, L12, `PRIVACY.md`, and **PR #91 (merged 2026-11-07), which already wires PostHog and mints
D235.** That PR changed §4 of the brief: PostHog isn't a greenfield job anymore. This build extends what #91
set up — §4.0 lists what the merged version already covers.

---

## 0. What the interrogation found, before the plan

These are the facts that shape the build. The calls the founder still has to make are in §6.

1. **PostHog is merged (PR #91, D235), and it settled more than this plan's first draft assumed:** US cloud,
   **direct cross-origin ingestion at `us.i.posthog.com`** — the `/rink` same-origin proxy was built and then
   *reversed on the branch itself*: `posthog-js` sets no `credentials` option, so the browser attached Clerk's
   `__session` cookie to every same-origin event, and a Vercel rewrite would forward it to PostHog. `env.ts`
   records the reasoning; a cookie-stripping hop can restore a proxy later with no code change. Also merged:
   `disable_session_recording: true` (test-enforced), `capture_exceptions: false` and `capture_performance:
   false` **stated, never left absent** — in posthog-js an absent option defers to the dashboard's remote
   config — surveys, product tours, conversations, web experiments, heatmaps and clipboard capture all pinned
   off, `person_profiles: 'identified_only'`, a deploy-environment property stamped in `before_send`, query
   strings stripped from every URL property, identity = the Clerk `userId` only (reset on sign-out and account
   switch), autocapture on (founder call), `capture_pageview: 'history_change'`, ten typed events in
   `lib/analytics.ts`, and the empty `useFeatureFlag(flag, fallback)` harness. Env: **only `VITE_POSTHOG_KEY`
   needs a Vercel value**; `VITE_POSTHOG_HOST` is an unset-by-default override of the ingestion host, and
   there is no `VITE_POSTHOG_UI_HOST`. The six old skater components #91 touched are main's now, so the
   rewrite starts from them and no merge-ordering question remains.
2. **What the merged #91 leaves for the skater routes' URL grammar (§3 below):**
   - Query strings are *already stripped* (`stripUrlQuery` in `before_send` covers `$current_url`, `$referrer`
     and the `$set_once` initials), so a debounced `?q=` leaks no search text. What remains is **volume**:
     `history_change` fires a pageview on every search-param change, so `?q=`, a tab switch or `?post=` would
     each spam pageviews and wreck the funnels. §4.1 dedupes them by route id.
   - `$pathname` carries `/u/<username>` — another person's handle. Path segments are otherwise kept **on a
     recorded founder call** (`posthogOptions.ts`: "which lakes and reports draw traffic is a question worth
     being able to ask"), so the fix masks the username segment alone and never touches lake or report ids.
3. **The 7-day report limit is already the server rule.** `packages/core/src/endTimeChips.ts` (D199) caps an end
   time at seven days before now, and the same predicate covers the picker, the queue flush, an imported track
   and `posts.create`. The "14 days" was only in the mock. Nothing to build; the calendar just draws two rows
   with the last 7 days live.
4. **GPX import had no *labeled* server path — but it was already live.** The build (agent S, 2026-11-07)
   found A10-7's `TrackImport` ingesting GPX files on both surfaces, stored as `provider: 'native'` — so
   D239's trust level had been de facto live since A10-7, unlabeled. What S added: the `gpx` provider label
   (so the D239 revert can find those rows, plus a backfill for the old ones), shared validation for both
   providers (bounds, point cap, timestamps — native's checks were thinner than this doc assumed), and the
   D199 7-day rule enforced at ingest, which it previously wasn't. **Answered (founder, 2026-11-07): fully
   trusted for now** — a temporary D24 exception, to be reverted later (Q5, D239).
5. **Feed filters live in two homes today.** D166 keeps one persisted filter store (`lib/feedFiltersStore.ts`:
   localStorage plus `profiles.feedFilterPrefs`), which **the map also reads** (weather and drive time dim
   non-matching bodies). The research doc's §4 puts "filters" in the URL. Applied to Latest, that would cut the
   map off from the filters. That's a contradiction to settle (§6, Q3).
6. **The whole app is signed-in only today** (`lib/authZone.ts`): signed out, you can reach `/sign-in`,
   `/sign-up` and `/about` and nothing else. The boards draw only About signed out (7.17). D229 makes the first
   store listing **iPhone only**, so at launch the web *is* the Android path. That bears on Q1 and Q2.
7. **New server scope the boards assume** (each one is its own call; none is built by a UI agent):
   - Latest text search over reports (4.9). There's no search index on post text, and the README already calls
     it "new scope".
   - Latest skater filter (4.8). `FeedFilters` has no author field.
   - A geocoder for typing a home address (7.18, "typed address with geocoder suggestions"). Nothing does forward
     geocoding today; `setHome` takes coordinates.
   - The GPX provider (item 4).
   - A bounty-fill rule (Review 3, c-td43kf): a report whose skate time is before a bounty opened must not fill
     that bounty. I haven't checked this server-side yet; it's the first thing the report-flow agent verifies.
8. **Contradictions between docs, resolved by the newest one** (recorded here so no agent builds the old
   version):
   - BRIEF's "points on a bounty label" → Review 2's "no points anywhere". The label is an outline badge, and the
     count reads "3 open bounties".
   - BRIEF's and the audit's (§9.3) "every hazard list ends with the no-alert line" → Review 4's call: an (i) by
     the *Known hazards* title with the tooltip "It's possible there are unreported hazards on this ice.", and the
     empty state keeps its full sentence. This changes a D3-adjacent copy rule, so it gets a D# (§7).
   - The audit's "Fully healed is destructive" → Review 4: the second confirmation **stays**, but it's drawn in ice,
     not red.
   - The research doc's resizable, cookie-persisted panes are an admin pattern. The skater sidebar is a fixed
     440 px (27.5 rem) on the boards, so no resize. The theme cookie still applies (§2).
   - The proposal's top bar had a theme button; the theme picker lives in the **avatar menu** (founder,
     2026-11-07), with the phone's three-way picker in the menu sheet (9.5).
9. **Sign-in is Clerk's prebuilt `<SignIn>` today.** Boards 8.1–8.4 draw a custom email → code flow over the
   regional map, so this means a Clerk custom flow (`useSignIn` / `useSignUp`, email-code only, as dev already
   is). The ticket-based headless test path (`__clerk_ticket`) keeps working.
10. **Kit gaps are few and all compositions**, so nothing new goes into `kit/` at the start — and the kit
    already covers more than the first draft noticed: `CellLoader` (in `meter.tsx`) *is* the seven-cell
    middle-out loader, so `Splash` is rebuilt on it and no `GliLoader` exists. §1.0's promotion rule governs
    what moves into `kit/` mid-build.
11. **D3 copy has one home.** The hazard-caveat strings live in `packages/core/src/hazardCopy.ts`, shared with
    mobile; D237's tooltip sentence is added *there*, and both surfaces' hazard lists render it.
12. **Depth draws as banded lines, not filled bands, and is now a switch** (the §2 build, 2026-11-07). The
    bathymetry archive holds contour lines, which MapLibre cannot fill between, so the skater map ships
    banded contour lines with a shallowest-band fill on the focused lake — real bands wait on polygons from
    the pipeline and a re-tile (the roadmap's *Filled depth bands* deferred row); board 3.16's Depth switch
    is the newer founder call, so D81 is amended to make depth a viewer toggle while hazards stay locked on.
    **Real bands are built** (2026-11-07): the pipeline traces band polygons into the contour archive's
    second layer, `bathymetry_bands` (`scripts/bathymetry/BANDS.md`), and a web fill layer draws them on the
    water, under the contour lines, off the same source and filter (`bodyId` is the lines' key). The
    shallow-band ground stays under it, so a lake without bands draws exactly the look above. Region zoom
    draws no bands, as it drew no contours: depth belongs to the open lake. Only the upload is left (§8).
13. **Dev Clerk disagrees with the boards twice** (the §8 build, 2026-11-07). The instance requires a
    password at sign-up, so the email → code sign-up stops at `missing_requirements` until the founder turns
    that requirement off in the dashboard; the flow shows an honest failure state, pinned by a test. And
    Google, Apple and Microsoft sign-in are enabled on the instance while the boards draw email only, so the
    rebuilt web drops those buttons — an account created with Google can still receive an email code.

---

## 1. Route map

**Grammar rule: keep every path the outside world already links to.** That covers notification targets
(`lib/notificationTargets.ts`: `/water/$id`, `/report/$id`, `/hazard/$id`, `/bounty/$id`), email links, mobile's
`skating://` mirror, `/u/$username`, `/post?body=`, and `/hazard/$id?action=confirm`. New views become search
params on those paths, never new paths that break old links. Every search schema is a `zod` object passed to
`validateSearch`, with `.catch()` defaults so a bad link degrades to the default view instead of an error.

The shell (every signed-in route): `SkaterShell` sets `data-surface="skater"` and `data-mode` (from the theme
cookie), then renders `SkaterTopBar` (logo · Explore · Latest · search · New report · bell · avatar). Below
`md` it switches to `PhoneTopBar` + `PhoneTabBar` (Explore · New report · Latest). It also keeps the old shell's
side effects: `profiles.setTimezone` and `syncFromClerk` on every app open.

**Root search params** (validated on the skater layout route — §1.0 — so they work from any skater page):

| Param | Values | Meaning |
|---|---|---|
| `post` | `new` · `<reportId>` | the New report sheet open over the current page (new, or editing that report) |
| `postBody` | water-body id | which lake a new report starts on (from a lake, a notification, or "Add a report?") |

`/post?body=&edit=` becomes a redirect into `?post=new&postBody=` / `?post=<id>` over Explore, so old links keep
working.

### 1.0 Two surfaces, one app

The admin console mounts on **`/admin`**, as today (founder, 2026-11-07), in the same TanStack app. The rules
that keep the two surfaces one system:

- **The root search params (`post`, `postBody`) are validated on a pathless *skater layout* route, never on
  `__root`** — otherwise `?post=new` opens the report sheet over the admin console. `/admin`, `/sign-in`,
  `/sign-up`, `/onboarding`, `/reack` and `/google-photos/callback` sit outside that layout.
- **The theme cookie (D241) is shared infrastructure.** Each shell reads the same cookie; `SkaterShell` sets
  `data-surface="skater"`, and the console shell (B01's, later) sets its own. Until the console rebuild
  retires the old `/admin` pages, wave 0 keeps the `.dark` class in sync with `data-mode` so next-themes'
  consumers keep theming — the moderation pages must not break mid-phase.
- **Telemetry never mixes the surfaces.** Each shell registers a `surface` super-property in PostHog and a
  `surface` tag in Sentry from day one; a moderator living in the console must not sit in a skater funnel.
- **Compositions are built only from kit components and design tokens** — no raw colors, no hand-rolled
  controls; bespoke CSS is layout only. Anything a second surface plausibly wants is flagged to the lead, and
  the lead runs a **promotion review at each integration**: the piece moves into `kit/` with four-up stories.
  Candidates already visible from the admin mocks: `InsetCard` (the Body console wants inset cards, and the
  kit Dialog already has viewer/scoped modes), `ReportCard` (the console's Inbox and Body reports tabs show
  reports), and `GlobalSearch`'s grouped-autocomplete internals (shared with `CommandPalette`).
- The avatar menu's **Moderation ↗** opens `/admin` in a new tab (the standing rule); the skater build
  touches nothing else under `/admin`.

### 1.1 Explore (rows 1–3, 48 boards)

| Path | Search params (zod) | What renders |
|---|---|---|
| `/` | `act?: 'request'` · `layers?` → **no**, layers aren't in the URL (they're chrome, §2) | Nothing chosen: the *In view* lake list in the sidebar, the map beside it (1.1, 1.4/1.5) |
| `/water/$id` | `tab: 'reports'\|'weather'\|'access'\|'about'` (default `reports`) · `sub?: subAreaId` (bay, 1.10) · `act?: 'hazard'\|'bounty'\|'imagery'\|'access-problem'` · `band?: 'tc'\|'fc'\|'sw'\|'vh'` (imagery; the two in the middle since D750) · `frame?: yyyy-mm-dd` (imagery) | The lake sidebar: header, (alert), the four tabs (1.2–1.14); actions open as views over it (3.1–3.16) |
| `/report/$id` | none | The report as an **inset card** over its lake's sidebar ("‹ Back to Mascoma Lake · Esc"), 2.4/2.5 |
| `/hazard/$id` | `action?: 'confirm'` (kept from today) | Hazard inset card, 2.1–2.3 |
| `/bounty/$id` | none | Bounty inset card, 2.6/2.7 |

Never in the URL: map camera, click coordinates (request-a-lake from a map click), and the hazard-drawing
geometry. Coordinates in a URL would leak into history, referrers, Sentry and PostHog. The camera stays in the
map store. Sharing a view means sharing the lake link.

**Regions.** Sidebar 27.5 rem (header with silhouette, name, slug, star, Directions icon, the one primary *New
report* plus *Report a hazard* · *Post a bounty*; NWS alert strip above the tabs; tab bodies; the attribution
pinned to the sidebar's foot) | map (labels with a leader, put-ins, hazard marks, depth bands and legend,
favorites' stars and bounty badges on labels, inactive bodies in gray, a dock of map controls: zoom, locate,
layers, imagery, return to the region).

**Tab contents:**
- **Reports:** *Known hazards* (i) → reports → bounties line.
- **Weather:** "What's coming", past days, wind rose (reuse the shipped one), "Weather at" only when there are 2 or
  more sample points.
- **Getting there:** public access, put-ins (6), parking, hike-in kept separate from drive time, "Report an access
  problem".
- **About:** shape, depth "31 / 79 ft", wind exposure, ice history with its disclaimer, links (new tab),
  moderator card (1.14).

**Kit used:** `Tabs`, `Section`/`SectionSlug`, `Badge`, `Button`, `ButtonGroup`, `Tooltip` (the hazard (i)),
`Note` (alert, standing notice), `Plate`, `ScrollArea`, `Skeleton` (2.8), `Dialog` inset-card mode, `Avatar`,
`Chart`/`TraceChart`/`MatrixChart` (weather), `MapPane`/`MapDock`/`MapZoom`/`MapLayerRack`/`MapScaleBar`/
`MapHoverPlate`/`MapModeBar` (drawing modes), `SwitchRow` (layers), `Slider` (imagery scrubber), `AlertDialog`
(Fully healed confirm), `Popover` (access problem), `Toast`.

**Actions (row 3):**
- **Hazard flow (3.1–3.8):** what you saw → place a spot, trace a line, draw an area, or follow the shore (with
  the "Long way around" / "Shortest distance" toggle) → size, photos and note → confirm the nearby one.
- **Bounty (3.9–3.11):** which part of the lake, and a "refused" state.
- **Request a lake (3.12/3.13):** a left-click on unlisted water.
- **Imagery (3.14/3.15):** the narrow hollow thumb timeline; radar has no short ticks.
- Layers (3.16), return to the region (3.25).
- Search (3.17–3.20), notifications (3.21–3.23) and the avatar menu (3.24) belong to the shell.

### 1.2 Latest (row 4, 17 boards)

| Path | Search params | What renders |
|---|---|---|
| `/latest` (`/feed` redirects) | `report?: reportId` (4.5–4.7: the report opens as a drawer from the right, over a scrim on the page — founder, 2026-11-07) · `q?: string` (debounced 300 ms; 4.9, behind the text-search gap) · `skater?: username` (4.8, behind the author-filter gap) · `view?: 'map'` (4.4) | Filters on the left · feed in the center · Recommended and *Wanted near you* on the right |

Filters (drive time, posted, quality, ice type, thickness, weather match) depend on Q3. My recommendation is that
they stay in the persisted D166 store and out of the URL, with the URL carrying only the transient view state
listed above.

- **Empty states:** 4.10, 4.11, 4.12, 4.13, 4.18.
- **Loading:** 4.15. **Wanted:** 4.16/4.17 (hidden when there are none).
- **Kit:** `ToggleGroup` (posted, quality), `Select`, `NumberField` (thickness), `Checkbox` group (ice types),
  `Input` (search), `Section`, `ListEnd`, `Skeleton`, `ScrollArea`, `Avatar`, `Badge`.
- **4.4 "on the map":** reuses the Explore map in a Latest frame, which needs the shared `SkaterMap` composition
  (§1.8).

### 1.3 New report (row 5, 31 boards)

There's no path of its own. It's the `?post=` sheet over whatever page you came from (5.1), two panes: the
instrument on the left (the lake on the map, the day's ruler, the weather you had) and one sheet on the right
(your words and photos, then the questions in fixed order, minimum-set ones open, the rest folded).

**Boards and states:**
- Which Lake? (5.2/5.3), with the Strava/GPX/Garmin cards: Garmin disabled and marked "Coming soon", GPX working
  once Q5 is settled, official marks from `assets/brands/`.
- From a lake (5.4), remove a lake (5.4.1).
- Sections in order: sightings (5.5), when / end-time ladder / after dark (5.6/5.7), snow (5.8), thickness
  (5.9), hazard verdicts (5.10), access (5.11), anything else (5.12).
- Report a hazard *stacked* inside it (5.10.1), which reuses the Explore hazard flow as a stacked `Sheet`.
- Where mode and area (5.13/5.13.1/5.14), put-in mode (5.15).
- Another report (5.16/5.17), photos from several lakes sorted into tabs by EXIF (5.17.1), two reports (5.18).
- Photos tile menu (5.19/5.20), Google Photos (5.21), correcting the weather (5.22).
- Minimum set refused (5.23/5.24), posting with everything faded (5.25), sent with no answer (5.26), offline
  (5.27).
- Editing (5.28–5.30), leaving without posting (5.31).

Inner sub-modes (where, put-in, stacked hazard) are component/store state, not URL: one Esc per screen, and a
sub-mode is left by a click.

**Kit:** `Sheet` (stacked; covers the header of the sheet under it), `Collapsible` (folded questions),
`ToggleGroup`/`RadioGroup`, `NumberField`, `Textarea`, `DropdownMenu` (tile menu, another report), `Tabs` (lakes
and days), `AlertDialog` (leave, remove a lake), `Toast`, `Note`, `Meter` (the sections count, which never says
"ready"), map controls.

### 1.4 Profile (row 6, 9 boards)

- **Path:** `/u/$username`. No search params; block and flag are dialogs, so component state.
- **Regions:** header (circle avatar, name, handle, bio, stats), *Your bounties* (own profile only), the
  person's reports, and the moderator panel (6.8).
- **States:** yours (6.1/6.2), someone else (6.3), block (6.4), flag (6.5), private (6.6), leaving (6.7),
  unavailable (6.9).
- **Kit:** `Avatar`, `Section`, `GridList`, `AlertDialog`, `Dialog`, `Button`, `Badge`, `ListEnd`.

### 1.5 Settings & About (row 7, 17 boards)

| Path | What renders |
|---|---|
| `/settings` → redirects to `/settings/account` | |
| `/settings/$section`, where section is `account`, `profile`, `home`, `notifications`, `reporting`, `blocked`, `support` or `data` (validated in `params.parse`) | A left list of sections and the section body |
| `/settings/home` with `edit?: true` (7.18) and `travel?: true` (7.19) | Change home / traveling are views, so URL |
| `/about` (public) | 7.16; signed out 7.17 |

**Sections:**
- **Account:** change email by code (7.3), sign out with an unsent draft (7.15).
- **Your profile.**
- **Home and drive time:** set or unset; change home by typed address (the geocoder, agent S) or current location;
  traveling until a date.
- **Notifications.**
- **Reports and tracks:** connected accounts. Strava's official "Connect with Strava" button and "Powered by
  Strava" lockup, push only; Garmin disabled, "Coming soon"; GPX.
- **Blocked people.** **Contact support.** **Data and account:** export, delete with confirmation, deletion
  pending.

The old components re-skin into these: `ChangeEmail`, `AccountLifecycle`, `AggregateTracksSetting`,
`PutInSetting`, `SwitchSetting`, `ContactSupport`, `ProfileEdit`.

**Kit:** `SwitchRow`, `Input`, `Select`, `RadioGroup`, `AlertDialog`, `Note`, `GridList`, `Button`.

### 1.6 Sign-in & System (row 8, 17 boards)

| Path | Search params | What renders |
|---|---|---|
| `/sign-in` | none (email → code → wrong code are component steps) | A custom Clerk flow over the regional map (8.1–8.3, 8.15) |
| `/sign-up` | none | 8.4 |
| `/onboarding` | none | Finish your profile: empty, under 18 (D294), ready, username taken, username not allowed (8.5–8.7, 8.16, 8.18, 8.19) |
| `/reack` | none | One quick thing (8.8), with the risk acknowledgment verbatim — retired by §9 (D295); both rows are superseded by §9.6 |
| `/google-photos/callback` | none | The pop-up's four states (8.9) |
| root `notFoundComponent` | | 404 under the top bar when signed in, with the region beneath it (8.14) |
| root `errorComponent` / `Sentry.ErrorBoundary` fallback | | Something broke (8.11) |
| `Splash` | | The loader (8.10), rebuilt on the kit's `CellLoader` — already seven cells, middle-out |
| offline: first load (8.12) and over Explore (8.13/8.17) | | |

**The region background** is one static picture per theme (`basemap/region-dark.png` / `region-light.png`),
copied into `apps/web/src/assets/`, set to `object-fit: cover` and positioned so the NY/MA line sits just below
the canvas. It's never a single lake. The slow-pan video is a later idea, not in scope.

### 1.7 Phone (row 9, 9 boards, 390 wide)

These aren't separate routes. They're the same routes below `md`:
- Explore list (9.1), the lake in a `Drawer` at half or full snap (9.2–9.4).
- The avatar menu as a bottom sheet with the three-way theme picker (9.5), search (9.6), Latest (9.7).
- New report: the true blank with Garmin "Coming soon" (9.7.1), blank from Mascoma (9.8), filled in (9.9).

**Kit:** `Drawer` (`DRAWER_SNAP_POINTS`), plus everything above.

### 1.8 New compositions in `components/skater/` (nothing new in the kit)

| Composition | Built from | Why the kit doesn't cover it |
|---|---|---|
| `SkaterShell` | CSS grid + Router layout | The kit's `AppShell` is the admin rail shell |
| `SkaterTopBar` (logo, nav, search, New report, bell, avatar) | `Button` nav variant, `SearchTrigger`, `Avatar`, `Kbd` | The kit's top-bar parts are admin (season tape, colleague faces) |
| `GlobalSearch` (lakes · bays · skaters; recent; nothing found → "click it on the map") | `Popover` + Base UI Autocomplete (as `CommandPalette` uses) | The skater layout of groups and results; centered under the input |
| `NotificationsMenu` | `Popover`, `Avatar`, `Button` | Unread wash, New / Earlier groups, empty state, settings gear |
| `AvatarMenu` (profile, settings, about, Moderation ↗ for mods, theme System·Light·Dark, sign out) | `DropdownMenu`, `ToggleGroup` | Composition |
| `PhoneTopBar`, `PhoneTabBar`, `PhoneMenuSheet` | `Drawer`, `Button` | Composition |
| `SkaterMap` (one MapLibre instance, re-skinned) | existing `MapView` / `mapCanvas` / `waterMap` + kit map controls | The labels with a leader (`mapLabel`), put-in and hazard marks with a halo, bounty outline badge, star, inactive gray, depth bands; a mode bar for drawing |
| `LakeLabel` (the lockup: slug over name, leader, mirrors near the right edge) | DOM markers for the visible, bounded set | MapLibre symbols can't draw a fixed 45° leader with a mirrored lockup |
| `LakeSidebar` + `LakeHeader` + the four tab bodies | `Tabs`, `Section` … | Composition |
| `LakeRow` / `LakeSilhouette` (the In view list, search results) | existing `BodySilhouette` | Composition |
| `InsetCard` (report, hazard, bounty, with "‹ Back to … · Esc") | `Dialog` inset mode | Composition |
| `ReportCard` / `FeedCard` (Latest, lake Reports, profile) | `Avatar`, `Badge`, `Plate` | Composition; re-skins the old `FeedCard`/`PostCard` |
| `HazardRow`, `HazardList` (the (i) title, empty sentence) | `Tooltip`, `Badge` | Composition, plus the copy rule |
| `BountyBadge` / `BountyCard` ("3 want a report" with avatars) | `Badge`, `Avatar` | Composition |
| `ReportSheet` + section panels | `Sheet`, `Collapsible` … | Re-homes `components/sheet/*` |
| `WhichLakeCards` (Strava / GPX / Garmin "Coming soon") | `Plate`, `Button`, brand SVGs | Partner marks follow Strava's brand rules |
| `RegionBackdrop` | `<img>` per theme | System screens |
| `ThemeMenu` | `ToggleGroup` | Writes the theme cookie |

**Map instances — two, never portaled.** The region map is **one persistent instance owned by the skater
layout**: it never unmounts across `/` ↔ `/water/$id` ↔ the panels ↔ Latest's `?view=map` (none of those draw
two maps at once). Each view declares a small **map spec** — which layers are on, which interactions are
allowed, what to fit — and `SkaterMap` diffs and applies it on route change, so no view reaches into the map
and no view inherits the last view's layers. The report sheet's instrument pane is a **second, short-lived
instance** created when the sheet opens: the sheet floats over pages that may themselves show the region map
(a dimmed Explore behind the scrim is two maps legitimately on screen), and a portaled single instance would
have to swap camera, layers and drawing modes both ways on every open and close. The instrument's init cost
hides behind the sheet's opening transition and one lake's tile set; style, glyphs and sprites come from HTTP
cache after the first load. Never more than two GL contexts live at once.

**Navigation mechanics the URL grammar demands:**
- The browser's back button closes a `?post=` sheet, bypassing 5.31's leave dialog — the draft guard is a
  router **`useBlocker`**, not just the × button. *(2026-12-28: closing a new report with something in it asks
  what to do with the draft, §8.11.)*
- Esc on a *deep-linked* sheet or inset card has no history entry to pop: Esc navigates with the param
  removed (`replace`), never `history.back()`.
- An inset card is a route, so Base UI's focus return doesn't come free: focus moves into the card on open
  and returns to the triggering element (or the sidebar) on close, by hand.

---

## 2. State plan

The four-homes rule (research §4), with Zustand as the only library. **New direct dependencies, declared in
`apps/web/package.json`:** `zod`, `zustand`, and `convex-helpers` if any helper is used (none is needed yet).

### 2.1 Zustand stores to create (`apps/web/src/stores/`)

| Store | Holds | Persist? | Notes |
|---|---|---|---|
| `useSkaterMapStore` | camera (center, zoom) for this session; layer toggles (depth, hazards, put-ins, imagery overlay, labels); hovered body; pending map click (lng/lat, request-a-lake); "away from the region" flag | layer toggles → localStorage (a per-viewer convenience); camera → sessionStorage only | Map and hotkey handlers read it without a hook. The camera is never in the URL |
| `useHazardDraftStore` | the hazard flow's step, type, geometry kind and geometry, size, photo handles, note, nearby-candidate choice; the stacked-in-report flag | owner-bound localStorage for words and geometry (photos can't survive a reload) | Survives a tab switch and the stack inside a report (5.10.1) |
| `useSearchStore` | open state (so `/` opens it from anywhere), recent picks (body id, bay id, username; up to 6) | recents → localStorage, **owner-bound** like `sheetStore` (a shared browser) | The query text is component state; results are Convex |
| `useChromeStore` | the one open top-bar overlay (`search` · `notifications` · `avatar` · null); phone drawer snap (half or full); the Latest phone column | no | One overlay at a time; Esc closes the outermost |
| (no new filters store) | today's `lib/feedFiltersStore.ts` (D166) **stays as it is** — the same "wrap, don't rewrite" standard `sheetStore` gets: a working persisted store with reconcile semantics isn't churned for uniformity | yes (as today) | If Q3 keeps filters out of the URL, new consumers use a thin hook over the existing store; a Zustand migration happens only if it ever blocks something |
| `sheetStore` (existing, `lib/sheetStore.ts`) | the report sheet: owner-bound, the attempt record | scalars stay in localStorage as today; **photos move to IndexedDB** (Blobs keyed by the draft, garbage-collected with it), plus resend-on-reconnect built on the attempt record (Review 3, c-ccmx4j) | The pure model stays in `@skating/core` (shared with mobile); the hand-written `useSyncExternalStore` holder stays. Only the persistence layer grows. Restore becomes async (a restoring state), and every IndexedDB failure path degrades to today's behavior: sheet restored, photos lost, the sheet says so. Its own early commit series (agent P, §5) with `fast-check` on the owner, age and GC invariants — **before** the new sheet UI lands on top |

Toasts use the kit's `toastManager`, so no store. Online/offline is a `useConnection()` hook over
`navigator.onLine` plus Convex's `connectionState()`, so no store either.

### 2.2 Per route

| Route | URL | Convex | Zustand | Component state | Cookie |
|---|---|---|---|---|---|
| Shell | `post`, `postBody` | `profiles.current`, `notifications.unreadCount` | `useChromeStore`, `useSearchStore` | search text (debounced), menu hover | **theme** (`system`·`light`·`dark`), read by a Start server function so SSR paints the right `data-mode` with no flash; replaces next-themes' localStorage, keeping the `.dark` class synced until the old `/admin` UI retires (§1.0) |
| Explore `/` | `act` | viewport lists, label counts, favorites, open bounties | `useSkaterMapStore`, `useFeedFiltersStore` (dimming, D166) | list scroll, hover | |
| Lake `/water/$id` | `tab`, `sub`, `act`, `band`, `frame` | lake, reports, hazards, bounties, weather, access, … | `useSkaterMapStore`, `useHazardDraftStore` | inset popovers, the bounty form's fields (small, short-lived), the access-problem text | |
| Panels `/report|hazard|bounty/$id` | `action` (hazard) | the item, comments, ratings, confirmations | | comment draft text, the Fully healed arming | |
| Latest `/latest` | `report`, `q`, `skater`, `view` | feed (paginated), recommended, wanted, weather discovery | `useFeedFiltersStore` | the filter popover open | |
| New report (`?post=`) | `post`, `postBody` | create/update, photos, putIns, hazards, weather actions, Google Photos | `sheetStore` (IndexedDB), `useHazardDraftStore` (stacked) | which section is open, sub-mode (where, put-in), photo tile menu | |
| Profile | | public profile, blocks, bounties | | the block and flag dialogs, flag reason | |
| Settings | `edit`, `travel` (home); section in the path | prefs, blocks, exports, deletion, Strava status | | form fields (each saves on change, the autosave meta) | |
| Sign-in / onboarding / reack | | `profiles.upsertFromClerk`, `acceptCurrentRiskAck` | | Clerk flow step, code input, field errors | |

---

## 3. Data plan (existing names; gaps in **bold**)

- **Shell:**
  - `profiles.current`, `profiles.setTimezone`, `profiles.syncFromClerk`
  - `notifications.list`, `notifications.unreadCount`, `notifications.markRead`
  - Search: `waterBodies.searchByName` (lakes and bays: it already returns sub-areas, `bodiesOnly` off),
    `profiles.searchProfiles`, and `reports.recentCardsForBodies` for "3 reports today" on results
- **Explore, nothing chosen:** `waterBodies.listInViewport`, `subAreas.listInViewport`,
  `reports.recentCardsForBodies` (label sub-lines), `bounties.listOpen` (badges; bounded),
  `waterBodyFavorites.listForUser`, `weatherDiscovery.matchedCells` (dim, D166). Request a lake:
  `waterBodies.resolveBodyForCoord`, then `corpusRequests.create`.
- **Lake sidebar:**
  - **Header and lists:** `waterBodies.get`, `waterBodyFavorites.isFavorite`/`toggle`,
    `weatherAlerts.listForBody`, `hazards.listForBody`, `reports.listByWaterBody`, `bounties.listForBody`,
    `subAreas.listForBody`, `landmarks.listForBody`, `corpusRequests.openCountsForBody`/`listMineForBody`
  - **Weather:** `weather.getForecastForBody` (action), `weatherArchive.getWeatherDaysForBody` (action),
    `weatherArchive.getSubAreaSpread`
  - **Getting there:** `accessPoints.accessForBody`, `listParkingForBody`, `listPhotos`, `putIns.listForBody`,
    `accessAlerts.listForBody`/`create`/`vote`/`retract`
  - **About:** `bodyFeatures.listForBody`, `recurrence.listForBody` (ice history),
    `gpsActivities.listTracksForBody`, `regionStats.list`
  - **Moderator (1.14):** the existing `waterBodies.set*`, `standing.setStanding` controls (re-skinned,
    capability-gated per D217)
- **Panels:**
  - Report: `reports.get`, `posts.getForReport`, `comments.listByReport`/`create`/`update`/`remove`,
    `ratings.rate`/`summaryForTarget`, `photos.getUrls`, `contentFlags.flag`, `gpsActivities.getForReport`
  - Hazard: `hazards.get`, `hazardConfirmations.listForHazard`/`confirm`, `photos.getHazardUrls`
  - Bounty: `bounties.getDetail`, `cancel`, `answeredByMyReport`
- **Actions:**
  - Hazard: `hazards.create`, `hazards.listForBody` with core's `findDuplicateCandidate` (3.8's "is this the
    one already here?" — corrected at close-out: `hazards.listBundleCandidates` returns only the author's own
    unattached pins, the sheet's D55 bundle list, not anyone's nearby hazard), `photos.generateUploadUrl`/`create`
  - Bounty: `bounties.create` (action), `bounties.myBountyLimit` (3.11)
  - Imagery: the archive comes from `env.imageryArchiveUrl` plus the satellite fields on `waterBodies.get`;
    `imageryLive.activity` is admin-only, so not used
- **Latest:**
  - `posts.listFeed` (paginated, filters), `reports.recommended`, `bounties.listOpen` (Wanted near you)
  - `weatherDiscovery.status`/`matchedCells`/`listBodyResults`, `profiles.setFeedFilterPrefs`
  - **Gap: an author filter on `listFeed`** (4.8)
  - **Gap: text search over reports** (4.9): a Convex `searchIndex` on post or report text, respecting blocks,
    private profiles and moderation
- **New report:**
  - `posts.create`/`update`/`remove`/`getForReport` (a post already carries several reports, which fits
    "another report" and two reports), `photos.*`, `waterBodies.searchByName`/`resolveBodyForCoord`,
    `putIns.listForBody`
  - `hazards.listForBody` + `hazardConfirmations.confirm` (verdicts), the weather actions via the existing
    `useSkateWeather`
  - `googlePhotos.available`/`begin`/`status`/`list`/`photo`/`close`/`abandon`/`complete`
  - `gpsActivities.listMine`/`setPromptState`, `strava.connectionStatus`/`pushActivity`
  - **Gap: GPX ingest** — a `gpx` provider beside `native`; fully trusted for now (Q5's answer, D239)
  - **Verify: the bounty-fill rule** against the skate time (c-td43kf)
  - Copy note: the D199 7-day window is already the server rule
- **Profile:** `profiles.getPublicProfile`, `blocks.block`/`unblock`, `contentFlags.flag`,
  `bounties.myBounties`, the moderation levers already used by `ProfileModeratorPanel`.
- **Settings:**
  - Profile and prefs: `profiles.updateProfile`/`setHome`/`setNotificationPrefs`/`setChannelPrefs`/
    `setShowPutInDefault`/`setAggregateTracksOptOut`, `blocks.myBlocks`/`unblock`, `support.create`
  - Data and account: `dataExport.requestExport`/`myExports`, `accountDeletion.requestDeletion`/`cancelDeletion`
  - Strava: `strava.beginConnect`/`connectionStatus`/`disconnect`; Clerk email change (existing `ChangeEmail`)
  - **Gap: forward geocoding** for a typed home address (7.18) — in scope (Q6's answer); the provider choice
    with its ToS and quota is agent S's first task, since nothing else hangs on which one
- **Sign-in & system:** Clerk `useSignIn`/`useSignUp`, `profiles.upsertFromClerk`, `acceptCurrentRiskAck`,
  `regionStats.list` (About).

Server gaps are their own workstream, never folded into a UI agent's batch — and **the founder approved all of
them (2026-11-07)**: the author filter, text search, GPX ingest, the forward geocoder, and checking the
bounty-fill rule. Agent S in §5 — the only agent that touches `packages/convex` or dev — lands them as one
commit series (with `convex-test` per D40) ahead of the UI that needs them. The UI builds behind a flag in
the meantime.

---

## 4. Observability plan (PostHog on the merged #91, and Sentry)

### 4.0 What the merged #91 already settles — keep all of it

- `AnalyticsProvider` outside Clerk, `PostHogIdentity` inside it (Clerk `userId` only; resets on sign-out and
  account switch); `person_profiles: 'identified_only'`.
- **Direct cross-origin ingestion at `us.i.posthog.com`** — the same-origin proxy was reversed because it
  forwarded Clerk's `__session` cookie (the reasoning is in `env.ts`). Env: **`VITE_POSTHOG_KEY` is the only
  value to set in Vercel** (an empty key makes PostHog inert); `VITE_POSTHOG_HOST` stays unset — it's the
  override for a future cookie-stripping proxy or a region move. Never displayed; only the
  `grep -o '^[A-Z_]…='` pattern.
- **The asymmetry, enforced from the PostHog side:** `capture_exceptions: false` and
  `capture_performance: false` — *stated*, because in posthog-js an absent option defers to the dashboard's
  remote config. Sentry owns errors and latency; PostHog captures neither (an exception message would bypass
  `@skating/core`'s redaction). If `sentryIntegration()` is ever wired for person links, its
  `sendExceptionsToPostHog` default of `true` hands PostHog un-redacted `$sentry_exception` — it stays off.
- Replay off at init (test-enforced; the L12 line); surveys, product tours, conversations, web experiments,
  heatmaps and clipboard capture all pinned off; query strings stripped from every URL property in
  `before_send`; a deploy-environment property on every event; `capture_pageview: 'history_change'`; the ten
  typed events (`useAnalytics().capture`) and the empty `useFeatureFlag` harness.
- **Path segments kept, ids included** (founder call recorded in `posthogOptions.ts`): which lakes and reports
  draw traffic is a question worth being able to ask. This plan does not reverse it.

**Placement in the new shell:** unchanged. The provider stays in `AppProviders` above the skater layout, so
the sign-in, onboarding and system screens are covered too. Each shell registers the `surface`
super-property (§1.0).

### 4.1 What this build adds to PostHog

1. **Pageview dedupe, not URL rewriting.** The router's matched `routeId` becomes a super-property set on
   each navigation, and `before_send` **drops a `$pageview` whose `routeId` didn't change** (a
   search-param-only navigation) — so a debounced `?q=`, a tab switch or `?post=` don't spam pageviews. Tabs
   and sheets get their own events instead. The only URL surgery is `/u/<username>` → `/u/:username` in the
   URL properties (a person's handle; lake and report ids stay, per the founder call in §4.0). Tests beside
   `posthogOptions.test.ts`.
2. **Autocapture text (Q4b):** autocapture stays on (founder call), but clicked-element text on skater pages
   means usernames, report text and lake names. Recommended: mask autocapture text on skater surfaces, with
   `data-attr` names on the controls worth knowing ("new-report", "report-hazard", "directions", …), and
   `ph-no-capture` on the report body, comments, profile header and map pane regardless.
3. **The event taxonomy, extended.** Same contract and rules: countable shape only; no text, name, id or
   coordinate; nothing about the ice. Names are `object_verb`, past tense:

   | Area | Events (props) |
   |---|---|
   | Navigation | `water_body_opened` (`source`: map, list, search, notification, latest, report, deep_link) · `water_body_tab_viewed` (`tab`) · `report_viewed` / `hazard_viewed` / `bounty_viewed` (`source`) |
   | Search | `search_opened` (`surface`: top_bar, phone, hotkey) · `search_result_opened` (`result_kind`: water_body, sub_area, skater; `rank` 1–6; `query_length_bucket`: 1-2, 3-5, 6-11, 12+, or `recent` for a pick from Recent with no query) · `search_no_results` (`query_length_bucket`, never `recent`) |
   | Latest | `latest_filter_changed` (`filter`: drive_time, posted, quality, ice_type, thickness, weather_match, snow_cover) · `latest_report_opened` · `wanted_bounty_opened` |
   | Report flow | `report_sheet_opened` (`entry`: top_bar, water_body, notification, phone_tab, edit, recorded_skate, deep_link) · `report_sheet_refused` (`missing_count`) · `report_sheet_abandoned` (`sections_answered`; fired on `pagehide` plus next-open reconciliation — `beforeunload` is unreliable) · `report_draft_restored` · `report_post_retried` (`offline`) · `report_photos_added` (`source`: device, google_photos; `count`) · `gpx_import_started` / `gpx_import_completed` (`point_count_bucket`) — `report_posted` / `report_updated` exist already |
   | Hazards | `hazard_flow_started` (`entry`: water_body, report_sheet) · `hazard_photos_added` (`source`: device, google_photos; `count`) · `hazard_verdict_submitted` (`verdict`: still_there, crossed_here, healing, fully_healed, never_was, didnt_look) — these are the author's own claims, as labeled in the UI; `hazard_reported` / `existing_hazard_confirmed` exist |
   | Map | `map_layer_toggled` (`layer`, `on`) · `imagery_opened` (`band`) · `return_to_region_used` · `directions_opened` (`target`: put_in, parking) |
   | Account | `notifications_opened` (`unread_bucket`) · `notification_opened` (`kind`) · `theme_changed` (`mode`) · `strava_connect_started` · `sign_in_code_sent` / `sign_in_completed` (`method`: email_code) |

4. **D3 enforced by a test:** `analytics.test.ts` asserts that no event name and no enum value matches
   `/safe|skateable|good_to_go|all_clear|ok_to|go_no_go|conditions_(ok|good)|recommend(ed)?_ice/`. The verdict
   values are the UI's own labels for a skater's claim, and the test allowlists those exact strings.
5. **The flags surface:** `useFeatureFlag(flag, fallback)` as is, with flag keys registered in a typed
   `FEATURE_FLAGS` const instead of `string[]`.
   - Candidates: `latest-text-search`, `latest-skater-filter`, `gpx-import`, `phone-layout` (if the founder wants
     narrow web held back).
   - Flags render their fallback first and update on load, so **never flag the shell layout or anything above
     the fold**. Server-evaluated flags need `posthog-node` and are out of scope.
   - Same rule as D235: no flag guards anything a skater's safety rests on.

### 4.2 Session replay: the flag for the founder

On a map app, a replay records **where people look for ice, which lake they open, their home area in
Settings, and the map itself**. That's location data for a population that includes 16- and 17-year-olds.

**Recommended posture: replay stays off at launch** (L12 ⛔ and D29 as written; #91's test keeps it so). If the
founder wants it after the L12 legal pass:
- Adults only: `startSessionRecording()` only after the profile resolves and `isMinor === false`.
- **Sampled at 10%**, plus event-triggered on `report_sheet_refused` or an exception (to debug the report flow,
  not to watch browsing).
- `maskAllInputs: true` and **all text masked** (`maskTextSelector: '*'`).
- **The whole map pane blocked** (`blockSelector` on the `SkaterMap` root: DOM labels name lakes, and canvas
  recording stays off).
- Photos blocked; network and console capture off.
- Excluded on `/settings/*`, `/sign-in`, `/sign-up` and `/onboarding`.
- `PRIVACY.md` revised before it's enabled.

What's left then is clicks and layout in gray boxes. That's enough to find UX dead ends, and it can't say where
anyone skates.

### 4.3 Sentry

The posture is already right (deny-by-default `dataCollection`, the shared privacy hooks in `@skating/core`,
tests proving what leaves the browser and the server), so this is wiring, not policy:

- **Error boundaries at the right altitude.** 8.11 is the root fallback, but a crash in a report inset card
  must not take down Explore and the map: the panel routes and Latest's columns get route-level
  `errorComponent`s that report to Sentry, with the root boundary as last resort. "Convex disconnected" is
  not an error — the offline states (8.12/8.13/8.17) render from `useConnection`, and nothing is captured.
- **The custom Clerk flow is new error surface.** Replacing the prebuilt `<SignIn>` with `useSignIn` means
  Clerk API errors now pass through our own code; a test proves no email address and no code value reaches a
  Sentry event or breadcrumb from that flow.
- **Route-template transaction names** come from the router integration; verified once against the new route
  tree after wave 0, not per-agent.
- **The `surface` tag** (§1.0) on every event, so console errors and skater errors separate cleanly.
- PostHog captures no exceptions and no performance — already enforced in the merged options (§4.0); nothing
  to add, and nothing to be tempted into.

---

## 5. Build order: a governor and parallel agents

**Branch:** `phase-b03-skater-web` (token confirmed by the founder, 2026-11-07), **cut from main** — #90 and
#91 are both merged, so there is no stacking on `b01-web-kit` and no merge-ordering precondition left.

**The model.** One governor thread orchestrates; 6–8 sub-agents (Opus, high) run in parallel, each in its
**own worktree off the phase branch**, owning a disjoint file territory. Parallelism is bounded by file
ownership and the dependency graph below, not by lockstep waves: an agent starts the moment its "needs"
column is integrated, so the machine stays at 6–8 agents for the duration instead of draining between waves.

**Governor rules:**
- Owns the shared seams — `routes/__root.tsx`, the route-tree registration, `AppProviders`,
  `package.json` — and the foundations commit series below. Agents never edit a file outside their
  territory; a needed seam change is a request to the governor.
- Owns `kit/` promotions: agents propose, the governor lands them at integration, so two agents never add
  the same kit piece (§1.0's promotion review).
- **Integrates serially** — one agent branch rebased onto the phase branch at a time — running
  `pnpm check-types`, lint and the touched suites at each integration, and the full suite at each PR
  checkpoint (`--force` after anything under `plans/**`: turbo caches the repo-wide guards).
- **Convex dev is a singleton.** Only agent S touches `packages/convex` and runs `convex dev --once`;
  everyone else proves functions with `convex-test`. One worktree's push drops another's indexes.
- Every brief carries the env-value rule verbatim, the no-stash rule, and explicit paths for commits.
- Agents run targeted Vitest; the full suite and the Storybook build are governor-only, so 6–8 agents don't
  thrash the machine.

**The dependency graph** (an agent starts when its "needs" column is integrated):

| Agent | Scope (owns) | Needs | Starts |
|---|---|---|---|
| **Gov** | foundations: deps (`zod`, `zustand`); the skater layout route + root search schema; route grammar and redirects (`/feed`→`/latest`, `/post`→`?post=`, `/notifications`→the bell); the theme cookie + server read + `.dark` sync; store skeletons; the `routeId` super-property, pageview dedupe and `/u/:username` masking; taxonomy types; region backdrop assets | main | T0 |
| **S — server gaps** (all approved, founder 2026-11-07) | `packages/convex`: the text-search index, the author filter, the `gpx` provider (fully trusted, D239), the forward geocoder (the provider pick first — ToS and quota), the bounty-fill verify | nothing | T0 |
| **P — sheet persistence** | `lib/sheetStore*`, `lib/sheetPhotos`: the IndexedDB photo store, resend-on-reconnect, `fast-check` invariants | nothing | T0 |
| **A — shell** | `SkaterShell`, `SkaterTopBar`, `GlobalSearch`, `NotificationsMenu`, `AvatarMenu`/`ThemeMenu`, `Splash` on `CellLoader`, 404, crash, offline | Gov | T1 |
| **B — map** | `SkaterMap` + the per-view map specs, `LakeLabel`, marks, badges, depth bands, dock, `useSkaterMapStore` | Gov | T1 |
| **F — sign-in & system** | the Clerk custom flow, onboarding, reack, the Google Photos pop-up, `RegionBackdrop` | Gov (it sits outside the shell) | T1 |
| **E — panels** | `InsetCard`; `ReportCard`/`FeedCard` (E owns the report rendering — C, G and H consume it); the report, hazard and bounty cards, comments, ratings, Fully healed | A | T2 |
| **C — Explore sidebar** | the In view list, the `LakeSidebar` frame and header, Reports tab (hazard (i)), About, bay, inactive, alert, moderator card | A (B loosely — it renders beside the map) | T2 |
| **D — lake Weather + Getting there** | the two tab bodies, the wind-rose reuse, the "Weather at" rule, the access problem | C's frame (C lands the frame first) | T2 |
| **G — profile + settings + about** | `/u/$username`, `/settings/*`, `/about`, the re-skinned old settings components | A | T2 |
| **H — Latest** | filters, feed, Recommended, Wanted, report open, empties, `?view=map` (4.4); behind flags for the §3 gaps | A, E (the cards) | T2–T3 |
| **I — report sheet core** | the `?post=` sheet over any page, Which Lake? (brand cards), sections, posting, refused, error, offline, edit, leave (`useBlocker`) | A, P | T3 |
| **J — Explore actions** | the hazard flow (spot, line, area, shore, size, nearby) built so it can stack; bounty; request a lake; imagery | B, C | T3 |
| **K — sheet, second half** | where and put-in modes on the instrument map, photos (tile menu, Google Photos, EXIF sort into lake and day tabs), another report and two reports, the stacked hazard (5.10.1), GPX behind its flag once Q5 is answered | I, J | T4 |
| **L — phone** | row 9 across Explore, Latest and New report (`Drawer` snaps, tab bar, menu sheet) | A, B, C, H, I | T4 |
| **Gov close** | D3 copy sweep, every event wired, the a11y verification pass (one Esc per screen, `/` for search), delete the superseded old components, coverage, `/code-review xhigh --fix`, `pnpm check-types`, tests, lint, the roadmap entry and phase-doc findings | everything | T5 |

Concurrency stays in budget: T0 runs three (Gov, S, P); T1 runs five or six (S and P continue beside A, B,
F); T2 peaks at 6–8 (E, C, G, then D behind C's frame, then H); T3–T4 narrow to the flows. **The critical
path is Gov → A → I → K → L**; the governor protects it by staffing I the moment A and P integrate, and L
moves earlier if Q2 makes narrow web launch-critical.

**PR checkpoints** (Greptile is metered; the stack merges bottom-up, and a child is **retargeted before its
base merges** — the #90 lesson):
- **B03-1:** foundations, shell, map, sign-in & system, sheet persistence (Gov, A, B, F, P).
- **B03-2:** the server gaps at the head, then Explore and the panels (S, C, D, E).
- **B03-3:** Latest, Profile, Settings (G, H).
- **B03-4:** the report flow, Explore actions, the phone pass, deletions, the roadmap close (I, J, K, L).

Each aims under ~5,000 lines; stories and tests inflate counts, so where one runs over, the stated reason is
the review boundary — half a shell or half a report flow reviews worse than a long PR.

Every agent lands its stories (four-up skater dark/light only where it's a composition; the kit owns the
admin maps) **with the keyboard path asserted in the story** — a11y is built per composition and the close-out
pass verifies rather than retrofits. Vitest per D40, `fast-check` for anything safety-sensitive (hazard
staleness, the 7-day window display), and each agent renders its boards side by side with the Paper board
before handoff.

---

## 6. Founder questions (only the calls the docs don't answer)

1. **Signed-out visitors — answered (founder, 2026-11-07): gated at launch** (D238). Everything but
   `/about` and the auth pages keeps redirecting to `/sign-in`: no new consent path for the risk
   acknowledgment, and it matches mobile. Public read returns later as its own decision.
2. **What the web doesn't do — answered (founder, 2026-11-07): the web never records a skate** (D238) — no
   on-ice alerting, no push, no offline capture beyond the draft (all native). **The phone pass stays the
   last wave**, not launch-critical and not flagged: row 9's scope (Explore, Latest, New report at 390 px)
   lands with T4 as planned.
3. **Filters — answered (founder, 2026-11-07): a saved preference** (D242). D166's store stays as it is
   (wrapped, not rewritten); the Explore map keeps reading the same filters to dim non-matching bodies, and
   Latest's URL carries only `report`, `q`, `skater` and `view`. Shareable filtered links are given up.
4. **PostHog on top of the merged #91 — answered (founder, 2026-11-07), both recorded in D240:**
   - (a) **Replay stays off at launch.** D29, L12 and the D235 init-lock all stand; §4.2's posture is what a
     future L12 pass would enable.
   - (b) **Yes — autocapture text is masked on skater surfaces**, with `data-attr` names on the controls
     worth knowing and `ph-no-capture` on the report body, comments, profile header and map pane regardless.

   (The host question is settled and merged: direct cross-origin to the US cloud, the proxy reversed for the
   Clerk-cookie reason recorded in `env.ts`.)
5. **What an imported GPX is worth — answered (founder, 2026-11-07): (c), fully trusted, as a temporary
   stop-gap.** The options were (a) GPX only seeds the report's lake, day and time and draws for the author
   alone; (b) a track but never a public path; (c) fully trusted. The founder's reasoning: right now the
   imported track is a big wow factor, and the early test users are not prone to meddling with it. This is a
   deliberate, temporary exception to D24's "a trusted extent comes only from real device GPS" — **revert to
   (a) once Garmin or another native import path lands** (the deferred row in the roadmap entry; D239). The
   server change (a `gpx` provider beside `native`) is agent S's either way.
6. **New server scope the boards assume — answered (founder, 2026-11-07): all three.**
   - Text search over reports (4.9)
   - A skater filter on Latest (4.8)
   - A forward geocoder for typing a home address (7.18) — the provider (with its ToS and quota) is agent
     S's first pick; "Use my current location" stays as the fallback either way.
7. **Phase shape — answered (founder, 2026-11-07):** it's **B03 — The skater web app**, this doc is the phase
   doc, and the ⚪ roadmap entry is written.

Answered by the docs, so not asked: the 7-day limit (already D199 on the server); Garmin disabled with "Coming
soon" and Strava push-only with official marks (the D24 amendment and Review 4); the regional map behind sign-in
and system screens (static per-theme PNGs; video later); the theme in the avatar menu (confirmed by the
founder, 2026-11-07); the notifications dropdown; bounties with no page; old URLs kept; the console mounted
on `/admin` as today (founder, 2026-11-07).

---

## 7. Phase mechanics

This doc is the phase doc. The ⚪ roadmap entry was written at scoping (2026-11-07); it flips to 🟡 at wave 0
(part of B03-1's PR) and 🟢 at the last merge (B03-4's).

**Workstreams (with `§` sigils):**
- §1 Foundations and the shell
- §2 The map
- §3 Explore
- §4 Latest
- §5 New report
- §6 Explore actions
- §7 Profile, Settings and About
- §8 Sign-in and system
- §9 Narrow screens
- §10 Analytics
- §11 Server gaps (if approved)

The onboarding addition (2026-11-24) is written up as this doc's section 9 and cited as `§9.N`; the
narrow-screens workstream above keeps its name, and the roadmap's pointers to it now cite §1.7, the phone's
route map, so no `§9` means two things.

The build's findings go in the phase doc, not the roadmap. Deferred-register rows: the slow-pan region video,
Garmin (already deferred under D24), and replay (L12).

**The phase's D#s** (minted 2026-11-07 at wave 0; D236 had meanwhile gone to #92's turbo-guards
decision, so the route grammar took D242 instead — gaps never close, tokens never shift):
- **D237:** the hazard-list caveat moves from a standing line to the title's (i) tooltip; the empty state
  keeps the full sentence. Amends the audit's §9.3 rule (which traces to D3); the sentence lives in
  `packages/core/src/hazardCopy.ts` so mobile and the console render the same words.
- **D238:** the web stays gated at launch (Q1) and never records a skate (Q2): no on-ice alerting, no push,
  no offline capture beyond the draft; the phone pass stays the last wave.
- **D239:** GPX import ships **fully trusted** — a deliberate temporary D24 exception, reverted to
  seed-and-author-only once Garmin or another native import path lands (the roadmap entry's deferred row
  keeps the obligation).
- **D240:** the skater analytics posture on top of merged D235: URL-deduped pageviews (the §4.1 sketch said
  routeId; that would have dropped `/water/a` → `/water/b`, so the dedupe keys on the stripped URL);
  `/u/:username` masked while lake and report ids stay; `route_id` + `surface` super-properties with a
  resolver stamping pageviews; the D3 test over names *and* enum values; the typed `FEATURE_FLAGS`
  registry; replay off at launch (Q4a) and autocapture text masked on skater surfaces (Q4b).
- **D241:** the theme moves to a cookie, replacing next-themes' localStorage; `data-mode` absent means
  follow-the-OS (the token sheet's contract), and the `.dark` class stays synced until the old `/admin` UI
  retires (§1.0). First paint is settled by a blocking init script rather than an SSR read — this Start
  version exposes no server cookie helper; the promise is "no flash, one store", not the mechanism.
- **D242:** the skater route grammar and URL state. Old paths are kept; tabs, actions and New report are
  search params (`?post=`, `?tab=`, `?act=`), validated on the skater layout route, never `__root` (§1.0);
  `/feed` → `/latest`; no coordinates or camera in any URL; filters stay the saved D166 preference (Q3).
- **D294–D298** (2026-11-22 to 2026-11-24): the onboarding addition — the 18+ minimum, the terms
  acceptance, Know Before You Go, the consent record and the onboarding itself (§9).

## 8. What the build found

Recorded at close-out (2026-11-07). Telegraphic; the commits carry the detail.

- **GPX was already live.** A10-7's `TrackImport` had ingested GPX on both surfaces since that phase, stored as
  `provider: 'native'`; D239 labels an existing behavior (`gpx`, plus `gpsActivities:backfillGpxProvider` for
  the old rows) rather than enabling a new one. §0 item 4 has the scoping note's correction.
- **3.8 needed a different query.** `hazards.listBundleCandidates` is the author's own unattached pins (the
  sheet's D55 bundle list); the "one already here?" step reads `hazards.listForBody` through core's
  `findDuplicateCandidate`. §3's data list is corrected in place.
- **The bounty-fill rule was missing.** Before §11, any new report on a body attached to every open bounty
  there, whenever it was skated — a Monday write-up of a Saturday skate could fill a Sunday bounty.
  `reportAnswersBounty` now compares the skate's end with the bounty's opening, at attach and again at
  fulfill and on every read.
- **A DST bug in core's `zonedInstantOnDayOf`.** Found by the sheet calendar's property test: it stepped
  `dayDelta × 24 h` of elapsed time, so near a clock change "two days back" landed on the wrong date (and so
  did extraction's "yesterday at h:mm"). Now calendar arithmetic on the local date, with core tests of its own.
- **Board 4.8 draws no feed filter.** The author filter on `posts.listFeed` is built behind a flag and off.
- **Clerk's instance settings matter to the custom flow.** Sign-up can finish only if the instance doesn't
  require a password (else the code verifies and stops at `missing_requirements`, shown as a dead end); the
  instance's enabled social providers have no button in the email-code flow. Both are dashboard settings to
  confirm before launch.
- **The gpx-dedup review finding was moot.** It needed an inbound Strava track, and none can exist: Strava is
  push-only by its API terms (`strava.ts`), so every stored track came from our recorder or a file. Only the
  legacy-`native` GPX row needed the fix (`198de63d`).
- **`sightings[].note` escaped the purge.** Added by D210 after `reportRedaction` was written, a departed
  skater's sighting prose survived the D62 purge until §11; it clears like every other note now.
- **The close-out's own finds.** The report sheet's empty hazard hint read as an all-clear ("No open hazards
  on this lake right now"); it now shows core's `NO_KNOWN_HAZARDS`. Mobile's sheet still carries the old
  string (`apps/mobile/src/components/sheet/HazardsSection.tsx`). The weather chart's fixed gradient id
  painted a second chart in the first one's theme, and the floated imagery plate covered the map's zoom and
  layer buttons on a phone.
- **The geocoder is Geoapify (founder, 2026-11-07).** Agent S built `geocode.suggest` behind an adapter and
  left it off, since ORS — the zero-new-vendor option — has a terms clause against transmitting personal data,
  and a typed home address is personal data even with no name on it; the same account also feeds the drive-time
  bands. The founder picked a new vendor with clean terms over that risk: Geoapify, on its own free account
  (3,000 credits/day). The flip is safe before the account exists: with no `GEOAPIFY_API_KEY` the action answers
  `off`, as it did with no provider. The ORS adapter is deleted rather than kept one line from use.
  `04-integrations.md` § Geocoding has the terms; `PRIVACY.md` the disclosure.
- **Hazards over a satellite picture: on, with a peek (founder, 2026-11-07).** The marks stay locked on at
  full strength over imagery; the one a mouse rests on fades to 35% so the ice under it shows, and comes back
  on pointer-out. Keyboard focus and a touch never fade one — focus is inspecting the mark itself.
- **Latest's report is a drawer (founder, 2026-11-07).** The build had opened `?report=` over the center column;
  the boards (4.5–4.7) draw a 500 px drawer from the right over a scrim on the whole page under the top bar, and
  the founder picked the boards. It is the kit Sheet with a new `md` width (the `sheet-md` size token, 500);
  `PanelDrawer` shares the inset card's mechanics (`useCardMechanics`) — deep-link Esc drops the param with
  `replace`, a feed-opened one steps back, focus returns to the row, and the feed keeps its scroll under the
  scrim. On a phone the same drawer takes the full width.
- **Filled depth bands: built in two halves, joined on the pipeline's contract.** The map layer was written
  ahead of the pipeline and guessed a third archive with a `bands` layer; `BANDS.md` put the bands in the
  contour archive as `bathymetry_bands`, so the layer was reconciled to it and the extra env var dropped.
  Edges land only on contours a lake really has (founder, accepted): Mascoma, contoured every 10 ft, has no
  band 1, so color comes from `bandIndex` and the legend over an open lake prints each band's real
  `minDepthFt`–`maxDepthFt` ("0–10 ft", "70+ ft"), never the ramp's edges. Unmeasured coves on fitted lakes
  ship unclipped (founder); every band carries `lane` for a provenance treatment nothing draws yet. Bands
  exist z9–14; the layer keeps the contours' z11 floor (z9 since §8.74, and z6 for the biggest lakes since §8.77). The ramp's edges and band math have one home,
  `@skating/core`'s `contourLayer.ts`. A local archive can't be tried through the web dev server — its
  Nitro static handler answers a Range request with the whole file, which pmtiles rejects — so BANDS.md
  now says to serve it with `serve --cors`. The upload followed on 2026-11-09:
  `dev/bathymetry-20261109.pmtiles`, with both apps' env vars pointed at it.
- **Waiting on the founder:** the "Weather at" default (whole lake or the bay in view); whether a reading's
  coordinates are redacted on a public report.

### 8.1 After the merge: the restack dropped ten fixes (#100)

The founder's two hands-on passes on 2026-11-07 produced fifteen fix commits on the local
`phase-b03-skater-web` branch, *after* #98's tip. The stack was then restacked onto
`phase-b03-skater-web-4`: that branch took the When-section rework and the report-flow batch and left the
other ten behind, on a branch the notes had by then marked STALE. #95–#98 merged without them, so the dev
deployment ran the pre-test build. #100 replays them onto main.

- **The one that showed: Explore drew no map.** `maplibre-gl.css` declares `.maplibregl-map { position:
  relative }` and rides the lazy canvas chunk, so it loads *after* the app's sheet — one class against one
  class, later wins. A container asking for `absolute inset-0` returns to normal flow with its insets
  ignored, measures zero tall, and MapLibre sizes its canvas from `height || 300`: a 300 px strip at the
  top of an 840×744 pane. The map still loads, still fires `load`, still reports a viewport, so the sidebar
  list populates normally and nothing errors. Both B03 canvases carried it; the console's two did not.
  All four now take one exported `MAP_CONTAINER_CLASS`, and `MapContainer.stories.tsx` measures it in a
  browser with MapLibre's stylesheet loaded — jsdom has neither a cascade nor layout, so no unit test can
  see this. Flip the constant back and it fails at height 0.
- **Three of the ten needed a real merge**, because main had moved under them: `MapMarksLayer` had gained a
  hazard-pin *peek* (the fade under imagery) where the lost commit added the *hover plate* — both are kept;
  `LakeSidebar`'s story still asserted the credits at the sidebar foot after main moved them to the map
  chip; and `EndTimePanel`'s extra `Math.min(ms, floorToMinute(now))` was redundant once `clampToWindow`
  absorbed the minute floor.
- **Reviewing recovered commits is not reviewing merged ones.** These were written against a tree that no
  longer exists, so they were reviewed again as a batch against the main they now land on — ten further
  findings, each fixed with a test. Two were real: the returning-load hold (`BootScreen`) never escalated
  to the offline screen the way `FirstLoadSplash` did, so a load with no socket held on skeletons forever;
  and `refileToFootprintBody` moved `waterBodyId` while leaving `subAreaId`/`subAreaName` stamped from the
  lake the pin had just left, so a card could read "Mascoma — Far Bay".
- **The map palette redesign is held back as one unit** (the roadmap's deferred row). Its second half
  conflicts in nine places with the filled depth bands that landed in #98, and three founder calls are
  open. Its first half is tokens-only, so shipping it alone would add four unused keys to
  `packages/design` — a package the kit thread owns.
- **The lesson for the next restack:** a branch that is about to be abandoned should be diffed against its
  replacement by *content*, not by commit count. `git cherry` is useless once a branch has been
  squash-merged (every patch-id differs), which is what hid this; what found it was grepping main for each
  fix's own marker — `MAP_CONTAINER_CLASS`, `--size-sidebar`, `gli-boot`, `orderAccessPutIns`.

### 8.2 Latest's filter column was a segment too narrow

The founder's live test found "Great" cropped off the right edge of the Quality row. The column was
the boards' 17 rem (272 px). A `ToggleGroup` segment is `whitespace-nowrap`, so `flex-auto` cannot
shrink one below its own label — `min-width: auto` floors it at the text — and the row therefore
does not compress, it spills, which the aside's `overflow-y: auto` turns into a sideways scrollbar
nobody goes looking for. The column is now 18.5 rem (296 px).

**Chasing the number found a second thing: the web app never fetches its typeface.** The first
measurement said the row wanted 285.3 px; a measurement with the webfont loaded said 273.5. Both
were right. `--family-sans` is `Saira, system-ui, sans-serif`, and the only place Saira is fetched
for web is `.storybook/preview-head.html`. The app's root links one stylesheet, `app.css`, and
neither it, `kit.css` nor the design package's generated CSS carries an `@font-face` — so the
skater web app has been rendering in `system-ui` since B03 shipped, while every story renders in
Saira. That is why the founder's screen cropped the row harder than a story does, and it means
every measurement story in the kit has been validating a face the app does not serve. Whether the
app should load Saira is the founder's call (it is a visual change on every screen, and a Google
Fonts dependency); 296 px was chosen to clear both faces so this fix does not depend on the answer.
*Settled 2026-11-10 (founder): the app self-hosts both faces through Fontsource's variable
packages, imported by `app.css`, and Storybook now loads the same files — no Google fetch remains.*

The column and the `BootScreen` skeleton standing in for it now read one `--size-latest-filters`,
the way `BootMapPage` already shares `--size-sidebar` with the real sidebar. They have to agree: a
skeleton a different width from the page it becomes would slide the feed sideways the moment the
first query lands. `Latest.stories` measures both segment rows against the column's edge, so the
next label that outgrows it fails in the browser project instead of on the founder's screen — after
awaiting the segment's own face, because Saira loads with `display=swap` and the two faces differ
by 12 px on this row, which is the whole margin under test (Greptile, #101).

Same shape as the `--size-sidebar` widening recorded above: a row of nowrap boxes in a fixed column
is a measurement, not a judgment, and jsdom has no layout to make it.

### 8.3 The map palette: light has no headroom (#102)

The map's water and shore were Phase 01's `#3a6ea5` and `#9ecae1` in *both* modes, neither a token.
The founder settled it on 2026-11-09: a listed body is drawn in the bathymetric ramp rather than in
ice — band 0 is the water, band 0's index line is the shore — so an unchosen lake and a chosen
lake's shallows are the same color and opening a lake *reveals* depth instead of repainting the
water. Ice is left to the things that aren't water. Three things the build found:

**Protomaps' `white` earth is `#ffffff`, which is the skater light field exactly.** The map pane had
no edge against the sidebar at all; the lakes floated on the page. The land became a token,
`map-earth`, placed a fraction of the way in lightness from the field to band 0 — `MAP_EARTH_SPLIT`,
the founder's rule, and the single number the whole basemap hangs on. It was the midpoint on
2026-11-09, which put it at `#1d2022` dark and `#eff3f6` light; **the founder's live read on
2026-11-10 was that the midpoint is muddy in both themes**, so the split is a quarter and the land
resolves to `#0f1114` dark and `#f6f9fd` light — darker in dark, lighter in light. What that buys is
a map that reads as one surface with the page; what it spends is the pane's own edge, which falls
from 1.24:1 to 1.08:1 against the field in dark (1.11:1 → 1.06:1 in light). `primitives.test.ts`
derives the four literals from the fraction, so a third pass is one number and an edit to the field
or to band 0 can't quietly leave the land behind.

**The flavor has a `background` field as well as `earth`.** Protomaps keys its viewport-wide
background layer on the former, so overriding `earth` alone left light painting `#ffffff` behind
everything — invisible to every test (nothing rendered a basemap), visible on first paint and on
every pan past the tiles, in the one mode the token was added for. A background layer ignores its
source and covers the viewport: it is the first thing you see and the last thing a unit test knows
about.

**A softening sized for one palette is a hazard in the next.** The shore's zoom curve faded it to
.55 below z7 so a region of lakes wasn't a region of outlines — correct when the shore was bright
ice. Against band 0's index line on the new land it measured 1.43:1 in light and 1.71:1 in dark,
under the file's own floor, and the app opens at `INITIAL_ZOOM` 6.5 — *below* `farZoom` — so that
dim value is what the region view actually paints. The guard missed it by measuring the shore
undimmed, an opacity the region map never uses. `far` is .9 now, which is all light can afford.

**Still open.** Light's band 0 (`#dde8f0`, L 0.925) sits a hair under the field (L 1.0), so the
midpoint land lands between two near-identical values: the water reads 1.11:1 against the land, and
a mark's ground halo over water reads the same — and that halo exists under D34 to lift a pin off
whatever it lands on, which is usually water, not land. Dark is comfortable throughout (1.56 /
2.50 / 1.56). Closing it means moving a founder-signed color — light's band 0, or the land off the
midpoint — so it is a call, not a fix.

### 8.4 CI was red every evening, and it was pointing at a product bug (D243, D244)

#102 failed CI at 00:18 UTC on five tests in `GlobalSearch`, `latestViews` and `ProfilePage` — none
of them in the map-palette code that PR touched, and all five green on the laptop that pushed them.
The three runs before it, at 22:42, 23:03 and 23:10 UTC, had passed.

The cause is that the cards' clock words are calendar-based, not elapsed-based. `panelTime`'s
`daysBetween` floors both instants with `setHours(0, 0, 0, 0)`, so a fixture backdated N hours from
a live `Date.now()` falls off "Today" once the runner's clock reads earlier than N:00:

| fixture | reads "Today" until the local hour is |
| --- | --- |
| `NOW - 2 * HOUR` (the `Today` assertions) | 00:00–01:59 |
| `NOW - 5 * HOUR` (`Also from … · 5 h`) | 00:00–04:59 |

Which makes the window **00:00–05:00 UTC** — and 7 PM–midnight Eastern *is* 00:00–05:00 UTC. The
founder's working hours were the broken window, every night, on any branch. It reproduced exactly:
at 03:21 UTC only the five-hour fixture failed; under `TZ=America/Sao_Paulo` at 01:01 local, three
failed on #102's head and none after the fix.

Three things the build found while fixing it:

**The convention already existed, six times.** `lakeModel`, `reportCalendar`,
`PhoneInstrumentStrip`, `panelTime`, `profileModel` and `SignOutGuard` each re-derived "Saturday 16
January 2027 — the boards' today" as a local constant. Only the files that missed it broke. It is
now `apps/web/src/test/boardNow.ts`, and the date has to stay **frozen** rather than "today at
noon": `profileModel` asserts `dayKicker(NOW - 3 * DAY, NOW)` is `'Wednesday'`, which holds only
when today is a Saturday.

**Pinning fixtures is not enough.** `GlobalSearch.tsx:185`, `SkaterMapCanvas.tsx:147` and
`InViewList.tsx:178` each read the clock themselves rather than taking `now` as a prop, so a pinned
fixture disagrees with the component by months. Two bigger hammers were tried and rejected with
numbers: pinning the clock in `setup.ts` for every unit test failed **118** of them (the sheet's
IndexedDB, photo-pipeline and reconnect suites drive real async work that a faked clock starves),
and faking the timers rather than just `Date` cost a debounce flake in `GlobalSearch` that passed in
isolation and failed under full-suite load — the same green-here-red-on-CI shape as §8.2.
`pinBoardClock()` fakes `Date` alone, per file, only where a calendar label is asserted.

**`SkaterMapCanvas` was already faking its timers — without an instant.**
`useFakeTimers({ shouldAdvanceTime: true })` and no `now` leaves `Date.now()` on the runner's real
clock, so that file had the identical latent bug behind a fake that looked like a fix. Pinning is
the instant, not the fake, and the guard refuses to accept the one for the other.

And the flake was pointing at something real (D244): because `ageLabel` demanded the same calendar
day, a report that ended at 11 PM read "Fri" to anyone looking at 12:30 AM — ninety minutes old. It
now counts hours across midnight, with the boundary pinned deliberately in `panelTime.test.ts`
rather than sampled at whatever hour CI runs.

**A pinned fixture is not a pinned test (Greptile, #103).** The first cut of this fix pinned
`ProfilePage`'s fixtures and left the component reading the clock at `ProfilePage.tsx:73`. It went
green — because `dayLabel` treats a future instant as "Today" by design (clock skew), and a 2027
fixture is two months ahead of the present. The assertion was testing the skew branch, not "today",
and would have started failing on **17 January 2027**. Proved by moving the anchor six years into
the past, where the test fails, and again after pinning, where it passes.

Checking for others the same way turned up none: `SignOutGuard` and `latestViews` inject `now` and
hardcode their fixture instants, so they are deterministic already. It did show that four files
mix the shared anchor with hardcoded `2027` literals (`panelTime`'s `at()` helper,
`reportCalendar`, `sheetParts`, `SignOutGuard`'s `openedAtMs`) — correct today, but coupled to the
anchor's year, so moving the anchor would break them confusingly. Left as follow-up.

**What the coverage review added.** Three gaps, found by asking what the existing tests *don't*
discriminate:

1. **Nothing exercised the zone argument.** `recentReportsLabel` and `labelSlug` take a
   `timeZone` so the viewer's zone decides the day, and every test of both sat mid-afternoon,
   where New York and UTC agree on the date — so the argument did no visible work and dropping it
   would not have failed anything. Now one instant (9 PM Saturday in New York, already Sunday in
   UTC) reads `1 report Sat` with the zone and `1 report today` without. Verified by deleting the
   `timeZone` pass-through: both new tests go red.
2. **The 25-hour day.** On the Sunday the clocks go back, two reports a full 24 hours apart share
   a local date. The labels group by date, so both count — `2 reports today` in New York, `1` in
   UTC, from the same two instants. A 24-hour window would have split them silently.
3. **The clock-skew branch, pinned on purpose.** `dayLabel` reads a future instant as "Today",
   which is deliberate for a fast device clock and is also exactly how an unpinned test looks
   pinned — the ProfilePage trap above. Pinned now in `panelTime.test.ts` with that failure named.

And the static guard got a dynamic half: CI re-runs the web unit project in a zone **computed from
the current UTC hour** so local time is always ~01:00, inside the window that broke #102, instead
of hoping a run lands there. 35 s, and verified to catch the original bug: restoring
`latestFixtures`' live clock turns that step red at local 01:46.

**What the dynamic half found nine hours later (2026-11-10).** The step above went green on its own
PR at local 01:57 and then turned main red at `f5d070a0` — on two `accessModel` tests neither #103
nor #102 touched. The cause is a *second* way a clock word goes wrong, and it is not the live clock
this section is about: `ACCESS_NOW` was a fixed UTC instant, and `accessModel` calls `reportWhen`
without a `timeZone`, so the weekday is formatted in the **runner's** zone. `Date.UTC(2027, 0, 16,
16, 52)` is Saturday in Hanover and Sunday 3:52 AM at UTC+11, so `reported Thu` read `reported
Fri`. It predated the anchor; #103 pointed the fixture at `BOARD_NOW_NH` and so carried it
forward. The fix is one line — the local-parts `BOARD_NOON`, per D243's amendment — and it was
verified in six zones from UTC+14 to UTC−11.

The lesson is about the probe, not the fixture. **One zone per run cannot show both classes**, and
which class it shows depends on the hour CI happens to run:

| Zone | Picked when | Live clock (class 1) | Date-line shift (class 2) |
| --- | --- | --- | --- |
| UTC−3 (`Etc/GMT+3`) | CI at 05:00 UTC | caught | **missed** |
| UTC+11 (`Etc/GMT-11`) | CI at 14:00 UTC | caught | caught |

#103 merged at 04:57 UTC and drew UTC−3, which shifts no dates at all; the push to main ran at
14:03 UTC, drew UTC+11, and failed. So the step now runs three zones: the computed 01:00 one for
class 1, and `Etc/GMT-14` / `Etc/GMT+11` — UTC+14 and UTC−11, which bracket every real zone — for
class 2. Both brackets are load-bearing, and each was shown to be: with the bug reintroduced, the
16:52 UTC instant fails only at UTC+14, while the mirror case (a 02:00 UTC Saturday) fails only at
UTC−11. Three runs, about 105 s.

### 8.5 A theme switch crashed the app: readiness is state, the map is a ref

The founder's live test: in light mode, pick **Dark** from the account menu and the app lands on the
crash screen. Pressing either *Try again* or *Reload the page* completes the switch, so the theme
itself was never the problem — the transition was, exactly once.

A theme switch re-creates the MapLibre instance (the basemap style is built per flavor; `useMapCanvas`
has done it that way since A02) and the skater canvas derives `palette` from the same flavor. So one
render changes both, and the paint effect that follows `palette` has its dependencies changed in the
*very commit* where the shell's cleanup removes the old map and the shell's body builds the new one.
That effect gated on `mapRef.current` and `loaded` — and those two disagree in that window:

- `mapRef.current` is mutated *during* the commit, so by the time the effect body runs it is already
  the new map, whose style has not loaded.
- `loaded` is React state, so the body reads the value from the render that scheduled it: `true`,
  about a map that no longer exists.

The guard therefore passed and `setPaintProperty` landed on an unloaded style. MapLibre's
`_checkLoaded` **throws** there — `Style is not done loading.` — rather than no-opping, the throw came
out of a passive effect, and `Sentry.ErrorBoundary` turned it into the crash screen. A retry re-rendered
after `load` had fired, which is why both buttons "worked".

The fix is one accessor, `MapCanvas.liveMap()`: the live map if its style can take a write, else `null`,
with readiness held in a ref the same commit updates so it can never be stale about the map it answers
for. Every imperative effect in all four canvases now gates on it — a style write is never guarded by
state — and the accessor *replaces* `loaded` in their dependency lists rather than joining it: it takes
a fresh identity whenever readiness changes, so listing it alone is what re-runs them (and so re-applies
the whole spec) once the new map is ready. `loaded` keeps only the job it is safe for, the React gate on
what *renders* over the map.

Readiness itself is keyed on the loaded map rather than on a boolean, so a `load` that ever landed in
the same React batch as the teardown's reset cannot settle back on `true` and leave the accessor holding
its old identity — which would hand the new instance no spec, no filters and no sources, silently. Two
instances are never the same object.

The admin lake editor had the same pair one layer out: it handed `useImageryReveal` `mapRef.current` and
`loaded` as props, and that hook adds and removes its own source and layer. There the two disagreed a
commit later rather than sooner — the render that saw `loaded` drop also saw the *new* map in the ref, so
the reveal's teardown ran against the instance the shell had already removed. It takes `liveMap()` now,
which is also what leaves `loaded` with no imperative caller at all.

**Why no test caught it:** `SkaterMapCanvas.test` already had *re-applies everything on a theme switch*,
but its fake map's `setPaintProperty` silently no-opped on an unknown layer, so the one call that
mattered was swallowed. The fake now models `_checkLoaded` — every style write throws before `load` and
after `remove` — and that existing test fails without the fix. `mapCanvas.test` pins the contract
itself: across a flavor change a caller is handed `null`, never the new map before it has loaded.

The general shape, worth remembering past this phase: **a React-state flag is never a safe guard for a
ref that the same commit rewrites.** Where a ref and a flag describe one object, the flag belongs in a
ref beside it.

### 8.6 What §8.5 cost the winter imagery, and two CI reds that were nobody's diff

Greptile's read of §8.5 found the one place where publishing `null` is not the same as publishing a
map nobody may write to. `useFreezeUpFrame` keeps its lanes — a raster source and layer per date —
in refs that deliberately **outlive** the effect that mounted them, because tying a lane's lifetime
to a cleanup is the remove-then-add shape that blanked the map. Its own comment named the contract:
*"a map that is genuinely re-created arrives here as `loaded` going false, which the reconciler
already handles."* It did handle it — by dropping every lane — but the first line of the reconciler
was `if (!map) return`, so once the shell stopped publishing an unloaded instance, a re-created map
arrived as no map at all and that was the single path that *kept* its bookkeeping. The replacement
map then matched the unchanged frame key against a lane recorded on the dead instance, `show()`
found no layer there and returned, and the February photograph was simply gone until the skater
scrubbed to another date. No error.

`drop()` now takes the map optionally and the drop-all branch covers `!map`: with no instance to
take a lane off, forgetting it is the whole job. That is the same correction as §8.5 one level up —
bookkeeping about an instance is only true of that instance.

**The red CI on #104 was not #104's.** Two tests on main fail on a loaded or oddly-zoned runner, and
the second was hidden behind the first (the time-zone step runs three zones in one loop and stops at
the first non-zero exit):

- `GlobalSearch`'s *once per query* asserted an analytics **effect** immediately after a `findBy*`.
  Testing Library's `asyncWrapper` turns the act environment *off* for that wait, so the debounce's
  state update commits outside `act` and React flushes its passive effects in a scheduler task that
  the single `setTimeout(0)` drain after the wait is not guaranteed to outlast. Pure load decides
  it: green alone, red under a full suite, which is why it hit the normal step here and the
  zone-shifted step on main. It waits for the event itself now, then holds it to one across a
  further render of the same term — stronger than what it replaced, not weaker. `pinBoardClock`'s
  comment blamed fake timers for this; corrected, since leaving them real never fixed it.
- `sheetSlotFills` anchored its fixtures to 16:52 **UTC** while `PhotoSorter` groups a pool by each
  photo's **local date** and its line names the result ("on two lakes" against "over two days"). On
  a UTC+9 runner that instant reads 01:52 local, which put the 3-hours-ago photo on the previous day
  and changed the copy. It is `BOARD_NOON` now — the zone-naive constant `boardNow.ts` prescribes
  for exactly this, with half a day of headroom either side.

Both are the same lesson as the one above in a different register: a test that reads a clock, or a
flag, from somewhere other than the thing it is asserting about will be right until something else
decides the timing.

### 8.7 The resend property's red was the model; its neighbors found a second tab

CI's third web run on an unrelated server-only PR failed *only ever sends what the author pressed
Post on* (seed 1236490619, path `21:3:12:16`): pick a photo, the browser drops its blob, pick a second,
a send fails offline, a visitor reloads, the author comes back, the connection returns. The model
said the first photo was lost for good, so the Post must wait; the store had it waiting to send.
The rule is the store's header (§5's resend, built at Review 3): a resend goes out only while the
author still wants exactly what they pressed *Post* on, and a restore that **lost** a photo disarms
it. Nothing was lost. Picking the second photo changed the claim, and the reconcile writes every
claimed photo the tab still holds (`sheetPhotos.reconcile`), so the dropped blob was back before the
reload and the restore found both. The model was too strict; it now clears its lost-blob flag on
that rewrite and checks the restore's own count against it. Zone and hour play no part — the seed
replays the same failure in every zone, and the random seed is the only reason it surfaced on that
run.

Walking the rule through its neighbors — a visitor at the reconnect, another account signing in on
the tab (and while the resend is out), a lapsed session and the author's return, the sign-out,
blobs lost before and after the failed send, an edit since, the tab reopened — found the store
right in each, and one gap: **two tabs**. They share the record, not their memory, so an edit made
in another tab left this tab's resend armed with the old words, and the server's idempotent create
would have kept those and silently dropped the edit; a draft thrown away in the other tab would
still have gone out from this one. A `storage` event now disarms the resend unless the record still
says armed for this draft and this account (another draft of the same author's, started in the
other tab, leaves it alone). It reads what the other tab wrote (the event's new value), not the
store, which a write of this tab's own could have overtaken. A send already out when the change
lands comes back disarmed too: its refusal no longer re-arms the resend, and it leaves the record as
the other tab wrote it unless the create went out, whose lock a reload must find — and so do the
checkpoints the send saves on its way. A reload still reading its photos back when the other tab's
change lands returns the words without the resend. Disarming sends nothing; *Post* stays the
author's to press.

Every property in `sheetStore.properties.test.ts` now runs four pinned seeds (the first is this
one) and one random seed on every build, the same policy as `erasure.test.ts` (B01 §12.8);
`SHEET_PROPERTY_SEED` replays a seed and `SHEET_PROPERTY_RUNS` widens the run, locally. The model
still cannot see a sign-out in one tab reaching the other through Clerk (only the record's change),
two tabs editing the same draft at once (the record is last-writer-wins, as it was), a send already
in flight when the other tab's change lands (named cases in the same file cover it), or a blob store
that fails while a lost photo is being rewritten. The other fast-check suites in the web app pin no
seed (listed in the PR).

**Open, for the founder:** the record is one slot per browser, last writer wins. A draft waiting to
resend in one tab, while the author starts another draft in a second tab, stays armed (a different
draft is not a change to this one); when it goes out, its refusal writes it back over the second
tab's draft, and its Post clears the slot and every stored photo. The same happens today when the
author presses *Post* in the first tab. It costs a draft's stored copy, never sends anything the
author did not press, and predates this fix; the cure is per-draft records or one tab owning the
resend.

### 8.8 A lake's X removed it, and the photo sort put it back

The founder (2026-11-15): the X on a lake's tab didn't remove it, so a tab opened by accident could not
be closed. The X did remove it — `removeLake` takes the Report out and moves its photos to the Post's
pool, unplaced, as the dialog says — and then `PhotoSorter` opened it again. The sort remembered only
the ids the pool held, so a removed Report's photos looked new; it looked their place up and laid them
onto a tab for their lake and day. Every lake whose photos have a place came back, which is every tab
the sort opens on its own. The sort's memory now notes every photo the sheet has shown on a Report
(`photoSort.openSortMemory` / `photosToSort`): a photo is sorted once, when it first reaches the pool,
and a removed lake stays removed across closing the sheet and reloading — unless the author picks a
new photo there, which opens a tab for that photo alone.

The class, checked: a removed lake's photos go back to the Post, where the day's rule may put one on
another lake already on the sheet whose visit holds its time (`removeLake`'s written design, unpinned)
and the rest wait in the pool, which the flush refuses until each is placed or left out — so none
posts as a Report of its own, and the dialog now says exactly this; removing the only lake starts it over on *Which lake?* with its photos kept; a photo's X and
its menu's *Leave out* release the file only once the sheet has taken the removal (a sent Post refuses
it, and the photo kept its record but lost its file). `sheetRemoval.properties.test.ts` drives picks,
removals, reopens and reloads against the real store and blob store, on the shared seed policy now in
`sheetStore.propertyRuns.ts`; with the fix taken out it fails on the founder's sequence.

### 8.9 A track after the lake, and a caret that says its minute

**No track could be added once a lake was chosen** (founder, 2026-11-15). The console B03 replaced drew
*+ Add your track* on the instrument, and board 5.1 draws *Add your GPS track* at the end of the map
key (9.8 in the phone's strip); the re-skin mounted the GPX import only on the *Which lake?* card, which
gives way to the instrument the moment a lake is picked. `AddTrack` puts the same import back on the
instrument and the phone strip for every create Report without a track — a second Report, after a
failed send, after a reload — behind the same `gpx-import` flag. The docs seed a track's lake and
times only where the sheet is blank (`seedFromTrack`) and do not say what a track that disagrees should
do, so the conservative reading: a track on another lake, off every known lake, or from another day
than the author's chosen end is refused with a sentence and not linked (`trackRefusal`); the author's
lake and day stand and nothing is re-sorted. The track stays in their activities (the server ingested
it to resolve its lake). At the time Garmin was not built anywhere — the card and Settings said *Coming
soon* (D24) — so there was no Garmin connection to restore, before the lake or after. *(2026-12-27, D511: a
track that disagrees is no longer refused; it starts its own report, and the one it was given to still stands
(`reportForTrack` in place of `trackRefusal`). Several files make a report each, a refusal is a toast, a track
lands on its report whatever is on screen by then, and Post waits for files. A connected watch's skates are
offered beside the file, by the same rule. 2026-12-28: the same skate from a file and a watch, or from two
devices, is one report (`isOnPost`), and leaving the page while a file is on its way gets the browser's own
question.)*

**A dragged caret read "END …" until it settled.** It now shows the minute a release would save, by
core's `caretLabel` — the settled caret's own rule, in the lake's zone — in a fixed box of tabular
figures; each caret is a slider with arrow, page and Home/End steps and an `aria-valuetext`.

### 8.10 The phone round: everything a laptop does, on a phone (D507)

The founder (2026-12-25), before advertising the web app to the whole community: a phone must show and
do everything a laptop can, on every skater page. Staff pages were out of scope. Agents walked each route
in Playwright from 320 to 1440 px wide, in Chromium and in WebKit, comparing what each width shows and
lets a person do; others fixed what they found; fresh ones, who had seen none of it, tested again.

**What was out of reach, and is built:** marking a place on the map while writing a report (`PlacingFrame`,
a full-screen map, where the sheet used to say "on a wider screen"), a put-in or lot, and a photo's spot;
drawing and adjusting a hazard by touch; the winter and summer imagery; Settings, now a list whose sections
are pages; reading a card with its spot still on the map above it.

**What a phone changes everywhere.** Touch sizes come from tokens, on the skater's pages only: 44 px
buttons, 16 px text in fields, so iOS doesn't zoom in. A phone on its side counts as one, by its height and
its pointer. Back closes what is open before it leaves a page: every kit overlay shares one history entry (`lib/backStack.ts`). Popups, dialogs
and toasts keep clear of the tab bar.

**The founder's calls on the day:** no list of lakes in view on a phone (filters will take its place); New
report starts with search, then devices, then photos on a phone; New report fills in the lake being looked
at, at every width, and a draft already begun wins; photos open full screen in a viewer rather than a tab.

**Bugs it found on a laptop too:** a card's Flag and Delete dialogs opened under the map; a photo with a
place could be put on the wrong lake; a hazard page drew itself again without end; a lake id that names no
lake crashed New report, and a stored draft holding one crashed it on every load; and *Remove* was drawn on
everyone's launch photos, over the middle of the picture. The last round of testers found four more: Back
while drawing a hazard area crashed the app; *Add a report* on one lake opened an unfinished report about
another without a word; a hazard begun inside a report and never posted left no sign that it hadn't gone;
and photos taken at another lake joined the report that was open and set its end time, on a phone.

The last tester's walk found three more, at every width: search filled its page with inactive namesakes
before it ranked the active lakes (now read apart, from the library's rows, `activeBodiesNamed`); a report
with no title or story said no day; and no date said its year, so last winter's *Dec 24* read as
yesterday's (`yearIfOld`, past 183 days, on the phone app and in accident emails too).

**Words typed and not sent** (a comment, a reply, an edit, a flag's note, a support message, feedback, a lake
request's note) are kept in memory for the tab, for the person who typed them (`skater/unsentWords.ts`). A reload loses them, on purpose: they are private.

**Pins stay on their lake (D508).** A tester put a hazard beside a highway, and the founder ruled the same day:
a hazard is on the water, a put-in is on the shore, and parking is where the cars are. The web, the phone
app and the server ask one rule in core. Launches imported from OpenStreetMap were stored where the map
has them, up to 30 m off the shore, and are not moved by this.

**Known and left:** the same draft open in two tabs keeps only the last one's words; and Chromium can, about
once in sixty random runs of presses, leave the address on another page than the screen (an address
replaced within a few milliseconds of a Back).

**Only a real phone can prove:** the keyboard over a field, autofill of an emailed code, swipe-back, pinch
in the photo viewer, and Google and Apple's own sign-in pages.

### 8.11 Closing a new report asks what to do with its draft

Closing kept the draft on the device and said nothing. The founder (2026-12-28): "I think I'd like to ask,
rather than just assuming the user knows/expects their draft to be saved. That way they can elect to have their
draft discarded so they return to a blank slate if they want."

- **×, Esc, Back, Forward and a link away ask** when a new report has something in it, a GPX file still being
  read for it included: *Keep draft*, *Discard* or *Keep writing* (`KeepDraftDialog`, `leaveAsks`). A held link or
  Back goes on once it's answered. An untouched sheet closes without asking, and so does one whose Post is on
  its way out. *Save it for later* has already answered.
- **Discard is Cancel's discard**: the draft, its photos and its stored copy go, `report_sheet_abandoned` counts one
  with anything written in it, and the next open is blank. A file on its way ends there: one not yet sent isn't, and nothing more is said of
  it, nor of a watch's skate being started (`isWanted`). So Cancel asks its own question over a file on its way
  too, with nothing else in the report (`sheetHasWork`).
- **What discarding doesn't undo is said**: a Post that may be up, open water or thin ice already on the map. So
  is what keeping doesn't cover, photos this browser wouldn't store.
- **With nowhere to keep it**, an edit or a draft the browser refused to store, the question is still *Leave
  without…?* For the draft, *Leave* now does what it says: it used to stay in the page's memory and come back.
  A draft whose latest change the browser refused counts as not stored, where the sheet went on saying *Saved*.

A reload still asks nothing of a stored draft, which it brings back.

---

### 8.12 Thirteen fixes to reporting a skate, after watching people do it

A usability session on 2026-12-28 and 29 had people report skates on the web, on a laptop and on a phone. The
founder picked thirteen of what it turned up for one PR. No schema change.

**The hazards a report tells.**
- One drawn from the report carries the day it was seen and fades from then (D515), and isn't offered to the same
  report a second time by *You flagged hazards here*.
- Its author can take it back from its page (D516).
- On a phone *Post* comes up where *Done* was. For 600 ms it ignores a press, so a double tap on *Done* can't
  publish. It is never disabled, so a keyboard or a screen reader can land on it from the start.
- *Post* names the kind. A spot's size is its width, where it was half that. A cluster counts people, not pins.
- Every refusal in the form is a toast (D268), where only a limit's was.

**The report itself.**
- A thickness typed as `3 1/2` is read, and said back as a number. What can't be read is said to be so at the box,
  and *Post* goes back to it rather than dropping it (`thicknessEntry.ts` in core).
- Changing the day moves the start with the end. The calendar, the times offered and *Post* agree on the seven
  days, to the minute.
- A thickness taken at a tapped point says it was at one spot, in the group email too.
- What was found at a parking lot shows on the report, on *Getting there* and in *Edit*. It had been stored all
  along and shown nowhere, except at a lot that serves several lakes: there it was refused, and lost, unless the
  report's lake was the lot's first.
- Refusals are sentences. They used to name the field.

**The map.** On a phone a tap among crowded marks opens the nearest one, and a wheel, a drag or a pinch that
begins on a mark moves the map (D517).

**What the build found.** The pins a report's own answers make were dated by the posting as well, so they were
fixed with the drawn ones. With real days on hazards, a crossing written up on the fourth day would have gone up
already expired; *Post* now says so.

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list).

**Only a real phone can prove:** a pinch with both fingers on marks, a double tap on a put-in, a long press beside
a mark, and a double tap on *Done* while drawing a line.

### 8.13 The second round: what the first left

The founder went through what §8.12 had left and answered it (2026-12-28 and 29). One PR on the web, the server
and the phone. Three new optional fields, with no index and nothing to migrate: `reports.parkingAreaId`,
`hazards.drawnInReport` and `hazardConfirmations.stillThereAt`.

**Hazards.**
- An answer that one is gone doesn't make it look freshly seen, and doesn't hurry it either (D518).
- The ones a report made follow its day, on a post and on an edit, and so does the spot where someone went
  through. What waited on a phone fades from when it was marked (D519).
- A day they can't have is a toast on *Post* and on *Save changes* (D268), and nothing else in that edit lands.
- *Post* goes by when a finger landed, against when *Post* was drawn. §8.12's 600 ms counted from when the tap
  was handled, and in a slowed phone browser 4 double taps in 13 still got through.
- In the report's and the hazard form's own maps, a drag that begins on the key moves the map (D517).

**The report.**
- A thickness box reads `3-4` and `4+` (D520), and what's typed goes along between *A number*, *A range* and
  *Pokes*, read or not. The group email and *Edit* say where a reading was taken.
- The parking lot is kept (D521). A put-in kept private no longer sends which launch it was.
- The lake a track is on can't be changed, and lakes say their towns (D522).

**The phone** reads fractions and ranges, keeps text it can't read until it's put right, and moves the start with
the day, in the picker's two steps on Android.

**What the build found.**
- Dating a hazard by when they got off the ice made one put up at eleven look seen at three. It takes the earlier.
- An author who lost hazard posting after drawing one had a report that could never post: its own hazards attach
  by themselves, with nothing to untick.
- Choosing another lake, or discarding, said nothing of a hazard already on the map. Both do now. The phone's
  words said there was no way to take one down, which D516 had ended.
- Reading an unreadable end of a range as blank stored half a range nobody typed.

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list).

**Not tried:** any of it in a signed-in app, or the phone's screens on a device. On a real phone, look at the
double tap on *Done*, and a drag from the key in the report's map.

### 8.14 The third round: what stood in the way of a correction

What §8.13 left, and what people driving its build in a browser found (2026-12-30). One PR, nearly all of it the web
form; the server is untouched. A draft keeps three new optional things, and one kept before this opens as it did.

**The report.**
- *Remove track* takes a wrong GPX file off, unlocks the lake and keeps the answers (D523). Taking a lake off a
  post says its track goes too, lists only answers there are, and says that photos stay.
- Times stay as they were given, and one that can't be holds *Post* and says why (D524).
- What was typed for a thickness is kept as it was meant (D525). A range's two ends typed backward are caught at
  the boxes.
- What we set for them looks it, and says why truthfully (D526).
- What *Post* still needs is said only while it's still true.
- The author's own report says when others aren't shown where they got on or parked.

**The maps.**
- A drag or a wheel that begins on the drawing bar, a mark or the compass ring moves the report's and the hazard
  form's own maps (D517). Two quick taps there don't zoom.
- Two quick presses of *+* are two steps, on every skater map.
- The second tap of a double tap on a hazard never opens its neighbor.

**Every two-press remove**, in the app and the console, says when its three seconds ran out: "Nothing's changed.
Press twice to confirm."

**What the build found.**
- A retried *Post* put back a track that had been removed since the try that failed.
- What remembers a tap on a mark can't live with the marks: the page it opens takes them down and puts them back.
- Half a second isn't enough to call two taps a double on a busy phone, so one up to 1.2 seconds later counts when
  the map has moved between them.
- With the end moved after a day was picked, a start could be left a day behind: 25 h 30 of skating under a tab that
  read "2:30 PM–4:00 PM".

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list), with what a Garmin draft
now shows, in its own words.

**Not tried:** any of it in a signed-in app or on a device. On a real phone, look at a double tap on two hazards
close together, and a drag from the compass ring.

### 8.15 Which hazard is which, and which report it came with

The second usability session's worst findings about hazards, built overnight on 2026-12-30 for the web and the server.
Three new optional fields, with nothing to migrate: `hazards.fromSighting`, and on `hazardConfirmations` `answeredAt`
and `fromReport`, with an index of its own (`by_from_report_and_user`, only ever read by exact values).
D527 to D531 are the builder's calls. The founder has kept three as built, to see how they go: two marks for two
kinds on one spot, a hazard added in *Edit* being public at once, and *Confirm that one* going with a report that is
thrown away.

**On the map.**
- Two hazards of different kinds, or that someone said are different, each keep a mark and a page. Marks almost on
  top of each other stand side by side (D527).
- The lake's list, the hazard's page and the counts behind an alert group pins by one rule (`clusterDuplicates`).

**On the hazard's page and the lake's list.** One sentence says who marked it and who confirmed it, and a hazard seen
again says when it was last seen and whether only its author did, by the day, the same in both places. Whoever answers
that it's gone is told they were heard, and that the marker stays until another skater agrees (D528).

**The hazard form** asks when it was seen, asks its question where *Post* was, and says when it's on the map (D531).

**The report.**
- "Still open" about a lead drawn in the same report files no second one, and an answer taken off takes its hazard
  down (D529).
- The page names its hazards. *Edit* lists them, adds one, and takes one back (D530). One taken back
  from its own page leaves the draft too, so *Leave without posting?* stopped saying it was on the map.
- *Confirm that one* is the report's answer, dated by the report's day and moved with it (D530).

**What the build found.**
- The map's groups let a third pin stand in for two that were said to be different, so the rule is asked of every pair.
- "Different" was remembered against one pin only, and its neighbor of the same kind could take the new one in.
- A group read as healing when one of its pins did.
- A crossing posted on its own with a day past its three went up already expired. It is refused.

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list).

**Not tried:** any of it in a signed-in app or on a phone. The new pieces were looked at in Storybook. On a real map,
look at two marks a few meters apart, zoomed out and in.

### 8.16 The map tools: drawing, placing and changing what's drawn

The founder, on how a pro marks several readings and hazards in a row: "Let's make the map-editing tools super
robust and high-quality!" One PR on the web, over the usability session §8.12 came from. No schema change.

| | Before | Now |
| --- | --- | --- |
| **Spot** | tap to place, *Move on map* to place again, size in steps | also drag it, and pull its edge for any size from 5 to 400 m |
| **Line** | add at the end, take back the last point while tracing | drag, add between or take out any point; move the whole line |
| **Area** | drag and add corners once closed; take back a corner only while open | the same as a line, open or closed; closes only when told to |
| **Shore** | two taps, then start over to change either | drag either end; the first end shows where it landed |
| **Undo** | while tracing only | one change at a time, before and after it's finished; *Redo* |
| **Keyboard** | none | place, move, add, take out, size, undo |

**What each tool does now** is D532 (the parts of a lake), D533 (a tap is a spot), D534 (the editor), D535 (where
you're standing) and D536 (short stretches of shore, and crossings). Beside those:

- **Size in words.** "About 1,200 ft long, through 5 points." Feet to half a mile, then miles, and a scale bar.
- **Names.** The maps a report, a hazard and a photo are placed on write the coves, bays and islands the lake's page
  writes (`placeNameLayers`), and the form says which bay a drawing is wholly in.
- **A bay's own page marks, names and frames the bay.** The shading was every *other* mapped bay, so with one
  other mapped, that one looked chosen. It is now the lake's water less the bay (`waterOutsideBay` in core). A card
  opened over a lake still never moves the camera.

**What the build found.**
- An area closing by itself was the engine's own rule, 40 px about the first corner *and the last*. That, and a drag
  that couldn't start while the map was listening, is why the form has an editor of its own.
- Corner handles overlap at a finger's size, so what a press meant goes by where it landed, not by whose handle was
  on top.
- `useMapCanvas` builds another map when the box it opens on changes, so a bay is framed after the lake's map is up.
- The end of a stretch of shore was a half-width out past where it was marked, on both ends.
- Joined with §8.14 and §8.15: a step back or a corner moved takes down *Is that the one you mean?* like any other
  change to the drawing, and a handle is the map's to wheel and pinch, and never to zoom with two taps (D517).

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list).

**Not tried:** any of it in a signed-in app or on a phone. On a real phone, look at dragging a corner beside
another, a second finger down in the middle of a drag, a long stretch of shore dragged by its end (each step works
the band out again), and *Your location* on the ice.

### 8.17 What the report says, kept true and kept whole

The usability sessions' findings about what goes into a report and what it says once it's posted, built overnight on
2026-12-30 for the web and the server. D538 to D542 are the builder's calls, for the founder to look over.
`bodyLibraryRows` has two new optional fields, `towns` and `placeText`, and a second search index, `search_place`;
a thickness has one more method, `told`; and the access alerts' `by_report` index now carries their status.
One thing has to run after it ships, on dev: `bodyLibrary:backfillAll`, so lakes are found by their towns (§8.23).

**The report.**
- Looked-up weather follows the day and hour; weather the skater gave stays, and is said to be theirs (D538).
- What was found at the launch follows the day, and can be changed in *Edit*. The line for the next skater is never
  cut (D538).
- The posted report leads with "Got on at State launch". When its author keeps the put-in off the report, nobody but
  them and staff is sent it, by name or by id. Staff are told: "The skater keeps this off their report."
- *Told by someone else* (D539).
- Someone went through: the report says where, and asks what they had with them (D542).

**The sheet.**
- *Change lake* keeps the answers (D540). A track or photos that start their own report say so and can come back
  (D541).
- **Finding a lake**, in every search box: its name with its town or state, or its town alone. A state alone lists
  nothing. Which lakes come first is §8.23's. The sheet's list shows six, then up to twenty when asked.
- ***Use the lake I'm at*** is a row under the search before anything is typed, wherever the browser can say where
  they are and hasn't refused (founder, 2026-12-30). Nothing reads the position or sends it until that's pressed. It
  goes once, rounded to about 100 m, to look up which lake that is: the sheet's one place where they're standing
  leaves the browser (D535). The lake is a row to pick, not picked for them. None near says so there, and no position is a toast.
- **After sunset**, the end times on offer cover the day: the last half hour of light, late morning, one between, and
  on a phone "now" as well. A phone then shows four times where the rule was three (founder, 2026-11-07): one must be
  the morning, and "now" can't go without taking the guess away for good.

**What the build found.**
- A lookup already on its way for the old hour would have landed on the new one. It is checked against the report's
  hour when it lands.
- "Pleasant Lake NH" searched every word against the name, so it found nothing. A town can't be matched after the
  search, since the search reads a fixed number of rows. It has to be in the index.
- A row has its towns from its next refresh. On production the nightly repair reaches every lake in about a week; on dev
  nothing does, so it has to be run once (§8.23). Until then it is found by
  name and state, and a town typed for another lake of the same name doesn't hide it.
- The report's own reads took its first 32 alerts and then dropped those taken back, so a report edited often would
  have lost what still stood. The index skips them now.
- A report corrected to a day after someone confirmed what it found ran on their older word, and could have come down
  weeks early. The clock runs from whichever is later.
- The lookup of which lake a point is on wrote that point in the server's log whenever its read stopped early, for a
  person's position as for anything else. The line no longer says where.
- The search is public and ranks by every split of what's typed, so a pasted page could have held the server. It reads
  the first 120 characters.
- What was found at a launch the author keeps off the report is still public under the lake's *Getting there*, with no
  name on it, as it was before.

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list), with what a Garmin draft
now shows, in its own words.

**Not tried:** any of it in a signed-in app or on a device. The note about a moved track, the accident, in the sheet
and on a report, and *Use the lake I'm at* were looked at in Storybook; the rest has only its tests. On a real phone,
look at the row of end times in the evening, and press *Use the lake I'm at* at a lake.

### 8.18 A posted hazard can be moved, and a crossing goes with its ridge

§8.16 left two things: a drawing couldn't be changed once it was posted, and a crossing was left standing when its
ridge came down. One PR, backend and web. Two optional fields on `hazards` (`crossesHazardId`, `reshapedAt`) and an
index of its own (`by_crosses`, only ever read by exact values); `contentRevisions` takes a third kind of row. **The
backend goes first:** the web asks queries it doesn't have yet.

| | Before | Now |
| --- | --- | --- |
| **A hazard in the wrong place** | take it back, mark it again | *Move or redraw it* on its page, for a day, until anyone else has had a say (D543) |
| **Its age** | starts again with the new mark | stays (D544) |
| **What a moderator sees** | one mark withdrawn, another posted | *Edit history*: when, from where to where, how far (D545) |
| **A ridge taken back, hidden or healed** | its crossing stays up | its crossing leaves the map with it (D546) |
| **A ridge moved** | — | its author's crossings go along, or come off where it left them (D547) |
| **A crossing put near a ridge** | on it when tapped close; wherever it was dropped when dragged | on it either way, from a finger's width off (D536) |
| **An answer on a crossing** | *Still crossable* | *I got across here* (D546) |
| **Taking back what others confirmed** | offered, then refused | not offered, and the page says why (D543) |
| **Taking back a ridge another skater crossed** | it came down | it stays up, and the page says why (D546) |

**One editor.** What *Report a hazard* knew about drawing on a lake came out of it (`usePlacing`, `HazardMapSheet`), and
both forms use it. Changing one that's up keeps its own draft, so it can't take the place of a hazard half drawn.

**What the build found.**
- A stretch of shore is stored as an area of up to hundreds of points. Past sixty, their handles are on top of each
  other, so one like that is moved whole or drawn again; and an area in two pieces, or with a hole, is only drawn again,
  with its old mark left on the map to go by.
- A hazard drawn as one with a neighbor's, though never folded into it, counted as joined: moving it would have lowered
  how many people that mark says saw it. §8.19 ended that kind of drawing as one, and this went with it.
- A crossing past its time comes back when somebody says they got across, so one goes along with its ridge even then.
- The lake's list puts old marks behind a button, and would have hidden a ridge while showing its crossing.
- Of two handles closer together than a finger, the one drawn last took every press. The nearest middle takes it now.
- A small spot's size handle stands outside its edge, and pulled inward it made the spot bigger.
- A line made a spot is its first point, which can be off the map in view: the map goes to it.
- Two quick clicks a few pixels off a handle zoomed the map. Right beside one they don't; clear of them all they do.
- Backing out of the crossing asked to discard "this hazard" just after the ridge had gone up. It asks about the
  crossing, and says the ridge is on the map.
- The form counted the crossings that would come off by distance alone, and the save also takes off one that would end
  up on land. Both now ask the same function.
- Two people's marks of one ridge are drawn as one, and the longer can be the one folded in. A crossing out on its end was
  measured against the other's line alone, found too far off, and left tied to nothing, so it stayed up when a moderator
  took the ridge down. The editor and the server now measure against every line the ridge is drawn from.

**The biggest save, on a throwaway backend (2026-12-30).** A local, anonymous Convex with the real limits, never dev. The
lake was made to be the hardest one a save can meet: an outline of 10,755 corners with 27 islands, 14 bays, 300 other
hazards up, and the full 1,000 patterns of past hazards. The ridge was 4.8 km long and at the 500-point cap, with 25 of
its author's crossings, the most one save moves.

| | Limit | Save the moved ridge | Take the ridge back |
| --- | --- | --- | --- |
| **Documents read** | 32,000 | 1,622 | 2,387 |
| **Index ranges** | 4,096 | 114 | 243 |
| **Documents written** | 16,000 | 55 | 158 |
| **Read** | 16.8 MB | 3.7 MB | 5.1 MB |
| **Written** | 16.8 MB | 0.3 MB | 0.35 MB |
| **Time** | 1 s | 0.24 to 0.58 s | 0.08 to 0.19 s |

The times are the backend's own, on a laptop busy with other work. The save's are 27 saves in a row under the real 1 s
limit, on three shores (a corner every 5, 15 and 30 m) and from 60 m off the shore to 15 m. All 27 went through.

- **It didn't start there.** The save read the lake's bays once for the ridge and again for each crossing, and with 14
  detailed bays it read past 16.8 MB and failed. It reads them once now, and a test holds that lake.
- **Near a detailed shore it took up to a second**, and twice went over. Cutting the ridge at the shore was tried against
  the whole outline when a cut-down piece of it would do, and the overlap was worked out twice. Posting a hazard cuts it
  the same way, so posting gets the same help; it wasn't timed again after the change.
- **One past each edge is refused in our words, with nothing changed:** a 26th crossing (the ridge can't be moved, and
  can still be taken back), another skater's crossing (one, and 200), and a 1,001st pattern (neither).
- With 26 crossings, taking the ridge back takes 25 with it. The last stays on record, and is off the map with the ridge.
- No limit of ours was lowered.
- **Neither column changed with folded ridges.** A crossing is measured against every line its ridge is drawn from, which
  reads those marks once more when it's posted or moved: 25 of them at the 500-point cap are 25 documents and 0.26 MB. A
  ridge others are folded into can't be moved or taken back at all.

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list).

**Not tried:** any of it in a signed-in app or on a phone. On a real phone, look at dragging a posted ridge from its
page, a stretch of shore opened again, Back out of a half-made change, and a ridge moved with a crossing on it.

### 8.19 Which hazard is which: what the first round left

A check of §8.15 in a browser, on a laptop and at a phone's size, on 2026-12-30. No schema change. One new query
(`sightingMatches.toAskAbout`), a new optional argument on posting and editing a report (`sameAs`) and one on answering
a hazard (`sightings`), and one new field on what a hazard reads as (`seenAgainByReporter`), so the server goes out
before the web.

| | Found | Now |
| --- | --- | --- |
| **A report's "still open"** | freshened somebody else's hazard 850 m off, unasked, and had no mark of its own | asks *Is that the one you mean?*; unanswered, it is its own hazard (D548) |
| **Marks close together** | 34 px apart at any zoom: up to 780 m off, on land | within 15 m of the hazard, or one mark with a number (D549) |
| **Areas over each other** | only the top one could be opened | a press asks which (D549) |
| ***Did you see any of these?*** | no place and no *See on map* on a laptop | both, on every size |
| **Leaving an edit** | "The report stays as it was" after a hazard had gone up or come down | says those stay, where there was one |
| **Who sees a hazard** | in a tip on a label, after it was up | over the form's *Post*, and on the page in the report's list |
| **The list and the page** | "last seen today" on one, "by the same skater" only on the other | one sentence (`hazardSentence`), on the map's list too |
| **When did you see it?** | a time later today was read back as fine while *Post* went gray | the report's rule: up to 15 minutes ahead as typed, later is said to be so |

Smaller: the time has a field under *Earlier today* and *Yesterday*, where the line asks for it; choosing a place
in *Where was it still open?* no longer moves *Done*; a spot low on a phone's map stays in it as the map
shrinks; and an edit draws a put-in only where its author placed one.

**What the build found.**
- Two rules joined hazards by nearness, not one: the grouping every reader shares, and a merge as a pin was posted.
  Fixing the first alone would have left the second folding two skaters' pins with no word from either.
- The put-in in mid-lake was the lake's middle, stored for a report that gave no point and read back into *Edit* as
  the author's. The server already knew the difference (`pointPlaced`).
- The page worked out *by the same skater* from the answers it reads. The list reads none, so the server says it. It
  reads answers only for a hazard seen again that nobody else has confirmed.
- The form's own question missed a hazard drawn right over, at the end of a row of close ones: it was matched
  through its neighbors, and the row together was too long to be one thing. Each is now held up alone.
- One hazard can be asked about twice in a report, as what a sighting was and in *Did you see any of these?* The last
  answer stands and takes the other with it, so the two never say different things.
- Tried on a throwaway local backend, the question ran past the one second a function is given, even on a lake with no
  hazards. Three things did it: each side of the lake was cut from its shoreline again for every answer, every stored
  hazard's ring was checked again for crossings, and shapes were worked out before looking whether there was anything
  to ask about. All three are gone. One question now compares at most 30 times (`COMPARED_MAX`), and what it doesn't
  reach is a hazard of its own.
- A question that failed would have taken the report down with it. Now it is one that wasn't asked.
- With §8.18, a hazard may have moved between the question and the answer. *Yes* is held to where it stands now: about
  one no longer there, the sighting still gets a hazard of its own, and the moved one gets no confirmation from somebody
  who never saw it there. A moved hazard's mark is on its new shape at every
  zoom, and a crossing and its ridge under one mark wear the ridge's.

**Tried at the edge of its refusal**, on that backend, which was then deleted. The shoreline is the 596-point one we
test with. A report holds 30 answers and makes at most 25 hazards; 31 answers are refused, and nothing is written.
Convex allows 4,096 index ranges, 32,000 documents, 16 MB read and one second. The laptop was busy, so the times are the
slow end.

| | Time | Ranges | Documents read | Read | Written |
| --- | --- | --- | --- | --- | --- |
| The question, 9 sides of the lake, 200 hazards | 0.2–0.3 s | 97 | 201 | 1.9 MB | |
| The question, 30 answers, 200 outlines round the whole lake | 0.4–0.5 s | 97 | 391 | 5.0 MB | |
| The question, 30 parts of bays, the same lake | 0.5–0.7 s | 102 | 404 | 5.1 MB | |
| The lake's list, 200 hazards each seen again by its author | 0.4–0.9 s | 297 | 401 | 1.9–4.2 MB | |
| Posting, 1 answer | 0.3–0.7 s | 818 | 1,081 | 4.3 MB | 27 |
| Posting, 30 answers, 25 new hazards | 0.8–1.1 s | 816 | 1,518 | 6.2 MB | 51 |
| Posting, 30 answers, each said to be one already up and held to be | 0.6–0.8 s | 921 | 1,217 | 13.4 MB | 25 |
| Posting, 30 answers, each a different part of a bay | 1.1–1.5 s, some refused | 863 | 1,577 | 6.6 MB | 51 |

Saying *yes* costs a read and a comparison, and saves writing a hazard. The 13.4 MB is that lake's 200 outlines of 500
points, which any report posted there reads more than once, whatever it says. The list reads one more range for each
hazard seen again by its author and nobody else. **Posting runs close to the second**, once a report puts hazards on
nine or more parts of a large lake: each is cut to the shore as it's filed. That was so before this. The shapes
of nine sides now take a third less work, and the rest is on the running list.

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list).

**Not tried:** any of it in a signed-in app or on a phone. On a real phone, look at the number mark with a finger:
one press, two quick ones, and a pinch that begins on it.

### 8.20 What a look at the sheet and the map tools in a browser turned up

§8.14 and §8.16 were tried in a signed-in app by hand, on a phone's width and a desk's. Most held. This is the PR for
what didn't, with nothing new to it. The hazard editor and how hazards are grouped were being worked on at the same
time and aren't here. No schema change, and nothing has to run after it ships. D553 to D556 are the builder's calls,
for the founder to look over.

**The maps.**
- **Two presses of a zoom button are two steps at any pace**, by mouse and finger. A press on a control tells the
  engine to leave it alone, and the engine answers by stopping the camera, so the second step started from a fraction
  of the first. Tried 30, 60, 90, 130, 180, 240, 320 and 400 ms apart.
- A stretch of shore ends at its marks and goes as far out as it says. A part of a lake is called what's shaded, near
  shore is shaded, and placed spots stay drawn (D554).
- The zoom buttons are clear of the credits, the mark for a bent line stands on it, *Remove point* can be read over
  the map, and a report started from a bay's page opens its maps on that bay.

**The sheet.**
- One skate is less than a day, and times that can't stand together say so (D553). *How long* opens and closes its box
  and takes nothing off.
- *Change lake*, *Remove* and *Remove track* name what's on this report and nothing else. Hazards are said to come off
  the report and stay on the map.
- *Remove* on a reading asks first, and names what goes. What was typed and couldn't be read is said to be waiting
  behind *No number* too. *Post* leads to a reading with no number, and "+ A measurement" says why it opens no second.
  Taking a range off no longer lights *Didn't check*.
- "Now" is now (D556), and how it was seen is only what they say (D555).
- A GPS file can be dropped anywhere on *From your devices*.
- Typing over a time keeps every digit. START and END keep apart on a short skate, and *Remove track* lines up.

**The phone app and the website** round a position the same (D557), and `PRIVACY.md` says so.

**What the build found.**
- The old story for the zoom buttons sent bare clicks, which never press anything, so it passed. The new ones send
  the whole press.
- 01:23 PM typed over a filled time came out as 12:03 AM. The browser calls the box empty after the first digit, and
  the time it had was put back over it.
- The band's stored outline has to be simplified, which swung each cut end round and ran one side past its mark.
- Finer rounding made the phone's lake, and the hazards that warn on it, go away at each new ask (D557).
- On a lake of two ponds, the line between its sides was smoothed across the gap, so a corner of the smaller one could
  hold no water. Each pond now has its own. A property test met one in about 4,000 made-up lakes.
- **Not a bug:** with a range measured at 1–3″, a thicker reading beside it lifts *Experienced only*. That is the
  founder's rule (D502).

**For the founder:** a stretch of shore starts at about 80 ft out, and until now it warned about 115 ft out because of
the margin. Keep 80, or start it at about 130? Its author can change it either way, and nobody measures it on the
ice. The build kept 80, since it is what the form has always said.

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list), with what a Garmin draft
now shows, in its own words.

**Not tried:** any of it in a signed-in app or on a device. The maps' gestures, the time box and the layout were run in
a real browser in Storybook, and the rest has its tests. On a real phone, look at two quick presses of a zoom button,
the clock keypad over a filled time, and "now" after the sheet has been away for a while.

### 8.21 Units

One setting that shows every measurement in US units or metric, and lets people type in the unit they see. Built
2026-12-30 for the web, the phone and the server (D558 to D562). It changes the words of numbers and none of the rules
about ice.

**The schema** has two new optional fields and nothing to run after it ships: `profiles.units`, and `asTyped` on a
thickness reading. The server ships before either app, because it refuses a field it doesn't know. No write scales with
what a person has: setting it writes one field on one profile, `asTyped` is a few characters on readings already capped
per report, and no older row is rewritten.

**What follows it:** the report page, cards and lists, the lake page, the map's scale, depth key and drawing sizes,
weather past and coming, the thin-ice texts, the report sheet and its boxes, the feed's filters, *Bounties*,
notifications and pushes. **What doesn't:** emails and the staff console (D562), pages seen signed out, and the picture
of the group email a skater sees before sharing, because it is that email. The season check's "five inches of black ice"
stays too: its text is versioned, and each person's record names the version they answered.

**The rounding.** A thickness typed in the reader's unit is shown as typed and never rounded (D559). Everything else:

| | US | Metric |
|---|---|---|
| Thickness, converted | under 2.5″ a quarter inch, toward thinner; from 2.5″ the nearest half | the nearest whole cm |
| At the thin-ice line | never onto 2″ from either side: "just over 2″" | the same for 5 cm: "just over 5 cm" |
| Less than the smallest step | "under 0.25″" | "under 1 cm" |
| A range whose ends land together | the lower goes down a step, or the upper goes up one | the same |
| Temperature, wind | whole °F, mph | whole °C, km/h |
| Snow | 0.1″ | whole cm, tenths under 1 |
| Rain | 0.01″ | whole mm, tenths under 1 |
| Distance | 0.1 mi | 0.1 km |
| Walks | feet, then 0.1 mi | 10 m steps, then 0.1 km |
| Lake depth | whole ft | whole m, tenths under 10 |
| Elevation, climb | whole ft | whole m |
| Lake size | whole acres | whole hectares, tenths under 10 |

Worked, centimeters read in inches: 4 → 1.5″, 4.8 → 1.75″, 5 → 1.75″, 5.1 → just over 2″, 6 → 2.25″, 7 → 3″, 10 → 4″,
4–5 → 1.5–1.75″, 8–10 → 3–4″, at least 8 → 3″+. Inches read in centimeters: 1 → 3, 1.5 → 4, 1.9 → 4, 2 → 5,
2 1/8 → just over 5, 2.25 → 6, 3 1/4 → 8, 4 → 10, 6 → 15, 3–4 → 8–10, at least 4 → 10+.

**What the build found.**
- Rounding alone can't keep a number and its warning together. Between 2″ and 2.25″ the quarter inch toward thinner is
  2″ itself, which carries the warning, on a report that doesn't. That gap is the only place "just over" is said.
- Both ends of a true range can round to one number: 10 to 10.5 cm is "4″" twice. The rule that keeps them apart moves
  the end that isn't already exact, and never over the line.
- The console's old line for a 10 cm reading was 3.94″. Staff now read the 4″ that skaters do.
- A phone's decimal keypad has no minus sign, on either platform. In Fahrenheit that was rarely missed. The air
  temperature has a keypad with one now in the app, and the full keyboard on the website in Celsius.
- The feed's filter compares with the number itself, so its box keeps a hundredth. Rounded to a whole step it would
  leave out reports it says it takes. It was also kept rounded up a hair, so "at least 3.25" left out a report of 3 1/4.
- "12,5 cm" in the notes would have been read as 5 cm, and offered as a reading that warns of thin ice.
- The weather correction boxes show whole numbers of a figure kept exactly. Opening one and pressing something else used
  to save the rounded one. A box left alone keeps the exact figure now.

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list).

**Not tried:** any of it in a signed-in app or on a device. The setting, the thin-ice texts and the report sheet have
Storybook stories in each unit, and the rest has only its tests. On a real phone, look at the lake page and the forecast in
metric, type a range in centimeters, and type a temperature below zero.

### 8.22 What moving a hazard left open

§8.18 let a hazard's author move it, and left three things: the spot where someone went through couldn't be moved, nobody
else was told of a move, and a merge could drop part of a ridge. This closes them, with what a second look at §8.18 and
§8.20 in a browser turned up. Two optional fields on `hazards` (`movedAt`, `redrawnAt`), no new index. **The backend goes
first**, and one function is run once on each deployment after it
([the runbook](../../docs/deployment-and-release.md#hazards-drawn-without-what-was-folded-into-them)).

| | Before | Now |
| --- | --- | --- |
| **Where someone went through, marked wrong** | it stays where it was marked | *Move it*, from the report or the spot's page, for a day (D563); nothing is sent (D564) |
| **A hazard that was moved** | nothing says so | "Moved by the person who reported it, 2 hours ago" on its page (D565) |
| **A ridge once folded in twice** | dropped out of the outline | drawn from every mark under it, however deep (D566) |
| **Too much to draw as one** | — | the marks stay two (D567) |
| **"Crossing looks dicey now"** | the crossing read *Healing*, and its author was told it was "healing but not safe yet" | *Reported dicey*, everywhere (D546) |
| **A button pressed twice to confirm** | moved up from under the finger when the note came in | stays put |
| **A stretch of shore opened to be changed** | an area of hundreds of points after its first save | a stretch, with its two ends and its depth |
| **Crossings a move takes off the map** | said above, out of sight on a phone | said beside *Save* |
| **Another kind picked after drawing** | the drawing was thrown away | it stays; a stretch of shore is put by, and the form says so |
| **"Remove point"** | under the drawing, and sometimes on another point | over the drawing, clear of the other points and the map's buttons |
| **A hazard's form opened from a bay's report** | the whole lake | the bay |
| **Post, with something to put right** | went to the first, open or folded away | goes to the first that can be seen, and opens its section |

**What a map opened from a bay shows.** The bay, for as long as everything already on it is in the bay; the whole lake
when anything isn't. It moves after that only for something just chosen that's out of sight. One hook has the rule
(`useBayBehind`), and every map a report or a hazard's form opens goes by it.

**What an answer on a crossing does.** The four are stored under the names a danger's answers have, which is how a crossing
came to read *Healing*:

| The answer | Stored as | What readers see | What it does |
| --- | --- | --- | --- |
| *I got across here* | `still_there` | confirmed, by whom | its three days start again; two make it confirmed; an earlier *dicey* clears |
| *Crossing looks dicey now* | `healing_unsafe` | "Reported dicey: the last skater who looked says this crossing has gotten worse." | its three days start again; it counts toward nothing, and the marker stays |
| *Ridge closed here* | `fully_healed` | *Disputed* after one | two take it off the map |
| *No crossing here* | `never_existed` | *Disputed* after one | the same two, and a moderator is told |

**What the build found.**
- §8.19 landed while this was being built, and nothing folds marks by itself any more (D548). The merges made before
  that are still on the map, which is what D566 puts right, and a moderator can put one back, which is what D567 holds.
  Being close to somebody else's mark no longer closes a move either.
- A mark that stands for several hazards names each of them, so a crossing that looks dicey is one there too: "Ridge
  crossing (reported dicey)".
- The phone's map can draw where someone went in as a line or an area. One like that is carried whole by the same one
  tap, and the server takes nothing but the same drawing somewhere else.
- Another kind of line keeps the line, and its width goes with the kind unless somebody set it. *Undo* brought back the
  width of the kind it was.
- A hazard with others folded into it that can't be drawn on the lake it should be on is refused, whole
  (`hazards.refileToFootprintBody`). It would have moved with its outline still cut to the lake it left.
- The accident spot had to close on a moderator's decision and not on staff reading the report, or it would have closed
  within minutes every time. What counts is what's done to the spot itself.
- Moving the spot writes to four tables and none of them can send. A test compares every table and everything scheduled
  before and after, for each answer to how they are, on both sides of the alert going out.
- The outline of a pin in the middle of a chain is left as it was stored, since nobody sees it. Whoever draws it next
  draws it whole.
- A stretch of shore is stored as an area. Which shore it follows, how far out and which way round is worked out from the
  outline and the lake's. It's taken for a stretch only if drawing that stretch again gives the same outline. All 1,482
  made on ordinary shores were known. On shores made far more ragged than any lake's about 2 in 100 weren't, and those
  open as an area, as before.
- One saved before §8.20 reached 10 m further than it said. It opens at the next depth that covers what's on the map, or
  as deep as it is where that's past them all, so changing it can't bring the warned ice in.
- The drawing was on a layer above its own handles, which is why *Remove point* was under it.
- A press on the map gives it the keyboard, so Enter while tracing by mouse put a point in the middle of the map. It marks
  only a cross that's been seen now.
- An answer moved a hazard's *Since* up to today over yesterday's weather. The figures are asked for again.

**The biggest merge, on a throwaway backend (2026-12-30).** A local, anonymous Convex with the real limits, never dev. The
lake had an outline of 8,000 corners with 27 islands, 14 bays and 300 other hazards.

| | Limit | The pair (2 × 109 points) | Twenty in a chain | Twenty in a star |
| --- | --- | --- | --- | --- |
| **The last that fits** | 1 s | 0.18 to 0.20 s | 0.18 to 0.19 s | 0.14 s |
| **One past it** | 1 s | refused in 0.09 s | refused in 0.03 s | — |
| **One taken out** | 1 s | 0.17 s | 0.18 to 0.21 s | 0.18 to 0.19 s |
| **That undone** | 1 s | 0.18 to 0.19 s | refused, in words | 0.18 to 0.21 s |
| **The lake's list after** | 1 s | 0.05 s | 0.04 s | 0.06 s |
| **Most read, by any of them** | 16.8 MB | 1.07 MB | 1.05 MB | — |
| **Most index ranges** | 4,096 | 17 | 53 | — |

The times are the backend's own. None of these went over a second. They were taken before §8.19 was joined in; the merge,
the unmerge and the redraw are the same code after it.

- **It didn't start there.** The cap was 7,000 corners, and three merges in six took over a second. At 2,000 the pair still
  did when the laptop was busy. It's 1,500.
- **One past the edge changes nothing:** the two marks stay two.

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list). One thing was looked for and not
found: opening a map now and then logs a bare "Error" in the browser, with nothing wrong to see. It has no message and no
trace, and it isn't what MapLibre logs for a request it gave up on.

**Not tried:** any of it in a signed-in app or on a phone. On a real phone, look at moving the spot from the report, *Remove
point* on a small area, *Take it off the map* pressed twice, a stretch of shore opened again, and a ridge moved with a
crossing on it.

### 8.23 What the checks after §8.20 still found on the sheet

The last leftovers of the report sheet, each seen by someone trying it on a phone's width or a desk's. Built 2026-12-30
for the web and the server; what's shared in core reaches the phone too. D568 is the founder's, D569 to D572 the
builder's calls.

**The schema** has one new optional field, `dayOnly` on `accessAlerts`, and nothing older is rewritten. There are two
new queries, `accessAlerts.leftByReport` and `accessAlerts.mayTakeBack`. The server ships before the web.

**To run once on dev** after the merge, for lakes to be found by their towns:
`pnpm --filter @skating/deployment-data run-function -- --tier dev --deployment agile-bee-397 --function bodyLibrary:backfillAll`.
It carries itself on, ten lakes at a time, for about half an hour, and can be run again. Production gets there by itself
through the nightly repair, by about 2027-01-07; the same command there only makes it sooner.

**What was said and what was kept.**
- The delete question names what stays: what was said about getting on, and the hazards. The author can take the first
  back on the lake's page, under *Getting there* (D568).
- What someone found at a launch they keep off the report says the day and not the time, and the sheet says so by the
  switch (D569).
- The put-in switch is remembered from a new report whose author pressed it, never from an edit or an untouched switch.
- *Change lake* and *Remove* call a number they were told "the thickness you gave", and a spot with no number "what you
  said of the ice". *Change lake* asks only when there is something to ask about, on every screen.
- A chip says "near shore", never `near_shore`. A test reads every answer at every part of the lake.
- A crossing's third answer is *Ridge closed here* (founder, 2026-12-30). It was *Ridge closed / healed*, and "healed" is a
  danger's word that reads as good news on a crossing. A guard keeps it off.

**When.**
- *Started* and *How long* each keep their own box open. A chip read yesterday isn't offered as today's.
- A start that moves with the day says so. The ruler runs to 48 hours and says where START is when that is off its edge.
- "Now" is only on the time while it is one.

**Photos and lakes.**
- A photo taken at another lake waits for that lake to be looked up and starts its own report, whichever way the first
  one got its lake or its time (D570).
- A town typed alone lists the town's lakes before a lake that is only named for the town. A whole lake name typed
  comes before a town of that name.
- *Use the lake I'm at* stays offered after a browser has refused, and pressing it says what's wrong.

**Weather, thickness, units.**
- The report's looked-up weather is the hour the sheet showed (D571).
- The thin ice questions come wherever the report will carry the warning, so at exactly 2″ too (D572).
- Snow somebody eyed is in fives from 20 cm (12″ is 30 cm, 2″ is 5). Snow from a forecast stays exact.
- A walk is to the nearest 10 ft or m under 100, 50 under 1,000, then a tenth of a mile or kilometer.
- One comma in a number is a decimal point, in either unit. "1,000" and "3, 5" are asked about again.

**On a phone.**
- Tabs say the day when two reports are on different days. A dialog's title starts where its words do.
- The map's scale has the left corner, and the ring is drawn a little smaller, so its letters clear the zoom buttons.

**What the build found.**
- The weather was never a rounding fault. The page and the sheet round alike, but the server asked Open-Meteo for the
  lake's own point at the model's ground there, and the sheet for the lake's cell at the lake's elevation. It also read
  the nearest hour where the sheet reads the hour it fell in.
- A lake whose stored row has no towns is left out of a search by town without a word. `bodyGeo.store` can change a
  lake's towns and doesn't ask for its row again.
- The web filter *Thickness at least* read "3,5" as 35.
- One count of thin ice, "under 2″", stood for two rules. It still decides what is recommended, and no longer who is
  asked.

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list).

**Not tried:** any of it in a signed-in app or on a device. The layouts and the ring were run in a real browser in
Storybook, and the rest has its tests.

### 8.24 Telling lakes of one name apart in a search

Five Long Ponds in Maine read alike but for their acres. A lake's row now says where it is (D573, the founder's). Built
2026-12-30 for the web, the server and the phone app.

**The words** are core's: `lakePlace` (towns, then counties, then states, at most two of any) and `lakeHitWords` (the
place, the size, and the class apart). The search plate, its recents, the phone app's box and, since 2026-12-31, the
report sheet's search read `lakeHitWords`; the sheet's chosen lake reads `lakePlace` alone, the place and no size. The
class shows on the desk's plate and is hidden in the phone's list. Beside a report count a phone's row can't hold two
towns, a state and a size: the towns are cut short there, and the state and the size are kept whole. The phone app's
row wraps.

**The server** says each hit's counties beside its towns when `searchByName` is asked for `towns`, and
`search.resolveRecents` carries a lake's towns, counties and area. `waterBodies.placeOf` replaces `townsOf` for the
sheet; `townsOf` stays for a tab still open on the build before, and can go once this has been out a while. No schema
change. The server ships before the web: the web reads fields the older server doesn't send as empty.

**A county typed, 2026-12-31** (D574, on the founder's go-ahead). "Long Pond Kennebec" lists the Long Ponds of Kennebec
County. Core and the server only: no screen changes, and both apps get it.
- A county is a place beside a name and never a search by itself. "Kennebec" alone finds nothing by place, as a state
  alone doesn't: a county holds hundreds of lakes. Nor does "Kennebec ME", or a county of two words ("St Lawrence").
  The check before the PR found each read as a county and a name: every lake there with "me" or "st" in its name.
- A lake placed by its county comes under one placed by a town. "Long Pond Oxford" lists the pond in the town of
  Oxford, then the ponds of Oxford County. With "county" typed too, both are in it and the larger leads. A dormant
  lake comes after the active ones however it was placed.
- A state typed whole is that state and the start of nothing else. The same check found "Long Pond MA" listing
  Maine's Long Ponds and "Winthrop MA" the lakes of Winthrop, Maine, as each did before this ("ma" starts "Maine"),
  and the first now Madison County's too; and "Franklin MA", a town with its state, listing lakes of the Franklin
  Counties of New York and Vermont with "ma" in their names.
- A word for water beside a county is no name. The same check found "Lincoln Pond" padded with the ponds of Lincoln
  County, and "Grand Lake" listing Lake Champlain (Grand Isle County).
- Two things it left. "Long Pond York" listed New York State's Long Ponds before York County's, since "york" is a word
  of the state's name; since §8.27 the county typed whole comes first. And one letter typed after a county ("Long Pond
  Kennebec C") places nothing for that keystroke, as after a town.
- `bodyLibraryRows` has two new optional fields, `counties` and `countyText`, and a third search index,
  `search_county`. The counties are kept out of `placeText`. Many counties share a name with towns elsewhere (Warren,
  Lincoln, Oxford, Franklin), and in one text a county's hundreds of lakes could crowd those towns' lakes out of the
  rows a search reads. Not measured: it is why the texts are apart.
- One more read where more than a word was typed, of at most 32 rows.
- A row not rebuilt yet has no counties. Once some lake found is in a county of the name typed, such a lake stays,
  under the proven ones, and isn't ruled out by its towns. That holds when the lake found is in a town of that name
  too, as the pond in Oxford is: the review of the PR found the pond in Denmark hidden by it until its row was rebuilt.
- **To run once on dev** after the merge: §8.23's command, `bodyLibrary:backfillAll`. One run fills the towns and the
  counties, if §8.23's hasn't been run yet. Production fills by itself through the drift repair, within a week of
  the production deploy that carries this.
- Every row gains its counties, so for its first lap after the production deploy the drift repair counts each lake
  as one it fixed. That is this, not drift.
- **Not tried** before it merged: on a deployment. The ranking and the reads have their tests, and a throwaway local
  backend took the schema with its third search index (`pnpm codegen:check`). *Tried on dev the same day, below.*

**What it found.**
- Towns, counties and their order (most shore first) were already stored with each lake's geometry facts. Only the
  sheet asked for the towns.
- The measurements behind D573 were taken on the local merge file of 2026-11-29 with towns found by a point-in-polygon
  test, not the stored facts, and without each lake's standing.
- A lake whose facts aren't worked out yet says its states and its size, as before.

**What it left**, each on [the running list](./B04-skater-contributions.md#the-running-list):
- Maine's unorganized territories have township names (T3 R11 WELS) that no loaded boundary carries.
- *Built the next day, above.* A county a row shows can't be typed. The search reads a lake's towns and states, not its
  counties, so "long pond kennebec" narrows nothing, and "long pond oxford" shows a pond in the town of Oxford and
  leaves out one whose row reads "Oxford County, ME".
- The report sheet's search says no size, so two lakes of one name in one town read alike there. *Built the next
  day, below.*

**Not tried:** in a signed-in app or on a device. The plate and the phone's list were run in a real browser in
Storybook, and the rest has its tests.

**The sheet's search, 2026-12-31** (the founder's ruling, D573's amendment). A lake's row in *From a search* says the
plate's words: "Long Pond  Lincoln, ME · 715 acres · Reservoir". Web only; the server already sent the size.
- The row is one line, as the card's height is counted in rows. Its parts give way in turn: what the lake is first
  (and it is never drawn on a phone), then the towns, and only then the name. The state and the size are never cut.
  Before this the name and the place shortened together.
- A phone's row is 316 px of a 390 px screen. Measured there, "Mascoma Lake" with ", NH · 1,143 acres" leaves about
  114 px for the towns, so "Enfield and Lebanon" is cut by a few letters, and one town fits whole.
- An inactive lake now says so in the sheet, as on the plate. It was listed there before with nothing to say it.
- A name past about 20 letters leaves a phone's row no room for the towns: "Mooselookmeguntic Lake" has 16 px for
  them, and the row reads its name, state and size. A name that long is rarely shared, so the name was kept whole.
  An inactive lake's badge sits with the towns and goes with them, as it does on the plate's phone row. A floor
  under the towns would cut the name sooner; not done.
- A lake with no name on file reads "Unnamed water" in its row, as on the plate. Its row had no name at all before;
  what picking it stores is unchanged.
- A bay's row is as it was: its lake, then where the lake is. The size a bay's hit carries is the bay's own.
- **Not tried:** in a signed-in app or on a device. The rows were run in a real browser in Storybook, at a desk's
  width and a phone's.

**Inactive lakes apart in a list, and by their county, 2026-12-31** (D575, on the founder's go-ahead).
- **What the check of D574 on dev found.** The rows were rebuilt there (`bodyLibrary:backfillAll`, 27 minutes) and the
  search was asked directly, not through an app. For active lakes it did what D574 says: "Long Pond Penobscot" was the
  Lincoln pond alone, "Long Pond Barnstable" and "Barnstable County Long Pond" the three ponds of that county, "Kennebec"
  alone only the lakes of that name, and "Long Pond MA" no pond of Maine's.
- Under the active matches, every one of those lists was filled with dormant Long Ponds from anywhere, largest first.
  "Long Pond Kennebec" had the Rome pond, then ponds of Somerset County, Massachusetts and New York, with the dormant
  pond that is in Kennebec County (Somerville and Windsor, 505 acres) no higher than the rest. "Long Pond Rome" did
  the same. The search looked up no dormant lake's towns or counties.
- Dev holds 25,011 lakes and 1,448 of them are active (the About page's counts, 2026-12-31): 94 in 100 are dormant.
- **§8.27 (D605) merged while this was being built**, from another build, and does the larger part of the narrowing:
  every hit's towns and counties are read, and a town typed asks for its lakes whatever their standing. This build's
  own version of that was dropped for it. What D605 left, on its own running-list item, is the county.
- **A county typed reaches the dormant lakes there.** `lakesThere` now reads the counties' text for lakes of every
  standing where more than a word was typed, as `activeBodiesNamed` does for the active ones. Before, a dormant lake
  was told by its county only among the rows read by name and place, and a common name fills those: with ninety rows of
  one Long Pond ahead of it, the dormant Long Pond of Kennebec County wasn't found, and now is (`bodySearch.test.ts`).
  One more read, of at most 32 rows.
- **A list keeps active and inactive apart** (`lakeHitsByStanding` in core): the active lakes and the bays, then the
  dormant ones under *Inactive lakes*. The search's own order is unchanged; only the list draws them apart. The plate
  has a group for them right under *Lakes*, and the two are put in order among the other groups as one. The report
  sheet's search has a second list with that label over it, and the arrow keys walk from one into the other. The phone
  app's map search has the label as a line.
- A row under the label doesn't start "Inactive ·". That was the part of a phone's row that went with the towns when a
  name was long (above). The plate's recents keep the badge.
- When *Show more lakes* brings more active lakes in the report sheet, they go under the active ones already up, and
  the inactive list moves down. The keyboard stays on the lake it was on, which it follows by the lake and not by its
  place in the list: the check before the PR found Enter picking another lake after the rows moved. The card can also
  stand one label taller than the six rows it holds room for.
- The same check found a list that cuts its page (the plate, beside two skaters) showing a town's dormant ponds and
  not an active lake only named for the town. That is D605's order, a town's own lakes first, and it was left as ruled.
- The phone app's report has its own lake picker (`BodyPicker`), which says a lake's class and states and nothing
  else, and no label. On the running list.
- No schema change and nothing to run: the rows already carry their counties.
- **Not tried:** in a signed-in app, on a device, or on a deployment. The plate's group and the sheet's two lists were
  run in a real browser in Storybook; the phone app's line has no test, as none of its screens do.

**A shape on every result, and a bigger one, 2026-12-31** (D576, on the founder's go-ahead).
- **Why a result had a pin and a recent pick a shape.** `resolveRecents` reads each picked lake and sends its outline.
  A typed search's rows are the library's, about 1 KB each with no outline, and a result drew a shape only from a
  recent report's card on that lake. Six lakes with no report in the window were six pins.
- **One more read, for the hits the plate can show** (`search.hitOutlines`, at most six). A lake's shape comes from its map row and
  one outline row, never the lake itself: the lake's own outline up to 1,000 points, its coarse one past that. A bay's
  comes from the bay, and its lake is asked only for its standing, by its map row. A lake with no outline row draws a
  pin; the map's own reads cut a missing outline from the lake, and this one doesn't, so it never reads a lake.
- **How long the outlines read are**, measured on the merge's output of 2026-11-29: 77 lakes of 24,948 are past
  1,000 points, and the smallest of them is 4.4 km across, where 25 m is under a quarter of a pixel of the picture.
  Their coarse outlines are a quarter to a half as long as their own and aren't capped at 1,000: 13 are past it, the
  longest 4,985 points (Lac Saint-François, whose own is 14,151).
- **The slot shows the kit's skeleton** while its shape is fetched (it waited empty at first; the founder asked for
  a loading state), and the answers are kept while the plate is open, so the
  shapes of lakes still listed don't blink on each letter. The model's rows say which is which (`outlineAsked`).
- **44 × 40 in the 48-tall row**, from 36 × 26. A tall lake's shape goes from 22 to 36 high. Pins and people's circles
  sit in the same slot, so names moved 8 to the right, all together.
- A bay has its shape now too, in the results and among the recents. `resolveRecents` sent a recent bay's outline
  all along and the plate dropped it, so a recent bay had a pin; the review of this change found it, and it draws now.
- The report sheet's search and the phone app's map search lead a row with nothing, and were left so.
- **Not tried:** in a signed-in app or on a deployment, so how long the waiting slot shows there isn't known. The
  sizes and the three kinds of slot were run in a real browser in Storybook.

### 8.25 The report's map and the hazard form's, edge to edge

The founder's look at the report sheet's map, then at the hazard form's. Built 2026-12-31, web only.

- The map fills its pane. The lake's name and its towns lie over it, and a question's bar takes their place, so the map
  keeps its size either way. The lake opens clear of both, and so does the ring.
- It keeps hold of its lake, the buttons moved to the top right, and one of them shows the whole lake (D600). The hazard
  form has the same map and the same name over it; a phone's placing screens have all of it but the name.
- The buttons had been at the bottom right since §8.16 only because the dock was borrowed from the console's map.
- The hazard form names its lake once. The name in its top bar was drawn as a tab, and there was never a second one.
- A hazard takes photos from Google Photos too, by the report's own picker. They stay in memory until the hazard is
  posted, like any other photo on one. Post waits while a pick is on, and says so, since its photos would miss the hazard.
- *Photos* and *Anything worth adding?* are open from the start beside the map. They're last in the form, so folding them
  saved nothing there. On a phone they still fold.

**What the build found.**
- MapLibre's `maxBounds` zooms in until the view fits inside it, so it can't say "some of the lake stays". The hold is
  `setTransformConstrain`, which every wheel, drag, flick and key goes through.
- The ring needs a long lake smaller than a third in a low, wide pane, so framing it lets the map further out first.
- One column of buttons is taller than the map a phone's hazard form has under a browser's bars, and it went over the
  credits' ⓘ. On a map under 17rem tall they stand two by two. On one under 40rem wide (a tablet held up), what to do goes
  under the question in its bar, and the ring opens clear of the taller bar.

**Not tried:** in a signed-in app or on a phone. It was dragged, wheeled and resized in a real browser in Storybook.

### 8.26 What the checks after §8.22 still found about hazards

Two more looks at the website in a browser, at a phone's width and a desk's, after §8.22. The standard: every word about a
hazard is true in that kind's own words, nothing a skater did is hidden from them, and nothing reads as safer than what
was reported. Built 2026-12-31 for the web and the server; the words in core reach the phone app. D602 is the founder's,
the other four the builder's calls.

**No schema change and nothing to run.** There are two new queries, `hazardAnswers.inReport` and `hazardAnswers.mine`, and
`accessAlerts` sends the part of the day and the lake's time zone with a note told by its day. The server ships before the
web. The one write that reads more is a hazard's own redraw, which looks at its last few edits, a day's worth at most.
Nothing writes more than it did, so nothing was proven on a local backend.

| | Before | Now |
| --- | --- | --- |
| **A crossing somebody called dicey, to its author** | "Another skater has said it’s there, so it stays on the map." | "Another skater answered “Crossing looks dicey now” on this crossing, so it stays on the map." |
| **A number on the map** | "3 hazards here" of one ¾ mile off | *here* only within 50 m of it (D610) |
| **Two pressure ridges in one report** | "Pressure ridge" twice, and in the question that takes one back | "By Shaker Bridge, the north one · Seen yesterday · A line about 1,200 ft long", everywhere hazards are listed |
| **What a report said of somebody else's hazard** | nowhere on the report | on its page, in *Edit*, and in the delete question (D601) |
| **− and + on a hazard's size** | 30 px away after the first press | under the finger |
| **A launch chosen on the map beside the sheet** | *Done* went 350 px down | *Done* stays put |
| **"Is that the one you mean?"** | asked under what could be seen | comes into view, and is read out |
| **The map that places open water** | no hazards on it | the ones that are up, at full strength |
| **A launch note that hides the put-in** | "reported Tue" | "reported Tue morning" (D602) |
| **One other skater got across** | *Unconfirmed* beside "confirmed by" a name | "got across too, not yet confirmed by a second skater" |
| **A crossing called dicey or closed** | drawn like any crossing | amber, its bars broken (D603) |
| **A stretch of shore made deeper** | "Moved by the person who reported it" | "Redrawn by …" (D604) |
| **Three launches of one name on *Getting there*** | "WNW launch" three times | "WNW launch · toward the north, the south one", as in the report sheet |
| **Launches and lots on a big lake** | every one of them, 73 lots | six and a search, the map first on a phone |

**The line that holds a hazard up** is core's, by kind and by answer. A ridge held by an answer on its crossing says it was
the crossing. A hazard that's off the map has no such line.

**What tells two hazards apart** is one function (`tellHazardsApart`): the bay, the landmark it's by, how far from the
nearest one, and which of them it is when two are said alike. A crossing never says a size. In the lake's list and the
list a number opens, the row is the way to the map, and there is no second button.

**Which six launches** are named: the one chosen, then the nearest to the bay the report was opened from, else to what
they've said, else in the lake's page's order. It's settled when the question comes up, so choosing never moves the list.
One called "the southwest one" brings the one it isn't with it. The search
reads names, bays, and named places near. No launch stores its town, so a town finds one only where a settlement of that
name is on file near it.

**What the build found.**
- The stepper moved because of what was above *and* below it: *Undo* and *Redo* came in over it, and the foot lost a line,
  which on a phone lets the page scroll less far. Both keep their room now.
- *Done* moved because choosing a launch sets where the report is, and the hazard list above goes by that.
- The timeline's *NOW* and the day button that said *Today* past midnight were put right in §8.23. The checks ran on a
  build before it.
- **The bare "Error" in the browser's log** is an error from inside MapLibre's worker. It is rebuilt as an object that
  only looks like an error, and a browser writes that as its class and nothing else. The map logs the words now, with
  the source they're about. What raises it wasn't reproduced: about 270 second maps opened beside a first, over a
  made-up archive, with tiles given up on, answers held to 0.9 seconds, labels and dashed lines, gave none. It isn't a
  request the map gave up on, whose name survives the trip. The next one will say what it is.

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list).

**Not tried:** any of it in a signed-in app or on a phone. The layouts were run in a real browser in Storybook, and the
rest has its tests. On a real phone, look at − and + on a hazard's size, *Is that the one you mean?* coming into view with
the keyboard up, and two overlapping marks each taking their own press.

### 8.27 What the checks after §8.23 still found on the sheet

What people trying the sheet and a lake's page in a browser still ran into, and three rulings of the founder's (D607,
D608, D611). Built 2026-12-31 for the web and the server; what's shared in core reaches the phone app. D605, D606 and
D609 are the builder's calls; the founder has since kept D606's night (6 PM to 6 AM) and D609's amber for an icy lot and
a plank needed.

**No schema change.** The lake's reports carry one more field, the post's title. The server ships before the web. For
lakes to be found by their towns, §8.23's `bodyLibrary:backfillAll` has to have been run on dev once.

| | Before | Now |
| --- | --- | --- |
| **"Mirror Lake Woodstock"** | the Mirror Lakes of other towns, by size | the ones in Woodstock (D605) |
| **1 AM after a report from 10:30 that morning** | "2 nights below freezing" | 1 (D606) |
| **Glass reported last evening, read after midnight** | "Someone said glass earlier today" | "Someone said glass yesterday evening" |
| **Answers, on a report and in the sheet** | "didnt matter", "Dont go", "Shore", "On ice" | "didn't matter", "Don't go", "From shore", "On the ice" |
| **Your own report, deleted** | "Report not available" | "Your report is deleted.", on the lake's page or the list you came from |
| **"Walk in" at a launch** | an amber warning, "Still blocked / It's open" | a plain note, "Still true / Not any more" (D609) |
| ***Reset* beside the end of a skate** | put the day back too | puts back the end, and says what it is |
| **A photo dropped beside the sheet's photo box** | the browser opened it | it's added, wherever on the sheet it lands |
| **A file that isn't a photo** | dropped without a word | "That file isn't a photo, so it wasn't added." |
| **A number left behind *No number*** | in *Change lake*'s list of what goes | not in it |
| **The depth key in metric** | 0, 1.5, 3, 6.1, 9.1 | 0, 1.5, 3, 6, 9 |
| **Two reports' tabs at a desk** | broke onto a second line | one line, a long name cut short |
| **"Your 5 photos were taken on two lakes"** once one is taken off | still 5 | the ones still there |
| **A thickness with no number** | "Where did you measure?" | "Where was that?" |
| **A report's card on a lake's page** | no title | what its author called it, over the badges (D607) |
| **An email to someone on centimeters** | inches | centimeters (D608) |

**When.**
- *Reset* beside End leaves the day alone, and the one beside Started leaves the end alone. Each says what it did.
- **A length somebody gave goes along with the end**, by a drag, by a press or with a track's. A start they gave by the
  clock stays.
- The day's times are one line of chips at every width. Under about 385 px one steps out, never the morning's in the
  evening, and *Another time* still has it. The founder, shown it beside a second line and a row that scrolls: "As
  built." Just past midnight there are none of last night's under *Today*: they are yesterday's.
- The ruler's sunrise and sunset have a line of their own. The weather's cards are a row to scroll once an hour is
  narrower than a card.

**Which photos.** The cards, the + and the drop are one way in. The Garmin box beside them wasn't touched: a track
dropped on the photos is told where tracks go. A file let go over a question on the sheet is taken by nothing, and the
browser no longer leaves the page to open it.

**Which lakes a town finds.** A lake's towns are written with its library row: when a moderator changes it, by the queue
that runs each minute, and by the nightly repair, which takes about a week to get round. To see from the search whether
a lake's row has them, type its name and the town its row shows. If lakes of that name elsewhere come under it, it's
one of those that haven't theirs.

**What the build found.**
- `searchByName` read the towns of a hit only through the active lakes' lane. Most of the lakes on file are dormant, so
  most hits had their towns marked unknown and were ranked as if nobody had typed one. The county search
  (§8.24) didn't change that: with it in place the same tests still failed.
- **Where the two searches meet** (found joining them). A dormant lake in a town typed whole came before a live one in
  the county of that name, which D574 has the other way round: a county typed whole counts as a place typed whole now.
  And a page of a name's dormant lakes elsewhere could be picked over the one in the county typed, so that pick reads
  the counties too.
- The search's own row for a lake already said its towns (§8.24). Only the ranking didn't know them.
- "Report not available" came from the lake's page being faster than the delete's own answer.
- "Earlier today" was the last 24 hours, in words.
- "didnt matter" was a stored key with its underscore taken out. A test now names every vocabulary that may still be
  said that way.
- Of the emails to one person, two print a measure at all, and it's the same one: the thin ice figure in the evening's
  digest and in a bounty's answer.

**Where the first skate's rule isn't used** (D611). The console's counts of how reports were seen, on a body's page, in a
season's reach and around an inbox item, still count a report that didn't say as one that didn't say. `timeOnIce`
already says "on the ice 2h" of an unanswered report with both times, by the same reasoning.

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list).

**Not tried:** any of it in a signed-in app, on a deployment or on a phone. The layouts were run in a real browser in
Storybook, and the rest has its tests. On a real phone, look at the time chips at 360 to 412 px, the help under End, the
photo box with pictures from the camera, and a long title on a lake's card.

### 8.28 What the checks after §8.26 still found about hazards

Two more looks at the website in a browser. Twice the sheet's own rows moved under the pointer, so an answer about one
hazard went in for another. The standard here: a press lands on what was under it, and a page says what is so now. Built
2026-12-31 for the web and the server; the words in core reach the phone app. All five decisions are the builder's calls.
The founder has looked at D613 and D614 ("As built"); D612 is still theirs to look over.

| | Before | Now |
| --- | --- | --- |
| **The hazards a report asks about** | re-sorted by where you'd said you were, as you pressed | stay where they are; a new one goes on the end (D612) |
| **An answer on one of them** | "This goes in with your report" | "Goes in with your report. Press it again to take it back." |
| **Lots after another launch is chosen, launches when a bay arrives late** | the list under the pointer was swapped | what's shown stays, and the likelier ones are added at the end |
| **A ridge, when somebody has answered on its crossing** | could be taken back, and their answer went with it | stays up: "Another skater answered “Crossing looks dicey now” on the crossing you marked on this one, so it stays on the map." (D613) |
| **A report whose author has answered again since** | said nothing of it any more | "They answered about this one again on Thursday" (D614) |
| **A hazard its author has moved, on the report that found it** | the old place, in the old words | where it is now, and "Moved by the person who reported it, 2 hours ago" (D615) |
| **A stretch of shore** | "An area about 905 ft across" | "A stretch of shore about 880 ft long, reaching about 80 ft out" (D616) |
| **A number on the map, pressed** | zoomed in and left its words hanging there | the words go with it |
| ***More parking* and *More launches*** | the search field was off the bottom | the field is in view, with the cursor in it |
| **"You flagged 3 hazards here"** | their names | what's been said of each since: Healing, Dicey, Disputed, Unconfirmed |
| ***Remove point*** | up to 66 px from its point | within 45 px on a phone and 40 at a desk, along every edge |
| **Placing one spot when others are placed** | the map had only the new one | the others are on it, faint |
| **The map's key while placing** | faded | full strength |
| **A spot on a named place** | "Brewster Beach · near Brewster Beach" | "Brewster Beach" |
| **"Fully healed?" and *Somewhere else*** | opened below what could be seen | come into view, and a quick second press can't answer them |

**One rule for every list whose rows are pressed:** nothing a person does in the sheet moves a row that's on the screen.
A row can join at the end, and a row with an answer never leaves. The order is settled when the question comes up, and
again only when the lake changes. Every other sorted list in the sheet and on the map was read against it. The ones left
alone are in a fixed order, or open a page rather than record an answer.

**What another skater's answer holds:**

| What the other skater did | The ridge | Its author's crossing on it |
| --- | --- | --- |
| Nothing | can be moved or taken back, and the crossing goes along | the same |
| Marked a crossing of their own on it | neither | both |
| Answered about the ridge | can't be moved; can be taken back only if they said it has healed or was never there | both |
| Answered about the author's crossing | **neither** (taking it back was allowed before) | can't be moved; can be taken back only if they said it's closed or not there |

More than 25 of the author's own crossings on one ridge is more than can be checked at once, so the ridge stays up until
some are taken back. It could be taken back before this.

**Schema:** two optional fields on a report: `answeredAgain`, the hazards its author has answered about again since, and
`movedSightings`, the drawings its author has moved since. Nothing to run, and no backfill: a report whose answer was
changed before this ships stays silent about it, and one whose hazard was moved before it still draws the first place
too. The server ships before the web.

**Taking a ridge back, on a throwaway backend (2026-12-31).** That write reads more than it did, so it was run at its edge
on a local, anonymous Convex with the real limits, never dev: a 500-point ridge with 25 crossings and its author's own
answers of every kind on each, on a lake with an 8,000-corner outline, 27 islands, 300 other hazards and the full 1,000
patterns.

| | Limit | Taken back, 25 crossings | Refused, the last of 25 answered on | Refused, 26 crossings |
| --- | --- | --- | --- | --- |
| **Documents read** | 32,000 | 2,506 | 1,152 | 1,153 |
| **Index ranges** | 4,096 | 339 | 154 | 154 |
| **Documents written** | 16,000 | 131 | 0 | 0 |
| **Read** | 16.8 MB | 5.8 MB | 2.6 MB | 2.6 MB |
| **Written** | 16.8 MB | 0.3 MB | 0 | 0 |
| **Time** | 1 s | 0.23 to 0.27 s | 0.10 s | 0.10 s |

The times are from outside the write, so they're a little more than it took. The two refusals left the ridge and every
crossing up. The other writes here add one short entry to a report, and don't grow with anything.

**What the build found.**
- The sheet held a row still by its place in the page, and let go at the first scroll that wasn't its own. A phone
  scrolls by itself when a field takes the cursor. It holds the row that was pressed now, and only until the layout
  settles.
- A stretch of shore is stored as an outline, with nothing to say it is one. How long it is and how far out it goes are
  read back from that, and only where about half of it is on land, as a stretch of shore's is: a lead out in the middle
  can be drawn that shape too. On six real lakes, about 4 in 100 bands 25 m deep and 1 in 4 bands 60 m deep are too bent
  to read, and still say "An area about 900 ft across".
- *Remove point* gave up its place to the handle that moves the whole line. The handle gives way now, only when there's
  no other room, and comes back when the point is let go.

**What it left** is on [the running list](./B04-skater-contributions.md#the-running-list).

**Not tried:** any of it in a signed-in app or on a phone. The layouts were run in a real browser in Storybook, and the
rest has its tests. On a real phone, look at answering two or three hazards in a row, *More parking* bringing the keyboard
up, *Remove point* near each edge, and *Fully healed?* coming into view.

### 8.29 A browser that can't draw a map (2026-12-31)

A tester on Edge got no map. MapLibre asks the browser for WebGL2 and throws when it gets none
(`GPUInitializationError`). Edge could draw one: its graphics process had crashed three times since the browser was
opened, and Edge then turns graphics off until it is opened again. Chrome and Edge used to draw in software at that
point, and no longer do (Microsoft: from Edge 144), so more people will meet this.

**What it found.** The region map already said it couldn't start and left the page alone (D507). The map in a sheet
(`InstrumentMap`) had nothing around it, so opening a report or a hazard on a lake threw the whole page away for the
crash screen. Nobody in such a browser could post a report, though the note on the region map said everything else worked.

**What was built.**
- One boundary for every map a skater sees (`MapBoundary`). The sheet stays up, and the map's place says it couldn't
  start and what can still be done there (`withoutMap`): a part of the lake, a launch from the list, a photo with no
  spot. A report posts without its map.
- A hazard can't be posted without the map, since it is drawn on it. The sheet says so, and says to try another browser
  or device, or to describe it in a report. The same goes for moving one. One drawn before the map stopped can be: its
  draft comes back with its drawing, *Post* is lit for it, and the sheet says that instead.
- What has a spot already keeps it, and the note says that too: a photo placed by its own location is never said to be
  going without one.
- Where the browser gave no graphics, the note says what usually brings the map back: closing the browser all the way
  and opening it again, then the acceleration setting on a computer. Any other failure doesn't blame the graphics.
- *Try again* fetches the map's code anew where that is what failed (`lazyAgain`). React's `lazy` keeps a failed fetch, so
  a connection that dropped for a moment left the button doing nothing until a reload.
- Sentry gets the browser's own reason (`statusMessage`) under the tag `map: no-graphics`. MapLibre's words are the same
  whatever the cause.

**Checked** in Edge 159 with its graphics turned off, which gives the error the tester's did; `NoMap.stories.tsx` refuses
the real MapLibre its WebGL2 in the real sheets, and fails without the boundary.

**What it left.** What crashed the tester's graphics process isn't known, and it may have been our map. A map that loses
its graphics after it has started is a different path, and this doesn't change it: §8.31 does.

### 8.30 A long stretch of shore, opened again (2026-12-31)

CI's *everything else* job went 20 to 76 minutes six times in a day and was canceled as hung. It wasn't: a property in
`shoreStretch.test.ts` had found a real failure and was hunting for a smaller one, without a word, at ten seconds a try.

**What it found.** A stretch marked most of the way round a lake sometimes opened as an area, with none of its two ends
to drag: 7 of 2,400 random shorelines, on the first opening or after a few changes. Such a band is kept simpler than the
shore to fit 500 corners. Three causes:
- It's made simpler from the end it starts at, and the other way about it can keep other corners. Reading it back drew
  it one way only. Now both, and the ends come back in the order that draws the same band.
- A cut end counted as square within 2% of its width, and one is cut up to 20° off, which is 6%, with the shore as far
  off its middle. Now 5%, and 10% for a side with a square corner at each end, as a cut has.
- The six likeliest pairs of ends were drawn again, and a shore that keeps leaving its band has thousands of pairs. Now
  the two with the most cut ends: of 500 stretches read back this way it was always the first, and a long one that isn't
  read back is refused as fast as before (half a second here), though each pair is drawn both ways.

With the first alone, and 5%, about one shoreline in 2,000 was still missed, which is one CI run in twelve. None of
9,500 is now. Nothing stored changes, and one drawn before this is read back too.

**So that it isn't silent again:** a time limit on every job, core's properties stop shrinking 30 seconds after they
fail, and core's run names the files still going (`docs/deployment-and-release.md`, *What CI runs*). A second property,
in `hazardReshape.test.ts`, passed in 15 to 19 of its 20 seconds and failed CI four times that day; #379 fixed it.

### 8.31 A map that loses its graphics while it's up (2026-12-31)

What §8.29 left. The browser can take a map's graphics away at any moment: its graphics process crashes, a driver
restarts, a phone puts the page in the background.

**What it found.** The map went blank white and said nothing. MapLibre does put itself back when the graphics return,
but only if nothing touches it meanwhile, and the app does: updating a lake or a hazard throws, and adding a source makes
the map come back with nothing on it.

**What was built**, in the hook every map shares (`useMapCanvas`):
- The map is let go of the moment its graphics go. Nothing writes to it, and a press on it puts nothing down.
- When they return it is built again where it was, as a theme switch does it. What's drawn over it, a half-drawn hazard
  included, was never the map's and is there again. If the page's map was on its way to a lake, it is taken there.
- After three seconds without them a skater's map gives way to the note (`MapBoundary`): the map stopped, what can still
  be done here, and *Try again*. Only time with the page on screen counts. A hazard that isn't drawn yet waits for the
  map, with no word of finding another device: trying again usually brings it back.
- Losing them again within a minute of getting them back brings the note at once. Edge turns graphics off until it is
  opened again after a few crashes, and if our map is what crashes them, trying again by itself would get it there.
  Not if the page was put away in between: a phone takes them then, and may say so only once the page is back.
- Sentry hears how it ended, recovered or stopped, under the tag `map: graphics-lost`: once a page for each. Graphics lost
  and returned out of sight aren't reported.
- The console's maps come back the same way, with no note. An outline that has been closed is kept; one still being
  traced starts over, as after a theme switch.

**Checked** by crashing the graphics process of Edge 159 under the page's own map: back after one second, and the note at
once on a second crash. `MapStopped.stories.tsx` takes the graphics from the real MapLibre in the page's map and the
hazard sheet, for a moment and for good, and fails without this.

**What it left.** It doesn't stop a browser's graphics from crashing, and whether our map causes it still isn't known.
The new reports are what would say.

### 8.32 What the check after §8.28 still found about hazards

One more look at the website in a browser. The rows a report asks about kept their order now, but could still be pushed
down whole. Built 2026-12-31 for the web, with some words and the list itself in core. No server change, and nothing to
run.

| | Before | Now |
| --- | --- | --- |
| **The hazards a report asks about, when the time is set** | "You flagged 1 hazard here" came in over them and pushed them 139 px | it comes in under them (D617) |
| **More than eight hazards on a lake** | the rest weren't mentioned | "Show the other 4" (D618) |
| **The order of that list** | not said | "Starts with the ones nearest the middle of the lake" (D618) |
| **A stretch of shore, in the sheet** | "An area about 1,850 ft across" | "A stretch of shore about …", as on the map and its own page |
| **What you answered before, over the buttons** | in the hazard page's words, which some buttons don't use | in the words of the button that gives it |
| **How far off a hazard was from your track** | "18 m off" for everybody | "60 ft off", or "20 m off" in meters |
| **"Yes, that one" and "No, mine’s separate"** | couldn't be taken back | "Press it again to take it back." |
| **A number on the map, pressed again** | its list closed and opened again | its list closes |
| **A mark's bubble, after a zoom** | the new name over the old small print | all of it changes together |
| **The handle that moves a whole line** | on top of the line's points and *Add a point* | clear of both, within reach |
| ***Still open* on a phone, *Choose on the lake* at a desk** | opened below what could be seen | comes into view, and a quick second press can't answer it |
| **The search for a launch, on a phone** | "…a place ne" | "Name, town, or a place nearby" |
| **The compass round a lake** | its S printed over "Crossing in doubt" in the key | clear of the key |
| ***Zoom out* on a phone's lake page** | drew the lake down under the key and the sheet | the lake stays where it was framed |
| **The weather coming up under a report's map** | cut the end off the lake | the lake is framed again, unless somebody has moved the map |

**What can come in over those rows**, each read for and dealt with:

| What comes in | How |
| --- | --- |
| "On the map already" and "In this report": late, one more, one taken back, a line longer | the rows wait for the list; after that they're held where they are on the screen |
| The note of an unfinished hazard, and the box it opens | held |
| "You flagged N hazards here", asked again at every change of time | goes under the rows |
| In a row: "You answered …" | asked for the whole lake at once, and the rows wait for it |
| In a row: the answers a report being edited gave | the rows wait |
| In a row: the line saying where it is, longer once the bays and landmarks are in | the rows wait for the lake |
| In a row: words that change while it's open (another skater answers) | the row nearest the finger is held |
| A section above the hazards growing or closing | held |

While the rows wait, the section says "Looking up the hazards here…". What was pressed over the rows is held instead of
them for a second, and for as long as the mouse is still on it.

One case can't be held: something going from above a list already scrolled to its top leaves nothing to scroll by. A
second press there, right after the first, does nothing.

**What the build found.**
- The list could settle its order before a draft's own launch had come back, and named the middle of the lake. It waits
  for the launch now.
- A launch list left open while a bay's launches arrive late was never tried. It holds: the late ones go on the end.
- Chrome holds a page still by itself when something comes in above. The tests turn that off, since Safari doesn't.

**What it left:**
- **A hazard moved and then taken back** leaves its report saying only "part of the lake". The first place is known, but
  its author has said it was wrong, and the second is off the map. It needs a call on what to say, and then the server
  to say it. *Said since §8.36 (D624).*
- The phone app has none of this yet: [the running list](./B04-skater-contributions.md#the-running-list).

**Not tried:** any of it in a signed-in app or on a phone. The layouts were run in a real browser in Storybook, at a phone's
size and a desk's.

### 8.33 What you found getting on, in your own words (2026-12-31)

A tester wanted to say something about access that none of the choices said. On the sheet the line for the next skater
came only with a chip, so with no chip that fit there was no line. D620 is what changed, and why.

**How it's built.** A line with no chip is filed as `other_condition`, one more `ACCESS_CONDITION_REASONS` value, so it
runs out, is answered, moves with the report's day and is taken off in *Edit* as the others are. It's never a chip: the
sheet and the prose reader offer `ACCESS_CONDITION_CHOICES`, which leaves it out, and *Edit* opens on the line alone. A
chip picked later takes the line over. A launch or lot un-picked says the line won't go up; picked again, it's back.
The words are all it says, so in *Edit* one that somebody has answered, or a moderator has pinned, isn't reworded: it
comes off the report and the new words go up as new.

**The phone's *Something else*** opens a line to write, since the server refuses one with none. A phone app from before
this gets that refusal and shows nothing, so its *Access problem* button does nothing until it's updated. It doesn't
know `other_condition` either, and heads one "Access problem".

**The schema** has one new value in a union, and nothing stored is rewritten. The server ships before the web.

**What it left.** Somewhere on the shore the lake's launches don't name (*Somewhere else*) still has no chips and no
line: an alert needs a launch or a lot to be about.

### 8.34 Open water on a side of a big lake that never reached the map (2026-12-31)

CI's random lakes found one whose west side, reported open, made no hazard (#386's run, seed 501592585). The report goes
up, the sheet has said the open water goes on the map, and nothing is there or says so.

**What it found.** A side of the lake is cut from its outline and, past the 500 corners a hazard may have, made simpler
by leaving corners out. That can lay one bank of a narrow strait or bay across the other. A shape that crosses itself
can't be stored, rightly, so the side made none. Since #335 (2026-12-25) that was silent. Before it, the whole report was
refused.

It wasn't rare. Every side of each of the 24,948 lakes in the merge's output (2026-11-29), and of made-up lakes with
thousands of corners as the test makes them:

| Sides with water that made no hazard | Before | Now |
| --- | --- | --- |
| Real lakes, 224,530 sides | 65, on 28 lakes | 7, on 2 |
| Made-up lakes, 12,510 sides of 1,390 lakes | 7 | 0 |

The 28 are nearly all the biggest: six of nine sides of Moosehead Lake, five of Winnipesaukee and of Spednic, three of
Oneida, two each of Champlain, George, Cayuga, Seneca and Squam.

**What was built.** Where the simpler shore crosses itself, the corners that keep its banks apart are put back
(`simplifyUncrossed`), usually a few of them. It stays within the 500, and nothing left out is farther from the shape
than the simplification allows. Every side that made a hazard makes the same one, to the byte. If a way of simplifying still can't be
stored, the next coarser one is tried. The server files what core gives it: each of the 58 passes its own checks.

The random test compared the two ways of cutting a side, and both would now have been nothing together. So it also says
that every side with water on it makes a hazard.

**What it left**, on [the running list](./B04-skater-contributions.md#the-running-list):
- **Seven sides still make none**: Champlain's north, east, west and middle, and three of Lac Saint-François. With so
  many islands and so much shore, the coarsest simplification still has more than 500 corners. This was so before.
- **A report with hazards on many sides of one of these lakes** costs the server more, since it files the ones it used to
  lose. One more side costs what any side there does.

**Not tried:** a report with every side of Winnipesaukee on a Convex backend. Nothing stored changes, and a report posted
before this doesn't get its hazard.

### 8.35 Many lakes in one post (2026-12-31)

A tester played a scout who looks at fifteen ponds from the shore in one morning and posts a line for each. In the sheet
that took over five hundred steps and two posts. This is what could be fixed without asking the founder; what's his is at
the end. Decisions: D621, D622.

**What was built.**
- **The limit of ten is said before the eleventh.** From two below it up to the limit, the bar over the tabs has the
  founder's note, on two short lines: "9 of 10 lake reports" over "allowed per post". Below that it says nothing about
  a limit. At ten the three ways to add one are gone, and the note stands where *Another report* was. On a phone the
  note is the count that opens the list of lakes, in place of "10 reports", so it takes nothing from the tabs or their
  ×. Under 1280 px the note takes the place of "Report 4 of 9" and *Another report* is its plus alone, so the
  open lake's tab is whole. Photos that would open
  an eleventh wait beside the post for the author to place, and say so, rather than post as part of another day's report. A post that is over anyway is stopped before its photos go up.
- **A look from the shore** is asked when they looked (D622).
- **What each lake still needs** is on its tab from the start, as a count and never as a word that it's ready. After a
  refused *Post* the marks turn amber, the line says how many lakes are short, and it's a button that goes to the first.
- **The row of lakes** (`LakeTabs`) says "Report 4 of 10", fades under an arrow where more are hidden, and from three
  lakes has *All lakes*, a menu of every one with its time and what it needs. It's one stop for Tab, with the arrow keys,
  Home and End inside it, and Delete on a tab does what its × does. On a phone the count at the top opens the menu.
- **A lake's exact name** comes first in a search (D621).
- **Another lake opens at its top** at a desk, as it did on a phone.
- **A report's card, read aloud,** says each of its warnings before its title.
- **Small ones:** 3/8 is read back as 3/8, not 0.38; a closed *Snow* section says the depth and not "Snow" twice; the
  lines after *Reset* go when they're no longer so, and none asks for a day already given; photos taken off are out of the
  count that says where they went; a track dropped on the photo box is told where tracks go; a skate over midnight is
  "Mon–Tue"; the space before "from your track", the tails of g and y on a closed section, and the map's round *i* under
  *Add your GPS track*; and hours with no weather yet say it's looked up again after posting.

**What the build found.**
- **The search's own order was right; the list undid it.** The server ranks an exact name first whatever its standing.
  D575 then drew the active lakes apart, above it.
- **"Weather since this report" counts an hour that isn't since it.** An hour's sunshine is the hour *before* it, and the
  window starts at the report's own hour, so up to an hour of sun, rain and snow from before the report is in the sum. The same window
  feeds how fast a report's confidence fades. Left alone: moving it changes that for every report.
- **A lot with no name can't be named.** The server sends a lot's name and not where it is, so a report can't say which
  unnamed one was picked.
- **The start of a shore report posted before this goes when it's edited**, since a look has none.

**What it left**, on [the running list](./B04-skater-contributions.md#the-running-list): the phone app's half of the
above, the hazard refusal's words, and the sum's first hour.

**What the founder said** (2026-12-31, from the screenshots): a sentence about the limit took too much of the bar, and
the note above is his wording, shown for the last three. A post may hold twenty: that's its own change, with its
proof on a local backend, and every word here reads the number from `POST_MAX_REPORTS`. The words for a look from the
shore are right (D622).

**With the founder:** whether an inactive lake of the exact name may come above active ones that share a word (D621);
whether "How was it?" and "Who is it for?" stay required of
someone who only looked; carrying answers from one lake to the next; keys to change lakes from anywhere on the page.

### 8.36 What was left of the hazards after that (2026-12-31)

Another look at the website in a browser, on a phone's size and a desk's, and the founder's answer to what §8.32 left.
Built 2026-12-31 for the web, with some words and the comparison of an edit in core, and one optional field on the
server. Nothing to run, and nothing to fill in.

| | Before | Now |
| --- | --- | --- |
| **The hazards a report asks about, when a track comes in or goes** | the last rows moved by 20 to 60 px, and a new one could put its answers where another’s were | they stay where they are on the screen (D623) |
| **What the track says of each** | after its name, and a long one took a second line | on a line of its own under *See on map*, there from the start |
| **The same rows, when a hazard is begun and left** | 76 px down and back on a phone, 13 px at a desk | they stay |
| **Something right by your track** | "1 ft off", "0 m off" | "you were near it", nearer than 5 m (16 ft) |
| **Deleting your own report or hazard on a phone** | went back two pages | goes back one |
| **A number on the map, closed by pressing it again** | its bubble stayed up | its bubble goes with its list |
| **In *Edit*, an answer pressed and taken back** | *Save changes* stayed on, and leaving asked "Leave without saving?" | nothing to save, and nothing asked |
| **A hazard on a report's page** | its name and place | what its author wrote on it too, in full (D624) |
| **One its author moved, then took off the map** | only "part of the lake" | "You moved this one, and then took it off the map", to its author. Nobody else is told of the move (D624) |
| **The same one, in *Edit*** | "Your report says where it is now" | "You moved a hazard this put on the map, and then took it off. Your report doesn’t say where it was." |

**What the build found.**
- What was pressed last was held instead of the rows, however long ago, if it was under them or beside the sheet. A track
  is chosen beside the list and a hazard drawn over it, so neither press holds anything in the list now.
- Nothing watched what grows above the sheet's questions. Chrome hides that by holding the page itself; Safari doesn't.
- The way back from a deleted report goes past the entry kept for the phone's Back button. The question it was asked in
  closed a moment later, and stepped off that entry again.
- "Is there anything to save" was only ever turned on. It is now whether the edit says what was posted. After a save
  that came back as an error there's always something to save, since it may have landed.

**What the server does.** Taking a moved hazard off the map writes the answer that put it up into
`reports.movedThenTakenBack`, in the write that already took it off that report's list. At most one short key for each
answer on the report, so there was nothing to prove on a backend at its limits.

**What it left:**
- **One moved and taken off before this** still says only "part of the lake": nothing recorded it.
- **Staff can't see it either, once the hazard is off the map.** While it's up, its page has *Edit history*, with each
  move and how far. Taken back, it has no page. The lake's *Taken down* list, the author's record and History say that
  its author withdrew it, and when, and not that it was moved first.
- The phone app has none of it. Both are on [the running list](./B04-skater-contributions.md#the-running-list).

**Not tried:** any of it in a signed-in app, on a phone, or in Safari.

### 8.37 A lake too long for "the east side" (2026-12-31)

§8.34 left seven sides of two big lakes that never reach the map. Asked how to draw them, the founder said nobody means
the whole of one. D625 is what changed, and why.

| Said of a lake over 20 km | Before | Now |
| --- | --- | --- |
| **Open water, and where** | the lake's ends and sides first, then its bays and landmarks | a search over bays and landmarks first, then the map, then words |
| **Open water, off a landmark** | its name was taken, no hazard was made, and the sheet didn't say so | "Mark the water you mean by Thompsons Point", with the map there, and how much water. On a lake of any size |
| **A spot marked a long way from its landmark** | only the closest landmark's name was ever used | keeps the one picked up to a tenth of the lake away. Past that the name goes and the sheet says so |
| **Somewhere they can't find** | nothing to do but leave it unsaid, or say the whole lake | "Can’t place it? Say it in words" |
| **Will it be on the map?** | "goes on the map as a hazard", wherever a place was picked | what the server will do with it: on the map, not on the map, or that it depends on the lake's shape where that isn't known here |

**How it's built.** `lakeParts.ts` measures how far an outline reaches, `wherePick.ts` is what each press makes of the
answer and what's offered, and `sightingPin` is the server's own check, moved to core so the sheet's words can't say
something else. Both apps draw from those. `whereCardsFor` says which cards still need an answer: a landmark with no water
marked is one of them.

- **The full outline decides, never the simplified one the sheet draws.** The two can differ by enough to land on either
  side of the line. Until an outline comes, no end or side is shown to be taken back. Where none will come (no signal), all
  of them are.
- **30 lakes are over the line.** The nearest under it reach 18.2, 18.0 (Sebec) and 17.7 km (Owasco).
- **The check is a beat behind the press.** Cutting a side out of a shore as long as Winnipesaukee's takes up to half a
  second, once; a spot takes about a millisecond.
- **On the website** picking a landmark moves the map there by itself. **On the phone** the sheet's own lake has no zoom, so
  *Mark the water* opens the real map (`whereDraw`), as an accident's spot does. The report changes only when *Done* hands
  the spot back.
- **The server takes what it always took**, a whole side of Champlain among it, and files it where it fits.

**A landmark inside a bay** (added the same day) put all of the bay on the map, unasked: Inland Sea, then Savage Island. So
did a landmark beside a part of a smaller lake, and the Inland Sea by itself. `meansLess` is all three. The sheet asks for
the water, and says "All of Inland Sea goes on the map for now" until it's marked. Marked, the spot is the hazard, and the
bay and the landmark stay in the words. A part doesn't: a spot takes its place, as it always has.

**The words** (`where.words`, up to 120 characters) are a skater's writing. A search of Latest finds them, a purge clears
them, and the hazard a place makes never repeats them. A purge leaves `''` where they were all that said it was only part
of the lake. A phone app from before this shows the answer without them: "Still open", with nothing about where.

**The schema** has one new optional field, and nothing stored is rewritten. The server ships before the web.

**What it left**, on [the running list](./B04-skater-contributions.md#the-running-list):
- **An old report that says "east side" of Champlain** still makes no hazard. *Edit* now says so.
- On the phone, Android's Back leaves the map with the question still up there.
- **Not tried:** a signed-in app, a real phone, or the website's map with its own tiles.

### 8.38 A flag is never lost, and a refusal says why (2026-12-31)

From a look at reading reports in a browser, as somebody who flags, comments and rates. Built for the web and the server;
two optional fields, nothing to run. Decisions: D645, D646, D647.

| | Before | Now |
| --- | --- | --- |
| **Flagging a report as spam, then as dangerously false** | thanked both times, and the second was dropped: no flag, no email to staff | both are kept, the second in the Safety lane with its email |
| **The same reason again, with more to say** | thanked, and the words were dropped | they're added to the note a moderator reads |
| **The Inbox, when one person flags for two reasons** | couldn't happen | counted as one person |
| **The answer, when a moderator decides both** | | one notice, and if one decision is undone first, it's about the other |
| **A flag, block or comment the server won't take** | "Check your connection and try again" | the server's own reason in a toast, with what was typed still there |
| **A flag's note** | could be sent over its limit, and was refused | stops at the limit, and counts down near it |
| ***Not helpful* on somebody you blocked** | did nothing | isn't offered |

**What the build found.** An automatic flag names the person whose rating set it off. It stood in for that person's own
flag too, so theirs was dropped the same way.

**Proved on a throwaway local backend** (2026-12-31, localhost only), every note at its longest (1,000 three-byte
characters), against limits of 16 MiB read, 32,000 documents read and 1 s of the function's own time:

| | read | documents read | written | function time |
| --- | --- | --- | --- | --- |
| a flag on a report whose Inbox item holds 500 | 0.18 MB | 512 | under 0.01 MB | 29 ms |
| dismissing 500 flags: 125 people, four reasons each | 8.24 MB | 6,271 | 3.71 MB | 277 ms |
| undoing that | 9.88 MB | 4,777 | 3.52 MB | 485 ms |
| taking the report down: 500 of its 628 open flags, every lane | 8.82 MB | 6,281 | 3.71 MB | 485 ms |
| undoing a dismissal of 500 people who have each flagged for all six other reasons since, page one of two | 8.77 MB | 4,423 | 1.88 MB | 696 ms |
| a merge at the most flags it takes (90), each person with all six other reasons on the lake that stays | 3.57 MB | 1,607 | 0.54 MB | 126 ms |
| undoing that merge | 1.77 MB | 1,092 | 0.54 MB | 114 ms |

One flag more, and the merge is refused before it writes.

**What it left.** A takedown closes at most 500 flags of a status, as before. In the Inbox's list, a row shows the first
reason only, and one that starts with an automatic flag doesn't name who flagged it later; both are in the item once it's
opened. The phone app's half is on [the running list](./B04-skater-contributions.md#the-running-list).

**With the founder:** what somebody who was blocked should see when they press *Not helpful* (D647). Answered: §8.59.

**Not tried:** any of it in a signed-in app or on a phone.

### 8.39 Many lakes, the second pass (2026-12-31)

What the founder ruled on after §8.35. Web, core and the server, with two small things in the phone app; no change to what's
stored, and nothing to run. Decisions: D626, D627, D628, D629, D630.

| | Before | Now |
| --- | --- | --- |
| **Reports in a post** | ten | twenty |
| **The next lake** | starts empty | starts with how the last was seen, and its day |
| **A thickness, on a card** | nowhere, but for the thin-ice warning | "3″ · measured once", in gray |
| **Who a look from shore is for** | four to pick from, and *Experienced only* added on thin ice | *Don't go* or nothing |
| **How a look from shore was** | needed | not needed |
| **A bay picked in the search** | the whole lake | its map and lists start with the bay |
| **An unnamed lot, on a report** | "Parked at one of the lake's lots" | "Parked at the lot near" a place, or "toward the east" |
| **A hazard whose time can't be right** | "Check when your report says you got off the ice." | "Check the day and time on your report." |
| **Delete on a tab, then Enter** | dropped a filled-in report | starts on *Keep it* |
| **Taking off a lake seen from shore** | "when you were out" | "when you looked" |
| **Taking off the open lake** | opens the first | opens the one beside it |

**Proved on a throwaway local backend** (localhost only), every report at its most: 25 located sightings that make a hazard, 30 ice kinds
and 30 surfaces with notes, 50 readings, 15 photos, 5,000 characters of notes; 20 people following each lake. Limits: 32,000 documents
read and 16,000 written, 16.8 MB each way, 1 s of the function's own time. The times are from a
busy machine: the low end is a quieter moment, and at its busiest the largest posts were stopped at 1 s and went through on
another try.

| | documents read | written | read | written | function time |
| --- | --- | --- | --- | --- | --- |
| posting twenty, on twenty lakes | 3,394 | 1,622 | 9.20 MB | 3.87 MB | 332 to 983 ms |
| posting twenty visits to one lake | 3,636 | 1,481 | 8.30 MB | 3.59 MB | 245 to 812 ms |
| posting twenty, on the region's twenty largest outlines | | | 11.69 MB | 5.39 MB | 631 ms |
| posting twenty everyday ones, two hazards drawn on each | 2,964 | 1,324 | 2.76 MB | 0.99 MB | 242 to 937 ms |
| editing one of them | 371 at most | 7 | 7.63 MB at most | 0.68 MB | 115 to 317 ms |
| deleting the post | 820 at most | 191 | 12.72 MB at most | 4.59 MB | 98 to 303 ms |
| posting twenty, each with 25 hazards of 20 corners | | | 15.99 MB | | fits; at 30 corners it's refused |
| posting five, each with 25 hazards of 500 corners | | | 13.61 MB | | fits; six read 16.33 MB, and eight are refused |

Before this, ten such reports couldn't be deleted (over 16.8 MB) and twenty couldn't be posted (over 1 s).

**Latest reads every report of every post on its page**, and that hasn't changed. Six of the largest twenty-report
posts read 12.35 MB and 2,618 index ranges of 4,096, so a page of twenty posts holds about eight of those, and about
nine everyday twenty-report posts (some 21 ranges a report with three photos). Ten-report posts reached the same
ceiling at about twice as many, so it isn't new, but it's nearer. Left on B04's running list.

**What the build found.**
- **A post read its author's other reports for every report it filed**, at their whole length, to find they were the author's.
  It reads other people's near those times once.
- **Badges were counted once a report**, and a spot in open water drew its circle only to throw it away. Those two were most of the
  time.
- **A post's search words had no limit.** Twenty reports with every note full type most of a million characters.

**What it left**, on [the running list](./B04-skater-contributions.md#the-running-list): the phone app's half, and what's read out
of someone's writing against an answer carried from the lake before.

**With the founder:** the questions are in the pull request.

### 8.40 A report's map: marks on their spots, and photos that open (2027-01-01)

From the same look at reading reports in a browser. Built for the web only: nothing on the server, nothing to run.
Decisions: D650, D651, D652.

| | Before | Now |
| --- | --- | --- |
| **Tab to a hazard off the map's edge** | every mark slid off its place, until the page was loaded again | the map goes to it, and every mark is where it belongs |
| **Press a numbered photo on a report's map** | the lake under it opened and the report went away | the photo opens, and closing it comes back to the report |
| **Press just beside one, or on the report's track** | the same | nothing |
| **The number on a pin** | nowhere in the report | on the photo, and in the viewer |
| **A hazard opened from a report, or from the lake's own list** | the map stayed, with the hazard off it | the map goes to it if it can't be seen |
| **The name and answer over a hazard** | came back over the map when its page was closed | goes with the page |
| **The next lake, on a phone** | as tall as the last was left | half height, with its map |
| **The depth key, on a phone** | over the corner of the map, and gone wherever it met a mark | in the row along the map's foot, always there |
| **A tap on a hazard over a put-in, on a phone** | named the put-in, off the hazard's very middle | opens the hazard |
| **Two quick taps on the row along the map's foot** | zoomed the map | nothing |
| **A hazard under the depth key, on a wide screen** | hidden, and couldn't be pressed | drawn over the key, and opens |

**What the build found.** The marks' layer hid its overflow, and a browser still scrolls such a box to bring a focused thing
into view. It is clipped now, which can't be scrolled. The forms' maps, the console's and the kit's map pane had the same
box. The "2 hazards" that stayed over the map was the see-through name a pointer brings up, not the list of hazards: any
focus brought it up, the one a closing card hands back included.

**What the check in a browser found** (2027-01-01). The first build folded the depth key under a button on a phone. Open, it
covered hazards on Lake Morey and took their presses, because it was only checked against the marks when they moved. With
two pins 16 px apart, a mouse on the middle of one opened the other. A second check found both put right, and three more
things on a phone. A hazard drawn over a put-in opened only from its very middle. Two quick taps on the row along the foot
zoomed the map. And a lake was framed with its shore so near that row that a hazard there was half under it. Those are
fixed too.

**What the review before the pull request found.** A finger on a hazard's corner, or on the edge a number has round it, could
open a photo beside it: that was measured as a circle, and a hazard is a square. The map could slide back to a mark when its
browser window came back from behind another, go to a hazard after somebody had moved the map while its card loaded, and
carry a mark just tabbed to off its other edge. On a small phone it put a hazard under its own sheet. And in large text the
depth key's figures ran into each other.

**What it left.** In the console's drawing modes, tabbing to a hazard off the map doesn't move the map, since its own list is
how a key gets to one there. Somebody who pans a hazard under the phone's row leaves it there, and presses the half that
shows. The phone app's pins are plain dots with nothing to press, and weren't touched.

**Not tried:** a real phone, a screen reader, or less motion.

### 8.41 Ratings, comments and a flag's note behave (2027-01-01)

From the same look at reading reports as §8.38. Built for the web and the server; one optional field, nothing to run.
Decisions: D665 and D668 are the founder's yes, D666 his words for deleting a comment, the rest the builder's calls.

| | Before | Now |
| --- | --- | --- |
| **Pressing *Helpful* again** | did nothing and said nothing | takes it back: the count, the points, and a notice not sent yet (D665) |
| **Deleting a comment** | asked in a report's words, about the lake and the feed | "It comes off the report now, and you can’t bring it back. Replies to it stay." (D666) |
| **A comment its author deleted, with replies** | "This comment is hidden.", as if a moderator had | "Deleted by the person who wrote it." |
| **The second press of a delete** | 3 seconds, its words in four short lines beside the buttons | 10 seconds, on a line of its own (D667). The console's too |
| ***Edit* on a comment** | the cursor wasn't in the box, and a typed space closed it | the cursor is after the last word, and nothing else is there to press |
| **Esc in a half-written comment** | closed the whole report | leaves the words where they are. The next one closes the report |
| **A comment or a flag's note of some length** | two or three lines, however much was written | grows to a limit, and says when a paste didn't fit (D669) |
| **A flag's note, when its box closes** | gone | there when it opens again, until it's sent (D668) |
| **Times on comments** | stood still while the report was open | move on |

**What the build found.** Each time *Helpful* was switched off and on, the author's points ledger grew by two rows, and the
reads that count a report's corroborations stop at 50 or 100 rows or never stop. One person pressing for a minute could have
buried what others said. A rating given and taken back leaves nothing there now.

**Measured on a throwaway local backend** (2027-01-01, localhost only, on a busy machine), a press on a report or hazard
whose author has N reports, N hazards, N answers and N ratings of their own, against limits of 16 MiB and 32,000 documents
read, 4,096 reads and 1 s of the function's own time:

| | read | documents read | reads | |
| --- | --- | --- | --- | --- |
| giving a rating, N = 300 | 1.66 MB | 2,759 | 1,345 | lands |
| taking it back, N = 300 | 1.65 MB | 2,710 | 1,343 | lands |
| giving a rating, N = 500 | 2.76 MB | 4,559 | 2,145 | lands |
| taking it back, N = 500 | 2.74 MB | 4,510 | 2,143 | lands |
| giving a rating, N = 700 | | | | over 1 s, refused, as on main |

Taking one back never costs more than giving it. It did on a hazard at first, where two people's badges were worked out in
one write (3.29 MB at N = 300, and over 1 s at 500), so the second person's are a write of their own.

**What it left.**
- **A rating of somebody with about 700 reports and 700 hazards fails**, and did before: their badges are worked out from
  their whole history in the same write (`computeBadgeStats`, A01). Nobody is near that.
- Somebody else's new comment still pushes the box being typed in, and a notice about a comment still opens the report at
  its top.
- A flag a moderator has dismissed is asked again when one of the same people takes *Not helpful* back and gives it again, as
  switching could.
- A *Not helpful* from before this change doesn't say which flag it was counted on. Taken back and given again, it counts
  once more on that flag, once.
- The phone app's half is on [the running list](./B04-skater-contributions.md#the-running-list).

**Not tried:** taking a rating back in a signed-in app, which needs the server first, and any of it on a real phone. The
rest was checked in a browser before it merged.

### 8.42 Latest scrolls as one page (2027-01-01)

The founder's four remarks on Latest, and a look at it in a browser at a desk's and a phone's size. Built 2026-12-31, for
the web only. Nothing on the server, and nothing to run.

| | Before | Now |
| --- | --- | --- |
| **Scrolling Latest** | each column on its own, the feed's bar drawn over the posts | one page, its bar at the window's edge (D640) |
| **A wheel over the margins, the gaps or the top bar** | nothing | moves the feed |
| **The filters, taller than the window** | a second bar | they go with the page until their end shows, and hold |
| **The window made wider or narrower, well down the page** | several posts away | the post at the top of the view is still there |
| **Side to side** | the filters and the feed each moved a little | nothing does, but a row of photos in itself |
| **A phone's bar of three** | its column scrolled under it | the same, with the page |
| **A report opened from the feed** | there at once, and gone at once | slides in and out (D641) |
| **"Why it matters", and every other question on a card** | could run over the top bar, which stayed lit; a press on the report didn't close it | under the bar, over one scrim, closed from anywhere outside (D642) |

**How the scroller is shared.** The frame around every page (`SkaterFrame`) already had one scroller, and Latest had put
its own inside it. Latest uses the frame's now. `pageArea` lends it to the page, with a name for each list's place and the
box around it, where the report's sheet goes: in the page it would be as tall as the page, and scroll away with it.

**How a side column holds.** The browser does it (`position: sticky`), so the column never trails the page. A script
changes what it sticks to only when the reader turns round (`columnHold`, tested over random scrolls). A list that starts
over puts the page at its top with the column's head still over it; scrolling up there brings the head back.

**What the build found.**
- The feed's sideways pixels came from the photo row, which reaches past its card, and the filters' from the corner dots
  and press areas of their buttons. Those are meant to reach out, so they have the page's margin to do it in.
- A dialog opened from another has no backdrop in Base UI, and a press counts as outside only on a backdrop. Each of our
  overlays had made up for it in its own way, and the sheet's let a press do nothing.
- Base UI plays no entrance for a sheet that mounts already open, which one opened by an address always does.

**What a check of the build in a browser found**, all since fixed:
- A double tap on a card opened its report and closed it again: the second tap fell on the scrim while the sheet was on
  its way.
- A filter pressed far down the page could be thrown off screen. While the new list loads the page is short, the browser
  cuts its place to fit, and the filters took that for the reader turning round.
- Where the feed landed after that was the browser's own doing. It starts at its top now.
- Closing a report loaded at its address went to its card and then back to the top.
- A wheel over the offline notice moved nothing, nor over a toast. Base UI gives a toast a dialog's role, so while one was
  up the page also took no wheel from the top bar, and `/` didn't open search.
- The first answer to the double tap was a half second in which a finger could press nothing in a new sheet. People in a
  hurry lost presses, and a slow phone's double tap got through: it was timed when the page heard it. The rule is about the
  double press now, by the presses' own times (`double-press`).

**What the last review found**, also fixed:
- With a question open over a report, Back left the question up and working while the report slid away.
- A delete answered as the report slid out, or a second quick Esc, went back a page past Latest.
- A phone turned on its side lost a half-typed filter.
- A double press on the scrim closed the sheet and pressed what was under it, since the page is live at once. The rule
  about a double press counts the press that closes something too, a photo as well.
- For a moment after a sheet closed, a wheel over the top bar moved nothing and `/` didn't open search: one on its way
  out still counted as open.
- A quick press for something in a report still sliding in closed it, or hit a button on its way past. A sheet takes no
  press until it has stopped. The first try (#404) knew a sheet by its slot's name, which a report's has of its own, so
  it missed the report. A sheet says that it slides now (`SLIDES_IN`), and the stories press on a real report.
- An open photo with *Flag* beside its × stood 24 px left of the middle of a wide window.
- **Left:** a double tap on the × of a report beside its lake also zooms the map, which hears a finger for itself.
- The map opened from a hazard beside its lake had the page bright round its edge.

**What it left:**
- **A side column's place isn't kept through Back.** Far down the page it opens with its end showing. Nor is a phone's
  *Reports*, when Latest was left from *Filters* or *Wanted*.
- **No ring round the card when a report is closed with a mouse or a finger on its own button.** The focus is there; the
  browser draws its ring for a keyboard.
- **The card beside a lake has no motion** (D641).
- **The keys are the browser's own**, so they move the page only once it has been pressed or focused.

**Not tried:** a real phone, Safari or Firefox. Checked signed in on dev, at a desk's size and a phone's.

### 8.43 Where a hazard is, and who saw it last (2027-01-01)

Two sentences on a hazard that weren't true. Web, with the words in core and two more fields on what a hazard reads as
(`fromLandmark`, `seenByAnother`). The phone app has the second; it names no landmarks. Nothing stored changed. Decisions: D680, D681.

| | Before | Now |
| --- | --- | --- |
| **A hazard 1,640 ft from a brook** | "By Glen Falls Brook" | "About 1,650 ft north of Glen Falls Brook" |
| **A long crack that starts at a bridge** | placed by its middle | "By Shaker Bridge" |
| **One on the outlet of a creek that runs through the lake** | "About 0.8 miles southeast of Fish Creek" | "By Fish Creek" |
| **One with no named place to go by** | nothing, but on the report sheet | "Toward the east", or "Near the middle" |
| **One off the shore of a big island** | so far from the island's middle | "About 0.6 miles north of the middle of Long Island" |
| **One in a bay, far from anything named** | the bay | "In Mascoma North, about 2,500 ft east of Mascoma Lake Campground" |
| **One somebody else saw and later answered otherwise** | "last seen yesterday · nobody else has confirmed it yet" | "last seen yesterday by another skater" |

Every list that names a place says it the same way: the lake's hazards, the map's *which one?*, a report's page and its
accident, the report sheet, and the hazard's own page. No email names a landmark, and no wording is stored, so nothing
already sent or saved changes.

**What it costs.** Most places are ruled out by their distance before the drawing is looked at. On the lake with the most
named places (564), or with the most a lake can have (1,500), a drawing of 500 corners 5 km across takes about 2 ms, and 10 the first time.

**A river through the lake (added the same day).** A browser check on dev found the hazard on Fish Creek's outlet. The
landmark load keeps one row for a river's two ends up to two kilometers apart, labeled at one of them, so about half
the rivers and brooks on file (4,988 of 9,553 on the 2026-11-29 load) have an end their label isn't at. Where it is was
already stored, in the row's ids, and the lake's page is now sent it (`mouths`).

**A lake with no named places** (more than half of them) now says which part of it a hazard is in: on its list, the map's
*which one?*, the hazard's page and a report's page, where only the report sheet did. A hazard in a named bay still says
the bay. Three things the review found first, in words the sheet already had:
- **The way is from the lake's middle.** The parts the sheet shades follow a lake's bends, so one at the top of an
  arch-shaped pond was "toward the south". Where the part is more than 45° off, it's the bearing.
- **One half as long as the lake is in no part of it.** Ice along the whole shore read "Near the middle".
- **A horseshoe has no middle**, as the sheet's own picker has it, and its sides are told from the hollow between its arms.
  Nor is a hazard "near the middle" of a lake over 20 km long, or any way from the middle of a lake it isn't on.

**Lots and launches always get a way**, on the water or back from it. A browser look caught the last of those rules
silencing them: a lot can be farther from a small pond's middle than the pond is long, so three by Longwater Pond all read
"Parking". Of 1,516 lakes under 3 km² with two or more unnamed lots within 250 m (the 2026-11-29 load, landmarks left out), 365
have a lot that far off. All 7,664 lots now say a way, and no two on a lake say the same: two to the northeast are "the east
one" and "the north one". On a lake with no usable outline they're told apart by that alone.

It's worked out only for a hazard that needs it: 33 ms for Champlain, and well under 1 for most lakes.

**Two crossings on dev that aren't on their lake's list.** Their ridges were taken back by the author after somebody else
had called the crossings dicey. That's refused since D613, but those taken back before it stay off the map, and each
crossing's page says so. Production may have a few, and nobody has looked.

**What it left.** An island that no source gives a size is measured from its label. A place's size is taken as round, so "by"
can be said from farther off a bent or narrow one. Somebody's "It's healing" from before the time a hazard is dated isn't
looked for once its reporter has answered that it's gone, and the page still says nobody else has confirmed it. A river
whose other end isn't on file is still taken as being at its one. An accident's place line, and the phone app, don't say
the part of the lake.

**Not tried:** either in a signed-in app or on a phone.

### 8.44 An opened report and its lake (2027-01-01)

From reading reports in a browser as somebody deciding where to skate. Web, the phone app, core and the server; one
optional field (`reports.hazardIdsLeftOut`), nothing to run. Decisions: D655 to D661.

| | Before | Now |
| --- | --- | --- |
| **A hazard its author marked from the lake's page, and not in the report** | the report said nothing of it | under *Also marked by*, with the thin ice warning if it's thin ice |
| **A hazard two people marked** | named neither beyond its page | *Noreen marked it too* |
| **Everybody else's hazards on the lake** | not said | *4 more known hazards on Lake Morey*, which leads there; with none, nothing |
| **Somebody went through the ice there this week** | on the lake's page alone | on every report of the lake, naming nobody |
| **From a report to its lake** | no way | its name, and *More reports · Weather · Getting there* |
| **A card of a report with an open lead** | looked like one with nothing marked | names the worst two and counts the rest, in every list |
| **"1.5″ (measured), held"** | read as ice that holds people | *held Noreen on Dec 23* |
| ***Conflicting reports*** | said nothing when pressed, and wasn't on a card | says what conflicts, and is |
| ***Candled ice*** | a word | a press says what it is |
| ***Still open*** | read as open to people | *Open water* |
| **A draft opened again** | unticked every hazard marked since it was saved | keeps what was unticked, and nothing else |

**What the build found.**
- **A hazard drawn wide carries the shore it covers**: 160 KB for one 5 km across on a shore of 8,000 points, where an ordinary one is
  half a KB. Forty of those and a page of cards was past the 16 MiB a read may take, so counting hazards wasn't a limit. A read
  now stops by what it has weighed, and says what it didn't get to (D655).
- **Time runs out before weight does.** At 4 MiB of hazards a page of cards was mostly stopped at 1 s; the limit is 2 MiB, and 4 for
  the open report.
- **One person could have used up a page's read**, and left the thin ice others marked unsaid on their cards. Nobody can now.
- **A page can be newer than its server**, as a pull request's preview is, and the one new read took the whole report down with
  it. The report now shows without it, and says there may be more hazards.

**Proved on a throwaway local backend** (localhost only, on a busy machine), against limits of 16 MiB and 4,096 index ranges read and
1 s of the function's own time:

| | read | index ranges | function time |
| --- | --- | --- | --- |
| twenty cards, no hazards | 0.02 MB | 319 | 230 to 330 ms |
| twenty cards, their author's forty hazards at 160 KB each | 2.27 MB | 302 | 474 to 944 ms |
| what's around a report, on a lake with over 300 ordinary hazards | 0.17 MB | | 80 to 190 ms |
| what's around a report, on a lake with as many of the widest | 4.34 MB | 92 | 410 to 800 ms |

Measured before one author's hazards were held to a quarter of a page's read, which came of the review of the pull request: the
second row now takes several such authors, where it took one. The first calls after new code was loaded were sometimes stopped at 1 s, and went through on another try. Each report on a
card adds two index ranges, so a page of Latest reaches the ceiling in §8.39 about a tenth sooner.

**What it left**, on [the running list](./B04-skater-contributions.md#the-running-list): the phone app's links to the lake, and
the group email's warning.

**With the founder:** the questions are in the pull request.

**Checked in a browser** (2027-01-01), signed in, at a phone's size and a laptop's, against a server without the new read: twelve
reports opened in full and said there may be more hazards. An ice word's explanation lay over the way back and let the report
show through it; it opens under the word now, on a solid ground.

**Not tried:** a real phone, the phone app, or what needs the new server: *Also marked by*, the count of other hazards, the
accident's line, a card's hazards, and posting with one unticked.

### 8.45 Latest's filter groups (2027-01-01)

Four faults from the reading sessions: two about a thickness filter, one about a drive time and one about the headings.
Built 2027-01-01 for the web and the phone app. The server's answers gained one optional field, and an item for a page that asks. Nothing to run.

| | Before | Now |
| --- | --- | --- |
| **"Thickness at least 3 in"** | reports with no thickness mixed in with those that gave one | three headings, in order (D675) |
| **A report of 3 in, and 1.75 in by the inlet** | listed as a match, with neither figure on its card | under "Some readings are, or may be, under 3 in", with both (D676) |
| **Load more** | one, at the end | one for each group; nothing goes in above what was read |
| **A *Don't go* that leaves the detail out** | at its own day | in the last group, with a line at the top that goes to it |
| **A report with no reading that reaches the figure** | left out without a word | left out, and counted at the top with how many of them warn, and of what (D676) |
| **Enter in the thickness box** | nothing | applies it |
| **A drive time with no home set** | an empty page that said no reports matched | every report, why, and *Set home* (D677) |
| **Thursday afternoon's report, at six on Friday morning** | under *Today*, and "Yesterday" once opened | under *Yesterday* (D678) |
| **December 20's report, on January 1** | under *Earlier this month* | under *Last month* (D678) |

**Who decides the group.** The server does, as it builds a card, since it holds every reading and a card doesn't. It sends
the group and, for the middle one, two figures and a place in words (`filterFit`). Core's `latestFeedGroups` lays them out
for both apps.

**How nothing jumps.** When one group asks for more, every other one stops where it is (`openGroup`). What comes later for a
stopped group is held and counted at its foot.

**How a page says what it left out.** Convex's paging hook hands on a page's items and nothing else of it, so they are one
more item at the page's end, each report's id and its warnings, taken out before anything is drawn. It's asked for inside
the filters, which an older server reads past. An older page or phone app never asks, and is never sent one.

**What a check of the build in a browser found**, all since fixed:
- On the server from before this, every report was under "No thickness given", over cards that gave one.
- The last page moved what was being read up by 136 px: the earlier groups' buttons went. At a desk Chrome holds the page's
  place by the column of filters, which doesn't move.
- "Reported with no snow" held reports that never mention snow, and a 3 in reading said 8 cm under "Some readings under
  8 cm".
- Enter did nothing in the thickness box.

**What a read of the whole change found**, all since fixed:
- A *Don't go* could wait behind the first group's own *Show more* with nothing on the page saying so.
- A filter changed and changed back kept where its groups had stopped, over pages that had started again.
- *Show more* in one group, pressed while another's page was coming, took that page from it.
- On the phone, a page asked for before the first scroll went in above the reader.
- A page of posts with readings in dozens of bays each read every one of them, past Convex's limit. It's one a report now, and
  the largest page a feed can have (20 posts of 10 lakes, hazards marked on each) reads about 1,600 ranges of 4,096, as many as
  with no filter.
- The phone's map measured a drive time from home while they were traveling.

**What it left:**
- **A 3 in reading is 8 cm on the report itself**, and "just under 8 cm" only beside the filter's figure.
- **The phone app's line about a warning further down doesn't go to it.** It says so and no more.
- **A home just set, whose zones aren't worked out yet,** leaves a 30 or 60 minute list with favorites alone, and no word why.

**Just after** (2027-01-01): a *Load more* whose page had nothing for its list says so in the button, "No more found. Look further
back", so nothing under it moves. It had come back as it was, as if the press was lost. A thickness with only a top is "up to 3 1/2 in",
where it had been "under 3.5 in". A guard holds both apps to asking without a drive time where there's no home. The phone app's one
list, outside the groups, has no such button: it loads as it's scrolled.

**Not tried:** a real phone.

### 8.46 Photo flags, and taking a flag back (2027-01-01)

From the same look at reading reports as §8.38. Built for the web and the server; one new flag reason, nothing to run.
Decisions: D670, D671 and D672 are the founder's yes, and in D674 that somebody blocked is never told is his; the rest are
the builder's calls.

| | Before | Now |
| --- | --- | --- |
| **One photo that's wrong** | only the whole report could be flagged | *Flag* is in the photo viewer, beside the × |
| **A picture that's somebody else's** | no reason fit | "Not their photo", for photos only (D670) |
| **Pressing *Flag* on what you've flagged** | the empty form, as if you hadn't | what you sent and when, each with *Take it back* until a moderator decides (D671) |
| **Adding to a flag's note** | counted down from 1,000, then was refused | counts what's really left, and says what to do once it's full (D673) |
| **Why a flag was refused, with a phone's keyboard up** | a toast over *Send* | along the top, clear of it (D673) |
| **A report's link, signed out** | "see this report" | "see this report about Joe's Pond", and nothing else of it (D672) |
| **Flagging a person** | a form of its own, with other words and another promise | the one everything else has (D674) |
| **Blocking somebody** | didn't say whether they'd know, or can still comment | says both (D674, D719) |
| **The page of somebody you blocked** | "doesn't exist or isn't visible to you" | "You blocked …", with *Unblock* (D674) |

**What the build found.** Taking back a flag on a lake left the lake's row in the console counting it; that row is worked out
again now. A live flag inside a feed's card brought the sign-in library into every story with a card in it, which then
couldn't load, so the page hands the flag to the viewer.

**What the review before the pull request found.** The flag box waited for the list of what had been sent before. With no
signal it waited for good, and where the server couldn't give that list it took the page down with it. The form doesn't
depend on it now, and nor does the page of somebody who isn't available on the list of blocks. A flag was offered on
somebody's own photo. Taking one back said nobody would look into it, which isn't so with another reason or somebody else's
flag still standing. And the toast was only clear of the keyboard on short phones.

**What it left.** The phone app can't flag one photo or take a flag back, which is on
[the running list](./B04-skater-contributions.md#the-running-list). A link's preview and its tab's title say nothing of the
report, as before. A hazard's link and a bounty's say only what they are. In the Inbox, a flag on a hazard's photo or a
launch's doesn't name its lake: that is on the running list too.

**Not tried:** a flag sent or taken back in a signed-in app, which needs the server first; a real phone; a screen reader.
The rest was checked in a browser before it merged.

### 8.47 What a moderator and a writer are told (2027-01-01)

A moderator who hides something gets a receipt with Undo, and sees who hid it. Its writer is told, never why or by whom.
Hiding closes its open flags, except the moderator's own. Staff learn only that a flag about them waits. Web, server and
phone app; an index and one kind of notice, nothing to run.

Decisions: D688, D689 and the closing of flags (D685) are the founder's; the rest of D685, D686 and D687 the builder's calls.

| | Before | Now |
| --- | --- | --- |
| **Hiding a report from its own page** | the page turned into "may have been removed", and nothing said it worked | the box says first what goes and what stays; then a receipt with Undo, and the page says who hid it (D685) |
| **The flags on it, when it's hidden there** | stayed open in the inbox | close, and whoever sent them is told. The moderator's own stays open |
| **A hidden report, to a moderator who flagged it** | no Restore, and no reason | the reason, where the buttons would be (D686) |
| **A complaint about a report** | its notes | its title, its hazards and a way to open it (D687) |
| **A flag about a moderator, to them** | who sent it, why, and their words | "A flag about you is waiting for another moderator." (D688) |
| **A writer whose report or comment was hidden** | "isn't available", or nothing | a notice after a minute, and its own words on its own page (D689) |

**What the review before the pull request found.** Two presses on one report shared a minute, so the second could be told
seconds after it was pressed. A comment brought back on a report that was itself down was said to be back where others could
see it. The inbox's list asked a different question once the first flag about its reader came in, and a real backend refuses
the page after that. A flag about a staff member could still be made out from Machinery's record of the alert, from a
colleague's totals, and from an undone hide. The page named whoever undid a removal as the one who hid the report. And on a
phone the notice about a comment led to a page that said nothing of it. All are fixed.

**Measured on a throwaway local backend** (2027-01-01, localhost only, on a machine with six times the work it
has cores for), against limits of 16 MiB and 32,000 documents read, 16,000 written, 4,096 reads and 1 s of the function's own time. Each
flag had the longest note it can hold, and its own sender to tell:

| | read | documents read | written | reads | |
| --- | --- | --- | --- | --- | --- |
| hiding a report with 300 flags | 4.3 MB | 3,108 | 1,228 | 1,788 | lands |
| hiding a post of 20 reports with 300 | 5.3 MB | 3,552 | 1,277 | 1,822 | lands |
| undoing that | 2.8 MB | 2,359 | 997 | 1,847 | lands |
| hiding that post with 500 | 7.9 MB | 5,754 | 2,097 | 2,823 | around 1 s: of 10 tries at it or the report, 2 landed |

500 is the most one takedown closes, in the inbox as on the page, and the cost is the same in both. The inbox's own list, on
the same backend, kept its place when a flag about its reader came in between two pages, where the question as first built
was refused.

**What it left.**
- **Hiding something with some hundreds of flags may fail, and hide nothing**, on a busy server. The inbox's Hide already could.
  (It hides at once since, §8.56.)
- While a report is down, nothing is said of a comment on it that is hidden or brought back. (It waits for the report since, §8.53.)
- On a phone, the banner for a removal doesn't take the place of the one that said it was hidden.
- A writer who had these notices off when something came back isn't told if it's hidden again, even with them on by then.

**Not tried:** a real phone, and the notice itself on a phone or in an email.

### 8.48 A report's map over Latest (2027-01-01)

The founder's call after the same look. The maps are the web's alone. The phone app has the (i) on where a report's weather came from,
*Getting there* after its author's own words, and no "not" parted from its "safe". Nothing on the server, nothing to run. Decisions: D690 to D693.

| | Before | Now |
| --- | --- | --- |
| **A report opened from Latest** | no map | its map as a picture, under its head |
| **The order of a report** | the lake, the ways on, who, claims, the warning, title and words | the lake, who and when, title, the warning, the map, words, claims |
| ***More reports · Weather · Getting there*** | over the report | at its foot, with *Open lake detail* |
| **Hazards the report doesn't mention** | a count, in words | on the picture, where they are |
| **Its photos' numbers** | only over its lake | here too, on the picture and on each photo |
| **Where the ice was measured** | in words, where its author gave them | a plate with the figure at each spot, on this picture and on the map over the lake; a reading without one says so |
| **A photo in the viewer** | its number | its number, and what it was taken near, where that has a name |
| **With no signal (D700)** | | a picture that's drawn stays; one that isn't says it will be there once the signal is back |
| **Back on the full map, opened from the picture** | | the report over Latest again |

**What it costs**, on a desktop slowed six times to stand for a slow phone: 5 ms to work out for Mascoma, and about 50 ms for
a made-up lake with a 12,000-point outline, 70 islands and 120 hazards. It opens no canvas.

**What the first look at it signed in found** (test accounts, a phone's screen and a laptop's, 2027-01-01):

- **Back from the full map could land part-way down a report nobody had scrolled.** The router knew the drawer's scroller by its
  spot in the page, which is every report's, and Latest opens one without moving the page, so the place the last report was
  read to went along unseen and was used on Back. The drawer's scroller is now named for each opening. The card over a lake
  (`InsetCard`) has no name either, and nothing was seen to go wrong there.
- **Hazards covered plates where marks are close**, once the very reading the thin-ice warning was about. Plates were tried on
  four sides, and took the least covered. Two made-up lakes as crowded are the test now (`CROWDED_LAKES`).
- **A hazard opened from the full map goes back to the report by Back, and to its lake by Esc.** That's how every card opened from
  a pin works, so it's left.

**What the review of the whole found** (2027-01-01), past the wording in D690 and D691:

- **The lowest of five readings at one spot could be one of *+2 more*.** Only the thin ones were sorted.
- ***No known hazards* could stand under a report that says *Open water, the whole lake*.** The picture asks the report too now
  (`tellsOfHazards`): a hazard it lists, open water, skim ice, overflow, an accident, or thin ice with no spot.
- **A photo from the road could frame a picture with no lake in it.**
- **A report deleted from its full map was one Back away again.** Opened from the list, it goes two steps back, to the list. Loaded
  at its own address over Latest, there's no list behind it, and Back from Latest still comes to *Report not available*.
- **The lake's hazards (`hazards.listForBody`) are read with no limit**, and now by every report opened over Latest. The most on
  dev is 42 on a lake: 43 kB, and 10 answers. `aroundReport` reads the same rows already, up to 300 and only this season's.
  Nothing was changed on the server.

**What the second look at it found** (2027-01-01):

- **An author's page opened part-way down, at the report just read.** A card that goes away gives focus back to the row that opened
  it, and looked for that row on whatever page came next. An author's page lists the same report, so it was scrolled to. It
  did that from any open report, before this work too. Now a card left for another page looks for no row there
  (`useSteppedOn`): focus is on the page, at its top. Closed, or gone back from, it's as before.
- **At a desktop's width the full map fitted the whole of a big lake**, and its put-ins covered the track and the readings. It uses the
  picture's rule now (`partOfLake`).
- **The full map said nothing of hazards where the picture says none is known.** Its key does now (`hazardWords`).
- **An author who had moved a hazard and then taken it back still read *No known hazards*** over it, though their report lists it
  for them. What's said goes by that whole list now, on both maps.
- **On a phone's full map, with nobody to name, no one was told which watch drew the line.** The card says it now.
- ***Open lake detail* and *More reports* open the same view.** Neither lost its target: the lake's page opens on its *Reports* tab. Known
  hazards come first there, and going straight to the list would pass them by, so it's left.
- **Left: a phone on its side, under a title of three lines, shows none of the thin-ice warning** until it's scrolled (390 px tall, 32 of
  them the test site's own bar). The bar over the card and the actions under it take 120 px between them, and only making those
  smaller for every sheet, or cutting the title, would show it in the order the founder picked.

**What the second review and the last look found** (2027-01-01):

- **On a small map two figures stood at each other's spots.** Each was in the clear, as near its own as there was room, and nothing
  asked whose dot it was beside. The rule is in D691 now, and a test holds it for layouts at random. Plates no longer share for want of
  room, which put one reading's figure at another's spot by design.
- ***No known hazards* could stand over a spring or a gas hole.** Neither map read what the lake is known for (D53). Both do.
- **One photo taken far away made the lake a speck**, since the closest frame around it was as huge as the lake's. What's too far off
  is left out first (`reachOf`).
- **Pressing a hazard from a report that had gone in to its part flew out to the whole lake, and so did closing the report.** Neither
  does beside a column. Over a phone's sheet each page still frames its own, since the sheet's height is part of it.
- **The full map was blank with nothing said while it loaded, or said the sentence over an empty field.** It says it's loading until the
  lake is on it.
- **On a phone its key said only *Track*** where a launch had been kept back. It has the whole title now.
- **Where a report's weather came from is behind an (i) by its heading**, on the web and in the phone app, in the founder's words:
  *Weather from Open-Meteo*, or *Given by the skater.*
- **On a phone the last line of the sentence was *ice is safe.* alone.** A "not" and its "safe" are never on two lines now, here
  and wherever else we say it. Stories measure where the lines break at 320, 360 and 390 px, and at twice the size of text.
- **Two letters could cover each other, or be under a hazard**, so the list said *B on the map* and the map showed none. They share a
  mark, or go on a stem, and the test of layouts at random checks that each can be seen.
- **The words on hazards lay over a phone's full map, with a launch's mark on top of them.** The founder had them taken off it. They're in
  the card, under the author's words, and the names on the map have that room back. The lake is framed as it was: no room had
  been kept for them.
- ***No known hazards* could stand on the same page as *Someone went through the ice on Mascoma Lake*.** The maps' rule asked whether
  this report tells of an accident, and never whether another one does. None of the three places says it now. Nor does the lake's own
  page, which said it under the same notice, nor a report form with an accident in it.
- **The lake's page said that none is known before it had read what's weak there every season**, and then took it back. With no hazard
  up, its list keeps its place until that is read and, with nothing there either, until the accident is.
- **A bay's page said that nobody has reported a hazard on the lake**, though its list is only the bay's. It says so of the bay now:
  *No known hazards in this bay. That does not mean the ice is safe — only that nobody has reported one here.*
- **Left: the report form doesn't know of an accident that another report tells of**, nor of the lake's spots that are weak every
  season, so its hazards step can still say that none is known. Both would be new reads, on the web and the phone. Done in §8.69.
- **Left: where a desktop's map can't start, there's no key, so nothing says that none is known**, or what that doesn't mean.
- **Left: a tall lake is small in the picture.** In a phone's 168 px strip one twice as tall as it's wide is about 70 px across. Going in to
  what the report drew would make the one that was looked at only a fifth bigger, since it lists hazards at both ends, and would put
  some known hazards outside it. A strip half as tall again for a lake like that would make it half as big again.

**Not tried:** a real phone.

### 8.49 Open water on the whole lake (2027-01-01)

A lake with no ice at all, seen from the shore, read the same as a frozen one with a hole in it. Web, the phone app, core and
the server; no new field, nothing to run. Decision: D695.

| | Before | Now |
| --- | --- | --- |
| ***Where was the open water?*** | a part, a bay, a spot, or *Mostly* at the most | *The whole lake* as well, for somebody who wasn't on the ice |
| **What a reader sees** | *Open water* | *Open water, the whole lake*, on the report, its cards, the group email, and for staff |
| **Other places said of open water**, *Skim ice*, *Frozen over* and *Snow-covered* | | step aside, the sheet says so, and they're back if it's pressed again |
| **One of those said after it** | | takes it off |
| **Sent together by anything but the form** | taken | refused, in words |
| **Open water with no place** | *Open water* | the same: never taken for the whole lake |
| **Seen from the shore, then changed to *On the ice*** | | it no longer looks chosen, and where is to answer |
| **A spot changed to it in an edit** | | the spot's hazard comes off the map, unless they drew it or somebody else has confirmed it |

Two small things about an opened report's hazards went with it (D655):

| | Before | Now |
| --- | --- | --- |
| **A hazard the report only answered about** | *Seen Monday*, which read as the report author's | *Seen Monday by Noreen*, or *First seen Monday by another skater* |
| **The author's other marks, with nothing above them** | *Also marked by* | *Marked by* |

The phone app's report doesn't list the hazards it answered about, so the first is the web's alone.

**What the review found.** Said on the second of two places, the *Open water* chip looked unpressed, and a press on it added
another answer. A spot said again after the whole lake would have put a second hazard over the first. Words typed beside a
place in a bay could have taken its hazard down and put another up. All are fixed.

**What a browser found** (2027-01-01), on a laptop and at a phone's size: the whole lake could stand beside *Frozen over* and
*Snow-covered*; a screen reader heard *Open water* alone; *All placed. Change one* read oddly with one lake to change; changed to
*On the ice*, it still looked pressed; and the folded line on a phone was cut before it. All are fixed.

**What it left.** A kind of ice, a thickness or snow can still be on a report that says the whole lake is open.

**What the founder ruled after** (2027-01-01): the spot's own hazard comes off, as any changed answer's does. It had stayed up
until he ruled. One left up by an edit in between is still listed in its report, for its author to take off. He's content with
the line under the form.

**With the founder:** those other answers.

**Not tried:** a real phone, or larger text on one.

### 8.50 With no signal (2027-01-01)

From reading reports in a browser on a bad connection. Web only; nothing stored, nothing to run. Decision: D700.

| | Before | Now |
| --- | --- | --- |
| **The offline notice** | floated over the page, and under any open report | a strip under the top bar that nothing in the page covers |
| **Reading part-way down a page, a report or a hazard as it comes** | the text moved by the strip's height | it stays where it was |
| **A comment, its delete, a flag, a rating or a hazard answer sent with no signal** | spun, or sat there | says it's waiting, and that Gli has to stay open for it |
| **The signal back after more than a minute** | what had waited was refused: "You're signed out" | it goes out as the person who sent it |
| **A reload or a closed tab with one waiting** | lost it without a word | the browser asks first |
| **Signing out with one waiting** | it could go out as the next person to sign in there | *Sign out* asks first, and it goes out as nobody else |
| **Signed out, from here or elsewhere, or somebody else signed in** | the page went on with what the last one had left in it | it loads again, where they'd have landed anyway |
| ***Sign out* with no connection** | looked done, and they were signed in again at the next load | doesn't begin, and says that they're still signed in |
| ***Sign out* the browser thought it could do** | hung on an empty page, or looked done | "You're still signed in", at once or after the load |
| ***Try again* with no network** | did nothing | "Still no signal" |
| **A flag or a comment's delete on its way** | *Cancel*, which didn't | *Close* |
| **The flag form opened with no signal** | blank, flagged already or not | says it can't check whether you've flagged it |

**What the build found.** The second row's promise was false until the third. A sign-in lasts a minute; when Convex couldn't
renew it, it took that for a sign-out, and sent what was waiting as nobody. Against Convex's own server on one machine, with
the connection cut for 150 seconds: five of five writes ran as nobody before, and five of five as the person after, 12 to 22
seconds from the connection's return (Convex's own waits between tries).

**What Clerk says when it can't be reached** depends on the browser. One that knows it has no network gets `clerk_offline`.
One that thinks it has (one bar, a hotel's Wi-Fi) gets a plain `Error` with no code, after nine tries and 162 seconds; a
sign-in page in place of an answer is a `SyntaxError`. So the app doesn't list those. It lists what a no looks like: no
token, or an answer of Clerk's in the 400s that isn't about the moment (408, 425, 429, a captcha).

**Whoever comes next.** One person sends something offline for five minutes, the signal returns, they sign out and somebody else
signs in. Holding on to the sign-in for longer (above) made an old fault worse: on main none of 30 ran as the next person, as
they'd gone out as nobody by then, and with the sign-in held up to 22 of 30 did. Now 0 of 30 as them and 0 as nobody, in each of twelve ways
it can go (three ways of leaving, four timings), with Convex's real client and the page never loading again, which is the
worst of it. `waitingWrites.test.tsx` holds that.

**How a leaving is told from a hiccup**, tried with clerk-js 6.44 itself. It says nothing (`isLoaded` false) only while it signs
out or moves to another session. Waking up, coming back to the tab and renewing a token say the same person again. A session ended
elsewhere goes straight to nobody, before the token's own 401. So nothing said is a hold, somebody else or nobody is a
leaving, and *Sign out* itself closes the connection at the press. Clerk is asked, its cookies are gone and the other tabs are told
before the page loads.

Convex's client has no public way to close the connection without breaking what's still drawn, so `lib/startAfresh` closes the
one beneath it (`sync`), which its types leave out. If a later version moved it, the other half would still hold: Convex never
hears of the next person. The tests would say so.

**Two things only a real browser showed**, in Chromium and WebKit. The app's own load has to get past Convex's "leave this page?", and
Chromium calls a window's listeners in the order they were added, capturing or not: so the one that quiets it is added before there's
a client. And a panel open on a phone steps back off its history entry as it goes (§8.10): a load at once came up at the
old address in WebKit, 8 times in 8, so it waits 300 ms.

**Signing out with no signal** was found in a browser check: with no network clerk-js ends the session on the page and says it's
done, though Clerk never heard. So the page doesn't take its word. "No connection" is the browser's word and Convex's together, as
a browser can be wrong about its network, and somebody there must still be able to leave. For the rest, the press leaves the
person and the session in the tab's storage for the next page to compare: a session that ended never comes back, and signing in
again makes a new one.

**Clerk out of reach, with everything else there.** A page just opened says the sign-in didn't work and offers *Try again*, as
before: at once if Clerk refuses, and only after some eleven minutes of Clerk's own tries if it's out of reach. Somebody already signed in goes on until their sign-in runs out, within a minute. Then the notice shows and stays,
and what they send waits and says so, until Clerk is back, and for up to a minute more, which is Clerk's longest wait between tries. Convex's server takes each call and hangs up, which used to read
as a connection: the notice would have come and gone, calling the page fresh each time. A line that stays up three seconds
is one again, though something sent during the gap is slow to be answered.

**What a second look at it found, and is built too (2027-01-01).**

| | Before | Now |
| --- | --- | --- |
| **Closing a report's edit while it's being sent** | "Your changes will be gone. The report stays as it was", and then it was sent | "Close before it's saved?", and that Gli will still try to send the changes, and say how it went |
| **That edit, waiting** | a spinner, in the form and nowhere else | says so in the form and on the report's page; a reload and *Sign out* ask first |
| **A hazard moved or redrawn with no signal** | a spinner | says so in the form and on the hazard's page |
| **That edit's form, opened again while it waits** (the browser's Forward) | started from the words before it; saved, it put them back | waits, and opens on what was saved |
| **An edit opened with no signal** | "Opening the report", for ever | says it opens once they're back online |
| **The page crashed with something waiting** | it went out as nobody, and was refused | it goes out as the person who sent it |
| **The address changed from one report's edit to another's** | the first one's form stayed up until the other was fetched, and went with what was typed in it | the other's, once it's there |
| **The page crashed with an edit being saved** | its form came back ready to save again | its form comes back still saving |
| **"You're still signed in"** | stayed up after the sign-out had landed after all, or the signal was back | goes |
| **The page after a sign-out cut short** | their own home, or a visitor's, until Clerk answered | a plain hold, and after ten seconds "Checking whether you're signed out", with *Reload the page* |
| ***Sign out* on the way in, and on "We couldn't sign you in"** | lost what was waiting without a word | asks first |
| **A browser that's wrong about having no network** | the page waited after a sign-out, and *Reload* did nothing | it loads |
| **An answer on a hazard, waiting** | didn't say which | "You answered “Still here”." |
| ***Try again* on the offline notice and the offline screen, with something waiting** | loaded the page again; the full screen didn't ask, and what was waiting was lost | tries the connection again, and nothing is loaded |
| **Something waiting, on the offline screen and the crash screen** | not a word | "Something you sent hasn't gone through yet. Keep Gli open and it'll send when you're back online." |
| ***Reload the page* on the crash screen** | lost what was waiting without a word | the browser asks first |
| **Clerk out of reach as the page opens, or after a crash** | gray blocks, or an empty page, for as long as it lasted | after ten seconds "Still opening", with *Try again* |
| **A crash or offline screen's picture that can't be fetched** | a broken-picture icon | nothing |

**A crash's *Try again* gets a connection of its own.** Going on with the one before was built first. But once Convex's server has
turned a sign-in down, Convex's client stops until it's given another, and a new start of the sign-in doesn't count as one: a page that
crashed in that gap never connected again, 60 times in 60. So the one before goes on by itself, with the sign-in it had, and sends
what's in it; the new one is the page's. It stays until the page goes: a report, a hazard or a photo of oneself goes in several sends
with an upload between them, and nothing says from outside that the last has gone. Each one left asks Clerk for a sign-in about
once a minute. `waitingWrites.test.tsx` runs forty seeded orders of crashes, lost lines and Clerk out of reach, for somebody who was signed in as
the page loaded and for somebody who signed in on it.

**And Clerk starts over with it.** Until clerk-js answers, its provider goes by what the server said as the page loaded. For somebody who
had signed in since, that was "nobody": the page took them for gone, closed every connection and loaded again, and what was waiting went with it.
After a crash the provider is now given nothing to go by, so the page holds until Clerk's own word. `AppProviders.clerk.test.tsx`
holds that with Clerk's real provider.

On the page after a sign-out the server's word comes first, read off the request, and can be a moment old. So what's said of the
sign-out waits for Clerk's own.

**What it left.**

- *Sign out* asks the other tabs about a draft, and not about something they've sent that's waiting.
- An edit with new photos sends them one at a time: a signal that goes again in the middle fails it, and a toast says it wasn't
  saved. With its form closed by then, the changes are gone.
- *Try again* with something waiting can't help where only a new page would. The browser's own reload does, and asks first.
- The same report edited in two places: the last edit to arrive is the one that stands.
- A setting chosen with no signal, then a crash, then *Try again* and another choice as the signal returns: each goes by its own
  connection, and the first can arrive last and stand. Whatever's drawn is what was stored. What a report, a hazard or a rating
  waits for keeps its buttons off instead.
- A photo's upload has no time limit of its own, so an edit can wait on one for as long as the line hangs.
- *Sign out* in the old shell's header gives no warning of what's waiting.
- "You're still signed in" comes up over the page's own line about what's waiting, until it goes.
- A session ended elsewhere takes what's waiting with it, and nobody's asked: there's nobody left to send it as. A new report's
  draft stays on the device for its author, as before. An edit, and a half-written comment, were in the page's memory and go,
  as before.
- A line that opens and never answers reads as a connection after three seconds. Before this it did at once.
- A signal that comes back for a few seconds, renews the sign-in and goes again before Convex's server has heard of it: after
  another minute Convex keeps offering the one that has run out, and nothing goes until the page is reloaded. That's
  Convex's client, and was so before. The line under what's waiting keeps saying that it hasn't gone.
- Asking for a bounty, following, blocking and the settings say nothing new while they wait, and the browser asks about them
  only once they've left the page.
- A flag sent and then left for another page opens blank there, with no *Thanks*.
- A lake's list of reports stays a gray block with no signal.
- One press on a report in Latest did nothing, two seconds after another was closed with no signal. Seen once.

**Tried** signed in, in a browser at a laptop's and a phone's size: three times offline for three to four and a half minutes,
a rating, a comment and a flag each landed once, as the person who sent them. Then, for the second look: an edit, one closed while it
waited, one with a photo and a hazard's move, each landed once; and after a crash and *Try again*, and after two in a row, nothing
was lost or sent twice. The last five rows of the table came after that. **Not tried:** on a real phone; a line or an area redrawn with
no signal, outside the tests.

### 8.51 Report sheet leftovers (2027-01-01)

What the founder ruled on after §8.39, and what two looks at it in a browser turned up. Web, core and the server, with a
little in the phone app. Nothing stored is rewritten, and nothing to run. Decision: D703.

| | Before | Now |
| --- | --- | --- |
| **"How was it?" from shore, or secondhand** | *Great*, *Good*, *Fair*, *Poor* | *Poor*, or nothing |
| **"How far did you go?" on thin ice, from shore or secondhand** | *Stepped on it* and *Skated it* too | *Checked from shore*, *Stayed near shore* |
| **The left of a desk's row of lakes** | "REPORT 1 OF 20" in one line | "Report" over "1 of 20" |
| **The weather on the form, and on the report** | a forecast from that morning, and the hour itself | the hour itself, on both |
| **A hazard drawn with the form, moved and then taken off** | nothing on its report | "You moved this one, and then took it off the map", to its author |
| ***Edit*, over the line that says the same of an answer's** | "All placed. Change one" | "Change one" |
| **Launches, parking, bays and landmarks, with a bay picked** | in order of it, and only the hazards said so | "Starts with the ones nearest North Bay" over each |
| **Taking off a lake with only the last one's answers** | "You haven't said anything about it yet." | "You haven't added anything for this lake yet." |
| **A day and no time, on a phone and in *All lakes*** | "When: not set yet", "No time yet" | "Today · time not set yet", "Today · no time yet" |
| ***All lakes* at twenty** | opens at its top | opens with the open lake in view |
| **Another lake looked at from shore, on the timeline** | a half-hour bar | one moment |
| **The timeline just after midnight** | "NOW 12:05" where 6 AM goes | starts at 12 AM |
| **The weather of a skate at 1 AM, on a desk** | stretched across the day | together by its hours |
| **What the line beside *Post* says, on a desk** | a column of up to eight lines | over the buttons, as wide as the form |
| **The keyboard's ring on a lake's tab** | cut to a thin line | whole, inside the tab |
| **Secondhand** | "What did you see?", "one thing you saw" | "What was seen?", "one thing that was seen" |

**What the build found.**
- **A lake's hours stored in the morning hold the afternoon as it was forecast**, and nothing fetched them again until that
  night. The report's hour was fetched when it posted. And the form read the sky from the weather service's word for it, the
  report from how much cloud there was.
- **A list says what it was in order of when it was first looked at**, and keeps saying it: a launch chosen since brings its
  lots in after the ones that were there (D612), so they still start with the bay's.

### 8.52 Cards and Latest (2027-01-01)

What §8.39, §8.44 and §8.45 left about a report's card, and two things pressed in a browser that did nothing. Web, server, the
group's email, and a little in the phone app. Nothing stored changes, and nothing to run. Decisions: D704, D705, D715, D716.

| | Before | Now |
| --- | --- | --- |
| **A card with the thin-ice warning** | the warning alone | the warning, then "1.5–4″ · 3 measurements" in gray (D704) |
| **A card on a phone** | its badges and chips in the column beside the lake's shape, broken over two lines | under it, over the card's width, 8 px from the screen |
| **A page of very large posts** | nothing loaded | loads a few at a time (D705) |
| **A post that can't be read** | took its page with it | its name, its lakes, a link, "didn't load", *Try again* |
| **A card's title and words** | did nothing | open its report (D716) |
| **A phone's little map over the form, with a bay picked or its page behind** | the whole lake | the bay, named in the line beside it (D713) |

**How a thickness is said (D715).**

| Where | Before | Now |
| --- | --- | --- |
| a report's reading, and its line in the group's email | 3″ (estimated) | about 3″ (estimated) |
| | 3″ (poke test) | about 3″ (poke test) |
| under the readings | 1 reading · 3 readings | Measured once · Estimated · 3 measurements · 1 measurement, 1 estimate |
| the same in the email | only with thin ice | always |
| a filter's line | 4 in (estimated), and 2 in | About 4 in (estimated), and 2 in |
| a report opened from a card that says "just under 8 cm" | 8 cm | just under 8 cm |
| the warning, of "at most ½" (card, report, email, phone) | under ½″ | up to ½″ |
| the card's own chip | 3″ · measured once | the same |

**Measured on a throwaway local backend** (2027-01-01, localhost only), against 4,096 reads and 1 s of the function's own time. A
report costs 8 reads and one for each photo, and one more under a thickness filter. Two hazards were marked by each.

| Posts on the page | Before: the most that loaded | Now |
| --- | --- | --- |
| one report, a few photos | 20 | 20 |
| twenty reports, 3 photos each | 17 (16 filtered), so a page of 20 failed | the first 5 in 0.3 s, and all 25 of 25 |
| ten reports at their largest | 16 | 5 at a time, 0.35 s each, 20 of 20 |
| twenty reports at their largest | 8, and one run in four timed out at 7 | 2 at a time, 0.35 s each, 12 of 12 |
| the same, each with a 4,000-point track | 4, and 5 on some runs | 2 at a time, 0.6 s each, 6 of 6 |

A page sent back for being too much costs about 0.04 s. No post measured needed the card that says it didn't load: the largest
one there can be reads alone in 0.33 s.

**What the build found.**
- **A full page of everyday trips of twenty lakes had stopped loading**, not only the largest ones. Cards came to read hazards in
  §8.44 and §8.45, and that took the last of the room.
- **Fewer reads a report isn't a small change**: 15 of its 23 are photos, each with a row of its own.
- **Asking again for a page of a live list can lose a post**, where a newer one has come in at its top. A page asked for again
  says where it ends, as well as where it starts. Checked on the same backend: twelve of the largest posts sent back and cut in
  two until they fit came to five pages, with each post in one of them.

**What it left.**
- The card's chip and the report's own line say "0–½″" of an "at most ½". Only the warning says "up to".
- The phone app's card opens from its block alone, and shows no thickness without a warning or a filter (on B04's list).

**With the founder:** the questions are in the pull request.

**Not tried:** any of it in a signed-in app or on a phone.

### 8.53 Moderators read the whole report (2027-01-01)

What checking §8.47 in a browser found. Web, server and phone app; an optional field and an index on comments, nothing to run.
Decisions: D706, D707, D708.

| | Before | Now |
| --- | --- | --- |
| **The words in a report's main box, to staff** | not shown: "No notes on this report" | shown wherever a report is judged or named (D706) |
| **The same, on the writer's copy of their hidden report** | the title and the notes | all of it |
| **A post of several reports** | | says which words are the whole post's, and which are this report's |
| **A comment brought back while its report is down** | its writer never heard | told when the report is back (D707) |
| **A hazard's page, once a moderator hides it** | "Hazard not found" | who hid it, and where to restore it (D708) |
| **"9 filed", on the page of somebody who flagged the reader** | counted the flags about the reader | leaves them out (D688) |

**How it reads.** `lib/reportWords` is the one place that says what a report's words are. A list reads a post only for a report
with no words of its own, and counts it against the page's budget: a page of long ones is shorter, never refused.

**Measured on a throwaway local backend** (2027-01-01, localhost only, on a machine with about five times the work it has cores
for), against limits of 16 MiB and 32,000 documents read, 16,000 written, 4,096 reads and 1 s of the function's own time.
Comments were as long as they can be, each by a writer of its own. What a report's comments are owed is told 50 at a time:

| | read | documents read | written | reads | own time |
| --- | --- | --- | --- | --- | --- |
| telling 50, the most one goes at | 0.7 MB | 152 | 101 | 284 | under 0.1 s (0.37 s with its waiting) |
| bringing back a report with 130 owed | 0.1 MB | 37 | 16 | 260 | under 0.01 s |
| bringing back a post of 20 reports, 157 owed | 1.3 MB | 306 | 111 | 357 | 0.01 s |

Of 130 owed on one report, the 110 with news were each told once, after three goes. The other 20 heard nothing: put back to what
their writer last knew, deleted by their writer, or the writer had turned these notices off. 100 owed took two goes and a third
that found none and stopped. Across the post of 20, all 157 were told
once; twenty goes started together there, and the slowest took 0.19 s of its own time.

**What the review of the pull request found.** A link to a hazard folded into a hidden one still read "Hazard not found" to
staff. And the label over a post's words counted reports their author had deleted, so it gives no number now. Both are fixed.

**What was looked at and left.** Staff search finds lakes and people, never words. The safety email to staff has no words of any
kind in it (D706).

**What it left.**
- A hazard's own writer, on staff, still reads "Hazard not found".
- A report brought back, taken down again and brought back again inside a minute can have a comment's notice go before the
  second of those can no longer be undone.

**Not tried:** a real phone.

### 8.54 Finding a lake, and seeing its name (2027-01-01)

Four things from the scouts' runs. Web, core and the server's search, with a few lines in the phone app; nothing stored, nothing to run.
Decisions: D712, D713, D714.

| | Before | Now |
| --- | --- | --- |
| **"Ft Pond" typed in a search** | every pond but Fort Pond | Fort Pond first, and "Fort" finds a "Ft." |
| **Two bays of one lake, in the sheet's search on a phone** | both "Mascoma …" | each name whole, with its lake and towns on a second line |
| **The sheet, after a bay is picked** | the lake's name and its towns | the bay as well, before the towns |
| **A lake's name on the map, with a hazard's mark in its place** | not drawn | on the other side of its dot, or below it |
| ***This post was sent, but the server hasn't responded*** | shown for a moment in every post | only once the send is over with no answer, or with no signal. The phone's *Waiting to send* too |

**"Mountainy Pond" under two Mountain Ponds** was right already. The server had ranked it first; the list put active lakes over
inactive ones, whatever was typed, until §8.35 (D621). A test holds it there now.

**What a search reads** is what it did, to the document: 338 for "Long Pond York" and 274 for "Ft Pond" at the largest page (20),
with a few hundred lakes of the name on file. A transaction may read 32,000.

**The name on the map, at the map's two openings.** Where the map knows where somebody is, it opens close in, and the names move as
above. Before that it opens on the whole region, where a small lake's mark is on its dot: such a lake still has no name there.

**What it left.**

- The phone app's map search still lists active lakes over an inactive one typed whole (B04's list).
- "Lk", "Pd" and "Res" find nothing in full (D712).
- The console's own searches (the bodies list, the corpus lanes) read a short word as it's typed.

**With the founder:** the two lines on a phone, and the names' new places on the map.

**Not tried:** a signed-in app, or a real phone.

### 8.55 A block tells nobody (2027-01-01)

The founder's two rulings on blocks. Web and server, with the phone app following the server; nothing stored changes and nothing to
run. Decision: D719.

| | Whoever did the blocking | Whoever was blocked |
| --- | --- | --- |
| **The other's report**: a card, Latest, search, its own page | the name dimmed, with "Blocked" | an ordinary report |
| **The other's confirmation of a hazard**, on its page | counted, not named | counted, not named |
| **The same, on the other's report** | not listed | not listed |
| **The other's comments, profile and notices** | left out | left out, with no word of why |
| ***Not helpful* on the other's report** | not offered on the web (D647) | theirs, and not counted (D730, §8.59) |

**What was looked at.** Every place the web app, the phone app, the server, the emails and a person's own data export read a block.
A profile across a block reads like one that isn't there, and so do search and Latest's skater filter. A comment left out
reads like one a moderator hid. A comment is never refused over a block. The export lists only the people its owner blocked.

**Not tried:** a real phone.

### 8.56 Hide at once, and thin ice in the groups' email (2027-01-01)

Hiding something with hundreds of flags could fail on a busy server and hide nothing (§8.47). The hide goes first now, and the
flags follow. And the email to the skating groups warns for a thin ice mark, not only for a reading. Server, web and email, nothing
stored that needs a backfill, nothing to run. Decisions: D717 and D718, both the founder's.

| | Before | Now |
| --- | --- | --- |
| **Hiding a report with 500 flags, on a busy server** | mostly failed | hidden at once; the flags close over the next twenty seconds or so |
| **The receipt** | how many flags closed | the same up to 25, and past that "the flags on it are closing now" |
| **Past 500 flags** | the rest stayed open | all of them close |
| **The flag's page meanwhile** | | says they're closing; *Restore* and *Undo* work, and *Dismiss* says why it has to wait |
| **Undoing a hide that closed more than 1,000** | the first 1,000 opened again | all of them |
| **Undoing that undo** | hidden again, its flags left open | hidden again, and its flags close again |
| **A batch of flags that fails on a busy server** | the hide or the undo failed with it | tried again two minutes later, up to three times; then the flag's page says some didn't close, or didn't open again |
| **A dismissal undone, put back and undone again, before its flags had all opened** | the rest stayed dismissed, with nothing said | all of them open |
| **The groups' email, for thin ice marked on the map and not measured** | no warning | "Thin ice marked by Pat.", and the long part about it |
| **The same, with more on that lake's map than could be read** | | "May have hazards", among the facts |

**Measured on a throwaway local backend** (2027-01-01, localhost only, on a machine with up to twelve times the work it has cores
for), against limits of 16 MiB and 32,000 documents read, 16,000 written, 4,096 reads and 1 s of the function's own time. Each flag
had the longest note it can hold, and its own sender to tell:

| | read | documents read | written | own time |
| --- | --- | --- | --- | --- |
| hiding a report with 25 flags, which all close with it | 0.4 MB | 311 | 131 | 0.08 s, and 0.09 s at the slowest |
| undoing it, with all 25 | 0.2 MB | 263 | 96 | 0.04 s, and 0.12 s |
| hiding one with 26, which close behind it | 0.1 MB | 77 | 26 | 0.04 s, and 0.07 s |
| undoing that, with the first five | 0.1 MB | 119 | 36 | 0.04 s, and 0.05 s |
| dismissing 25 from the Inbox, or the first 25 of 26 | 0.4 MB | 345 | 105 | 0.08 s, and 0.1 s |
| hiding a report with 1,000 | 0.1 MB | 81 | 26 | 0.05 s |
| closing 25 of them, the most one goes at | 0.5 MB | 741 | 105 | 0.06 s, and 0.09 s |
| opening 25 again | 0.3 MB | 723 | 78 | 0.06 s, and 0.11 s |
| dismissing 500 from the Inbox | 0.7 MB | 1,239 | 102 | 0.07 s |
| hiding a post of 20 reports with 1,000 | 1.0 MB | 323 | 83 | 0.01 s |
| restoring from the Inbox part-way | 0.3 MB | 595 | 15 | 0.05 s |
| its writer deleting it | 0.1 MB | 51 | 26 | 0.04 s |
| looking whether a batch had gone through | | 2 | 1 | 0.04 s, and 0.2 s |

Hiding a post, restoring part-way and a writer's delete were measured while 50 went at a time, which they don't depend on. At 50,
closing a batch took 0.7 s at the slowest and opening one 0.95 s, which is why it's 25: that many also go with the press itself, and
nothing runs a press again.

All 1,000 had closed after 41 s, and each sender was told once, by then or after the minute. Undone, all were open again after 43 s.
Undone 15 seconds in by another moderator, all 1,000 were open 22 s later and nobody was told. 150 dismissed, undone, put back and
undone again, with a few seconds between, ended open.

Measured at 50: with one batch made to run past its second, in the hide and then in its undo, the look two minutes later ran it again
with fewer, and every flag ended closed, and then open. Made to fail every time, it stopped after the third try, about eight minutes
on, and the flag's page said so.

**What the measuring found.** With nothing between one go and the next, an undo pressed while the flags were closing lost to them
five times running and failed. They leave each other a second now, and the undo leaves the flags to the background as the hide does.

**With the lake cams (B10).** *Fixed* on a camera, and deleting one, close flags as a *Dismiss* does: 25 with the press and the rest
behind it, and *Fixed* is undone the same way. Tested with 30, not measured.

**What it left.**
- Restoring and dismissing from the Inbox still takes the 500 flags its page shows at a time. More than that stay, and are shown.
- A hide undone and pressed again inside a minute can tell the senders sooner than a minute after the second.
- *Dismiss* undone while it was still closing flags, and then that undo undone, leaves open the flags it hadn't got to.
- Hidden a second time while an earlier undo is still opening its flags, and then that hide restored or undone, and put back again:
  some can be open on what's hidden. They're in the queue, and its page has them.
- Putting back the undo of a *Dismiss* of several hundred, in the seconds while its flags are still opening, can fail and say so:
  with 500 it lost to them five times running. Nothing had changed. The message says to check your connection, which isn't why:
  the page can't tell that failure from any other.
- One person whose flag is dismissed twice, the second dismissal overlapping the first and then undone, can be told "dismissed" twice.
  Two hides can tell somebody twice as well, where the round of notices runs late.
- A *Dismiss* undone, a round of notices going out before its flags had opened again, and then that undo undone: the senders it
  hadn't got to aren't told. Theirs was dropped with the undo, and nothing sends it again.
- After an undo that gave up, the flags still closed have no button that opens them: the page says there may be more than it shows.
  Hidden again after that, it says nothing of them. So with *Restore and dismiss* undone on something hidden, which can leave a flag
  dismissed with no note, and with a second *Dismiss* that overlaps the undo, which can leave an open one with none.
- *Restore* while a hide is still closing its flags, when every batch has failed, leaves no note. What's open is in the queue.
- A hide can still be marked as closing when its last flag has closed. Undone just then, and every batch of the undo failing, its
  flags stay closed with no note.
- If the looks themselves failed as well, the flag's page says so ten minutes later, and one already open only once it's reloaded.
- The sheet doesn't know of a thin ice mark put up apart from the report, so the note about the email shows once it's posted.

**Not tried:** a real deployment, and no email went to a group: the tests read the one that would have.

### 8.57 Saying where (2027-01-01)

Eight things the scouts ran into where the report sheet asks where on the lake something was. Web, core and the phone app; nothing
stored, nothing on the server, nothing to run. Decisions: D720, D721, D722, D723. 8.56 is another thread's.

| | Before | Now |
| --- | --- | --- |
| **What a card asks first, on an ordinary lake** | how much of it | a search, the bays, the landmarks, a point; then the part; then how much |
| **A thickness's card** | how much of the lake, first | the spot, then the part, and no amounts |
| **Skip, with a place just pressed** | kept it, and open water went on the map | the card as it was when it opened |
| **A second place opened by mistake** | an empty card that couldn't be taken off | Skip takes it off |
| **One place pressed after another** | the first was gone, and nothing said so | "Moved from the north end. Want both?" and *Keep both* |
| ***+ Another place*** | at the foot of the card | beside the answer |
| **The same place as the last answer** | found all over again | "Same place as the black ice", in a press |
| **A bay picked on an ordinary lake** | the map stayed where it was | the map goes to it, and comes back |
| **A spot in a bay, to a reader** | "Open water, Mill Cove" | "Open water, Mill Cove, at one spot" |
| ***Name this spot*, before anything's typed** | nothing | who checks the name first, and the other way to say it |
| **A search that finds no place** | nothing, but on a long lake | that there's none by that name, and what else to do |

**What the build found.**
- **A question's point could be armed on one card and land on the next**: pressing *A point on the lake* and then another card left
  the map waiting for the second.
- **The cards' row of names ran off the side** of a phone with four or more. It wraps now.
- **The box for somebody's own words opened under everything else.** It opens where its chip was.
- **A thickness marked in a bay says it once**: "3″ (measured), Mill Cove, at one spot", with "Measured once" under it. A spot that
  only held, or didn't, has no "One spot" under it where its own line has said so (D715).

**The phone app has all of it but one.** Its little lake can't be zoomed, so a bay that's picked is lit there, and the real
map goes to it when it's opened. It says what moved in the answer's own line, with *Keep both* in place of *+ Another place*: nothing there
holds a chip still under a finger while the rows over it grow.

**With the founder:** the order, the new lines of words, and "at one spot".

**Not tried:** a signed-in app, or a real phone.

### 8.59 "By a skater", and a thumbs-down that isn't counted (2027-01-01)

The founder's answers to what §8.55 left open and to what followed from them, and the builder's calls around them. Web, phone and server. One optional field is added to a rating, and there's
nothing to run. Decision: D730.

| | What the page says |
| --- | --- |
| **A hazard's reporter**, across a block, after a deletion, or signed out | "Reported Monday by a skater" |
| ***Not helpful* across a block** | theirs, as on any report; in nobody's count |
| ***Not helpful* in the phone app** | the button with no number, drawn or read out, as on the web |
| **Deleting an account** | reports and comments stay under "Deleted skater", hazards stay and say "a skater", the words written in them go |
| **"Also marked by"**, to staff who blocked the author | the author's name, as on the hazard's own page |

**What was looked at.** Every read of `reportRatings`: the two tallies and the trend go through `countThumbs`, which leaves these out;
the restore's count leaves them out itself, and the rater's own badge for what they did counts them like any; cards, notices and the two metrics read *Helpful* alone, which
never has the mark. Every place that says who reported a hazard: its page, the pins drawn as one with it, and its answers go by one rule.
Lists and the map name nobody. A report's own list still says "First seen Monday by another skater".

**The words on deleting** are in Settings in both apps, before and after asking; on a leaving person's own profile; and on the public page
about deleting an account. The console's were true already: its stages speak of reports alone. **The privacy notice** says the same, and
its hash goes with it, so an acceptance names the new text. **The phone's thumbs** also say which one is yours to a screen reader, where
only the color did.

**Deploying.** Going back takes care: once a rating has the field, Convex refuses a schema without it. So a revert keeps
the field, optional, and keeps `countThumbs`, or the marked ones would be counted.

**Not tried:** a real phone.

### 8.60 Photos near a hidden launch (2027-01-01)

For a report that hides where its author got on. Web, phone app and server; one optional field on a photo and one on a report, and
nothing to run. Decision: D746.

| | What holds |
| --- | --- |
| **A photo the app placed within 150 m of the launch, of the lot they picked, or of either end of the track** | in the report, with no spot on the map |
| **The same photo, for its author and staff** | on the map |
| **Any photo the app placed, with no launch or track known, a lot picked or not** (D762) | in the report, with no spot on the map |
| **One whose spot the author picked on the lake's map** | on the map |
| **The map in an email to a group** | as the report's: no pin for that photo, its thumbnail still there |
| **The words by *Show where I got on the ice*, and the privacy notice** | cover a photo taken near either. On a desk, where they're a tip, one line of it is printed while it's off |
| **Moving a photo that carries its own location** | nobody can: it's on the map at the one spot it has, or off it |
| **The same photo once a watch's track has gone with its author's account** | no spot, for anybody: it came off as the track was erased. The report's other photos keep theirs |
| **The spot, the launch and the line of a report whose place staff have hidden** | its author's and staff's alone, until the hide is taken back |
| **The line about a spot they placed** | with the switch off, the form keeps it on the report while the spot is there, and doesn't send it to the lake's page. Turned off later, a line filed from this version on comes off that page and stays on the report (the founder, 2027-01-01) |

**One way out.** `servedReportPhotos` (`lib/reportVisibility.ts`) is how a report's photos leave the server, for the report's page and
for the group email. It asks `photoSpotWithheld` in core of each. `resolvePhotoUrls` won't run without being told which places are
hidden, so a new reader has to answer too. Latest, a profile and a lake's page send pictures and no spots, and search sends neither.

**Both of a report's maps number only the photos that came with a spot** (§8.48), so one held back has no number and no pin on either, isn't in
the small map's count, and its thumbnail and the viewer say nothing of a map or of what it was near.

**Where it's measured from.** Where the report puts the launch, which for a recorded skate is the track's first point; where the
lake's list has the launch it was matched to; the lot they parked at; and the track's two ends. With nothing but a lot, or nothing at all, or with one that has
been deleted since, no distance can be told and only the picked spots are sent. A report's `point` is the lake's default when
nothing was picked (`pointPlaced` absent), so it's never measured from.

**Photos on a hazard or a launch.** They are uploaded apart from the report's, by both apps, with no spot. The server sends none with
them, whatever a row says, so a photo that a report and a hazard both name
shows nothing there, held back on the report or not. A hazard's own place is as public as it was.

**Who placed it.** `photos.placedByHand`, only ever `true`, and only beside a spot. It's sent for a draft photo marked `spotPicked`,
which only a new spot from the lake's map sets, and which stays with that spot while the photo is off the map. The draft's older `hand` isn't
enough: the phone stamped it on a photo put where its file says. A draft saved before the mark has none, so its photos count as the app's. An edit
of a report can take a posted photo off but not move one, so an edit marks only the photos it adds.

**Where a photo may go.** `spotRule` (core `trackPlacement.ts`) gives one of four answers from the photo and its lake's outline, and
`putOnTheMap` is the one way onto the map, for both apps.

| The photo | On the website's menu, off the map | On the phone, off the map |
| --- | --- | --- |
| Carries a location, and the track has a spot for it | *Put it on the map*, back where the track was | *Place*, the same |
| Carries one on the lake or within 50 m of a shore | *Put it on the map*, and no map opens | *Place*, and no map opens |
| Carries one farther out | *Taken too far from the lake*, which can't be pressed | *Taken too far from the lake*, where *Place* would be |
| Carries one, and the outline isn't here yet | *Put it on the map*, which can't be pressed; the menu loads the lake | nothing |
| Carries none | *Place it on the lake*, as before | *Place*, as before |

On the map, each has the way off, and only the last can be moved (*Move it on the map* on the website). The track has a spot for a photo taken off the water when it was on the
water at that minute (D478); the app puts the photo there itself, as it does one taken on the water. "Within 50 m" is the distance the app already keeps from a shore when
it places a photo itself (`PHOTO_PLACE_SHORE_SETBACK_M`).

**A draft keeps what the file said apart from the spot.** `fileCoord` is the file's own location, or `null` when it gave none, written as
the photo is read and never changed; `coord` is the spot on the map, or the one it would go back to. So a spot that isn't the file's, on a
photo that has a location, is the track's. With one field for both, a track photo whose map was closed with nothing pressed, and then taken
off, was taken for one that said where it was, and couldn't be placed by hand again. A draft from before has no `fileCoord`, and is read as
before: `coord` is the file's unless the photo is marked `track`, `hand` or `spotPicked`. An older draft's `hand` may be either, so it's
taken as somebody's choice: it stays and can still be moved. Taken off the map, it goes back to that spot and can't be moved again.

**A press by the shore is kept with its lake** (`pressedOn`), so a photo moved to another report and back, or whose lake is changed and
changed back, is on the map again. A track added, changed or taken off later doesn't move it (D478). It ends when
the photo's taken off.

**Both apps read a location by one check** (`photoFix`): a camera with no fix writes 0, 0, which is no location.

**As a watch's track is erased** (`releaseReportTrack`), the spots it held back come off in the same write, so a second run has nothing
to do. A page looks at 300 photos at most, three full reports.

**Every pass over a departing account's tracks reads 25 at a time** (`TRACK_PAGE`, `lib/contentPurge.ts`): this one, the pass before it
that takes the unpublished recordings off, and the same pass in the 30 days before. About a hundred of the longest tracks are all one
transaction may read. Both passes are tested over 130 of them, from the request and to the end of the deletion.

**A launch taken off in an edit** is sent as `point: null`, as a lot already was, and the report goes back to the lake's default point with
no `pointPlaced`. So the lake's markers, the group email's map, the bay, the town, the sheet reopened and the photos all stop going by it. An
older app leaves the point out, which means "leave it alone"; there it's taken off only when the listed launch went with it.

**Their line about a spot goes when the spot does** (D742), with a lot picked or without. The server decides it from the spot, so an older
app that leaves the line out, or still sends it, gets the same. An edit that takes nothing off leaves it, whatever app it's from. With a
lot picked, the form says "You took off the spot you placed, so saving leaves your line about it off this report. Mark the spot again
to keep it."

**The sheet knows what each line is about.** There's one box, and two things it can be about: the spot, and the launch or lot. `lineFor` says
which, and `settleLine` in core takes the spot's line out of the box, into `spotLine`, when the launch is hidden or the spot is off, so
the box is free for the other. It goes back in when the spot is all they've given again. The form says what becomes of a line that's
out of the box, every time. Words typed over the spot's line count as that line until the box has been emptied. `withoutSpotLine`
is the server's half in `reports.update`: a note that is the report's own line isn't filed, and the rest of what came with it is.

**An entry knows when its words are that line.** `accessAlerts.noteOfSpot` is set as it's filed, from `noteAbout`, which both apps now send
with a note: `spot` or `place`. Without it the server takes the note for the spot's when the report has a spot placed by hand, unless
words about the lot are up already, which is what an older form opens on. A note sent after its report can wait while the report is
edited, so one that doesn't say is read the same way once its report has been edited. With the launch hidden the words go to
`gettingOnNote`, and the chip they came with is filed without them.

**Hiding the launch later takes the line back** (`takeLinesBack`, in the same edit). Alone, it's taken back as its author could from the
lake's page. With a chip, or pinned or already over, the entry is marked `lineTakenBack`: nobody is served the words there again, staff can still read
them, and any pin or answer stays. Showing the launch again changes none of that, and the form leaves the line on the report (`spotLine.had`).

**A place staff have hidden** covers the reports of it too (`lib/hiddenSpot.ts`). `spotHidden` asks it of a report's spot, of where that
spot's mark is on the shore, and of the launch its author picked. `redactPutIn` then hands everybody but the author and staff the report
without its point, its launch and its line, and the card, the group email's map, what the report says of getting on, the lake's page and the search of Latest ask the same
thing. Search reads stored words, so hiding a place has `putIns.refreshLineSearch` put the lake's right; whatever takes a hide back has to schedule it
too. `hiddenSpot.test.ts` holds all of them to the same report with no spot given, and to what it was once the hide is gone.

**Not done:**

- With a line about the spot and words about a lot, taking the lot off drops the lot's words, and the form doesn't say so.
- Once a report has been erased, what it filed on the lake's page no longer follows it.
- An edit on the phone that takes the spot off while the launch is shown leaves what was filed at the lot as it was.
- A note that waited to be sent can put back on the report a line its author has emptied since.
- A line about a spot is dropped without a word when its author picks a launch from the list before it's sent.

**A card in Latest marks a launch only when the report gives one**, as the lake's markers and the group email do.

**The server goes out first.** An older one refuses a photo that says who placed it, and the report with it. Both websites wait for
their server's deploy, so neither can get ahead. The same goes for `point: null`. A phone build has to follow the deploy of the server it talks to. A pull
request's preview talks to dev, so until this is merged a photo placed by hand can't be sent from there.

**What it left.**

- The download of somebody's data reads all their tracks at once, and three reads for one lake take up to 200 or 400. Each could pass what one
  transaction may read, with enough of the longest tracks.
- The author isn't told, on the report or in the sheet, which of their photos others see without a spot.

**Not tried:** a real phone.

### 8.61 Saying where, again (2027-01-01)

What a try of §8.57 in a browser found, on both screens, and one thing beside it: a thickness from off the ice. Web, core, server and the
phone app; nothing stored changes shape, and nothing to run. Decisions: D724, D728, D729. 8.58 and 8.60 are other threads'.

| | Before | Now |
| --- | --- | --- |
| **A second place opened and left empty** | posted as the whole lake: "Smooth, at one spot" and "Smooth" | not sent, not counted, and gone with *Done* |
| **The same, from an older app** | stored | dropped by the server, before an edit's answers are compared |
| **From shore, a thickness** | *Did it hold you?*, *Everywhere I tested* | the number, its place and *At this spot* |
| **Told of it, a thickness** | *Held them* too, and "Where did you measure?" | *Didn't hold them* alone, and "Where was that?" |
| ***Done* on the first of three** | closed them all | on to the next one still to answer |
| **A card's question, *Skip* and *Done*, on a phone** | under the sheet's header once a second place was pressed | on the screen with the card |
| **A measurement moved** | nothing said | "Moved from the east side." |
| **The questions** | "Where is the smooth?" | "Where was it smooth?" |
| **The count** | broke over three lines | one line, beside the cards' names |
| ***+ A measurement*, on a desk** | what was typed next went nowhere | the box has the caret |
| **The map's banner, in a bay** | told them to press a ring that wasn't there | the spot, or a part of the bay beside the map |
| **The map page on a phone, with a bay picked** | "Nothing picked yet" | "Mascoma South" |
| **Names on the map** | the one being picked over one already there | clear of it |

**What the build found.**
- **The empty place is older than §8.57**, which gave it *Skip* and changed nothing that's sent. From the ice a sighting with no place
  always held *Post* up (D210); ice and surface words never did, nor a sighting from shore.
- **On the server it's one place**: every path a report or its pins come in by goes through `validateReportInput`, so `reports.update` has
  no empty one in hand when it takes back an answer's hazard or looks for ones to add. The whole-lake rule (D695) isn't touched.
- **The next step was off the bottom of the panel.** "Click the water where you mean." is where the answer goes, at the top; *How much of
  it* and what a search finds are brought into view.
- **A collapsing section was a scroller of its own**, which kept a card's head from staying up. It clips now.
- **A reading that only held was drawn on the map** as a spot of the report's. It goes by the same rule.

**With the founder:** the questions and the other new words, what *Done* does, dropping and not refusing, and *Didn't hold* staying.

**What it left.** A report already stored with an empty second place reads as it did until it's edited. The phone app doesn't bring *How much
of it* into view, and a number given there by somebody who was told of it starts as *measured*, as before.

**Not tried:** a signed-in app, or a real phone.

### 8.62 Getting there (2027-01-01)

From the scouts' *R38*, *R64*, *R72*, *R85*, *R86*, *R87* and *R352*. Web, phone and server. One optional field is added to a report
and one value to the access reasons, and there's nothing to run. Decisions: D742 to D745.

| | Before | Now |
| --- | --- | --- |
| **Four findings with one line** | the line in each of four boxes | the four together, and the line once under the last |
| **A put-in placed by hand** | "Pick your put-in or lot to say what you found there." | a line in their own words, on the report alone, and the form says so |
| **A launch nobody named** | "SSE launch" | "Cummings Beach launch", or "South side launch" |
| **The report's chips** | six conditions | "Lot plowed", "Not plowed", "Lot full" and "Gate locked" as well |
| **Lake Morey's four put-ins** | two in the report's list; two said "Tap again for getting there" and did nothing | four in the list; those two say "From skaters' reports" |
| **A lot right at the shore** | only a place to park | a place to get on too: "By Fishing Access" |

**Why Lake Morey had four and two.** The map draws `putIns.listForBody`: the lake's launches, and a cluster for each place reports say
somebody got on. The report's list and *Getting there* read `accessPoints.accessForBody`, which has the launches alone. Nothing was
wrong in dev's data. The caption was on every put-in, whether or not it had a card to open.

**Where `gettingOnNote` goes.** It was followed from `reports.notes`:

| | |
| --- | --- |
| **Trimmed, and held to 280 characters** | `validateReportInput`, as the sheet counts it; one past it is refused and never cut |
| **Kept, and changed in an edit** | create and update, both apps' edit doors, and the report's history. An app that doesn't know it leaves it |
| **Read** | the report's page on both apps, under *Getting there* |
| **Hidden** | with the report when a moderator takes it down, and from everybody but the author and staff when the put-in is kept back |
| **Judged** | every staff read that has the notes: the Inbox, a person's record, and a takedown's copy for its writer |
| **Found** | by a search of Latest, unless the put-in is kept back |
| **Cleared** | with the notes, when somebody leaves (`reportRedaction`) |
| **Not in** | the cards and notices, which quote the notes; the group email, which has no access words; the count of how long things are, which is for the long fields; and what the reader of prose fills in |

**How "Lot plowed" meets "Not plowed" and "Snowed in"** is in D743: in one report it lets go of "Not plowed" alone, and on the lake's
page it answers neither.

**An app from before this** has no chip for a locked gate, so its edit would have read as taking one off. An edit now says which
chips it had (`offers`), and one that doesn't say only changes the ones there were before.

**Deploying.** Convex refuses a schema that lacks a value a row has. So once "Lot plowed" has been posted, going back keeps
`lot_plowed` in the reasons, and keeps the field.

**Not done.** *R85*'s other half, the pole test. ***Getting there* still doesn't list the spots from reports** where a lake has a launch:
they'd need cards with no photos, problems or answers. **Not tried:** a real phone.

### 8.63 A spot that's never lost (2027-01-01)

What the browser check of §8.61 found, on both screens. Web, core and the phone app; the server isn't touched, nothing stored changes
shape, and there's nothing to run. Decisions: D748, D749.

| | Before | Now |
| --- | --- | --- |
| **"+ A spot that didn't hold", its place, *Post*** | posted without the spot or its warning | the spot and its warning go out |
| **On the ice, a spot with its place and no answer** | posted without it, and nothing said | the card says so, and *Post* stops and goes to it |
| **The line after a change of how they saw it** | "Did it hold them? no longer says Held them" | "Did it hold you? no longer says Held me" |
| **The same line, with the thickness alone** | "your thickness no longer says…" | "Your thickness no longer says…" |
| **The question's head, on a desk** | 20 px down from the top, with a row showing over it and the first answers under it | against the top |
| **The cards' tabs, once "Moved from…" shows** | under the head, on a phone | where they were |
| **Two places open at once, and *Done* on one** | the map with neither | the map with the other |
| **Told of thin ice** | "…help people see what you were set up for", "What did you have with you?" | "…they're about whoever was out there", "What did they have with them?" |

**What the build found.**
- **The lost spot is from D502** (2026-12-23, #327), and #429 made it likelier: secondhand the button now says that the ice didn't hold, so
  there was nothing to tell them it hadn't been said.
- **The place was only in the card.** A new reading has no chip until it says something, so its place waited in the component, and went with
  it. It's in the sheet now, beside what's typed and can't be read (`typedThickness`), and `placedUnsaid` says which one waits.
- **The phone app asks where only once there's a reading**, so the spot was lost there only by *Didn't hold me*, its place, *A number*, and
  the answer taken off. It's kept, and *Post* refuses it.
- **From shore nobody can say that it held**, so a spot carried there from *On the ice* asks for a number instead, or to be removed.
  One that didn't hold stays, and a press there no longer takes it off: nobody could have said it again.
- **The 20 px was the questions' own padding**, which a sticky head stops under. It's a thing in the box now, and scrolls away.
- **Each question took the map by its kind**, so closing one where question put down the other's. A question holds the map by itself
  (`useMapQuestion`), which *Where did you get on?* goes by too. A photo placed with a question open gives the map back to it.

**With the founder:** the words, in the pull request; and a blank line's room under a place's answer, 36 px on a phone.

**What it left.** The report's page says "southeast part" where the form says "southeast side". D554 would allow *side* there, since the page
has the lake's shape, but the words are made in `ReportPanel.tsx`, which another change has open. The name of the part on the ring can print
over the lake's own labels.

**Not tried:** a signed-in app, or a real phone.

### 8.64 What changed in the terms (2027-01-01)

Since the terms became version 2027-01-01, everybody with an account is stopped at *Read the terms* with nothing saying why. Web and
phone; the server and what's stored don't change. Decision: D753, which has every line.

| Who | Before | Now |
| --- | --- | --- |
| **Agreed to the version before** | the page a newcomer sees | "The terms have changed since you agreed to them. What's new: lake camera video comes from YouTube, so by using Gli you also agree to YouTube's terms." |
| **Skipped versions** | the same | the first sentence, then "The main changes:" and a line for each version since theirs, newest first |
| **A newcomer, an emptied account that came back, no version on the profile, or one the app doesn't know** | the same | the same |

It's under the heading and above the line about the checkbox, so a screen reader says it before the terms. On a phone it scrolls off with
the page.

**What the build found.**
- **There's no flash, because the way in waits.** Both apps hold the page until the profile has loaded, so the first frame has the line
  or never will.
- **An acceptance reaches the profile before its own answer does.** The line is read from the profile as it was before *Record
  acceptance*, so it doesn't vanish from above the terms in the moment before the receipt.
- **The terms scrolled sideways on a narrow phone at larger text**, from before this. The address of YouTube's terms had nowhere to
  break: 392 px of page on a 320 px phone at 150%. A word longer than its line breaks now, here and on the terms' public page, and so
  does the line that says it's the end. The terms' words don't change.

**Tried** signed in, on the web at a desk's size and a phone's, before the last of the words. **Not tried:** a real phone. The phone app has no tests that draw a screen; the rule it shares with the web is core's.

### 8.65 Getting there, again (2027-01-01)

From the scouts' *R268*, *R381* to *R390*, and two faults of the map's put-ins. Web, phone and server. Nothing stored changes, and there's
nothing to run. Decisions: D756 to D758.

| | Before | Now |
| --- | --- | --- |
| **A launch nobody named** | "Southeast side launch, 2 of 3" | "Alton Bay launch"; "Meredith Bay launch, by Weirs Beach" |
| **One launch in two places** | a name each on the map, in the list and in the report | the server's one name |
| **An answer to a finding** | the box jumped, and nothing showed | it stays, and the answer shows as pressed |
| **Mud, a lot not plowed, a full lot** | "Still blocked / It's open" | "Still true / Not any more" |
| **Three buttons on your own finding, on a phone** | two rows | one |
| **A finding's time** | "said Today · 11:40 AM" | "said today · 11:40 AM" |
| **A report whose put-in is kept back** | its author read that where they got on is hidden | that, and what they wrote about it, where they wrote any |
| **"Somewhere else"** | lit with nothing picked; on a phone, missing from the list | lit once a spot is down; always there |
| **A chosen name on the small map** | cut off at the edge | on the side with room, on two lines if it's long |
| **A put-in from reports, under a mouse** | its name | and "From skaters' reports" |
| **A pressed mark's name** | see-through | on solid ground |

**How many shared a name.** Measured on a copy of August's import, so the numbers are near and not exact: 3,539 launches on 1,412 lakes,
2,769 of them with no name.

| | Launches that share a name with another on their lake | Lakes |
| --- | --- | --- |
| **Before** | 1,442 | 189 |
| **Before, with those standing together counted once** | 598 of 2,751 | 101 |
| **Now** | 30 of 2,751 | 8 |

The ten worst, by the second of those rules and now: Lake Champlain 84 to 0, Bow Lake 41 to 8, Lake George 37 to 0, Sebago 31 to 2,
Schroon 27 to 0, Eel Pond 21 to 3, Fourth Machias 15 to 3, Winnipesaukee 14 to 0, Great Pond 14 to 5, Mooselookmeguntic 13 to 0. Those
left are docks along one shore, with no bay, town or landmark between them.

**Why the box jumped.** The findings of one report are made at one moment, and the sort left those in the order the index gave them, which is
when they lapse. An answer moves that. The card could jump too: an answer can change which way in is the one to use.

**What it reads.** A lake's launches, its landmarks, the bays they're in and its towns, once a query each. A page of cards stops at 3,000
rows, and past that a launch goes by its own name or its side.

**A lake with no launches** and only spots from reports heads each card with the spot's name, and no longer with "Where skaters put in".

**Not done.** **The group email adds the town after the name** ("Wolfeboro launch, Wolfeboro, NH"): `groupShares.ts` was open elsewhere.
**Map data's own spelling shows**: "Wolfboro Bay launch". **Not tried:** a real phone.

### 8.66 Back keeps your place (2027-01-01)

From the scouts' *R361* and four fix checks. Web, and one read on the server. Nothing stored changes, and there's nothing to run.
Decision: D754.

| | Before | Now |
| --- | --- | --- |
| **Back from a hazard to a report's card** | the card at its top, and on a phone at half height | where it was read to, as high as it was |
| **The hazard's own button** | "Back to Newfound Lake", and there | "Back to the report", and there |
| ***Edit report* over Latest, then Close or Save** | the report's own page over the map, with Latest gone | the report over Latest, both where they were |
| **Back from a report after an edit** | the edit's sheet again | the page before the report |
| ***New report* over a report or a hazard, then closed** | a page more in the history, and the hazard's button names the lake | the page it was opened over, as it was |
| **"Frozen over, north end" with a reading in the south** | the small map shaded in the south | shaded in the north |
| **A bay that was frozen over** | the bay shaded beside "part of the lake" | "Frozen over, Malletts Bay" |

**Why the card forgot.** The router keeps a scroller's place by its name, and `pageScroll` holds it there while the page fills. The
drawer over Latest had a name for each opening (`useOpeningName`), and the card over a lake had none. A phone's sheet went to half
whenever one was drawn; it keeps its height by the same name now. The name is kept by the history entry *and* the card, and apart
for the drawer and the card: the page being left is still drawn as the address changes, so by the entry alone the drawer gave the
full map its own place, and a hazard gone back from wrote over the report's.

**How a hazard knows its report.** The history entry says how many steps back the report is (`panelReport`), beside the steps to the
lake. It's written by the line in the report and by a pin pressed over one.

**How an edit knows its page.** *Edit report* marks the entry it makes as being over the page just behind it (`overPageState`), and only
that mark makes closing a step back. *New report* makes the same mark (`useOpenReportSheet`), from the bars, a lake, a wanted
report's card, and *Open the draft* at sign-out. The question about losing an edit is
asked as it is for the browser's Back. A save that lands under it lets the held step through, since the browser has made it.

**The small map.** `reportWhereSummary` left sightings out. It sits beside `describeSightings` now. A sighting whose hazard was moved
since has no part shaded, as its words name none (D615). The card is sent the name of the bay that was read to shade it, and of any
the report is stamped with (`bayNames`), so nothing more is read.

**Not done.** A card's second sighting, in a bay that is neither shaded nor the report's own, still says "part of the lake", or only
"north end" for the north of that bay: its name would be a read more. Back from a report just posted still opens an empty *New report*.
Jumping two entries at once in the history, between two openings of one report, mixes up how far each was read.
A lake's own card, raised on a phone, comes back at half height after a report is opened from it.
**Not tried:** a real phone.

### 8.68 What an answer is about (2027-01-01)

What the browser check of §8.63 found, on both screens. Web, core and the phone app; the server drops one thing more, nothing stored changes
shape, and there's nothing to run. Decisions: D765, D766.

| | Before | Now |
| --- | --- | --- |
| **A measurement, *Everywhere I tested*, *Remove*, then a range, *Post*** | "1 estimate, everywhere they tested" | "Estimated" |
| **The same, then pokes** | "1 poke test, everywhere they tested" | "One poke test" |
| **Only a figure they were told, or a spot with no figure** | *Everywhere I tested* could be pressed, and no reader saw it | not offered |
| **A measurement with a place and no number** | nothing in its card; *Post* stopped for it | the card says it isn't on the report yet |
| **Told of a spot, its place given and the answer taken off** | "Now say if it held them", over *Didn't hold them* alone | "If it didn't hold them, say so. Otherwise give it a number, or remove it." |
| **A spot that held, kept back once they say they were only told** | *At this spot* by itself under *Thickness* | nothing |
| **"+ A spot…", on a phone** | the new card with its start above the screen | its start in view |
| **A part of the lake pressed with the question's start off the screen** | "Moved from…" and *Keep both* above it | in view |
| ***Done*, far down a long question** | the sheet among the questions after it | the sheet at what was answered |
| ***Skip* on the last word, the first one answered** | the first one again | closed |

**What the build found.**
- **The answer that wasn't said is as old as the field.** The web and the phone app sent it alike, the server kept it, and reports have
  printed it since D715's line. Reports already posted keep what they say: nothing tells one that was meant from one that wasn't.
- **The sheet has to remember what an answer was of** (`thicknessScopeOf`, the readings' keys). Clearing it when no reading is left wasn't
  enough: with a second one given before the first is removed, there's always one left. And it would have lost the answer each time a number
  was cleared to be typed again.
- **The server took the answer with a figure somebody was told, or a spot with no figure.** The line on the report never said it there, but
  an edit brought it back. `shownThickness` drops it now, for the server and every reader.
- **The sheet stayed down the page because it holds still.** What's pressed is kept where it is, and when it has gone, so is what it was in. The
  head a question's *Done* is in stays at the top of the column, so its card's start was a screen or more above, and was kept there.

**Left for the founder:** the words, whether the answer stays while some of its readings are left, and how *Skip* goes; all in the pull request.

**Not tried:** a signed-in app, or a real phone. The phone app has no tests that draw a screen; the rules it shares with the web are core's.

### 8.69 What's known, in a bay and in the report form (2027-01-02)

From the testers' *L224* and *L226*. Web, phone app and server. Nothing stored changes, and there's nothing to run. Decision: D760.

| | Before | Now |
| --- | --- | --- |
| **A ridge across a bay's mouth, its middle out on the lake** | not in the bay's list, and the bay could say no hazard was known in it | in the bay's list and its count, and the next bay's if it reaches that |
| **A weak spot across the mouth** | the same | the same |
| **The form, where another report tells of an accident** | "No known hazards" | "No hazards are marked on this lake now, but someone went through the ice." |
| **The form, where a spot is weak every season** | "No known hazards" | "No hazards are marked on this lake now. Weak every season: spring / current." |
| **The phone's form before the hazards are in, or with no signal** | "No known hazards" | it's looking them up, or couldn't |

**Why no stored row changes.** A hazard keeps the one bay its middle is in (`subAreaId`), which is its name for where it is. Which bays
it reaches is worked out as a bay's list is read (`inBay`): the lake's hazards are read already, so it costs the bay's own row. A list of
bays on each hazard would have been a new field, a backfill, and one more thing to do again whenever a bay is redrawn.

**What it costs to work out.** Laying a footprint over the bay with the clipper took up to 90 ms for one long ridge, and a list may have
hundreds. `withinMeters` measures only the part of the drawing by the bay against the shore by it: under 1 ms for most, and a few for an
area clipped to a big lake's shore (2,700 points) beside a bay of 1,100. Tests hold it to the clipper's answer, and to measuring every side.

**The form asks only when it has to.** The weak spots and the accident are asked for where there's no hazard to ask about. A lake with some
up makes no new read. The form is whole without either: one that fails, like no signal, is the line that it couldn't look them up.

**Not tried:** a real phone.

### 8.70 What's found at a hidden launch (2027-01-01)

From the founder's ruling on findings at a launch a moderator has hidden, and the scouts' *R400*. Web, phone and server. Nothing stored
changes, and there's nothing to run. Decision: D770.

- **Findings are computed from what a reader may see.** One function on the server (`toldOf`, in `accessAlerts.ts`) says which findings
  whoever is asking is told of, and the lake's page, a bay's and a report's all ask it. A launch or lot is read once an answer.
- **The cap on a lake's findings counts the ones a reader is shown.** A full page with some at a hidden launch reads on, to four times the cap.
- **The lake's answer is still one copy for everybody.** It asks who is reading only where something was found at a hidden launch.
- **The property test over names and groups takes in findings**, with what people wrote, who wrote it in which report, and the phone's list:
  for any lake, everybody is told what they would be if the hidden launches had never been there.
- **The box that asks before a finding is taken back** says what becomes of the line written with it.

**Not built:** on the web, the lake's page has no place for a finding whose launch isn't on it, so its author reads it on their report and
staff in the console; the phone lists it on the lake's page, and not on a bay's. **Not tried:** a real phone, or a signed-in app.

### 8.72 A hidden launch, a lot and an edit (2027-01-02)

Which photos of a report that hides where its author got on have a spot for other people. Server; one optional field on a photo, and
nothing to run. Decision: D762, which amends D746 (§8.60).

| With the switch off, a photo the app placed | For other people |
| --- | --- |
| **The report has a spot, a launch or a track, and the photo is far from those and from the lot** | on the map |
| **The report has a lot and none of those** | no spot |
| **It was near a launch, a spot or a lot that an edit took off or changed** | no spot |
| **The switch is turned on again** | on the map |

**Where it's asked.** `hiddenPlacesOf` (`lib/reportVisibility.ts`) is still the one rule. The report's page and row, its small map and the
phone read it through `photos.getUrls`, and the email to a group through `servedReportPhotos`. Cards in Latest, profiles and a lake's page send
pictures and no spots. A download of somebody's data is their own, and has every spot and the mark. `releaseReportTrack` asks it with the
track still there, before the track is erased, and what's left is then as others saw it.

**Across an edit.** `keepBackPhotos` runs in `reports.update` when the switch was off and stays off, and reads photos only when a place the
report named isn't named any more, or the edit leaves a photo out. One left out is marked if others had no spot for it. The mark goes wherever a photo's place is cleared.

**How it's held.** `hiddenLaunchPhotos.test.ts` has a property over up to six edits of one report, with the launch and the lot taken off,
changed or added each time, and with a track or without: no edit gives others a spot they weren't sent, no photo near any place the report ever
named has one, and every photo far from all of them does.

**Not tried:** a signed-in app, or a real phone.

### 8.73 Every launch has a name of its own (2027-01-02)

From the scouts' *R382*, *R385*, *R401* to *R407*. Web, phone, server and the staff console's map. Nothing stored changes, and there's nothing to run.
Decisions: D775 to D777.

| | Before | Now |
| --- | --- | --- |
| **Eight launches on one shore of Bow Lake** | all "Southeast side launch" | "First launch west of Inisfree Island", "Second launch southwest of Treasure Island" |
| **A launch on Champlain** | "Grand Isle launch, far east" | "First launch west of Van Everest Fishing Access" |
| **One on Memphremagog** | "North side launch", as another was | "First launch north of Les Trois Soeurs" |
| **Lots** | two or more with one name | each its own |
| **A spot beside a lot, in the form** | "Bay Point parking, by Surfside Burger Bar" | "By the Bay Point parking, near Surfside Burger Bar" |
| **A list that's short** | said nothing | says how many more there are, and where |
| **A name for several docks** | said nothing | "3 launches here" |
| **The third answer on your own finding, at a desk** | a line by itself | beside the other two |
| **The answer you pressed, with the mouse still on it** | looked unpressed | outlined |
| **The put-in picked in the form's map** | its name was see-through | on solid ground |
| **Two put-ins that overlap** | pointing at the lower one named the upper | each is named by its own square |
| **The console's map, a launch with no name** | an empty plate | its name, as skaters read it |

**The measure**, on August's import, with launches standing together counted once: 2,751 on 1,412 lakes, 1,988 of them with no name.

| | Launches that share a name with another on their lake | Lakes |
| --- | --- | --- |
| **Before D756** | 598 | 101 |
| **D756** | 30 | 8 |
| **Now** | 0 | 0 |

224 names changed. 220 are counted from a place: 123 are the first from it, 64 the second, 29 the third and 4 the fourth. A property test
holds it for any lake: no two launches have one name, no two lots do, and the count is right.

**What others are sent doesn't depend on hidden launches.** The property test over names and groups takes in the new ones, the count of what's left out
and the count of what stands together.

**What it costs.** The lake with the most launches, 139 of them among 300 places, takes about 25 ms to name. Nothing more is read.

**Left as it was.** **Which side of the lake one is on (*R407*)** is worked out from one point inside it, and of the 1,988, 103 are a quarter turn or more
off what the shore would say. Working from the lake's box would put most of those right and move 73 others the wrong way. The
right answer needs the lake's outline, which a page of cards would read for every lake on it. Fewer names turn on a side now.
**A launch past the 64 with only a photo of its own** has no card to show it on, as before. **A mark past the 64** can't say how many launches it stands for, since that count comes with the page's own list.
**Two cards still have one name** where a dock has a photo or a rule of its own. Each says it's one of several.
**Map data's own names show as they're written**: "Kooakee Island Boat Launch - Beach". **Not tried:** a real phone, or a signed-in app.

### 8.74 The map gets to the lake, and its depths are there (2027-01-02)

From two faults outside testers met at the demo on 2027-01-01. Web; the phone app takes the contours' new floor. Nothing stored changes,
no tiles were built, and there's nothing to run. Decisions: D780, D781, D782.

**Why a chosen lake wasn't reached.** MapLibre ends a flight at any press, finger or scroll, however small, and the lake was already marked
as framed, so nothing sent the map again. Each was tried in a real browser, with the real map and made-up data, before and after:

| | Before | Now |
| --- | --- | --- |
| **A click, a tap, or a 5 px wobble on the way** | stopped there | goes on |
| **A trackpad still running on, or brushed** | stopped there | goes on |
| **A small scroll, then the mouse moved** | stopped there | goes on |
| **A double click on a result** | the second landed on the map, and stopped it | goes on |
| **A press of *Layers* on the way** | stopped there | goes on |
| **The window resized on the way** | 188 px off, framed for the old size | framed for the new one |
| **The map being dragged as the lake is found** | never sent | goes when it's let go |
| **The lake already open, and panned away from** | nothing | framed |
| **Lake A, then B while it's slow, then A again, after panning** | nothing | framed |
| **From a report's card that had the map, after panning** | back to where they'd panned to | framed |
| **A real drag, a real scroll, a zoom button** | theirs | theirs |

Two more were only read in the code: a click on the way opened whatever lake slid under it, and a right click asked about it. Neither does
now. Less motion, a second lake chosen on the way, and the map hidden behind Settings were tried and were never at fault.

**What it costs.** A quick click meant for the lake next door, on the way, is ignored. So is a real scroll that began before the map set
off, until it pauses. A lake that's been taken down still frames nothing.

**Contours.** `CONTOUR_MIN_ZOOM` was 11 and the archive starts at 9. At full weight the lines closed up along Moosehead's steep west side,
so they thin toward 9. The console's own floor was already 9, and is now the same constant.

**Lakes that still open without them.** Worked out from the corpus's outlines for all 2,287 lakes with contours, with the sidebar open and
120 px of browser around the page:

| | 1280×720 | 1440×900 | 1920×1080 | 2560×1440 | A phone |
| --- | --- | --- | --- | --- | --- |
| **Lake Champlain** | 6.7 | 7.2 | 7.6 | 8.2 | 6.2 |
| **Moosehead Lake** | 8.5 | 9.0 | over 9 | over 9 | 8.0 |
| **Lake Winnipesaukee** | over 9 | over 9 | over 9 | over 9 | 8.7 |
| **Lakes opening below 11** | 30 | 11 | 7 | 3 | 72 |

**Since fixed** with tiles from zoom 6 (§8.77).

**Not tried:** a real phone, a real trackpad, or a signed-in app. The old shell's own search is as it was.

### 8.75 The report sheet after the demo (2027-01-02)

What the founder settled from outside testers' first look on 2027-01-01. The website at both widths; the phone app follows. Nothing stored
changes, and there's nothing to run. Decisions: D783, D784, D785, D786, D787.

| | Before | Now |
| --- | --- | --- |
| **The top of the questions** | *How was it?* and *Who is it for?* in one row that folded, then *How did you see it?* | three open questions, *How did you see it?* first |
| **On the ice, *Post* without how it was or who it's for** | posted | the sheet goes to the one that's missing; each says "Needed to post" beforehand (*R46*) |
| ***When*** | after *Hazards* | before *Thickness* |
| **The accident's row** | "Someone went through the ice", *Add*, under *How was it?* | "Did someone fall through the ice?", *Incident debrief*, between *Thickness* and *Hazards* |
| **A measurement removed while its place is being asked for** | the sheet down at *Hazards* (*R412*) | at *Thickness* |
| **Opened at 12:30 AM** | the day that had just begun | yesterday, in the ruler and in *When* |
| **The description** | three lines | 128 px |
| **The photos** | 10 px under the description, 20 px over the line | 20 px and 20 px |
| **The report's map, when it wants a spot** | the hand that drags | a crosshair |
| ***Access*, with nowhere given** | a switch about where they got on | no switch |

**What the build found.**
- **The three answers could only be asked for on the website.** The server's minimum set is the phone app's too, and what a phone has waiting
  for signal. `sheetRefusals` is the website's, over the same rules as `postRefusals`.
- **The crosshair had been asked for and never shown.** MapLibre's own rule for its canvas outranks a class on the box around it, so it's set on the
  canvas.
- **The space over the photos came out at nothing.** The class that worked it out parsed to no margin at all, and only measuring it in a browser said so
  (`TheWholeSheet.stories.tsx`).
- **The meter still counts ten**: *How was it?* and *Who is it for?* are one of them, as they are on the phone.
- **The accident row's words are the website's own now.** The phone app reads core's, which are as they were.
- **The switch's words are core's**, so Settings and the phone app say "Display where I got on the ice" too.

**Left for the founder:** "Needed to post" is said by the three alone, and not by *When* or by the one thing seen that every report needs.

**Not built, being drawn:** the joined bars, placing times on the ruler, a way to change its day there, the photo buttons, and how a launch or lot is
chosen. **Not tried:** a signed-in app, or a real phone.

### 8.76 Launches on islands no road leads to (2027-01-02)

The import's side of D509: a launch can stand at a real dock and still be one nobody can drive or walk to. Import and server, nothing on a
screen changes. Decisions: D788, D789. The rule is `scripts/etl/src/islandAccess.ts`.

**How it's told.** An island in a lake is a hole in the lake's outline, so anything that leads to shore has to cross that outline. The
transform reads the lakes with islands, then only the ways with a point inside those lakes, from the extracts it already has. Ways that
share a point are one way through, and an island they join to the shore, itself or by way of another, has access.

**What it finds**, over all five states, against the lists the founder ruled on:

| | Launches |
| --- | --- |
| **On an island, or off one** | 426, on or off a lake we list |
| **Taken off, on a lake we list** | 41, the same 41 the founder approved |
| **Ruled to stay, and staying** | 52 of 52 |
| **Refused beside water we don't list** | 58: Lake Ontario, the St. Lawrence, harbors. They were never loaded |
| **Left alone as unsure** | 49: close to land, or outside our states |

**What the data did that the rule had to allow for:**

- **Pilings and lock walls are drawn as holes too**, some of 4 m², and a dock beside one read as an island's. A hole under 500 m² isn't an
  island here. The smallest with a launch of its own on a lake we list is about 900 m².
- **A launch within 30 m of the mainland is the mainland's**, whatever island it's also near.
- **A way drawn partway across the water leads nowhere**, as a path along a dock does.
- **A ferry's line can pass an island, or fork beside one.** It lands where it ends, where it has a point on the island, or where it shares a
  point with a pier or a road partway along. Winnipesaukee's cruises fork out on the water, and that end is no stop. No launch today turns on this.
- **Québec's and Ontario's roads aren't in our extracts**, so an island there looks cut off whether or not it is.

**What it does to the others' names (§8.73).** Nothing has to be worked out again: no name or group of launches is stored, so the next read
makes them from the launches that are left. A launch called "second west of" one that's gone is called something else from then on, on the lake's
page, the map and old reports alike. The run's notes go by OpenStreetMap's id, which doesn't change.

**It needs the boundaries file**, which the merge already does, and stops without it: with no state outlines every island would look like
somewhere we hold no roads. It also stops if it reads no ways at all, which would take every island's launches off.

**To take effect:** the server first, since it refuses a reason it doesn't know; then the transform; then the put-ins stage of the load. The
steps are in `scripts/etl/README.md`. Parking needn't be loaded again for this.

**Not done:** it hasn't been loaded anywhere. A launch on the mainland with no road near it isn't looked for.

### 8.77 Champlain opens with its depths (2027-01-02)

What §8.74 left: a few lakes open wider than zoom 9, where the contour tiles stopped. Tiles, web and the phone app. Nothing stored changes.
Decision: D790.

**Where the tiles came from.** The live archive's line file was still here: tiled on 2026-08-09, its lines match the live archive's in all
12,118 tiles that have any. The bands' file was gone with the checkout it was made in, so the bands of the lakes below were traced again from those lines by
the same code. Against the live ones, 4 of 5,429 pieces differ, by rounding. Zoom 9 to 14 wasn't made from either: `tile.sh --onto` takes
the live archive's tiles as they are, and all 13,620 are the same bytes.

**Which lakes.** `wide.ts` takes the lakes that open below zoom 9 in what a 320 by 568 phone leaves of its map: Champlain, Moosehead,
Winnipesaukee, Grand (ME), Sebago, Graham, Mooselookmeguntic, Winnisquam, Nicatous, Umbagog and Thompson. Measured both ways:

| | These eleven | Every lake |
| --- | --- | --- |
| **Added to the archive** | 0.25 MB | 3.0 MB |
| **Heaviest tile at zoom 6, 7, 8, unpacked** | 46, 56, 65 KB | 982, 601, 392 KB |

The heaviest at zoom 9 is 157 KB. The every-lake column was tiled from the live zoom 9 tiles, so it's close rather than exact. Nothing is dropped from
the eleven's tiles but rings too small to hold a shape: under an eighth of a pixel.

**What's drawn.** Looked at in both themes: Champlain at 1280×720, 1440×900, 2560×1440 and on a phone, and Moosehead and Winnipesaukee on
a phone. With every line on, the middle of Champlain was one dark patch over its own depth colors, so the lines come in by the step (`contourWideStops`).

**The switch.** The new archive is `dev/bathymetry-20270102.pmtiles`, 41.4 MB, beside the old one, which installed apps still read. Either app works
with either archive: the old code with the new one is as it was, and the new code with the old one draws nothing below zoom 9. So the setting
can change first, `VITE_BATHYMETRY_PMTILES_URL` in Vercel and `EXPO_PUBLIC_BATHYMETRY_PMTILES_URL` in EAS. Both are built in, so each takes a build.

**The file said whose machine made it.** `tippecanoe` writes its command line, folders and all, into the archive, and the live one has it.
`tile.sh` takes it out now.

**Not done:** on a 320 by 568 phone Champlain opens just under zoom 6, where the site's map doesn't draw lakes at all, its outline included.
**Not tried:** the phone app, or a real phone.

## 9. The onboarding and the season check (added 2026-11-24)

> **Status:** built 2026-11-24, all three stages integrated on `phase-b03-onboarding` and shipped in
> PR #180. An addition to this phase, not a new one (founder, 2026-11-24): one PR, carrying the
> already-committed 18+ change (D294) and this build. Where the build departed from the plan, the plan
> below is corrected in place; §9.17 records what the build found. Decisions: D295 (the terms acceptance, retiring the risk acknowledgment), D296 (Know Before
> You Go and its season rule), D297 (the consent record and its six years), D298 (the onboarding's order,
> defaults and reach). Mocks: the *Onboarding* page in *Gli · Web app · Review 3* (rows 10 and
> 11, 26 boards), from `skating-mockups/skater-web/sys-welcome.html` (every word of copy is there; `RULES`
> and `TERMS` are the quiz and the terms as drawn) and `boards-onb.tsv`; the founder's calls are the
> README's *Onboarding*, *First review* and *Second review*.

A new skater's way in is five steps — **Account → Terms → Know Before You Go → Home → Profile** — on the
web and in the Android/iOS app. Every existing account passes through the terms and the questions at its
next sign-in, and every skater answers the questions again at their first sign-in after the Ice Watch
(the A06i season watch) opens a new season. The one-checkbox risk acknowledgment (D45, `riskAckVersion`,
`/reack`) retires in favor of the terms acceptance. What the skater accepted, and when, is kept in a
sealed record that outlives a deleted account by six years.

The founder's calls this plan builds on (2026-11-22 to 2026-11-24, not re-opened here): the order, with no
Garmin step; 18+ (D294, built); terms read to the end before the box unlocks, the line *"I have read and
agree to the Terms of Use and the Privacy Notice."*, the Privacy Notice a link and never scroll-gated, an
*Open in full-screen* reader on a desk whose end counts, *Record acceptance*, server-stamped moments that
are never shown on screen, then *Acceptance recorded* with the emailed copy; the quiz named **Know Before
You Go** (never "ground rules": "you know this, we're just making sure"), seven questions one at a time,
two first-person answers each, a miss explains and waits for the right pick, wrong picks never stored, the
questions in one versioned source the founder edits each summer; the season rule with its 30-day early
window; Public profile and Show my town on by default, everything in Profile optional; the six-year
retention (Maine's limitation period, the longest in the coverage area); existing accounts through terms
and questions; mobile built now on its existing tokens. The standing skater-UI rules hold: relaxed, human
copy; US spellings and the Oxford comma; no decision numbers, `§` or phase tokens on a screen; every
server refusal a toast (D268), a client-side field problem the amber inline message as drawn; PostHog
gets the Clerk user id only, counts and never content.

### 9.1 What the interrogation found in the code

1. **Today's gate.** `packages/core/src/authRoute.ts` (`resolveAuthRoute`, five states, shared by
   `apps/web/src/components/AuthGate.tsx` and `apps/mobile/app/_layout.tsx`) routes on `profiles.current`
   alone: no row → `onboarding`; `needsProfileSetup` (a canceled deletion's emptied row) → `onboarding`;
   `isCurrentRiskAckVersion(riskAckVersion)` → `app`, else `reack`. The web maps states to paths in
   `lib/authZone.ts` and remembers the zone in a boot cookie (`lib/boot.ts`, `BOOT_ZONES` names `reack`);
   mobile swaps `Stack.Protected` groups. The server never gates a write on the acknowledgment —
   `requireProfile` checks only status, suspension and lock (`lib/auth.ts`) — so a stale ack is
   client-routed today, and stale terms and questions can be too.
2. **Where a profile is born.** Only `profiles.upsertFromClerk` creates a row (it requires the current
   `RISK_ACK_VERSION`, the 18+ gate, a valid name and a free username, and server-stamps `riskAckAt`).
   It also re-onboards a canceled deletion in place (same row, `assertMayRename` applies) and silently
   returns an inactive or ghost row unchanged. `acceptCurrentRiskAck` is `/reack`'s mutation. Tests insert
   `profiles` rows directly 247 times in 181 files, none of them through either mutation, and no test or
   server read depends on `riskAckVersion` beyond the two mutations, the tombstone's scrub and the inbox
   seed (`inboxSeed.ts` stamps it). `checkUsername` and the create defaults are private to `profiles.ts`.
3. **The pieces that exist to reuse.** `profiles.usernameAvailable` already answers before a row exists
   (identity only). `geocode.suggest` (Geoapify, identity only) feeds the web's `AddressField` +
   `geocoder.ts` lookup; its suggestion carries `label`, `lat` and `lng` only — **no town**, which the
   Profile step's "Taken from your home address" needs. `profiles.setHome`, `profiles.updateProfile`
   (bio, `homeTownLabel`, visibility) and the web's `ProfilePhoto` (Clerk avatar) cover Home and Profile.
   **There is no "Show my town" setting**: a public profile shows `homeTownLabel` whenever it is set
   (Settings' own copy says so). Mobile has no typed-address field (its You tab sets home from the
   phone's location only), no avatar upload, and no toast.
4. **Mail.** `lib/resend.ts`'s `sendEmailOutcome` reports `accepted | rejected | unknown` and never throws;
   `lib/emailBlocks.ts` renders typed blocks (`**bold**` inline) to HTML and text from one source. The
   module header still says *"All Resend env vars ship unset … on dev this logs and returns"* — stale:
   `05-accounts-and-credentials.md` has `RESEND_API_KEY` and `RESEND_FROM_EMAIL` set on dev since
   2026-09-11, and the founder receives the season emails through it. Stage one corrects the comment.
5. **IP.** Convex gives a mutation no caller IP. Clerk's Backend API does: a session's
   `latest_activity.ip_address` (`SessionActivityJSON` in `@clerk/backend`), on `GET /v1/sessions/{id}` and
   `GET /v1/sessions?user_id=…&status=active`. **The session id is not in our token**: the apps reach Convex
   through `ConvexProviderWithClerk`, which asks for the JWT template `convex` unless the instance runs
   Clerk's Convex integration (`auth.config.ts` names `applicationID: 'convex'`, the template), and Clerk's
   docs say session-bound claims (`sid`) cannot be put in a custom JWT. Both Clerk SDKs expose `sessionId`
   on `useAuth()`, so the client can name its session and the server can check it belongs to the caller.
   `clerkAdmin.ts` is the server-to-server pattern (`CLERK_SECRET_KEY`, timeout, no-op without the key);
   the key is set on dev (the register).
6. **The Ice Watch's opening.** `imageryIngestSeasons` holds one row per season (`season: 'winter-YYYY-YY'`,
   `by_season`), written once by `imageryIngest.recordSeasonOpen`. Two times sit on it: `opensOn`, the
   *observed* date the gate opened (a date string, read back from the weather series, so often days
   before anyone knew), and `detectedAt`, the instant the system recorded the opening. An admin's
   `seasonWatch.resetSeason` moves the row whole to `imageryIngestSeasonsSuperseded` and deletes it — a
   reset is how a too-early opening is *postponed*, so until the next tick re-opens it the season is not
   open. The row exists only once a season has opened; before that the newest row is last winter's.
7. **Deletion and export.** `requestDeletion` scrubs the identity at once (email included);
   `finalizeAccount` runs `lock → redact → erase → tracks → photos → tombstone`, each a transaction, and the
   tombstone clears `riskAckVersion`/`riskAckAt`. `dataExport.collect` deliberately leaves out the email and
   the Clerk subject. Purges elsewhere run as hourly or daily crons over an index.
8. **Analytics.** Web only (the phone sends none, `PRIVACY.md`). `lib/analytics.ts` has
   `onboarding_completed` ("a profile row was provisioned"). Autocapture is on with skater text masked
   (D240), but a click's on-screen label is what autocapture records — a month picked in the date of birth
   or a quiz answer clicked would otherwise reach PostHog.
9. **Two things the mock says that the rules have to reconcile.** The mock's `TERMS` is a shortened
   rewrite of `TERMS.md`: it drops *keep your login secure*, *don't post what you don't have the right to
   share or interfere with the app*, the license's *according to the visibility settings you choose*,
   *you're responsible for what you post (including photos)*, *the operator may remove content or suspend
   or ban accounts*, the named third-party services, the Code of Conduct and the contact address — some of
   that is substance, not wording (a founder call, §9.15). And board 10.13 shows *"Last answered Nov 16,
   2026"*: a stored completion's day, on screen. The no-times rule is about the terms' stamps; this plan
   draws 10.13 as the founder reviewed it (day only).

### 9.2 The governor's rulings, checked against the code

- **R1 — confirmed.** The profile is born at *Record acceptance*; the Account step validates with
  `usernameAvailable` and core's `meetsMinimumAge` and writes nothing; the fields ride in client memory to
  the Terms step. The invariant holds as "a profile exists ⇒ some acceptance was recorded" — every row
  today carries a risk acknowledgment (`upsertFromClerk` requires one) — so `requireProfile` and the
  fixtures need no sweep. Two cases the ruling has to name: a canceled deletion's row already exists and
  is re-introduced in place (as `upsertFromClerk` does now), and a username free at Account can be taken
  by Terms (the acceptance refuses, the skater is sent back to Account with a toast).
- **R2 — confirmed, with three additions.** (a) A **pending deletion** goes to `app` before any consent
  check: it is read-only and its cancel button lives in Settings; forcing a departing skater through the
  questions to reach it would be absurd. (b) The routing rule needs the watch's opening as a second input,
  read by a small query beside `profiles.current`. (c) A **receipt hold**: *Record acceptance* flips the
  route at once (the profile reactively gains its terms), which would redirect past board 10.5. Both
  gates honor a client hold set on a successful acceptance and cleared by the receipt's button. Built as
  a new `resolveEntryRoute` beside the old function in stage one, so nothing moves until the apps switch.
- **R3 — confirmed, with additions.** The pre-acceptance stamps live in their own table
  (`termsReadings`), so the record is written once and whole. Severing at finalize clears the Clerk
  subject as well as the profile pointer. The record is indexed by the snapshot's email so a deleted
  person's record can still be found when it is needed (internal, CLI only). A guard holds the "sealed"
  part (§9.12).
- **R4 — changed in mechanism.** The JWT carries no `sid` (item 5). The capture: the client sends its
  Clerk `sessionId` with the write; a scheduled internal action reads `GET /v1/sessions/{id}`, uses it
  only if its `user_id` is the caller's subject, else falls back to the caller's most recently active
  session (`GET /v1/sessions?user_id=…&status=active`); a `sid` claim, if the instance ever moves to the
  Convex integration, is preferred over both. *As built:* only a named session that exists and is
  someone else's falls back; a Clerk error on the named session records `error` and does not, so a
  failed lookup is never papered over with a different session's address. The IP stored is the session's *latest activity* IP read
  within seconds of the write — evidence of where the session was, not the HTTP request's own address —
  and the record says which match was used. No key, no session, no activity, or any error: the record
  says `unavailable` with the reason; the acceptance never waits on it and never fails for it.
- **R5 — confirmed, with a fork on the text.** Terms and questions live in core as versioned data with a
  committed SHA-256 each — *as built,* in an append-only ledger keyed by version (`TERMS_HASHES`,
  `KNOW_BEFORE_YOU_GO_HASHES`, `legal/hashLedger.ts`), so every version ever published keeps its hash
  and a version missing from its ledger matches nothing a client can send (a core test recomputes the
  current one, so an edit without a version bump fails with instructions); `TERMS.md`'s body is exactly core's rendering (a `packages/guards` test). The Privacy
  Notice's version and hash are also committed in core and held to `PRIVACY.md` by the same guard, so the
  record can say which notice the line agreed to. Which text the terms are is the founder's (item 9).
- **R6 — confirmed.** Stage one adds and changes no route; stage two switches both apps; stage three
  deletes the old paths and narrows nothing. One consequence to say out loud: after the merge deploys, an
  Android build from before it cannot onboard a new account (its mutation is gone), so the owed device
  pass installs the new preview build first.
- **R7 — confirmed, made precise.** The anchor is `detectedAt` on the live `imageryIngestSeasons` row with
  the greatest `season` — the instant the system knew, which is what "the first sign-in after the watch
  opens" can honestly mean (`opensOn` is a backdated observation). Superseded rows never anchor: a reset
  postpones the opening, and a completion counts if it falls on or after the re-detected opening minus
  30 days. The rule is pure, takes every instant as an argument, and its tests pin their clocks
  (D243): no `Date.now()` in a fixture or story.
- **R8 — confirmed.** The copy is sent by a scheduled action after the commit, with the record id as
  Resend's idempotency key, and its outcome lands on the record. Board 10.5's line shows while the send is
  pending, accepted or `unknown` (it may have gone); it changes only when the send is known not to have
  happened (`rejected`, or no address at all).

### 9.3 The state machine

`resolveEntryRoute({ isLoaded, isSignedIn, profile, watch })` in `packages/core/src/entryRoute.ts` (*as built,* also
`hold` and `now`, the instant a suspension is judged at), first match wins:

| # | Condition | Route | Web path | Mobile group |
|---|---|---|---|---|
| 1 | Clerk not loaded, or signed in and `profile` or (past row 5) `watch` still `undefined` | `loading` | hold | `null` |
| 2 | signed out | `auth` | `/sign-in`, `/sign-up`, `/about` | `(auth)` |
| — | `hold === 'receipt'` (*as built:* the hold is an input to the rule) | `receipt` | the page the skater is on | the group the acceptance was on |
| 3 | `profile === null` | `account` | `/onboarding` | `onboarding` |
| 4 | `profile.deletionRequestedAt` set, or *(as built)* the account can't act — banned, finalizing, deleted, or suspended (core's `canActNow`, the rule `requireProfile` applies, judged at `now` exactly, as the server judges it) | `app` | as today | `(tabs)` |
| 5 | `needsProfileSetup(profile)` | `account` | `/onboarding` | `onboarding` |
| 6 | `profile.termsVersion !== TERMS.version` | `terms` | `/terms` | `terms` |
| 7 | `knowBeforeYouGoDue(profile.knowBeforeYouGoAt, watch) !== null` | `questions` | `/know-before-you-go` | `know-before-you-go` |
| 8 | `profile.welcomeStep` set | `welcome` | `/welcome?step=` | `welcome` |
| 9 | otherwise | `app` | as today | `(tabs)` |

`knowBeforeYouGoDue(lastAt, watch)` (`packages/core/src/knowBeforeYouGoSeason.ts`) answers `'never'` when
`lastAt` is undefined, `null` when `watch` is `null` (no season has opened: only the never-answered are
asked), `null` when `lastAt ≥ watch.openedAt − KNOW_BEFORE_YOU_GO_EARLY_MS` (30 × 24 h, elapsed), and
`'season'` otherwise. Its answer is the screen's flavor: `'never'` opens straight on the first question
(after a receipt, if one is held); `'season'` opens on board 10.13 — except straight from the receipt's
*Start the questions*, which opens on the first question on both apps (the governor's ruling: the
receipt has just said what comes next, and the card would say it again). The step counter (*N of 5*) shows only
when the account is new this session (the Account step was seen); a returning account's terms and questions
carry no counter.

The receipt hold: on a successful acceptance the client sets `entryHold = 'receipt'` (*as built,* both apps
set it **before** the mutation is sent and release it on a refusal: Convex shows the new profile no later
than it resolves the call, so a hold set on the answer can lose the race to the redirect); while it is
set `resolveEntryRoute` answers `receipt` and both gates stay on the screen the skater is on; *Start the questions* (questions due) or *Continue* (none due)
clears it and the route takes over. A sign-out clears it. The questions need no hold: the last answer shows
board 10.9 locally, and the completion is written by its *Continue*.

Who sees what:

| Who | Steps |
|---|---|
| New account | Account → Terms → receipt → 7 questions → All seven → Home → Profile → app |
| Canceled deletion (row emptied) | Account → Terms → receipt → questions only if this season's are not answered → Home → Profile |
| Existing account, first sign-in after merge | Terms → receipt → 7 questions → All seven → app (never Home or Profile) |
| Terms version bumped | Terms → receipt → app, or the questions if they are also due |
| First sign-in after the watch opens | 10.13 → 7 questions → All seven → app |
| Pending deletion | app (read-only, as today) |
| Banned, finalizing, or suspended now (*as built*) | app (read-only, with the support screen to appeal from); when a suspension lapses the gate wakes and the rows past 4 apply again |

*As built,* `now` is the device's clock and the server's is the one that counts. The rule judges a suspension at `now`
exactly, as the server does, with no margin, so with a correct clock a lapsed suspension goes straight on to the consent it
owes and is never let into the app without it (a property test holds this). `entryRouteRecheckIn` wakes both gates at a
suspension's end, and each gate re-arms its timer on every wake, so a timer that fires a hair early sets another. The
profile gate's two refusals ("Account is suspended", "Account is not active" — core's
`ACCOUNT_SUSPENDED_MESSAGE`/`ACCOUNT_NOT_ACTIVE_MESSAGE`, which `lib/auth.ts` throws, read back by `isCannotActRefusal`)
heard on any way-in step route nothing: each is a toast in the server's own words, and the profile query's own update moves
the route. **The accepted limit** (the governor's ruling, after three review rounds of defects in a client-side hold that
tried to cover it): a device whose clock runs ahead of the server's shows the consent step that early at the end of a
suspension, and pressing its button says "Account is suspended" until the suspension really ends; then it works. It clears
by itself and needs no reload.

### 9.4 The data model

All widen-only; nothing narrows (the old `riskAckVersion`/`riskAckAt` stay, optional, on every row that has
them). Every new table gets its row in `plans/06-data-model.md` in the same commit (`dataModelRegister`).

**`profiles`, five optional fields** — the routing denormalization, written only by `consent.ts`:
`termsVersion` and `termsAcceptedAt` (the latest acceptance), `knowBeforeYouGoAt` and
`knowBeforeYouGoVersion` (the latest completion), and `welcomeStep: 'home' | 'profile'` (set only when an
acceptance creates or re-introduces an account; cleared by the Profile step). None is indexed. The
tombstone clears all five.

**`termsReadings`** — the reading stamps before an acceptance, keyed by the Clerk subject because no row
may exist yet: `clerkUserId`, `termsVersion`, `openedAt`, `reachedEndAt?`, `reachedEndVia?: 'inline' |
'fullscreen'`, `surface: 'web' | 'android' | 'ios'` (client-reported). Indexes `by_clerk_version
[clerkUserId, termsVersion]` and `by_opened [openedAt]`. Deleted by the acceptance that consumes it, by the
finalize `erase` stage, and by a daily prune of rows opened more than 30 days ago; *as built (after #180),*
also by a repeat acceptance (its acceptance is already on record) and by a canceled deletion (the emptied
row must read again), both through `consent.ts`' `discardReadings`. No row is written for an account whose
acceptance of the current version is on record.

**`consentRecords`** — sealed, append-only:

| Field | What |
|---|---|
| `kind` | `'terms' \| 'questions'` |
| `profileId?`, `clerkUserId?` | the pointers; both cleared at finalize |
| `identity` | `{ fullName, email?, dateOfBirth }` as attested: the Account step's values for a new or re-introduced account, the profile's for a returning one; `email` from the token, else the profile's mirror, else filled once by a Clerk lookup after the commit (an acceptance's by its copy's send, a completion's by `fillRecordEmail`) |
| `version`, `contentHash` | what was accepted or answered (core's committed version and SHA-256) |
| `privacyVersion?`, `privacyHash?` | terms only: the notice the line agreed to |
| `context` | `'first_run' \| 'reintroduced' \| 'returning' \| 'version_change'` for terms; `'first_run' \| 'season'` for questions |
| `openedAt`, `reachedEndAt`, `reachedEndVia` | terms only, copied from the reading row (server stamps of what the client reported) |
| `recordedAt` | server `now`: the acceptance, or the completion |
| `season?` | questions only: the newest opened season at `recordedAt`, or `null` before any; which seasons a completion satisfies is always derivable from the times and the watch history, so nothing else is claimed |
| `surface`, `userAgent?` | client-reported, labeled so (`{ value, source: 'client_reported' }`, capped at 512 characters) |
| `ip?` | `{ address, source: 'clerk_session_activity', match: 'token_sid' \| 'client_session' \| 'most_recent_session', fetchedAt }` |
| `ipStatus` | `'pending' \| 'captured' \| 'unavailable'`, with `ipUnavailable?: 'no_key' \| 'no_session' \| 'no_activity' \| 'error'` |
| `copyEmail?` | terms only: `{ status: 'pending' \| 'accepted' \| 'rejected' \| 'unknown', at? }` |
| `severedAt?`, `purgeAt?` | set together at finalize; `purgeAt` = the finalize instant plus six calendar years, UTC (29 February lands on 1 March) |

Indexes `by_profile [profileId, kind, recordedAt]`, `by_email [identity.email]`, `by_purge [purgeAt]`.
Every range on `by_purge` starts `gte('purgeAt', 1)`: the field is optional and `undefined` sorts first, so
a bare `lte(now)` would match every live record. Wrong picks have no field anywhere.

Writes after the insert are fill-once and named: `ipStatus`/`ip`/`ipUnavailable` once, `copyEmail` once
(from `pending`), `identity.email` once if absent, and the finalize sever. Nothing else patches a record;
the purge is the only delete.

### 9.5 Server functions (`packages/convex/convex/consent.ts`)

Every refusal is a `ConvexError({ code, message })`; the message is skater copy (the founder's copy pass
owns the words), and the clients show it as a toast.

| Function | Gate | Contract | Refusals |
|---|---|---|---|
| `watchAnchor` (query) | none | `{ season, label, openedAt } \| null` from the newest `imageryIngestSeasons` row (`label` "Winter 2027–28") | — |
| `openTerms` (mutation) | identity; *as built,* a banned, finalizing or deleted profile is refused (a reading written after `erase` would outlive the deletion) | `{ termsVersion, termsHash, surface }`; upserts the reading row, keeping the first `openedAt`. *As built (after #180):* for an account whose acceptance of the current version is on record (a second tab or device still on the step), the same answer and no row | `client_outdated`, "Account is not active" |
| `reachTermsEnd` (mutation) | as `openTerms` | `{ termsVersion, termsHash, via }`; sets `reachedEndAt` once. *As built (after #180):* for an account whose acceptance of the current version is on record, the same answer and no write | `client_outdated`, `terms_not_opened`, "Account is not active" |
| `acceptTerms` (mutation) | identity | `{ termsVersion, termsHash, privacyVersion, privacyHash, surface, userAgent?, clientSessionId?, account?: { displayName, username, dateOfBirth } }` → `{ recordId, repeat }` (*as built,* `repeat: true` only when the call recorded nothing). No row: `account` required, the 18+ gate, name and username rules, then the row is created with the new-profile defaults (`lib/profileIdentity`, which `upsertFromClerk` used until stage three deleted it) and the Clerk mirrors, plus the terms fields and `welcomeStep: 'home'`. A canceled deletion's row: `account` required, patched in place (rename cooldown applies), **its visibility kept** (private after the request; a minor forced private), `welcomeStep: 'home'`. Any other row: `account` must be absent; *as built,* one that has already accepted this version gets its newest acceptance back and no record, email or Clerk lookup — before the reading is asked for, so a retry after a lost answer gets the same answer; *after #180* its only write is discarding a leftover reading of this version. A row at this version with no acceptance on record (the inbox seed's people) accepts as `returning`. Then the record, the reading deleted, the profile's terms fields, `refreshPersonRow`, and two scheduled actions (the copy's carries the copy, rendered here). | `client_outdated` (version or hash, either document: this build's bundled words aren't the server's), `terms_not_read` (no reading with `reachedEndAt`), `account_required`, `account_unexpected`, `underage`, `name_invalid`, `username_invalid`, `username_taken`, `username_cooldown`, the inactive and suspended refusals of `requireProfile`, `deletion_pending` |
| `completeKnowBeforeYouGo` (mutation) | `requireContributor` | `{ version, hash, termsVersion, termsHash, surface, userAgent, clientSessionId? }` (*as built,* the client's bundled terms too) → `{ season, repeat }`; the record, the profile's two fields, the IP action. *As built:* any **published** version of the questions is taken (core's `isPublishedKnowBeforeYouGo`, over the ledger), and the record and `knowBeforeYouGoVersion` name the version answered — an older phone keeps working after the yearly edit. When neither the token nor the profile's mirror has an address, `fillRecordEmail` is scheduled too (*as built,* Greptile on #180). When the questions aren't due (`knowBeforeYouGoDue`, the gate's own season rule, read here) the call returns the newest completion's season with `repeat: true` and writes nothing; that replaced the 60-second repeat rule and covers it. | `account_required` (*as built:* a canceled deletion's emptied row, which must be re-introduced first), `terms_first` (*as built,* only when the client's terms claim is the server's: its gate routes by that version and will take it to the terms), `client_outdated` (a version or hash nobody published, or — when the profile hasn't accepted the server's terms — a terms claim that isn't the server's: an old build that routed itself here by its own old version, which the terms screen can't help), the contributor refusals |
| `advanceWelcome` (mutation) | `requireContributor` | `{ from: 'home' \| 'profile' }`; home → profile → cleared; a `from` that isn't the current step is a no-op | contributor refusals |
| `latestTermsReceipt` (query) | profile | `{ email, copy: 'pending' \| 'sent' \| 'not_sent' }` for board 10.5 (`accepted`/`unknown` read `sent`; `rejected` or no address read `not_sent`) | — |
| `captureIp` (internal action) | — | the R4 lookup through `lib/clerkSessions.ts`, then `setIp` (internal mutation, fill-once). Never throws. | — |
| `fillRecordEmail` (internal action) | — | *As built:* a completion's missing address — the caller's Clerk address (`lib/clerkEmail`), then `setRecordEmail` (internal mutation, fill-once: a record that has one is left alone). No key, no address or an error leaves the record as it is; the profile's mirror is never written here (its three writers are ordered by Clerk's `updated_at`, which a lookup lacks). Never throws. | — |
| `sendTermsCopy` (internal action) | — | `{ recordId, clerkUserId, copy: { subject, html, text } }`: *as built,* the copy is rendered by `acceptTerms` from the `TERMS` its record names (core's terms through `lib/emailBlocks`: version line, no times) and passed in the job's arguments (about 9 KB, no arrays), so a deployment that changes the terms while the job waits can't change what is sent; the action never renders the current terms (Greptile on #180). Then `sendEmailOutcome` with `idempotencyKey: recordId`, then `setCopyOutcome` (fill-once). | — |
| `pruneReadings`, `purgeDue` (internal mutations, daily crons) | — | each deletes at most 256 rows through its index and re-schedules itself when the page was full; *as built,* `purgeDue` also requires `severedAt` on each row and re-schedules only after a full page that deleted something (a page it skipped whole would re-read itself forever) | — |
| `recordsFor`, `recordsByEmail` (internal queries) | CLI only | the evidence lookup, newest first; past the cap of 200 it is the newest that come back (each range read from its newest end); nothing on any screen reads them | — |

Shared pieces move out of `profiles.ts` in stage one so both writers use one rule: `checkUsername`,
`USERNAME_MESSAGES`, `assertMayRename` and the new-profile defaults go to `lib/profileIdentity.ts`.
`accountDeletion.ts` gains a `consent` stage between `photos` and `tombstone` (it needs the profile id the
tombstone keeps but the index must still find), severing each record and setting `purgeAt`, and `erase`
deletes the subject's reading rows; *after #180,* `cancelDeletion` discards the subject's readings of the
current terms (`consent.ts`' `discardReadings`). `dataExport.collect` adds `consentRecords` without `identity.email`,
`clerkUserId` or `profileId`, by the bundle's existing rule. `lib/geocoder.ts`'s Geoapify parse adds an
optional `town` ("Hanover, NH": the result's city, else town or village, then `state_code`); the clients
offer it as the Profile step's Town.

### 9.6 Web: routes and boards

Desk at 1440 is rows 10; below `md` the phone layout is rows 11 (390 wide). All four routes render on
`SystemStage` over the region, outside the skater shell, with the *Signed in as … · Sign out* foot except
10.13 (its second button is the way out).

| Board (10.x desk · 11.x phone) | Route and state |
|---|---|
| 10.1 / 11.1 Account | `/onboarding` (`?step=account`, the zod `.catch` default): full name, `@`username (live `usernameAvailable`), date of birth as a month `Select` by name, day and year typed; *Continue* |
| 10.2 Account · Under 18 | same; amber inline under the date of birth ("You must be at least 18 to use Gli."), *Continue* off — a client-side field problem |
| 10.3 / 11.2 Terms · Locked | `/onboarding?step=terms` (a new account; with no carried fields it falls back to `account`) or `/terms` (an existing one); the reader at its top, the box locked, `openTerms` on first render |
| 11.3 Terms · Reading (phone only) | the page is the reader; the hairline under the bar fills with the scroll |
| 10.4 / 11.4 Terms · Read to the End | the end marker has been on screen: `reachTermsEnd`, the meta line gains "· Read to the end", the box unlocks |
| *(not drawn)* Open in full-screen | the kit `Dialog` at full size over the step, the same text and end marker; reaching its end calls `reachTermsEnd({ via: 'fullscreen' })`; Esc returns with the box unlocked |
| 10.5 / 11.5 Terms · Recorded | the same path under the receipt hold: "Acceptance recorded", the sent-to line from `latestTermsReceipt`, the *Next: Know Before You Go* block only if the questions are due, then *Start the questions* (else *Continue*, no block — not drawn) |
| 10.6 / 11.6 Question | `/know-before-you-go`: seven cells, the question, two picks in the data's order, keys 1 and 2 on a desk, the feedback line's room kept |
| 10.7 / 11.7 Correct | the pick outlined, "Correct." and the why; *Next question* (*Finish* on the seventh) |
| 10.8 / 11.8 Not Quite | the miss amber with a cross, "Not quite." + why + "Pick the correct answer to continue."; the button stays off until the right pick |
| 10.9 / 11.9 All Seven | local after the seventh; the seven `say` lines; *Continue* calls `completeKnowBeforeYouGo` |
| 10.13 / 11.13 New Season | `/know-before-you-go` when the flavor is `season`: the season label, "Welcome back, <first name>", the two rows (terms "Unchanged since" the version's date; the questions' last-answered day in the skater's zone), *Start the questions*, *Not now — sign out* |
| 10.10 / 11.10 Home · Typing | `/welcome?step=home`: `AddressField` with the geocoder's list open; "or" and *Use my current location* step aside while it is |
| 10.11 / 11.11 Home | the picked address; "or"; *Use my current location*; *Save and continue* (`setHome`, then `advanceWelcome`) and *Skip for now* (`advanceWelcome` alone) |
| 10.12 / 11.12 Profile | `/welcome?step=profile`: `ProfilePhoto`, Bio, Town (prefilled from the picked suggestion's `town`), Public profile showing the row's own visibility (on for a new account, off for a re-introduced one), Show my town on; *Open the map* saves what changed with `updateProfile` then `advanceWelcome`; *Skip* only advances |

**Show my town** stores nothing of its own: on, the Town field is saved as `homeTownLabel`; off, it isn't
(a founder confirmation, §9.15). Public profile shows the row's visibility and writes `profileVisibility`
only when the skater changes it (the governor's ruling: a re-introduced account stays private, D298).
`authZone.ts` maps the new routes; `boot.ts`'s zones become the new names (an old cookie's `reack` or
`onboarding` is ignored, as unknown values already are); `/reack` and `/onboarding`'s old form are deleted
in stage three; `skaterSearch.ts`'s comment follows.

Refusals from `acceptTerms` and `completeKnowBeforeYouGo` are toasts (the skater toaster); every refusal of
the Account fields (`underage`, `name_invalid`, `username_invalid`, `username_taken`, `username_cooldown`,
and `account_required`: core's `isAccountRefusal`, read by both apps) also returns a new account to the
Account step with its fields as typed — `username_taken` with the field marked — `terms_not_opened` starts the reading
again at its top, `terms_not_read` re-arms the end marker. *As built,* what each code does beyond its toast is one table in
core (`CONSENT_REFUSAL_ACTIONS`: `account`, `reopen`, `rearm`, `outdated`, `say`), and each app's handling is a `switch` over
it with a `never` default, so a new code is a type error until both apps answer it. `client_outdated` — the tab's or the
build's bundled terms, Privacy Notice or questions aren't the server's — can't be fixed by reading the same text again, so
it stops the step on a blocking screen (*Time for an update*: the web offers *Reload the page*, the phone says to update
the app) and nothing re-arms after it; its words never say the terms changed (a notice-only change is one). A failed end
stamp is said once and tried again only after the marker has left the screen and come back, on both apps. *As built,* a
failed opening is said once and tried again quietly as the skater scrolls, no more often than core's
`TERMS_OPEN_RETRY_GAP_MS` (five seconds, and due at once if the device clock was set back past the last try; a retry, like
a restarted reading's opening, speaks only when it is out of date, which stops the step), so the server normally has the
reading by the end. An end reached while an opening is out waits for its answer, never silent, on both apps: on the
reading's first opening (a slow connection; a text that fits the screen, which then counts once its opening answers —
a restarted reading's never does, a known limit, §9.17), a
success stamps the end then and a failure is said once — `terms_not_opened`'s words, or the server's own for a can't-act
refusal — and the reading starts again; on a retried one (an earlier opening of this reading failed, so most of the text
was read with no reading on the server), whatever it answers, the end says why once and the reading starts again. An
end that has waited on the server for `TERMS_WAITING_LINE_MS` (three seconds; its opening unanswered or its stamp out,
offline say) gets a quiet line by the agreement, *Still connecting. This will pick up once you're back online.* (a
draft for the copy pass), on both apps. A
reading the server doesn't have at the end — no opening ever succeeded, said then in `terms_not_opened`'s words (or the
server's for a can't-act refusal), or `terms_not_opened` itself — is opened anew from the top of whichever
reader is open (the web's full-screen reader scrolls to its top too), and its end counts only once the marker has left the
screen and been reached again, on both apps: a new reading is read again, not counted from where the old one ended, and
never a loop against a server that keeps refusing. `terms_first` is
`say`: the gate takes the skater to the terms once its profile catches up. `terms_not_read` re-arms the end on the opening
the reading already has, on both apps, never a new one. A failed end stamp and a restarted reading are what disarm the
end until the marker has left and come back; quiet retries of a failed opening are never paused, a restarted reading's
included. The stamps say when the server heard of each moment, not how long the reading took (§9.17). The profile gate's can't-act refusals on any
way-in step are a toast in the server's words and route nothing (§9.3) — the Home and Profile steps' own saves too, which
say the server's words for it and the step's *wasn't saved* line for anything else. The web counts `terms_accepted`, `onboarding_completed` and
`know_before_you_go_completed` only when the call says it recorded something (`repeat: false`). On the Home step, *Save and
continue* and *Skip for now* never wait on a location read. *As built,* every *Use my current location* — the web's Home
step and Settings' home, the phone's Home step and its You tab — runs through core's `createLocateRead`: the button stops
looking busy after `LOCATE_GIVE_UP_MS` (30 seconds) even if a permission prompt is never answered, but the read stays live,
and a fix is taken only when nothing superseded it (a typed or picked address, a save, a skip, a clear, leaving the edit or
the step by any way — Settings' home form is keyed by its view, so the browser's Back drops a read as Cancel does — another
locate) — a slowly answered prompt still sets the home; a late fix never replaces one chosen since. The phone's You tab,
mounted all session, drops its read at the give-up — said as its *couldn't get your location* line — and whenever the tab loses focus (`dropAtGiveUp`). The button waits
while a save or a skip is out, on both apps; the You tab's says *Saving…*. A failed home save or Clear is a toast on
both apps, the You tab and Settings alike (the server's words for a refusal, else the *wasn't saved* line — *wasn't
cleared* for a Clear), never a line on the form. A Settings home save answered after the skater left neither navigates back nor writes the gone form. Leaving Settings' home
edit forgets what it held, a failed location's line included; the address provider's answer is learned once a session,
so the remounted form draws its field on its first frame. A skip or a location save takes the picked address off the
field with its town, on both apps (the phone's field and choice are one reducer, `homeFieldReducer`), and a field emptied
or set from outside closes its suggestions and forgets the old query (the web derives its lookup from the value; the
phone's screen bumps a `reset` counter on a pick, the location and a skip, never on typing).

### 9.7 Mobile: the same screens on the existing tokens

Expo Router screens, `Stack.Protected` per route in `app/_layout.tsx`, the receipt hold in the root
navigator's state. Built on Tamagui and `ThemedInputs` as an approximation of rows 11; the re-skin waits.

| Route | Screen | Notes |
|---|---|---|
| `account` | `app/onboarding.tsx` (rewritten): Account then Terms as internal steps | the month by name — *as built,* a modal list (`MonthPicker`), not a Tamagui `Select`; the terms read on the page (`onScroll` against content height) with the hairline; ack and *Record acceptance* in the foot |
| `terms` | `app/terms.tsx` | the Terms step alone, for an existing account |
| `questions` | `app/know-before-you-go.tsx` | 10.13's card for the season flavor; picks as full-width pressables; no number keys |
| `welcome` | `app/welcome.tsx` | Home: a new typed-address field over `geocode.suggest` (with the provider's attribution) and the existing location path; Profile: Bio, Town, the two switches; **no photo row** (no avatar upload exists on mobile, deferred) |

The phone shows refusals in a small toast (`src/components/Toast.tsx`, new, mobile-owned). The Privacy
Notice link opens `links.ts`'s URL. No product analytics on mobile (`PRIVACY.md`).

### 9.8 What is reused, and what is new

- **Web kit and compositions:** `SystemStage`/`SystemCard`/`FormLine`, `AuthField`, kit `Input`,
  `InputGroup`, `Select`, `CheckboxRow`, `Switch`/`SwitchRow`, `Button`, `Dialog`, `Kbd`, the meter's cell
  ramp (the seven cells), `toast`; Settings' `AddressField`, `geocoder.ts` and `ProfilePhoto`; `useSignOut`.
  New compositions in `components/skater/onboarding/`: `TermsReader` (scroll window, rail, end detection
  by `IntersectionObserver` on the end marker), `AgreeLine`, `QuestionCard`, `SeasonCard`, `DobField`.
  Kit candidates go through §1.0's promotion rule.
- **Core:** `meetsMinimumAge`, `parseDateOfBirth`/`dob.ts`, the username and name rules, `needsProfileSetup`.
- **Convex:** `usernameAvailable`, `geocode.suggest`, `setHome`, `updateProfile`, `lib/clerkEmail`,
  `lib/emailBlocks`, `sendEmailOutcome`, the `clerkAdmin.ts` request pattern.

### 9.9 Where the words live

- **Legal text and the questions are core data, edited in one place.** `packages/core/src/legal/terms.ts`
  (`TERMS = { version, sections: [{ heading, blocks: [{ kind: 'p' | 'li', text }] }] }`, inline `**bold**`
  only — the email renderer's markup), `TERMS_SHA256`, `renderTermsMarkdown`; `legal/privacyNotice.ts`
  (`PRIVACY_NOTICE_VERSION` = `PRIVACY.md`'s *Last updated*, `PRIVACY_NOTICE_SHA256`);
  `knowBeforeYouGo.ts` (`KNOW_BEFORE_YOU_GO = { version, questions: [{ id, prompt, right, wrong, why, say,
  rightFirst }] }`, `KNOW_BEFORE_YOU_GO_SHA256`). The answer order is the data's `rightFirst` per question,
  fixed and editable — the mock's `flip` — so boards, tests and keys stay stable. Its header tells the
  founder how to edit: change the words, bump `version`, update the hash the failing test prints. A version
  bump never re-asks anyone mid-season; the next season's asking picks it up.
- **The screens' words** (headings, ledes, buttons, the receipt's lines, the refusal messages' client
  fallbacks) live in `packages/core/src/onboardingCopy.ts`, so the two apps say the same thing (the
  `hazardCopy.ts` precedent). The name is **Know Before You Go** in title case everywhere it is a name.
- The founder's copy pass owns every string; two lines are not drawn and are this plan's drafts: the
  receipt when no copy went ("We couldn't email you a copy. You can read the terms any time in Settings,
  under About.") and the receipt's *Continue* when no questions are due. *As built,* the apps needed more
  undrawn lines, all drafts and all in core so the two apps say the same thing (the governor's ruling):
  the taken handle, the full-screen reader's way back, the Home step's location and address states, the
  two not-saved toasts and the *Your home wasn't cleared* toast, the terms' still-connecting line (an end
  waiting on the server), the typed-address field's own words (`ADDRESS_FIELD_COPY`, shared with the web's
  Settings), the refusal toasts, and the delete screens' sentence (`CONSENT_RECORD_RETENTION`). Only a
  platform's own words stay in its app: the phone's month picker ("Pick a month", "Cancel") and its
  user-agent format.

### 9.10 Observability

PostHog (web only), typed in `lib/analytics.ts`, countable shape only:

| Event | Properties | When |
|---|---|---|
| `onboarding_completed` | — | unchanged meaning: an acceptance created a profile row |
| `terms_read_to_end` | `via: 'inline' \| 'fullscreen'` | `reachTermsEnd` succeeded |
| `terms_accepted` | `context` (the record's four values) | `acceptTerms` succeeded |
| `know_before_you_go_completed` | `flavor: 'first_run' \| 'season'` | the completion succeeded |
| `welcome_step_finished` | `step: 'home' \| 'profile'`, `outcome: 'saved' \| 'skipped'` | either button |
| `season_check_signed_out` | — | *Not now — sign out* |

No miss count and no per-question event: wrong picks are not stored, in our tables or anyone's.
`ph-no-capture` on the date of birth, the name and username fields, the quiz picks and the receipt's email
line, so autocapture's labels can't carry a birth month or a wrong answer. The D240 test over event names
and enum values covers the new ones. Sentry: confirm `sentryPrivacy` strips `dateOfBirth`, `email`,
`userAgent` and `ip` at any depth of a breadcrumb's args (the account object nests the date of birth).
*As built,* it did not strip `userAgent` or a bare `ip`; both joined its exact-match list, with the
record's `fullName`.

### 9.11 Deletion, retention, export, and the documents

- **The six years.** At finalize the `consent` stage severs each record and sets `purgeAt`; `purgeDue`
  deletes it then. Nothing earlier deletes a record — a pending deletion, a cancel and a re-onboarding
  leave the old records as they are and add new ones. A live account's records are kept while it lives.
- **The disclosures**, written in stage one so the PR's documents say what it makes true: `PRIVACY.md` (a
  section on the record — what it holds, IP read from the sign-in provider's session, client-reported
  device details, six years past a deletion then deleted, never public, in the export; the retention bullet;
  Clerk's role in the IP), `TERMS.md` (§7 and §9 as the mock words them: the record, and re-acceptance on
  change), `docs/account-deletion.md`. The **delete screens** in both apps (web Settings' account section,
  mobile `AccountLifecycle`) add one plain sentence on the six years, in stage two — *as built,* one
  sentence for both, core's `CONSENT_RECORD_RETENTION`: what the record holds (the name, email and date
  of birth given, which terms and when, when the questions were answered), that it is kept privately
  for six years after the deletion and then deleted, and that the Privacy Notice has the details.
- **Export:** the records as above.

### 9.12 The test plan

- **Core (Vitest, `fast-check`):** `resolveEntryRoute`'s table row by row plus properties — never `app`
  while terms are stale unless a deletion is pending, never `account` for a live complete row, priority
  order total; `knowBeforeYouGoDue` properties — monotone in `lastAt`, exact at the 30-day edge, `null` for
  every `lastAt` once no watch exists except `undefined`; the hashes recomputed (node `crypto`), the quiz's
  shape (seven, distinct ids, `right ≠ wrong`, every `why` and `say` present), `renderTermsMarkdown`
  deterministic, the Geoapify `town` parse. Instants pinned, never `Date.now()` (D243).
- **Guards (`packages/guards`):** `termsDocument.test.ts` — `TERMS.md` between its markers equals
  `renderTermsMarkdown(TERMS)`, `PRIVACY_NOTICE_VERSION` equals `PRIVACY.md`'s *Last updated* and its hash
  the file's; `consentWriters.test.ts` — only `consent.ts`, the finalize stage and the purge write the two
  tables, and every `patch` on a record names only the fill-once fields.
- **Convex (`convex-test`, the suite's harness limits):** every `acceptTerms` refusal; create,
  re-introduce, re-accept; the reading consumed; a username taken between steps; the 18+ edge (the
  D294 property, through this mutation); the two actions scheduled; `captureIp` with stubbed fetch — no
  key, a foreign session id falling back, no session, an error, never throwing, fill-once; `sendTermsCopy`'s
  three outcomes and the receipt's mapping; `completeKnowBeforeYouGo` with no watch, a live row, a reset
  (superseded) row, the 30-day edge, `terms_first`, a repeat while not due (*as built,* replacing the 60-s repeat); finalize severs and dates `purgeAt`
  (a 29 February case); `purgeDue` deletes due rows and never one without `purgeAt` (the optional-index
  trap, seeded with both); `pruneReadings`; the export's shape.
- **Web:** stories for all 26 boards (four-up dark and light, the keyboard path asserted — 1/2, Enter,
  Esc out of the full-screen reader), the hold in `AuthGate` tests, `authZone`'s new table, the
  `?step=` fallbacks, the analytics no-capture attributes, `BOARD_NOW` for the season card's dates.
- **Mobile:** no render harness exists, so each screen's logic is a plain hook or function with Vitest
  tests (the reading's end detection, the step machine, the hold), and the screens get the device pass.

### 9.13 The build: three stages and who owns what

Every commit green (`pnpm check-types`, the touched suites, lint); `/code-review xhigh --fix` and the full
suites before the PR opens. Nobody runs `convex dev` or `convex deploy`; codegen is
`pnpm --filter @skating/convex codegen`.

**Stage one — the foundation, additive (one agent, then the governor reviews before stage two starts).**
Owns `packages/core/**`, `packages/convex/**`, `packages/guards/**`, `TERMS.md`, `PRIVACY.md`,
`docs/account-deletion.md`, `plans/06-data-model.md`. Delivers: core's terms, notice, questions, copy,
`resolveEntryRoute` and the season rule beside the untouched `resolveAuthRoute`; the schema widening and
the two tables; `consent.ts`, `lib/clerkSessions.ts`, `lib/profileIdentity.ts`, the finalize stage, the
export, the crons, the geocoder's `town`, the resend comment fixed; both guards; codegen. The old
`upsertFromClerk` and `acceptCurrentRiskAck` keep working untouched. The founder's text call (§9.15) is
settled before this stage commits the terms.

**Stage two — the apps, in parallel (two agents, own worktrees off the stage-one commit).**
- **Web agent** owns `apps/web/**` only: the four routes, `components/skater/onboarding/**`, `AuthGate.tsx`,
  `lib/authZone.ts`, `lib/boot.ts`, `lib/entryHold.ts`, `lib/analytics.ts`, `routeTree.gen.ts`, the
  Settings delete copy, stories and tests.
- **Mobile agent** owns `apps/mobile/**` only: `app/_layout.tsx`, `app/onboarding.tsx`, `app/terms.tsx`,
  `app/know-before-you-go.tsx`, `app/welcome.tsx`, `src/components/onboarding/**`,
  `src/components/Toast.tsx`, `AccountLifecycle`'s copy, logic tests.

Neither touches `packages/*`; a needed change there is a request to the governor, who lands it on the
stage-one line and both rebase. The two never share a file.

**Stage three — the cleanup (the governor's delegate, after both integrate; done 2026-11-24).** Deletes
`profiles.upsertFromClerk`, `profiles.acceptCurrentRiskAck`, core's `riskAck.ts` and `resolveAuthRoute`
(and their exports and tests), the web's `/reack`, `ReackForm`, `RiskAck`, `OnboardingForm`, `lib/riskAck.ts`,
the mobile `reack.tsx`, `RiskAckConsent`, `src/lib/riskAck.ts`; moves the tests that named them; the inbox
seed stamps the new fields instead. The schema keeps `riskAckVersion`/`riskAckAt` (narrows nothing). Then
this section's findings, the roadmap entry, `/code-review`, the PR.

### 9.14 Deferred and ruled out

Deferred: a console view of the records (and any staff read of them beyond the CLI queries); a legal hold
that pauses one record's purge; a minimum reading time before the box unlocks; an in-app Privacy Notice
page (the link opens the repository's file today); the phone's profile photo step; product analytics on
mobile; the mobile re-skin to the mocks' look; the receipt and season card's undrawn variants getting
boards. Ruled out: storing wrong picks, anywhere; showing the terms' stamps on any screen; scroll-gating
the Privacy Notice; a Garmin step.

### 9.15 The founder's calls this build waits on

1. **The terms text.** The mock's ten sections drop clauses of `TERMS.md` that are substance (item 9 of
   §9.1). Options: (a) the mock's text as drawn; (b) the mock's voice with every dropped clause put back,
   in its section; (c) `TERMS.md` as it stands plus the mock's two new sentences. **Recommended: (b)** —
   the voice the founder reviewed, nothing the current terms promise given up without a decision. Settled
   before stage one commits `terms.ts`.
2. **Show my town without a setting of its own** (§9.6). Recommended: yes — on saves the town, off doesn't;
   a stored switch would be a Settings and public-profile change for one onboarding toggle.
3. **A Privacy Notice change does not re-ask.** The record pins the notice's version and hash; only a
   terms version bump re-prompts. Recommended: yes, with counsel's view (the next section's items).
4. **10.13's "Last answered" day stays as drawn** (§9.1 item 9). Recommended: yes — it is the skater's own
   day, not one of the terms' stamps.

**Ruled (the governor, 2026-11-24), and built that way:** (1) option (b) — the mock's voice with every
dropped clause put back in its section; (2) Show my town stores nothing of its own; (3) a Privacy Notice
change does not re-ask; (4) "Last answered" stays. Counsel's view on (3) is still owed (§9.16).

5. **The Code of Conduct the terms named** (asked after merge). Option (b) above had put it back; it was
   the repo's `CODE_OF_CONDUCT.md`, the contributors' covenant, which no app reaches and the record's
   hash doesn't cover. **The founder's call (2026-11-24):** drop both references and write the conduct
   rules they stood for into the terms — the content not to post (sexual, hateful, violent, or
   otherwise inappropriate) in *Your account and conduct*, and the operator's discretion over content
   and accounts it believes harmful to other skaters in *Your content* — so everything a skater agrees
   to is in the text they read; version 2026-11-24 corrected in place as a one-time, pre-launch
   exception to the append-only ledger (D295's amendment; §9.17).

### 9.16 Owed after merge

- `convex dev --once` on dev **before the device pass or any use of the app against dev** (two tables,
  five optional fields, indexes, two crons; widen-only, no backfill): both apps' root gates now query
  `consent.watchAnchor`, which dev doesn't have until the push. `CLERK_SECRET_KEY` and the Resend keys
  confirmed present on the dev deployment (names only).
- On dev, one real acceptance checked end to end: the record's IP against the session in Clerk's dashboard,
  and whether the web's server-side Clerk handshake ever makes Vercel's address the session's latest
  activity (if it does, the web sends its session id from the browser only and the record's `match`
  says so); the copy received.
- The Android pass on a fresh EAS `preview` build (the pre-merge build cannot onboard: `upsertFromClerk`
  is gone): a new account through all five steps, an existing account through terms and questions, a
  canceled deletion set up again (Public profile off).
- The founder's browser pass, desk and 390; the copy pass on every string and every drafted line (§9.9's
  list, the refusal toasts, the delete sentence, the copy email's intro).
- Counsel's questions (L1, L3): agreeing to a privacy notice in the terms' line, the six years and tolling,
  IP as evidence, keeping the record through a deletion request.
- **After the Code of Conduct correction merges (§9.15 item 5):** push dev (`convex dev --once`) before
  any other acceptance happens on dev. Until then a web build from main carries the new hash while the
  server holds the earlier one, and its Terms step is refused as out of date. The Android `preview`
  build for the device pass must be built after that merge: a build from #180 bundles the earlier
  words and cannot accept.

### 9.17 What the build found

Recorded at integration (2026-11-24). Telegraphic; the commits carry the detail.

- **Hashes are ledgers, not one constant.** A single committed SHA-256 per text would have made every
  earlier version's records unverifiable the day the text changed; each text keeps an append-only ledger
  keyed by version (R5 is corrected).
- **The hold belongs in the rule.** Each gate holding the receipt its own way would have let them differ;
  `resolveEntryRoute` takes `hold` and answers `receipt` (§9.3's table gains the row). Both apps set it
  before the send — a hold set on the answer lost the race to the redirect.
- **`userAgent` is optional.** A browser can report none, and an empty one is stored as none.
- **A Clerk error doesn't fall back.** Only a named session that exists and is someone else's falls back
  to the most recent one; an error records `error` (R4 is corrected).
- **The sweeps and the readers needed edges.** `purgeDue` also requires `severedAt` and re-schedules only
  after a page that deleted something; `openTerms` and `reachTermsEnd` refuse a banned, finalizing or
  deleted profile, so no reading outlives `erase`; the CLI lookups returned the *oldest* 200 past their
  cap, and now return the newest.
- **The terms as built.** Section 9 is headed "When these terms change"; a few of the risk phrases are
  bold (the email renderer's `**…**`, the one markup the data allows).
- **The two apps drifted, and were brought back.** The web sent only `username_taken` back to the
  Account step, opened the season card straight after the receipt, and kept "or" and the location
  button under the open suggestion list (the phone did too); each now matches the phone or the board,
  and the refusal set is core's. Both apps wrote the Public switch only when it was switched off, so a
  private account could not be made public from the step; both now write only a change. Each app had put the undrawn lines in a file
  of its own; they moved to core, one wording each.
- **A re-introduced account was being made public.** `acceptTerms` reset a canceled deletion's emptied
  row to the new-account default; it now keeps the row's visibility (D298), as `upsertFromClerk` did.
- **The web's phone layout keys on the card, not the viewport.** The way in's screens switch to rows 11
  at the entry card's own width (a container query), so a narrow pane on a desk gets the phone layout.
- **The month list's plate is the kit's.** One screenshot made the date of birth's month list look
  see-through: it sits on `--plate-solid`, the token every Select and menu shares, which is 96% opaque by
  design, so the form under it shows at 4% (as in Settings). A story holds the plate and the finished
  fade; whether the token should be fully opaque is a design call, not this build's.
- **Sentry kept two of the record's fields.** `userAgent` and a bare `ip` passed `sentryPrivacy`; both are
  withheld now, with `fullName`.
- **Nothing `upsertFromClerk` did was lost.** Its every behavior — the defaults, the server's stamps, the
  18+ gate, the name and username rules, the Clerk mirrors (the first of the three writers), the inactive
  and deleted rows left alone, the minor forced private and the grown-up kept private, the People row —
  is now held by tests against `acceptTerms`; the inbox seed stamps the routing fields instead of the
  acknowledgment.
- **The review's eleven (2026-11-24).** A banned, finalizing or suspended account with stale consent
  was routed to the terms, which its own gate refuses: it lost the app and the appeal; the rule now
  sends an account that can't act to `app` (`canActNow`, shared with `requireProfile`), and the gates
  wake when a suspension lapses. A client whose bundled words weren't the server's was told
  `terms_changed`/`questions_changed` and re-read the same text forever; the questions now take any
  published version, and the terms and notice answer one `client_outdated` that stops on a blocking
  screen. The `'unpublished'` sentinel matched itself, so a build mid-edit could record an acceptance
  (`claimMatches` refuses it). Repeat acceptances and completions sealed new records and sent new
  emails; they now return the first. An emptied row could complete the questions under the scrubbed
  name. The web counted the end without a scroll (an observer rooted at a window that clips nothing,
  chosen once at mount), re-ticked the agreement after a reset, retried a failing end in a tight loop,
  kept an abandoned address's town, and let a late location fix overwrite the home; the phone's
  reading never recovered from `terms_not_opened` (a cached opening). Each is fixed and tested.
- **The second review's eight (2026-11-24): gaps the first round's fixes left.** The Home step held
  Skip and Save while a location read was out, and a permission prompt nobody answers never ends one
  (`currentPosition` now gives up after 30 s; neither button waits; either press drops a late fix). An
  old build bundling the terms a profile last accepted routed itself to the questions and was told
  `terms_first` forever: the completion now carries the client's terms claim and answers such a build
  `client_outdated`. The web's restart re-armed its end at once and scrolled only the inline reader,
  so a failing open looped in the full-screen reader; a restart now scrolls every reader to its top and
  stays disarmed until the end leaves and comes back. The web's wake-up timer was keyed on its instant
  alone, so one that fired a hair early set no new one (the wake count is a dependency now, as on the
  phone). The town went before a failed save had kept the address it belonged to (the address now goes
  with it). The phone patched up a lost reading by opening and stamping in one breath, a record of
  terms opened and finished in the same instant; it now does what the web does. The rule judged a
  suspension by the device's clock (a five-minute margin, and a can't-act refusal sends the skater to
  the app — both replaced in the third round, below). A second tab counted one sealed record twice in
  analytics (`repeat` on both returns).
- **The third review's ten (2026-11-24): what the second round's fixes broke or left on one app.** The
  five-minute margin let a just-lapsed suspension into the app without the consent it owed, and its
  five-minute refusal hold bounced a fast clock between the app and a refused step: the rule now judges a
  suspension at the instant, and a can't-act refusal holds the skater in the app while the profile's
  `status` and `suspendedUntil` are unchanged (removed in the fourth round, below). A failed opening ended
  the reading with a silent jump to the top: it is now retried as the skater scrolls, and an end reached
  with none says why. The Home and Profile steps swallowed the server's can't-act refusal of their own
  saves. The phone's `terms_not_read` re-armed on a fresh opening, stamping it at once. The phone's Home
  step let a late fix replace a picked address, never gave up on a read nobody answered, and kept the
  picked address on the field after a failed skip. The web's 30-second give-up failed a slowly answered
  prompt (Settings too); one rule in core now bounds the busy state and not the read, for all three
  callers. The phone reading's stale-opening guards gained their tests, core's stranded import moved
  up, and two web tests restore their spies in `afterEach`.
- **The fourth review's nine (2026-11-24): the can't-act hold removed, and what the third round's
  fixes left.** The client-side can't-act hold had produced a defect in each of three rounds (a
  five-minute free pass, a bounce loop, then a hold that outlived a naturally lapsed suspension — the
  row's fields don't change until a sweep — or one recorded from a standing that could act, which
  re-engaged later and pinned the skater in the app). It existed for one rare case, a suspended
  account owing consent on a device clock ahead of the server's in the suspension's last moments, so
  it is gone on both apps and in core (the governor's ruling). **Accepted limit:** a device whose
  clock is ahead of the server's shows the consent step that early at the end of a suspension, and
  pressing its button says "Account is suspended" until the suspension really ends; it clears by
  itself and needs no reload (§9.3). A can't-act refusal is now a toast in the server's words and
  nothing else; at the Terms step's end it no longer adds `terms_not_opened`, restarts the reading or
  sends another opening. An end reached while an opening (first or retried) was out could still be
  stamped the moment it answered; it now never counts on that opening, on both apps. A device clock
  set back stopped the opening's retries for as long as the step back (now due at once). Settings'
  home kept a location read across the browser's Back, and its failed line across Cancel and the
  next Edit (the form is now keyed by its view). The phone's Home step let the location button be
  pressed mid-save and kept a failed skip's old suggestions listed; its You tab hung on a read
  nobody answered (now core's rule). The phone reading's doc comment was put back on its function.
  (The end's leave-and-come-back rule and the can't-act end's disarm were replaced in the fifth
  round, below.)
- **The fifth review's nine (2026-11-24).** The fourth round's rule for an end reached while an
  opening was out — it never counted, and the marker had to leave and come back — left the agree box
  locked with nothing said on a slow first opening, and a text that fits the screen could never
  count. As ruled, the end now waits for that opening's answer: the reading's first opening, answered,
  stamps it; refused, it is said once and the reading starts again; a retried one's answer, either
  way, starts the reading again with one toast (§9.6). The leave-and-come-back disarm is back to
  a failed end stamp and a restarted reading only, so a can't-act end now restarts like any unopened
  end, in the server's words, and quiet retries are never paused. The web's step said a late opening failure on another
  screen (it now goes quiet when unmounted). Settings' home painted *Change home* without its address
  field, which popped in a round trip later (the provider's `on` is now learned once a session),
  pulled the skater back to the home when a save answered after they left, and said nothing for a
  failed Clear. The phone's You tab kept a read armed past its give-up and across tab changes (now
  dropped), failed Clear silently and said a refused save as a location failure with no busy label.
  The phone's address field could mistake an effect for an older value for an outside change and drop
  the live query (an explicit `reset` counter now).
- **The sixth review's nine (2026-11-24).** The phone's You tab returned to idle, saying nothing,
  when its give-up dropped a read (it now says its couldn't-locate line). The docs still called the
  stamps a measure of reading time and a restart's disarm gone (corrected, below). Settings' refused
  home Save kept an inline line, and a failed Clear on either app said the home wasn't *saved*: both
  are toasts now, a Clear in its own words. A reached end waiting on the server said nothing (a
  quiet line after three seconds now, both apps). The geocoder's probe taught the session nothing if
  its field had unmounted. The web step's two gone guards gained tests. A text that fits the screen
  after a restart is recorded as a known limit, below.
- **What the three stamps are, and are not (the governor's ruling).** `openedAt`, `reachedEndAt` and
  the acceptance's time are when the server heard of each moment: the opening, the end on screen,
  the button. They are not a measure of reading time, and nothing reads them as one. An end that
  waited on its opening is stamped when the opening answers, so a device offline for the whole read
  sends both on reconnect and `openedAt` and `reachedEndAt` land together; that is accepted. What
  the record does hold is the order — opened, then the end, then the acceptance — and the words
  (version and hash).
- **Known limit: a text that fits the screen locks for good after a restart.** A restarted reading's
  end counts only once the marker has left the screen and been reached again; when there is nothing
  to scroll the marker can never leave, so the agree box stays locked until the step is left and
  entered again. Lifting it on both apps needs each to know whether its reader scrolls *and* whether
  the new opening has answered (the web's reader and its step each hold one half), plus a guard so a
  refusing server can't loop: more than a few lines, so it is recorded instead (the governor's
  fallback). It cannot occur with today's terms (about 1,700 words, never one screen on either app);
  a short text, or a much larger screen, would need it lifted first.
- **A completion could hold no address (Greptile on #180).** Only the terms copy's send asked Clerk
  for an address the token lacked, so a questions record from such a token, before the profile's mirror
  had one, kept none, and once deletion severed it `recordsByEmail` could never find it. The completion
  now schedules `fillRecordEmail` (fill-once) in that case. The profile's mirror stays with its three
  writers: a lookup has no `updated_at` to order it against the webhook, so filling the mirror from it
  could put back an address the person had since changed.
- **The copy could carry words that weren't accepted (Greptile on #180).** `sendTermsCopy` rendered the
  current `TERMS` when it ran, not the version on the acceptance, so a send that waited across a
  deployment that changed the terms would mail different words under "the Terms of Use you accepted".
  `acceptTerms` now renders the copy from the same `TERMS` its record names and passes it in the job's
  arguments (about 9 KB of strings; a scheduled job's arguments are stored as a document, limit 1 MiB);
  a test swaps the server's terms between an acceptance and its send.
- **The terms named a document no skater could read (after #180, 2026-11-24).** §9.15's option (b) had
  put the Code of Conduct back (§9.1 item 9), but the only one is the repo's contributors' covenant:
  linked from neither app and outside the hash a record holds. Both references are removed and the
  rules they stood for are written into the terms (§9.15 item 5): the content not to post in the
  conduct section, the operator's discretion in the content section. Core's tests hold both clauses
  and that the terms never name a Code of Conduct. The words changed under version 2026-11-24 and its
  ledger line was re-hashed in place — the one exception, recorded on the line and in D295's
  amendment. The founder's dev acceptance keeps the earlier hash and is not asked again: the route,
  the questions' refusal and the repeat acceptance all compare the version, and nothing compares a
  stored hash (a convex test holds that rule through the route, the questions, a repeat acceptance,
  the receipt and the export). Such an account can't record the corrected words short of a new
  version.
- **A reading could outlive its acceptance (the same review; from #180).** A repeat acceptance
  returned before it looked at the reading, and the reader wrote one for an account that had already
  accepted (a second tab or device still on the step), so a row could wait — only an acceptance, the
  30-day prune and the finalize stage deleted one — for a canceled deletion's re-introduction, which
  sealed a record with the earlier visit's stamps and no fresh reading (reproduced in a convex test
  first). The same held for a reading left, without accepting, by an account that then asked to be
  deleted and canceled. The reader now writes nothing for an account whose acceptance at this version
  is on record; a repeat acceptance discards any reading it finds; and a canceled deletion discards
  the subject's readings of the current terms (`discardReadings`, whose callers the consent-writers
  guard lists), so the re-introduction is sealed only on a reading made after the cancel. Dev's
  leftover row goes with the founder account's next repeat acceptance or canceled deletion, or the
  prune. Removing any one of the four guards fails a convex test. A row already at this version with
  no acceptance on record (the inbox seed's people) now records `returning`, not `version_change`:
  core's `termsAcceptanceContext` says so, for the server and the web's analytics alike.
