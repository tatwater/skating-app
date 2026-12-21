# Phase B09 — The Garmin connection: a skate from the watch becomes an invitation to report

*A skater connects Garmin Connect once. A skate their watch records on a listed lake in season
arrives at Gli, and they are asked to write a report about it with the lake, the day and the track
already filled in. Nothing is published unless they post.*

> **Status:** scoped 2026-12-21, the day Garmin approved Gli's app (Starter tier, the Activity API
> only, OAuth 2.0). Not started. The founder's rulings are in `backlog/partnerships.md`
> (*Founder rulings, 2026-12-20* and *2026-12-21*); this plan builds them and does not re-argue
> them. Decisions the build needs are listed unnumbered in §15, because decision numbers are
> colliding across open pull requests today; each gets its number when its pull request opens.
> The founder's questions are §16, and nothing in a workstream that depends on one starts before
> it is answered.

Sources read on 2026-12-21, against `main` at `32ff1b39d`: `CLAUDE.md`, `plans/README.md`,
`backlog/partnerships.md` in full, D3, D24 (and its amendments), D58, D59, D62 (second amendment),
D478, D481, D482, D485 and D487, the roadmap's template and its B07 entry, PR #312's diff (branch
`tracks-heatmap`, D488, not merged), #309's commit (`c0dd0ac38`, D485), and in the code `schema.ts`
(`gpsActivities`, `activityConnections`, `oauthStates`, `stravaInvites`, `featureFlags`,
`imageryIngestSeasons`), `gpsActivities.ts` (ingest, resolve, the prompt sweep and dedup,
`listMine`, `linkActivityToReport`), `core/src/activityProviders.ts`, `core/src/activityDedup.ts`,
`core/src/notifications.ts`, `lib/notificationEmail.ts`, `lib/notificationEmailDetail.ts`,
`packages/email/src/emails/skater.ts`, `core/src/shareMap.ts`, `groupShareSend.ts`,
`lib/activityConnections.ts`, `lib/stravaGate.ts`, `strava.ts`, `http.ts`, `googlePhotos.ts` and the
web's `GooglePhotosCallback.tsx`, `featureFlags.ts` and `core/src/featureFlags.ts`,
`lib/deployment.ts`, `lib/sharedJobs.ts`, `rulings/tableRulings.ts`, `accountDeletion.ts`,
`erasure.ts`, `lib/contentPurge.ts`, `lib/reportWrite.ts`, `core/src/endTimeChips.ts`, the web's
`WhichLakeCards.tsx`, `ReportingSection.tsx`, `sheetDoors.ts`, `sheetTracks.ts`,
`usePlaceAlongTracks.ts`, `notificationTargets.ts`, and the phone's `UnreportedSkates.tsx`,
`notificationRoutes.ts` and `sheetDoors.ts`. The screens are the twelve boards the founder is
sending Garmin, kept outside the repository with the mockups.

**What stays out of this repository.** The repository is public. Nothing here, in a commit or in a
pull request quotes Garmin's program terms or its developer portal's documentation, and the
adapter's design names no Garmin endpoint, field or payload until the founder has Garmin's answer on
where that code may live (§3, §10). Where the design needs a fact only the portal holds, it is
listed as a fact needed (§17), never guessed.

## §1 — What is being built, and what is not

The product shape is the founder's (rulings 2 and 3 of 2026-12-20, and 2, 3, 7, 8, 9 and 10 of
2026-12-21):

- Garmin tells Gli about a new activity. Anything that isn't on a listed lake inside the season
  window is discarded on arrival and never stored, whatever Garmin calls the activity.
- A kept skate is held, with a time on each point, and becomes an invitation to write a report: an
  email, a row in the bell, a push to the phone.
- The report sheet opens filled in from the skate (the lake, the day, the track), and the skater's
  photos are placed along the track while they write.
- Posting drops the per-point times; the report keeps when the skate started and ended. Declining
  deletes the skate. A skate left unanswered is deleted after 14 days. Disconnecting stops delivery
  and deletes every skate not yet posted; posted ones stay.
- A displayed Garmin skate carries the device credit with its author's name (*Kate Donovan via
  Garmin fēnix 8*). An image that leaves the app (the invitation's map, the group-share map) carries
  the credit drawn inside it. The Tracks layer names Garmin once, as a source, in the map's credits.
- Already built by #309 (D485): a Garmin-delivered track is erased when account deletion is final,
  and is never sent to Strava or anywhere else. A report's pin, bays and photo positions stay when
  its track goes.
- No AI of any kind touches a Garmin-delivered track or anything derived from it (ruling 5 of
  2026-12-21). Nothing in the deployed code calls an AI service today (checked: the only mentions
  are the cost ledger's tooling rows), so this phase adds a guard rather than a change (§6.6).

**Not in this phase:** Health Connect, HealthKit and every other provider (the backlog's build
order); backfill of activities recorded before a connect (Starter delivers only new activities,
per Garmin's public program page); any change to what a report says about the ice (D3).

**Nothing Garmin-related is visible to skaters until the founder flips the switch** (§9). The
founder is giving Garmin advance notice of these screens, with the mockups, before they ship (ruling
6 of 2026-12-21), and the waiting period may or may not be shortened. The existing *Coming soon*
Garmin rows (Settings, and the GPX card's foot on *Which lake?*) stay exactly as they are until then.

## §2 — What the plan met in the code

Surprises first. Each is answered by a workstream, a decision in §15 or a question in §16.

### §2.1 — Surprises

1. **A held skate outlives the window in which it can be posted.** A report's skate must have ended
   within 7 days (`FRESHNESS_WINDOW_MS` in `core/src/endTimeChips.ts`, D199, checked by
   `lib/reportWrite.ts` at every post), but an unanswered Garmin skate is kept 14 days. An
   invitation answered on day 8 opens a sheet whose Post is refused. The founder kept the two apart
   on purpose; what the skater sees in days 8 to 14 is §16 question 2.
2. **The lake resolver is generous on purpose, and the discard needs the opposite.**
   `resolveTrackToBodies` snaps any sample within 120 m of a shore onto that lake
   (`TRACK_RESOLVE_BUFFER_M`), which is right for a skate whose start was in a parking lot. For
   deciding whether a run along a lakeside road was "on a lake", it is wrong: that run would be kept
   and the runner invited to report on the ice. The keep test needs samples inside the outline
   itself (§4.1, §16 question 7).
3. **The Strava gate's count breaks once anyone connects Garmin.** `stravaPlacesUsed` reads the first
   51 rows of `activityConnections` with no index, on the stated grounds that "every row in it today
   is a Strava one". Past 50 connections of any provider, it returns `null` and every Strava
   invitation is refused as uncountable. It moves to the `by_provider_external` index (§4.6).
4. **Connections are written through Strava-only plumbing.** `storeActivityConnection` and account
   deletion call `scheduleStravaRevoke` directly; Garmin needs the same "let go at the provider"
   step. It becomes one per-provider hook (§3.2).
5. **A scheduled job keeps its arguments.** Convex keeps a scheduled function's arguments with the
   job for a while after it runs (D482 records this for Strava's revoke). An activity discarded on
   arrival that passed through a scheduled job's arguments would be stored after all. So a raw
   delivery is filtered inside the action that received or fetched it, and only a kept skate reaches
   a mutation; no scheduled job is ever handed points (§4.1). The same holds for log lines and
   Sentry: no coordinate, time series or device field is ever logged.
6. **The invitation waits three hours today.** The `activity_detected` sweep prompts a skate three
   hours after it lands (`ACTIVITY_PROMPT_DELAY_MS`), so the dedup can see a second copy, and runs
   hourly. The boards show the invitation about forty minutes after the skate ended (§16 question 3).
7. **The boards have no way to decline.** Ruling 7 says declining deletes the skate, and the push
   offers *Not now*, but no board shows a decline control on the web (§16 question 4). The phone
   already has one: `UnreportedSkates`' *Not reporting this one*, which today only marks the row
   `dismissed`.
8. **A deleted held skate leaves things behind** that the rulings didn't name: its bell row (whose
   payload holds the lake and the start time and still reads *Add a report?*), a queued
   notification, the invitation's stored map image, any `supersededByActivityId` pointing at it, and
   a web draft that names it. Each is cleared in the same delete (§4.3).
9. **A posted Garmin skate whose report is later erased stays, unlinked.** Report erasure
   (`erasure.ts`) unlinks the track and marks it `dismissed`; for our own recordings that is right
   (the person's own data). A Garmin track with no posted report has no reason to be kept; it is
   deleted instead (§4.3).
10. **The share map draws no text** (`core/src/shareMap.ts`: "no font ships with the renderer"). The
    credit inside an image needs Garmin's tag and the device model as text, which can be any
    string (a diacritic, as in *fēnix*, included). The renderer, `@resvg/resvg-wasm` 2.6.2, accepts
    font buffers (`fontBuffers`), so a font ships with it (§6.3).
11. **Dev cannot complete a Garmin sign-in.** The one registered redirect is
    `https://skate.report/garmin/callback`, production's website. Dev's website is elsewhere, and a
    sign-in started on dev would land on production's page, which talks to production's backend. Until
    Garmin says whether a second redirect or a second app is allowed (§17), the real OAuth round trip,
    the real push and the real fetch exist only on production. That is also what keeps real Garmin
    data off dev, where builders work.
12. **Installed phone builds will show other people's Garmin skates without the credit.** The phone
    draws report tracks on its feed, report detail and Tracks layer. A build from before this phase
    ignores the new credit field. The phone is in alpha (its store launch is Phase B02, early 2027),
    so this is the founder's and a few testers' devices, but each must be on a new build before the
    switch goes on (§11, §16 question 5).

### §2.2 — What already exists and is reused

- **The pipeline's spine.** `gpsActivities` with a provider, a resolved lake and bays, a prompt
  state and a report link (Phase 08, A08, A09); `garmin` is already in `ACTIVITY_PROVIDERS` and in
  `ACCOUNT_BOUND_TRACK_PROVIDERS` (D485); `activityConnections` has an index by provider and external
  user (D487), which is exactly what a delivery needs to find its person.
- **The invitation.** `activity_detected` already exists: it pushes, it is email-eligible
  (`NOTIFICATION_EMAIL_ELIGIBLE`), its email is `skateDetectedEmail` in `packages/email` (a *From*
  row already reads *Your Strava activity* when a source is known), and its producer already dedups
  copies of one skate (`dedupActivities`, `garmin` ranked below `native`).
- **The track door on the phone** (`apps/mobile/src/lib/sheetDoors.ts`) opens the sheet from a
  recorded skate. The web has no such door yet (`sheetDoors.ts`: `body`, `name`, `edit`).
- **Photo placement along a track** (D478) runs on both apps from a timed track the device holds: the
  web's from `sheetTracks` (IndexedDB, keyed by activity), the phone's from its recording or drafts.
  A held Garmin skate's times come from the server instead, into the same store (§7.2).
- **A web page that completes OAuth as the signed-in person**: Google Photos' callback
  (`/google-photos/callback` calling `googlePhotos.complete`), which is the shape Garmin's callback
  on `skate.report` needs, since Garmin returns to the website, not to Convex's site address the way
  Strava does.
- **Feature flags** (`featureFlags`, D240): a row per key, no row is off, per deployment, flipped
  from the dashboard without a deploy, read signed-in only.
- **The deployment tier** (`lib/deployment.ts`, `isDev()`), for a dev-only test delivery that
  refuses anywhere else.

### §2.3 — The twelve boards against the app

| Board | What it shows | Against today |
| --- | --- | --- |
| 1 Settings, before connecting | Garmin Connect's own tile and *Connect*; Strava in a matching square tile | **Change.** The Garmin row is *Coming soon* with a Simple Icons wordmark (`ReportingSection.tsx`); Strava's mark isn't a tile. The switch's new label is #312's |
| 2 Settings, connected | *Connected · Since …*, *Disconnect* | **New** state |
| 3 Before Garmin's sign-in | The explainer: what we get, what we throw away, what others see, how to stop | **New** |
| 4 New report, *Which lake?* | *From your watch*: recent skates with the device beside each lake, *Start*, *Reported*; GPX moves to the card's foot | **Change.** Today the card is *From a GPX file* with Garmin *Coming soon* in its foot |
| 5 The invitation, by email | The track's map with the credit drawn inside it; *From: Your Garmin fēnix 8 activity* | **Change.** The email exists with no map; the map and the in-image credit are new |
| 6 The invitation, in the bell | The device on the detail line | **Change.** The copy exists; the device and a target that opens the sheet are new (the web sends it to the lake page today) |
| 7 The invitation, as a push | The device on the detail line; *Add a report* and *Not now* actions | **Change.** The push exists; the actions are new to the phone |
| 8 The sheet, filled in | The device beside the lake's title; the track and photos placed | **Change.** The web's skate door and the device line are new; placement exists |
| 9 The feed | *Kate Donovan via Garmin fēnix 8* on the author line | **Change** (new credit) |
| 10 The report, opened | The byline credit; the map key's *Recorded on Garmin fēnix 8* | **Change** (new credit, new key line) |
| 11 The Tracks layer | *Some recorded on Garmin devices* in the map's credits | The marks are #312's (D488); the **credit line is new** here |
| 12 The group share | The credit drawn inside the map image; the device on the byline | **Change.** The map exists; text in it is new |

## §3 — The split: what is built now, and the adapter

Whether Garmin-specific code may live in a public repository is a question the founder is putting
to Garmin. So the work is cut in two, and the cut is the interface below.

- **(a) Provider-agnostic, built now in this repository.** Everything that needs nothing from
  Garmin's portal: arrival, the keep test, discard, the held skate and its times, every way a held
  skate goes, the invitation, the credit and its storage, the credit drawn in images, the sheet, the
  Settings row and explainer as mocked, the switch, and tests driven by a synthetic delivery made from
  a GPX file. Its code speaks of "a provider" and "a delivered activity"; where it must name Garmin
  (the credit's brand, the Settings row, the explainer's words), it names only what Gli shows a
  skater, never an endpoint or a field of Garmin's.
- **(b) The Garmin adapter, built when Garmin has answered and the portal's facts are in hand.** The
  OAuth handshake, the notification endpoint and its verification, fetching an activity, mapping
  Garmin's fields onto the delivered shape, refreshing tokens, deregistering at Garmin, and Garmin's
  deregistration and permission-change events. As thin as the interface allows.

### §3.1 — What (b) hands (a)

One shape in, whichever provider it came from. Sketched here in TypeScript; the build settles the
names (§15).

```ts
/** One activity a provider delivered, already mapped by its adapter. */
interface DeliveredActivity {
  provider: AccountBoundTrackProvider; // 'garmin' to start
  externalUserId: string;              // the provider's id for the person: finds the connection
  providerActivityId: string;          // idempotency, as `ingestTrack`'s key is
  startTime: number;                   // epoch ms
  endTime: number;                     // epoch ms
  elapsedSeconds?: number;             // moving time, when the provider gives one
  points: readonly { lng: number; lat: number; ele?: number; t: number }[]; // t: epoch ms, ascending
  deviceModel?: string;                // as the skater's device is named to them, e.g. "fēnix 8"
}

/** (a)'s entry, called from (b)'s action once per activity. Never scheduled with these arguments. */
receiveDelivery(ctx: ActionCtx, activity: DeliveredActivity): Promise<'kept' | 'discarded' | 'duplicate' | 'unknownPerson' | 'switchedOff'>;

/** (a)'s entry for "the provider says this person is gone": a deregistration or a permission withdrawn. */
providerLetGo(ctx: ActionCtx, provider: AccountBoundTrackProvider, externalUserId: string): Promise<void>;
```

### §3.2 — What (a) asks of (b)

A registry of adapters keyed by provider, read by (a)'s generic code, each entry optional so (a)
builds and tests with none present:

```ts
interface ProviderAdapter {
  /** The address to send the person to, for a state (a) minted and stored. */
  authorizeUrl(state: string, codeChallenge?: string): string;
  /** Trade the code for tokens and the person's id at the provider. */
  completeConnect(code: string, codeVerifier?: string): Promise<ConnectedAccount | { refused: string }>;
  /** Tell the provider we let go (a disconnect, an erasure). Best-effort, as D482's revoke is. */
  letGo(connection: ConnectionTokens): Promise<void>;
}
```

The notification route, its verification, the fetch and the token refresh live wholly in (b) and
call `receiveDelivery` and `providerLetGo`. (a)'s generic code owns the `oauthStates` nonce, the
connection row (`storeActivityConnection`, already the one writer), disconnect, account deletion and
data export. The web's `/garmin/callback` page is (a): it calls a generic
`connections.complete({ provider, code, state })` action as the signed-in person, which calls the
adapter's `completeConnect`; with no adapter registered it answers "not available", which the page
shows as Couldn't connect.

### §3.3 — Where (b) could live, by Garmin's answer

| Garmin says | Where (b) lives | What it costs |
| --- | --- | --- |
| The connection may be in a public repository | `packages/convex/convex/garmin/` beside `strava.ts`, its tests in the convex suite | Nothing new. Garmin's endpoint and field names become public, which is what Garmin will have allowed |
| Not public; a private package is fine | A private repository published as a package (a git dependency or a private registry), whose handlers thin public wrappers register in `http.ts` and in a registry file | A token in every place that installs: CI, *Deploy dev*, *Deploy production*, each builder's checkout. A stub package for anyone without the token, so the public repository still type-checks and tests (a), and a guard that the stub is what CI used when the token is absent. Greptile never sees (b); its tests run in its own repository. The hoisted linker and the external-packages step (`convex.json`) each need checking with a package that isn't on the public registry |
| Not public; a private Convex component | The same private package, shaped as a Convex component with its own tables (the tokens could live there) | The packaging cost above, plus the component boundary: account deletion, data export and the table rulings must reach the component's tables through its API, and `convex-test` must register it. Cleaner isolation of tokens, more code to say the same things |
| Not in Gli's code at all | A small private service (its own host) that receives Garmin's push, fetches, maps, and calls one authenticated Convex HTTP route with the delivered shape | A second runtime, deploy and secret, and the tokens held outside Convex, so account deletion must reach a second store. The public repository holds only the delivery route |

Whichever it is, (a) does not change: that is the point of the interface. The recommendation is to
build (a) now and decide (b)'s home only when Garmin answers.

## §4 — The delivered activity: arrival, the held skate, and every way it goes

Server only, in `packages/convex` and `packages/core`. (a).

### §4.1 — Arrival and the keep test

`receiveDelivery` runs inside the action that received or fetched the activity. In order, cheapest
first, each refusal a discard that stores nothing and logs only the outcome's word:

1. **The switch** (§9): off for this person, discard.
2. **The person**: the connection found by `(provider, externalUserId)` through
   `by_provider_external`; none, discard (`unknownPerson`); a profile leaving or gone
   (`canConnectAccount`'s test), discard. A person who can't post a report right now (a minor, a
   restricted poster; D41, D57) per §16 question 6.
3. **Idempotency**: a row with this `(provider, providerActivityId)` already exists, `duplicate`.
4. **The season window** (ruling 6): the activity's start, as a lake date in the region's zone, on
   or after the window's opening marker and before its close, read from this season's
   `imageryIngestSeasons` row (§16 question 8). No row for the season, or no opening yet, discard.
   This needs no geometry, so most of a year's runs, rides and walks stop here.
5. **On a listed lake** (ruling 3): a bounded sample of the track (the 24 points `samplePath` already
   takes) is tested by one query against the lakes near each sample, through
   `resolveTrackSamples`' reads (bounded by `marginMeters`, as every corpus-wide read must be), but
   counting a sample only when it falls inside a listed lake's outline, never within the shore
   buffer. Kept only when enough samples are on the water (§16 question 7). The query gets the
   samples, never the track.
6. **Kept**: one mutation inserts the row and its times (§4.2), stamps the lake and bays as
   `ingestTrack` does (sharing its code), and leaves the row `pending` for the invitation (§5).

A track longer than the stored maximum is thinned before the insert to `MAX_TRACK_POINTS` points,
with the times thinned identically, so the line and its times stay one-to-one. Elevation is kept
when given.

### §4.2 — The held skate and its times

- **The row** is an ordinary `gpsActivities` row with `provider: 'garmin'`, plus the device model
  (`deviceModel`, optional, new). `sportType` stays a fixed value as for our own recordings: the
  provider's activity type is never stored, because nothing reads it.
- **The times** live in a table of their own (`heldTrackTimes`, the name is the build's): one row
  per held skate, the activity's id, its owner, and an array of epoch milliseconds parallel to the
  path's points. Apart from `gpsActivities` on purpose: the community layer and the owner's lists
  read `gpsActivities` rows whole, and a held skate's times would double what they read for nothing;
  and "posting drops the times" becomes deleting one row. Owner-only reads; `leave` under the table
  rulings; erased at account deletion with the tracks; in the person's data export.
- **Posting** (`linkActivityToReport`, for an account-bound provider) deletes the times row in the
  same write, after the report has the skate's start and end. The row stays as the report's track.

### §4.3 — Every way a held or posted Garmin skate goes

One function deletes a Garmin row, so every path takes the same leftovers with it: the times row,
the invitation's stored map image, the person's bell rows and queued notification naming it, and
every `supersededByActivityId` that points at it (the backlog's *A pointer to a deleted Garmin
winner*). A web draft naming it loses its track on next open and keeps everything else.

| Path | What happens | Today |
| --- | --- | --- |
| Declined (§16 question 4) | Deleted | `setPromptState('dismissed')` only marks it |
| Unanswered for 14 days | Deleted by a daily sweep over `pending` and `prompted` Garmin rows past 14 days from arrival, through an index on fields that are always present | No expiry exists |
| Disconnected in Gli | The connection goes (let go at Garmin through the adapter), and every Garmin row not on a posted report is deleted | Strava's disconnect keeps tracks, rightly, since those are ours |
| Let go by Garmin (deregistration, a permission withdrawn) | The same as a disconnect, through `providerLetGo` | — |
| The copy that loses the dedup to our own recorder | §16 question 9 | Kept, superseded |
| Its report is erased (the author takes it back, or the person's erasure) | Deleted | Unlinked and kept as `dismissed` |
| Account deletion final | Deleted, even on a visible report (D485) | Built (#309) |

The phone's *Not reporting this one* on a build from before this phase calls
`setPromptState('dismissed')`; the server deletes a Garmin row there too, so an old build declines
correctly without knowing it.

### §4.4 — The dedup

A skater who records with Gli and wears the watch makes two copies of one skate. The ladder keeps
ours (`native` ranks above `garmin`), and the existing rule never moves a report's link onto a
Garmin copy (D485). What becomes of the losing Garmin copy is §16 question 9. When the Garmin copy
was invited first and our recording arrives later and wins, the invitation's link resolves to the
winner (the sheet's door follows `supersededByActivityId`, as `linkActivityToReport` already does).

### §4.5 — A synthetic delivery, for tests and for dev

`deliveries:deliverFromGpx` (internal, refuses unless `isDev()`): a GPX file in storage or one of
the repository's fixtures, a person, a device model to stamp, and an optional new start time that
shifts every point's time (so a track lines up with the founder's own photos of another day). It
calls `receiveDelivery` exactly as an adapter would, so the keep test, the season gate, the times,
the invitation and the sheet are all exercised. An `ignoreSeason` argument exists only here, on dev,
for the months the window is shut. The tracks are synthetic or recorded by Gli's own recorder, never
exported from Garmin Connect (§13).

### §4.6 — The connections, made provider-neutral

- `stravaPlacesUsed` counts through `by_provider_external` (`eq('provider', 'strava')`) (§2.1
  item 3).
- `scheduleStravaRevoke` becomes the Strava entry of a per-provider "let go" step that
  `storeActivityConnection`'s refusal, a disconnect and account deletion all call.
- A generic `connections.status({ provider })` and `connections.disconnect({ provider })` beside
  Strava's own, which keep their names and behavior.
- `oauthStates` widens with an optional `codeVerifier` in case the provider uses PKCE (a public
  OAuth 2.0 extension, RFC 7636); whether Garmin does is §17.

## §5 — The invitation

(a). Server, `packages/email`, web and phone.

### §5.1 — When it goes

A kept skate is invited by the same producer as our own recorder's (`sweepUnpromptedActivities`,
`activity_detected`), after a settle time of its own (§16 question 3), so the dedup still sees our
recorder's copy when there is one. A minor or a restricted poster is never invited (the existing
`canReport`), and per §16 question 6 such a person's deliveries are discarded before they get here.

### §5.2 — The email

`skateDetectedEmail` gains:

- the device on the *From* row (*Your Garmin fēnix 8 activity*) and in the meta line;
- the map of the skater's own track (board 5), drawn by `shareMapSvg`'s frame and style with the
  credit inside it (§6.3), rasterized by the existing resvg path, stored on Convex and served by the
  email-image route; the image is the owner's own track, unclipped (only they receive it);
- its *Add a report* button opening the web's skate door (§7.1), not the lake page.

The stored image goes when the skate goes (§4.3). An email already delivered then shows a broken
image, which is the right failure.

### §5.3 — The bell and the push

- The detail line gains the device (*Today · 9:30–11:30 AM | Garmin fēnix 8*), resolved at read from
  the activity, never stored in the notification's payload, so nothing derived outlives the skate.
- The web's target becomes the skate door; the phone's, the phone's track door (today both go to a
  lake page or the You tab).
- The phone's push gets two actions (board 7): *Add a report* opens the track door; *Not now*
  dismisses the notification and calls nothing (§16 question 4). New to the phone: a notification
  category registered at start, and a response handler.

## §6 — The device credit

(a). Server, core, web, `packages/email`, phone (§11).

### §6.1 — Stored at arrival

`gpsActivities.deviceModel` (§4.2). One core helper builds every credit from the provider and the
model (`deviceCredit('garmin', 'fēnix 8')` → *Garmin fēnix 8*), so the brand's spelling lives in
one place. With no model, the credit is the brand alone (§15).

### §6.2 — Every display to someone else, while the track exists

The credit rides the author's name (*Kate Donovan via Garmin fēnix 8*) wherever a report filed from
a Garmin skate is shown with its author, as long as its track exists: the feed card
(`cards/FeedCard.tsx`), the report card on lake pages and profiles (`cards/ReportCard.tsx`), the
report panel's byline (`panels/ReportPanelView.tsx`), and the report map's key line *Recorded on
Garmin fēnix 8* with *Kate's track*. Served by the report reads (`posts.getForReport`, the feed's
cards, `gpsActivities.getForReport`) as one optional field, so every surface renders and none
derives. A post with two reports from two devices names each report's own on its own card and the
post's byline names the first; the build confirms that against the boards. The console's report
views get the same credit through the same field.

### §6.3 — Drawn inside images that leave the app

- `shareMapSvg` gains an optional credit: Garmin's tag (Garmin's own file, unaltered, as an SVG
  path) and the model as text, in a plate at the bottom left (boards 5 and 12).
- The renderer is handed one font, Saira at the weight the boards use, through resvg's
  `fontBuffers`, bundled with the Convex functions (a static TTF from the same pinned Saira the web
  ships, D483). A model naming a letter Saira lacks falls back to the same Noto the map's glyphs use,
  bundled beside it. Both are files in the repository and in the bundle's size budget.
- The group-share email's map draws the credit when the report's track is a Garmin one; its byline
  names the device too (board 12).

### §6.4 — The Tracks layer

After #312, `listTracksForBody` returns whether any drawn skate came from a credited provider, and
the web's map credits (`lib/mapAttribution.ts`, one credit per line since #312) add *Some recorded on
Garmin devices* on its own line while one is drawn. Never a device model there (the founder: blended
views credit Garmin once). Later providers share the line (*Some recorded on Apple, Garmin, and Polar
devices*).

### §6.5 — The marks in the repository

Garmin Connect's tile and Garmin's tag, from Garmin's public brand page, committed unaltered beside
Strava's files in `apps/web/src/assets/brands/` (and the tag's path for the renderer), with their
source in that folder's README. The *Coming soon* rows keep today's Simple Icons wordmark until the
switch flips (ruling 7 of 2026-12-20).

### §6.6 — No AI

A guard in `packages/guards` lists every module that may hand data to an outside service with a
model behind it (none today) and fails when one names `gpsActivities`, `heldTrackTimes` or a report's
track without asking `isAccountBoundTrackProvider` first. A lint, not a proof; its value is that the
first AI call site has to read it.

## §7 — The sheet, filled in from the skate

(a). Web and phone.

### §7.1 — The web's skate door

`sheetDoors.ts` gains `?skate=<activityId>`: the owner's held skate opens a new Post whose first
report has the lake, the day, the start and end and the track, as the phone's track door builds it
(one pure builder in core for both). A skate already posted opens nothing new and says so; one that
is gone says so (a toast, D268). The invitation email, the bell and *Which lake?*'s *Start* all use
it.

### §7.2 — Photos along the track

The owner's held skate's times come from one owner-only query (the path's points with their times,
from `heldTrackTimes`), written into the web's `sheetTracks` store keyed by the activity as a GPX
import's are today, so `usePlaceAlongTracks` and every D478 rule (the lake's zone, the hidden put-in's
trim, the gaps it won't bridge) apply unchanged. The times reach the device; nothing new is sent back
(the capture time still never leaves the device, D478). Once the report posts, the server's times are
gone and an edit places photos by hand, as for every edit today.

### §7.3 — *Which lake?*

The GPX card becomes *From your watch* for a connected person (board 4): their held skates and the
ones reported in the last 14 days, newest first, each with its lake's small outline and track, the
device, the day, the time and the length, *Start* or *Reported*; *Record on a different device? Drop
a GPX file* at the card's foot, behind the `gpx-import` flag as today. Not connected, or the switch
off, the card is exactly today's. A skate past the posting window (§16 question 2) is shown per that
answer.

## §8 — Settings, the explainer and the callback

(a). Web.

- **The row** (boards 1 and 2): Garmin Connect's tile, *Garmin Connect™*, *Not connected* with
  *Connect*, or *Connected · Since …* with *Disconnect*, and the boards' sentences. Strava's row
  takes the matching square tile (the founder's ruling). Switch off, the row is today's *Coming
  soon*.
- **The explainer** (board 3): a dialog before Garmin's sign-in, Gli's icon beside Garmin's tile,
  the four blocks, *Not now* and *Continue* (which mints the state and leaves for the provider), and
  the trademark line at its foot.
- **Disconnect** asks first, saying that skates not yet posted are deleted and posted ones stay.
- **`/garmin/callback`**: a page like Google Photos' callback, outside the skater shell, that calls
  `connections.complete` as the signed-in person and returns to Settings with a toast for every
  outcome (connected, declined, failed, the session check failed, not signed in in this browser).
- **The session check**: the state minted for this person, bound to this browser by a cookie on
  `skate.report`'s origin as `/strava/start` binds Strava's on Convex's, checked before any code is
  traded.

## §9 — The switch

The whole connection ships dark: built, tested, merged, deployed, and off for everyone on
production until the founder flips it.

**The Strava gate (D481) is the wrong tool to reuse.** It is a per-person invitation list with an
admin lever, a capability, two audit verbs and a count against a cap, built to be stripped out; Garmin
needs none of that. A feature flag is the right shape, with one stage more than today's flags have:

- `garmin-connection` in `FEATURE_FLAGS`, read by `featureFlags.current`, flipped from the dashboard.
- **Enforced on the server, not just hidden on the client**: `connections.begin` and `.complete`
  refuse, `receiveDelivery` discards (step 1), the skate door and the held-skate reads answer
  nothing, the invitation isn't produced. The client reads the flag only to choose which row to draw.
- **A staff stage** (§16 question 1): `featureFlags` widens with an optional audience
  (`staff` or `everyone`; absent is `everyone` for every existing row), so the founder can connect
  his own watch on production and walk the whole loop while everyone else still reads *Coming soon*.
- Off is safe at any time: turning it off stops new connects and deliveries; existing connections
  stay until disconnected, and their held skates still expire.

## §10 — The Garmin adapter

(b). Written only once Garmin has answered where it may live (§3.3) and the facts in §17 are in
hand, by whoever is allowed to read the portal's documentation (§16 question 10). Its parts:

1. The authorize address and the code-for-tokens trade, behind `ProviderAdapter`.
2. The notification route on Convex's HTTP router at a path Garmin is told in its portal, answering
   as fast as Garmin expects, verifying each call as Garmin specifies.
3. The fetch of each activity's data, when the notification doesn't carry it, inside the same
   action that filters it (§2.1 item 5).
4. The mapping onto `DeliveredActivity`, with its own tests from hand-written samples that copy no
   documentation text.
5. Token refresh, written only while the row holds the token it traded (as Strava's is).
6. Deregistration at Garmin on our side's let-go, and Garmin's own deregistration and permission
   events onto `providerLetGo`.
7. The credentials' names in `05-accounts-and-credentials.md` and the preflight; the founder sets the
   values on production only (§13), never in a conversation.

## §11 — The phone

The boards are the web's, but the phone draws other people's tracks today, so the credit there is
owed before the switch, and the push is a phone board. Recommended scope (§16 question 5):

- **The credit** on `FeedCard`, `PostCard`, `ReportDetail`'s byline and track key, and the Tracks
  layer's credits on `MapView`, from the same served field.
- **The push** (board 7): the device on the body, *Add a report* and *Not now*.
- **The sheet from a held skate**: the track door reads the held skate and its times from the server
  when the device has no recording of it, so photos place as on the web.
- **Settings**: a Garmin row that reads the connection (connected since, *Disconnect*) and, when not
  connected, says to connect on the web; no sign-in from the phone in this phase. A sign-in from the
  phone would land on `skate.report/garmin/callback` in the system browser, where the person may not
  be signed in to the website; making that work is its own piece of work.
- `UnreportedSkates` lists Garmin skates with the device, and its *Not reporting this one* deletes
  (the server's rule, §4.3).

An installed build from before this phase: shows no credit on others' Garmin skates (§2.1 item 12),
lists the person's own held skates without the device, declines correctly, and opens the sheet
without placing photos. Nothing in the server's answers is removed or renamed, so nothing breaks.

## §12 — The schema, and the order it deploys in

Every change widens; nothing narrows, and nothing needs a backfill:

- `gpsActivities`: optional `deviceModel`; optional `inviteMapStorageId` (the invitation's image,
  a file in a `leave` table); one new index on always-present fields (provider, prompt state,
  arrival) for the expiry sweep. No new prompt state: an installed phone reads `promptState`, so the
  lifecycle stays `pending`, `prompted`, `converted`, `dismissed`, and a deleted row is simply gone.
- `heldTrackTimes`: new, `leave`, with its row in `06-data-model.md` (the register's test fails
  without it), its erasure at account deletion and its place in the export.
- `featureFlags`: the new key (its validator is the key list), and the optional audience.
- `oauthStates`: optional `codeVerifier`.

Order: the first pull request widens and deploys; every later one only reads and writes what is
there. `convex/_generated` is committed, so each new `convex/` file needs codegen before a push
(`pnpm codegen:check` in `packages/convex`, never CI's steps by hand).

## §13 — Testing it without Garmin

- **The convex suite** drives everything through `receiveDelivery` with GPX fixtures: kept and
  discarded (out of season, off the water, a lakeside road, a person gone, the switch off, a duplicate),
  the times thinned with the line, posting drops the times, each row of §4.3's table with its
  leftovers, the dedup both ways, the invitation's settle and its email detail, the Strava count with
  more than 50 other connections. `fast-check` for the keep test's sampling and the thinning's
  one-to-one times. The harness's limits apply, so a held skate at `MAX_TRACK_POINTS` is proven
  inside a mutation's limits, and once on a throwaway local backend at the edge of its refusal before
  the first pull request opens (`CLAUDE.md`).
- **The renderer** with the credit: snapshot tests of the SVG, and the PNG checked by eye once
  per glyph set (a model with a diacritic, a long model name).
- **The web** with the switch on and off, every board's state in Storybook, the skate door, and
  placement from server times.
- **On dev**, after each merge deploys itself: `deliverFromGpx` with the founder's own Gli-recorded
  or synthetic tracks, a device of his choosing, times shifted to match photos he took; then the
  email in his inbox, the bell, the push on an EAS `preview` build, the sheet, placement, posting,
  declining, expiring (a test clock is the suite's; on dev, a short expiry via the dev tool), and a
  disconnect. Dev never receives a real Garmin delivery (§2.1 item 11), and Garmin credentials are
  never set on dev.
- **On production**, in the staff stage, once (b) exists: the founder connects his own watch, skates,
  and walks the loop. Builders never read a Garmin-delivered row on production, in the dashboard or
  through a function; when something there needs debugging, the founder reads it, or it is
  reproduced on dev with a synthetic delivery. Logs and Sentry carry outcomes, never data.

## §14 — Timing

- **Phase B07** is at its close: production is live at `skate.report`, `DEV_DEPLOY_HOLD` is lifted,
  `DEPLOY_DEV` is on (each merge deploys dev), the first refresh of dev from production has run, and
  a closing pull request (`b07-close`) is in flight that removes `DEV_WRITES_SHARED_DATA`. Nothing
  here is a campaign, so no hold is asked for; nothing here deploys by hand; production gets each
  merge only through the founder's *Deploy production* run. The refresh never touches what this phase
  adds: `gpsActivities`, `activityConnections` and `heldTrackTimes` are `leave`, and the season rows
  the keep test reads are carried from production, so dev's window is production's.
- **#312** (D488) must merge before the Tracks layer's credit line (§6.4), and touches
  `gpsActivities.ts` and the web's map files, so the server pull request merges after it or rebases.
- **The notice to Garmin.** The switch flips only after the founder's notice period ends or Garmin
  shortens it. The build doesn't wait for it: everything ships dark.
- **The season** has started; every week the switch is off is a week of skates not invited. (a) can
  be finished and proven on dev well before the notice period ends; (b) is the long pole, gated on
  Garmin's answer about the repository and on the portal's facts.

## §15 — Decisions the build will need (unnumbered)

Each gets its number when its pull request opens; one decision can carry several lines.

1. **A provider-delivered activity is filtered in memory on arrival**: the switch, the person, the
   season window, on the water; discarded before any write, and never through a scheduled job's
   arguments, a log line or Sentry. Amends D24 (the adapter shape) and builds rulings 3, 6 and 8.
2. **The keep test** (§4.1, step 5) and its knobs in one settings block, apart from the generous
   resolver used for a skate's lake.
3. **The held skate's times are kept on the server until it is posted, declined or expired**, in a
   table of their own. Amends D478's line D (ruling 9 of 2026-12-21).
4. **Every way a Garmin row goes** (§4.3), with its leftovers, including a report's erasure, and
   decline deleting rather than marking. Amends D485's scope (from account deletion to every path).
5. **The invitation's settle time** for a delivered skate (§16 question 3).
6. **The days a held skate can be started, against the days it is kept** (§16 question 2).
7. **The device credit**: stored at arrival, built in one helper, on the author's line wherever the
   track exists, the brand alone when no model is given; the Tracks layer's source line; the console
   too.
8. **Text in server-drawn images**: one bundled font and its fallback, and Garmin's tag.
9. **The switch**: a flag with a staff stage, enforced on the server; the flags' table widens with
   an audience.
10. **The connections become provider-neutral** (the let-go hook, the generic status, disconnect and
    complete, the Strava count by index). Amends D481 and D482's plumbing, not their behavior.
11. **The invitation's image is deleted with its skate.**
12. **Who may connect** (§16 question 6) and **what the losing dedup copy becomes** (§16 question 9).
13. **The adapter's home** (§3.3), once Garmin answers.

## §16 — Questions for the founder

Each changes the build. Recommendations are mine; the founder rules.

1. **A staff stage on production.** Options: (a) one switch, off or on for everyone, so nobody uses
   a real Garmin account until the notice period ends; (b) off, staff, everyone, where staff can
   connect, receive, be invited, open the sheet and decline, but posting a report from a Garmin skate
   is refused until everyone; (c) as (b), with staff able to post. (a) costs nothing but means the
   first real Garmin sign-in, push and fetch happen on launch day, in front of skaters. (b) costs a
   field on the flags table and one refusal at Post; it proves the adapter end to end while nothing
   Garmin is shown to anyone but staff. (c) puts a Garmin-credited report in the public feed before
   the screens are cleared. **Recommend (b).**
2. **A held skate in days 8 to 14.** A report's skate must have ended within 7 days; an unanswered
   Garmin skate is kept 14. Options: (a) offer a skate only while it can be posted (*Which lake?*
   stops listing it, the invitation's link says it's too old to report) and delete it at 14 days as
   ruled, so the explainer's "deleted after 14 days" stays true; (b) delete at 7 days, which changes
   the explainer, the privacy notice and the boards going to Garmin; (c) let a delivered skate be
   posted up to 14 days old, which widens D199 for one source and lets a report about two-week-old
   ice into the feed. **Recommend (a).**
3. **How soon the invitation goes.** Options: (a) as our own recorder's, about three to four hours
   after arrival; (b) about 15 minutes after arrival, checked every few minutes by its own sweep. (a)
   costs nothing and gives the dedup the longest look; (b) matches the boards (an invitation within
   the hour) and is a second, faster sweep over a narrow range. If the person's own Gli recording
   arrives after the invitation, it wins and inherits the answer, and the invitation's link follows it.
   **Recommend (b).**
4. **Declining, and *Not now*.** No board shows a way to decline. Options: (a) a small *Not this one*
   on each watch row of *Which lake?* (with a confirm saying the skate is deleted), plus the phone's
   existing *Not reporting this one*; push's *Not now* only clears the notification; (b) as (a), with a
   *Not this one* link in the invitation email too; (c) no decline: only the 14 days. (a) and (b)
   each add a control to a board Garmin is being sent; it shows no new Garmin data, but the PDF would
   differ from the build unless updated. **Recommend (a)**, and updating board 4 before the notice
   goes if it hasn't gone yet.
5. **The phone in this phase.** Options: (a) the credit everywhere the phone shows someone else's
   Garmin skate, the push with its actions, the sheet from a held skate with photos placed, and a
   Settings row that reads the connection and says to connect on the web; (b) the credit only, the
   rest later; (c) everything in (a) plus connecting from the phone. (a) is about 2,500 lines and
   makes the phone match board 7; (b) is a few hundred and leaves the push without actions; (c) needs
   the sign-in to return to the app from `skate.report`, a piece of its own. In every option the
   alpha phones must be on the new build before the switch goes on, or they show Garmin skates
   uncredited. **Recommend (a).**
6. **Who may connect.** A minor or a restricted poster can never post a report, so their skates
   would be held 14 days for nothing. Options: (a) refuse a minor's connect, and discard deliveries on
   arrival while a person can't post (restricted, suspended, banned), keeping the connection; (b)
   allow everyone and simply never invite them (today's rule for our recorder). (a) keeps no Garmin
   data that can't become a report; (b) holds it and deletes it at 14 days. **Recommend (a).**
7. **How much of the track must be on the water.** The resolver that names a skate's lake counts a
   point within 120 m of shore, so a run along a lakeside road would be kept and invited. Options: (a)
   keep that resolver; (b) keep only when at least a set number of the 24 samples lie inside a listed
   lake's outline itself (4 to start, one tunable). (a) invites some runners to report on the ice; (b)
   may discard a very short skate that hugged the shore. **Recommend (b).**
8. **The season window's two markers** (the backlog's open point). For the opening: (a) the first
   night a sentinel fell to the imagery line (`imageryNudgeOn`, automatic); (b) when staff pressed
   *Start imagery* (`imageryStartedAt`, a person's decision). For the close: `closesOn`, automatic, the
   only season-over signal there is; there is no staff action that ends a season, and *Reset*
   clears both markers until the watch reopens, so skates are discarded meanwhile. **Recommend (a)
   and `closesOn`,** with discard while the season has no row.
9. **When the watch and Gli's recorder both saw one skate.** Ours wins the dedup. Options: (a) delete
   the Garmin copy as soon as it loses, since nothing can use it; (b) keep it superseded, as every
   other loser is kept, until 14 days, a disconnect or account deletion; (c) let the Garmin copy win
   when its track is better. (a) holds the least Garmin data and is one line in the dedup; (b) keeps
   the record that two devices saw it; (c) undoes the ladder's reason for ranking our own first.
   **Recommend (a).**
10. **Who reads the portal's documentation.** The adapter can't be written without it (§17).
    Options: (a) ask Garmin, alongside the question about a public repository, whether a coding
    assistant may read it, and let the answer decide who writes the adapter; (b) the founder writes
    the adapter himself, or reads the documentation and hands a builder only the facts in §17 in his
    own words; (c) a builder reads it without asking. (a) costs a paragraph and maybe a wait; (b)
    costs his time; (c) costs nothing now and carries the most risk. The same message could ask
    whether Garmin's brand files may sit in a public repository, as Strava's do. **Recommend (a),
    with the brand-files line.**

## §17 — Facts needed from Garmin's developer documentation

None of these is guessed in the code; each is read by whoever is allowed to read the portal (§16
question 10) before the adapter is written. Listed by what they decide.

1. **The sign-in.** The authorize and token addresses; whether PKCE is required; the scopes to ask
   for; token lifetimes, whether refresh tokens rotate, and how a refresh failure says the person is
   gone; how to learn the person's Garmin user id after the trade.
2. **Redirect addresses.** Whether the registered redirect must match exactly; whether a second one
   (dev's website) or a second app (an evaluation key) is allowed, which decides whether dev can ever
   complete a sign-in.
3. **The notification.** Push or ping; the request's shape; whether activity data comes inline or as
   an address to fetch, and how long that address lives; whether one call carries several people or
   activities; what answer Garmin expects, how fast, and what it retries.
4. **Verification.** How a call proves it came from Garmin (a signature, a shared secret, an
   address list, nothing) and what Gli must check.
5. **The activity's data.** Per-point position and time, their units and time base, elevation, the
   start and duration fields, moving time, the sampling rate and the largest sample count to expect,
   and whether JSON or FIT is the form to use on Starter.
6. **The device.** Whether the activity names the device model, in what form (a display name, or a
   product id that needs a lookup), and how its name is spelled to the user.
7. **Changes after delivery.** Whether an activity edited or deleted in Garmin Connect is announced,
   and what Gli must then do with its copy.
8. **Letting go.** The deregistration call Gli makes on a disconnect or an erasure; how Garmin
   announces a deregistration made on Garmin's side and a permission the person withdraws; what Gli
   must do with held data then.
9. **Limits.** Rate limits and user caps on Starter, and what an unverified app's label changes.
10. **Testing.** Whether Garmin offers a sandbox, test users or sample deliveries, so the adapter can
    be proven without the founder going skating.
11. **Backfill.** Confirmation that Starter delivers nothing recorded before a connect.

## §18 — Slicing

Five pull requests, in this order; each ships dark and under the size limits. (a) is the first four;
(b) is the fifth.

| # | Pull request | Side | Lines (est.) | Depends on |
| --- | --- | --- | --- | --- |
| B09-1 | **The delivered activity, server only.** §4 whole, §4.6, the switch's server half (§9), the read shapes every surface needs (the credit field on report reads and `listTracksForBody`'s source flag, the owner's held-skate and times queries, the skate door's builder in core), `deviceCredit`, the no-AI guard, `deliverFromGpx`, the schema (§12), the data-model and table-ruling rows | (a) | ~4,500 | #312 merged (both touch `gpsActivities.ts`) and §16 questions 1, 2, 6, 7, 8, 9 |
| B09-2 | **The invitation and the credit, server and web.** §5.1, §5.2, §5.3's web half, §6.2 to §6.5: the email with its map, text in the renderer, the group share's credit, the credit on every web surface and in the console, the Tracks layer's line | (a) | ~3,500 | B09-1; question 3 |
| B09-3 | **The web's screens.** §7 and §8: *Which lake?*'s watch card, the skate door, placement from server times, the Settings rows, the explainer, `/garmin/callback`, the flag's client half | (a) | ~4,500 | B09-1; question 4 |
| B09-4 | **The phone.** §11: the credit, the push's actions, the sheet from a held skate, the Settings row | (a) | ~2,500 | B09-1; question 5 |
| B09-5 | **The Garmin adapter.** §10 | (b) | ~1,500 to 2,500 | B09-1; Garmin's answer (§3.3); §17; question 10 |

**Parallel and sequential.** B09-1 goes first and alone: it widens the schema and defines every shape
the others read, so nothing downstream guesses. Once it merges, B09-2, B09-3 and B09-4 can be built
at once by three builders, each branched from `main`, because their files don't meet: B09-2 owns
`packages/email`, `core/src/shareMap.ts` and the renderer, the notification email and the web's
cards, panels and map credits; B09-3 owns the web's `sheet/`, `settings/`, `lib/sheetDoors.ts`,
`lib/sheetTracks.ts` and the new route; B09-4 owns `apps/mobile`. The one place two of them could
meet, the credit's component on the web, is B09-2's; B09-3's sheet header imports it after B09-2
merges, or draws the plain text until then. B09-5 can be built whenever its gates open, in parallel
with any of them, since it touches only its own files and the adapter registry B09-1 creates. No
pull request stacks on another.

**After the build:** the founder sets Garmin's credentials on production, registers the
notification address in Garmin's portal, runs *Deploy production*, sets the staff stage, connects
his watch and skates; then, when the notice period is over, flips the switch to everyone, with the
phones already updated.

## §19 — What this scoping could not check

- Which season markers production holds for this winter, so whether the window is open today. The
  Convex tools failed to connect in this session; read `imageryIngestSeasons` on production's
  dashboard.
- Whether `gpx-import` is on in production, which decides whether the watch card's foot offers GPX.
- Anything in Garmin's portal (§17), by design.
- The size of the bundled font against Convex's function bundle limit; B09-2 measures it.
- How resvg-wasm's text shaping handles a combining mark versus a precomposed letter in a model name;
  B09-2's renderer tests settle it with both forms.
