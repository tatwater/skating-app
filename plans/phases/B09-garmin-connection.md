# Phase B09 — The Garmin connection: a skate from the watch becomes an invitation to report

*A skater connects Garmin Connect once. A skate their watch records on a listed lake in season
arrives at Gli, and they are asked to write a report about it with the lake, the day and the track
already filled in. Nothing is published unless they post.*

> **Status:** scoped 2026-12-21, the day Garmin approved Gli's app (Starter tier, the Activity API
> only, OAuth 2.0). The founder's rulings are in `backlog/partnerships.md`
> (*Founder rulings, 2026-12-20* and *2026-12-21*); this plan builds them and does not re-argue
> them. He answered every question in §16 the same day; his answers are folded into the sections
> they change, and §16 keeps them in his words. Two of them reverse lines of the plan as first
> written: dismissing an invitation no longer deletes the skate (§4.3), and the switch is an
> invitation list plus a separate switch for posting, not a staff stage (§9). Decisions the build
> needs are listed unnumbered in §15; each gets its number when its pull request opens.
>
> **The provider-neutral half is for every watch maker, not only Garmin** (the founder: "this is
> all reusable across however many watch manufacturers we want to integrate"). It speaks of a
> *delivered activity* and a *watch maker*, and the maker is data: one entry in core's
> `WATCH_MAKERS` names the brand, how its credit is spelled, whether connecting is by invitation and
> which switches open posting. Garmin is the first entry.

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

- Garmin tells Gli about a new activity. Anything that isn't on or adjacent to a listed lake inside the
  season window is discarded on arrival and never stored, whatever Garmin calls the activity.
- What is kept depends on how much of it was on the ice (§4.1). A skate with enough of its track
  inside a lake's outline is held with its track and a time on each point. An activity that only
  passed near a lake (a run along the lake road) keeps no points at all: only the lake, when it
  started and ended, and the device. Either way it becomes an invitation to write a report: an
  email, a row in the bell, a push to the phone, and one reminder that evening (§5.1).
- The report sheet opens filled in from the skate (the lake, the day, and the track when one was
  kept), and the skater's photos are placed along the track while they write.
- Posting drops the per-point times; the report keeps when the skate started and ended. A skate can
  be posted from for 7 days. Dismissing the invitation only quiets it: the skate stays in *New
  report*'s list, at the bottom. Anything not posted is deleted 14 days after it arrived.
  Disconnecting stops delivery and deletes every skate not yet posted; posted ones stay.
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

**Nothing Garmin-related is visible to skaters until the founder invites them** (§9). The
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
   on purpose. *Answered:* a skate is offered only while it can be posted, and still deleted at 14
   days (§7.3, §16 answer 2).
2. **The lake resolver is generous on purpose, and the discard needs the opposite.**
   `resolveTrackToBodies` snaps any sample within 120 m of a shore onto that lake
   (`TRACK_RESOLVE_BUFFER_M`), which is right for a skate whose start was in a parking lot. For
   deciding whether a run along a lakeside road was "on a lake", it is wrong: that run would be kept
   and the runner invited to report on the ice. *Answered:* two tests, not one. The generous one
   decides the invitation (a runner past the lake may be asked, which the founder is fine with);
   a strict one, samples inside the outline itself, decides whether any track is kept and ever
   drawn (§4.1, §16 answer 7).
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
   hourly. The boards show the invitation about forty minutes after the skate ended. *Answered:*
   about 15 minutes after arrival, and one reminder that evening (§5.1).
7. **The boards have no way to decline.** Ruling 7 said declining deletes the skate, and the push
   offers *Not now*, but no board shows a decline control on the web. The phone already has one:
   `UnreportedSkates`' *Not reporting this one*, which today only marks the row `dismissed`.
   *Answered, reversing ruling 7:* nothing a skater taps deletes a held skate early. Dismissing
   quiets the invitation and sorts the skate to the bottom of *New report*'s list; no decline
   control is added (§4.3, §16 answer 4).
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
    so this is the founder's and a few testers' devices. *Answered:* not a launch blocker. Nobody
    gets a link to the phone app until it is redesigned to match the web (§11, §16 answer 5).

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
| 11 The Tracks layer | *Some tracks recorded on Garmin devices* in the map's credits | The marks are #312's (D488); the **credit line is new** here |
| 12 The group share | The credit drawn inside the map image; the device on the byline | **Change.** The map exists; text in it is new |

## §3 — The split: what is built now, and the adapter

Whether Garmin-specific code may live in a public repository is a question the founder is putting
to Garmin. So the work is cut in two, and the cut is the interface below.

- **(a) Provider-agnostic, built now in this repository.** Everything that needs nothing from
  Garmin's portal: arrival, the keep test, discard, the held skate and its times, every way a held
  skate goes, the invitation, the credit and its storage, the credit drawn in images, the sheet, the
  Settings row and explainer as mocked, the two switches, and tests driven by a synthetic delivery made from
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

**Changed when the adapter was built (§25):** `providerLetGo` became `connections.noteLetGo`, which asks
the maker before a connection goes, and the interface in §3.2 gained four things.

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

**Settled (D501):** the first row, in one directory that can be lifted out. See §25.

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

### §4.1 — Arrival, and the two tests

`receiveDelivery` runs inside the action that received or fetched the activity. In order, cheapest
first, each refusal a discard that stores nothing and logs only the outcome's word:

1. **The shape**: at least two points, each a valid position with a time, in order, inside the
   activity's start and end. A malformed delivery is discarded (`invalid`).
2. **The person**: the connection found by `(provider, externalUserId)` through
   `by_provider_external`; none, discard (`unknownPerson`). Then whether they can post a report
   right now (§16 answer 6): an account leaving or gone, a minor, a restricted poster, a suspended or
   banned account are each discarded (`cannotPost`), and the connection is kept, so deliveries
   resume when the person can post again. The invitation list (§9) is not asked here: it gates a
   new connect, never a connection already made.
3. **Idempotency**: a row with this `(provider, providerActivityId)` already exists, `duplicate`.
4. **The season window** (ruling 6, §16 answer 8): the activity's start, as a date in the season
   watch's zone (New York), on or after this season's `imageryNudgeOn` (the first night a sentinel
   reached the imagery line, set by the watch on its own) and on or before its `closesOn` when there
   is one, read from this season's `imageryIngestSeasons` row. No row for the season, or no opening
   yet, discard (`outOfSeason`). This needs no geometry, so most of a year's runs, rides and walks
   stop here.
5. **Near a listed lake, and on it** (ruling 3, §16 answer 7): 24 points sampled along the track
   (`samplePath`) are looked up once against the lakes near each, through `resolveTrackSamples`'
   reads (bounded by `marginMeters`, as every corpus-wide read must be). Two tests read the one
   lookup:
   - **The near test** decides whether the person is invited: the generous resolver a recording
     already uses, where a sample inside an outline or within 120 m of one counts. No sample near a
     listed lake, discard (`offWater`).
   - **The on-the-ice test** decides whether a track is kept: at least 4 of the 24 samples inside a
     listed lake's outline itself, never within the shore buffer. The 4 is one setting in core
     (`DELIVERY_KEEP.onIceSamples`). Samples the lookups couldn't vouch for count as off the ice.
   The query gets the samples, never the track.
6. **Kept**: one mutation re-reads the connection, the person and the key (a disconnect or a
   second copy can land while the action works), inserts the row, and leaves it `pending` for the
   invitation (§5). What it holds depends on the second test:
   - **On the ice**: the track and its times (§4.2), the lake and the bays stamped as `ingestTrack`
     stamps them (sharing its code).
   - **Only near**: no points at all. The lake (from the near test), when it started and ended, the
     moving time and the device. Nothing to draw, nothing for the Tracks layer, no photo placement
     along it, and the least of the provider's data held. The invitation and the sheet's pre-fill
     need nothing more.

A kept track longer than the stored maximum is thinned before the insert to `MAX_TRACK_POINTS`
points, with the times thinned identically, so the line and its times stay one-to-one. Elevation is
kept when given. A kept track is kept whole, start to end, including any part that began on land:
that is what `ingestTrack` does with our own recordings, and every display already limits what
others see (a report's map trims 150 m off each end when its put-in is withheld, and since #312 the
Tracks layer draws a mark only where it lies wholly on the water). The founder leaned the same way.

A held skate is never used for anything else: not as standing evidence for a dormant lake (our own
recordings are, through `activateOnEvidence`), not in any count or model. Posting a report from it
is the evidence, as for any report.

### §4.2 — The held skate and its times

- **The row** is an ordinary `gpsActivities` row with the maker's `provider`, plus the device model
  (`deviceModel`, optional, new). `sportType` stays a fixed value as for our own recordings: the
  provider's activity type is never stored, because nothing reads it. A row that only passed near a
  lake has no `path`.
- **The times** live in a table of their own (`heldTrackTimes`): one row per held skate with a
  track, the activity's id, its owner, and an array of epoch milliseconds parallel to the path's
  points. Apart from `gpsActivities` on purpose: the community layer and the owner's lists read
  `gpsActivities` rows whole, and a held skate's times would double what they read for nothing; and
  "posting drops the times" becomes deleting one row. Owner-only reads; `leave` under the table
  rulings; erased at account deletion with the tracks; in the person's data export.
- **Posting** (`linkActivityToReport`, for a delivered provider) deletes the times row in the same
  write, after the report has the skate's start and end. The row stays as the report's track. It is
  refused while posting from that maker's skates isn't open to the person (§9), and once the skate
  ended more than 7 days ago (D199's window, as for an imported file).

### §4.3 — Every way a held or posted delivered skate goes

One function deletes a delivered row, so every path takes the same leftovers with it: the times
row, every `supersededByActivityId` that points at it (the backlog's *A pointer to a deleted Garmin
winner*), and the person's bell rows naming it (a job after the delete, by the notification's own
index, since the bell is read by person; the queue's flush already drops a notification whose
skate is gone). From B09-2, the invitation's stored map image too. A web draft naming it loses its
track on next open and keeps everything else.

| Path | What happens | Today |
| --- | --- | --- |
| Dismissed (the push's *Not now*, the phone's *Not reporting this one*, the bell row dismissed) | Nothing is deleted. The invitation is quieted (no reminder, §5.1), and the skate sorts to the bottom of *New report*'s list, still postable for its 7 days | `setPromptState('dismissed')`, unchanged |
| Not posted within 14 days of arrival | Deleted by an hourly sweep over `pending`, `prompted` and `dismissed` delivered rows past 14 days, through an index on fields that are always present | No expiry exists |
| Disconnected in Gli | The connection goes (let go at the maker through its adapter), and every delivered row of that maker not on a posted report is deleted, in a job | Strava's disconnect keeps tracks, rightly, since those are ours |
| Let go by the maker (a deregistration, a permission withdrawn) | The same as a disconnect, once the maker has been asked (`connections.confirmLetGo`, §25) | — |
| The copy that loses the dedup to one on a report, to our own recorder, or to an earlier copy from the same maker | Deleted as it loses (§16 answer 9); its bell rows are handed to the winner, so the bell's *Add a report* opens the copy that stayed | Kept, superseded |
| Its report is erased (the author takes it back, or the person's erasure) | Deleted, in a job right after the erasure's tick | Unlinked and kept as `dismissed` |
| Account deletion final | Deleted, even on a visible report (D485) | Built (#309) |

Nothing a skater taps deletes a held skate before its 14 days (the founder: "I don't want an
accidental click to eliminate someone's ability to change their mind and post"). The only early
deletions are a disconnect, the maker letting go, losing the dedup, an erased report and account
deletion.

### §4.4 — The dedup

A skater who records with Gli and wears the watch makes two copies of one skate. The ladder keeps
ours (`native` ranks above `garmin`), unless one is on a report: the copy its author posted comes
first, and a report never changes track (D513, 2026-12-28; before it, a report's link moved to the
copy that won, though never onto a delivered one, D485). A delivered copy that loses is deleted as
it loses, unless it's on a report of its own, which it stays on as that report's track. When the delivered copy was invited first and our recording arrives later and
wins, the winner inherits the answer (`prompted` or `dismissed`), and the bell's row is repointed at
it. An emailed invitation's link still names the deleted copy; the skate door says it's gone and
points at the person's own list, where the winner is.

### §4.5 — A synthetic delivery, for tests and for dev

`deliveries:deliverFromGpx` (internal, refuses unless `isDev()`): a GPX file's text, a person, a
maker, a device model to stamp, and an optional new start time that shifts every point's time (so a
track lines up with the founder's own photos of another day). It calls `receiveDelivery` exactly as
an adapter would, so the two tests, the season gate, the times, the invitation and the sheet are
all exercised. An `ignoreSeason` argument exists only here, on dev, for the months the window is
shut. The person needs a connection to the maker for a delivery to find them; on dev, where no real
sign-in can complete (§2.1 item 11), `deliveries:connectForTest` writes one with placeholder tokens,
refusing anywhere but dev too. The tracks are synthetic or recorded by Gli's own recorder, never
exported from Garmin Connect (§13).

### §4.6 — The connections, made provider-neutral

- `stravaPlacesUsed` counts through `by_provider_external` (`eq('provider', 'strava')`) (§2.1
  item 3).
- `scheduleStravaRevoke` becomes the Strava entry of a per-provider "let go" step that
  `storeActivityConnection`'s refusal, a disconnect and account deletion all call.
- A generic `connections.begin`, `.complete`, `.status` and `.disconnect`, each taking the maker,
  beside Strava's own, which keep their names and behavior. `begin` and `complete` ask the
  invitation list (§9), refuse a minor (§16 answer 6) and an account on its way out, and answer
  "not available" while no adapter is registered for the maker (§3.2).
- `oauthStates` widens with an optional `codeVerifier` in case the provider uses PKCE (a public
  OAuth 2.0 extension, RFC 7636); whether Garmin does is §17.

## §5 — The invitation

(a). Server, `packages/email`, web and phone.

### §5.1 — When it goes

Built in B09-2, with the email, since the reminder is the email's second use and the two share
their copy. Until B09-2, a delivered skate is invited by our own recorder's hourly sweep three hours
after it arrives, which is harmless while no one can connect.

- **The invitation**, about 15 minutes after arrival (§16 answer 3): a sweep of its own every five
  minutes over delivered rows still `pending` past the settle time, through the index the expiry
  uses (`by_provider_prompt_detected`). It runs the same dedup as the hourly sweep, so a Gli
  recording already in is seen; one that arrives later wins and inherits the answer (§4.4). A minor
  or a restricted poster is never invited, and per §16 answer 6 their deliveries are discarded before
  they get here.
- **One reminder, that evening**, only if the skate hasn't been posted. Settled here:
  - *Evening* is 7 PM in the lake's own zone (`lib/lakeTimeZone`), one setting
    (`DELIVERY_INVITE.reminderHour`). The reminder goes on the evening of the day the invitation
    went, at the first five-minute sweep at or after 7 PM.
  - It goes only when the invitation went out at least two hours before 7 PM (by 5 PM), another
    setting. A skate that ends in the evening or at night gets **no reminder at all**, not one the
    next morning: the founder asked for one "later that same evening", a morning nudge would be a
    second day of asking, and the skate sits in *New report*'s list for the rest of its week anyway.
  - It never goes once the person has dismissed the invitation (on any surface), opened the sheet
    from that skate (the skate door stamps the row), or posted; nor once the skate is gone or past
    its posting window.
  - One reminder per skate, ever: the row is stamped when it goes (`remindedAt`), and a stamped row
    is never reminded again, whatever happens after.
  - It uses the invitation's own surfaces (the bell, the push, the email), with words that say
    it's a reminder; the bell keeps one row per skate, refreshed rather than doubled.
- **The words for an activity kept without a track** (§4.1) can't say *You skated on*: a runner
  who passed the lake would be told they skated. B09-2 words that invitation as having been out at
  the lake (*You were out at Mascoma Lake today. Add a report?*), and keeps *You skated on* for a
  skate kept with its track.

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
  dismisses the invitation (`setPromptState('dismissed')`: quieted, never deleted, §4.3). New to
  the phone: a notification category registered at start, and a response handler.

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
the web's map credits (`lib/mapAttribution.ts`, one credit per line since #312) add *Some tracks
recorded on Garmin devices* on its own line while one is drawn. Never a device model there (the founder: blended
views credit Garmin once). Later providers share the line (*Some tracks recorded on Apple, Garmin, and
Polar devices*).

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
report has the lake, the day, the start and end and, when one was kept, the track, as the phone's
track door builds it (one pure builder in core for both). Opening it stamps the row (`sheetOpenedAt`)
so no reminder follows (§5.1). A skate already posted opens nothing new and says so; one that is gone
says so (a toast, D268); one past its posting window says so plainly, in the founder's voice: *This
skate is more than a week old, so it's too late to post about it. Reports need to be within seven
days of the skate, so the news stays fresh.* The invitation email, the bell and *Which lake?*'s
*Start* all use it.

### §7.2 — Photos along the track

Only for a skate kept with its track (§4.1); one kept without places nothing, and the sheet
places photos by hand, as for a report with no track. The owner's held skate's times come from one
owner-only query (the path's points with their times,
from `heldTrackTimes`), written into the web's `sheetTracks` store keyed by the activity as a GPX
import's are today, so `usePlaceAlongTracks` and every D478 rule (the lake's zone, the hidden put-in's
trim, the gaps it won't bridge) apply unchanged. The times reach the device; nothing new is sent back
(the capture time still never leaves the device, D478). Once the report posts, the server's times are
gone and an edit places photos by hand, as for every edit today.

### §7.3 — *Which lake?*

The GPX card becomes *From your watch* for a connected person (board 4): their skates that can
still be posted (within 7 days of ending) and the ones reported in the last 14 days, each with its
lake's small outline and its track when one was kept, the device, the day, the time and the length,
*Start* or *Reported*. Newest first, except that a skate whose invitation was dismissed sorts to the
bottom, below every one that wasn't (§16 answer 4). A skate past its posting window is not listed
(§16 answer 2), though it is kept until its 14 days end. *Record on a different device? Drop a GPX
file* at the card's foot, behind the `gpx-import` flag as today (what that flag gates is in §19).
Not connected, the card is exactly today's.

## §8 — Settings, the explainer and the callback

(a). Web.

- **The row** (boards 1 and 2): Garmin Connect's tile, *Garmin Connect™*, *Not connected* with
  *Connect*, or *Connected · Since …* with *Disconnect*, and the boards' sentences. Strava's row
  takes the matching square tile (the founder's ruling). For anyone not invited and not connected
  (§9), the row is today's *Coming soon*.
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

## §9 — The switches: an invitation list, and posting

The whole connection ships dark: built, tested, merged, deployed, and closed to everyone on
production until the founder opens it. Two switches, each opened without the other (§16 answer 1):

**Who may connect: an invitation list, in the manner of the Strava gate (D481).** The founder
invites named people from their People page; everyone else reads *Coming soon*. "Equally
strippable, because once I give permission to a few people to test auth/imports from different
devices, and they all look good, I'll want to remove the permission check rather than grant
permission to every user."

- One table, `watchInvites`, a row per invited person per maker, so the next maker reuses it. An
  admin's capability (`people.watch`), two audit verbs (`invite_to_watch`, `withdraw_watch_invite`)
  with the maker in the row's metadata, each with its undo; no cap (Garmin's Starter tier has none
  Gli would reach in testing). Erased with the account, exported as the date, `leave` under the
  table rulings.
- **Enforced on the server**, at both ends of a connect: `connections.begin` refuses someone not
  invited, and `connections.complete` asks again, so a withdrawal mid-flow stops the connect before
  any code is traded. As with Strava, an existing connection is never touched by a withdrawal; its
  deliveries go on until it is disconnected.
- **Built to come out**: whether a maker is by invitation is one line, `byInvitation` on its entry
  in `WATCH_MAKERS`. Taking Garmin's gate out is setting it to `false` and deploying; once no maker is
  by invitation, the table, the capability, the console row and the words can go too (the verbs
  stay, so rows already written still read). The steps go in `backlog/partnerships.md`.
- The console's row on the People page is B09-3's; B09-1 is the server half.

**Who may post from a delivered skate: a switch of its own.** Posting a report that carries a
delivered skate is refused until the founder opens it, whatever the invitation list says, so the
loop can be walked end to end on production without a credited report reaching the feed before
Garmin has seen the screens.

- Two feature flags per maker, named on its entry: `garmin-posts` opens posting from Garmin skates to
  everyone; `garmin-posts-invited` opens it to people on the invitation list only. Both off (no row,
  the default), nobody may. Whether invitees may post before everyone is the second flag, so the
  answer the founder is confirming is a setting he flips from the dashboard, not a build.
- Enforced where a report links its skate (`linkActivityToReport`), so every surface that posts is
  covered; the client reads the flags only to say so before the person writes.

## §10 — The Garmin adapter

(b). Written only once Garmin has answered where it may live (§3.3) and the facts in §17 are in
hand, by whoever is allowed to read the portal's documentation (§16 answer 10). Its parts:

1. The authorize address and the code-for-tokens trade, behind `ProviderAdapter`.
2. The notification route on Convex's HTTP router at a path Garmin is told in its portal, answering
   as fast as Garmin expects, verifying each call as Garmin specifies.
3. The fetch of each activity's data, when the notification doesn't carry it, inside the same
   action that filters it (§2.1 item 5).
4. The mapping onto `DeliveredActivity`, with its own tests from hand-written samples that copy no
   documentation text.
5. Token refresh, written only while the row holds the token it traded (as Strava's is).
6. Deregistration at Garmin on our side's let-go, and Garmin's own deregistration and permission
   events onto `connections.noteLetGo` (§25).
7. The credentials' names in `05-accounts-and-credentials.md` and the preflight; the founder sets the
   values on production only (§13), never in a conversation.

## §11 — The phone

The boards are the web's, but the phone draws other people's tracks today, and the push is a phone
board. The scope is the founder's (§16 answer 5), with his note that nobody gets a link to the phone
app until it is redesigned to match the web, so installed builds don't hold up the launch:

- **The credit** on `FeedCard`, `PostCard`, `ReportDetail`'s byline and track key, and the Tracks
  layer's credits on `MapView`, from the same served field.
- **The push** (board 7): the device on the body, *Add a report* and *Not now*.
- **The sheet from a held skate**: the track door reads the held skate and its times from the server
  when the device has no recording of it, so photos place as on the web.
- **Settings**: a Garmin row that reads the connection (connected since, *Disconnect*) and, when not
  connected, says to connect on the web; no sign-in from the phone in this phase. A sign-in from the
  phone would land on `skate.report/garmin/callback` in the system browser, where the person may not
  be signed in to the website; making that work is its own piece of work.
- `UnreportedSkates` lists Garmin skates with the device; its *Not reporting this one* dismisses,
  as today, and a dismissed skate sorts to the bottom while it can still be posted (§4.3).

An installed build from before this phase: shows no credit on others' Garmin skates (§2.1 item 12),
lists the person's own held skates without the device, dismisses correctly, and opens the sheet
without placing photos. Nothing in the server's answers is removed or renamed, so nothing breaks.

## §12 — The schema, and the order it deploys in

Every change widens; nothing narrows, and nothing needs a backfill:

- `gpsActivities` (B09-1): optional `deviceModel`; one new index on always-present fields
  (`by_provider_prompt_detected`: provider, prompt state, arrival) for the expiry sweep and B09-2's
  invitation sweep. No new prompt state: an installed phone reads `promptState`, so the lifecycle
  stays `pending`, `prompted`, `converted`, `dismissed`, and a deleted row is simply gone.
- `gpsActivities` (B09-2): optional `sheetOpenedAt` and `remindedAt` (§5.1), and
  `inviteMapStorageId` (the invitation's image, a file in a `leave` table).
- `heldTrackTimes` (B09-1): new, `leave`, with its row in `06-data-model.md` (the register's test
  fails without it), its erasure at account deletion and its place in the export.
- `watchInvites` (B09-1): new, `leave`, the same three.
- `featureFlags` (B09-1): the two new keys (its validator is the key list). No audience field.
- `oauthStates` (B09-1): optional `codeVerifier`; its provider list already includes every activity
  provider.

Order: the first pull request widens and deploys; every later one only reads and writes what is
there. `convex/_generated` is committed, so each new `convex/` file needs codegen before a push
(`pnpm codegen:check` in `packages/convex`, never CI's steps by hand).

## §13 — Testing it without Garmin

- **The convex suite** drives everything through `receiveDelivery` with GPX fixtures: kept and
  discarded (out of season, nowhere near a lake, a person gone or unable to post, a duplicate),
  kept with its track and kept without one (a lakeside road), the times thinned with the line,
  posting drops the times and is refused while posting is closed, each row of §4.3's table with its
  leftovers, the dedup both ways, the invitation list at both ends of a connect, the Strava count
  with more than 50 other connections. `fast-check` for the two tests, the season window and the
  thinning's one-to-one times. The harness's limits apply, so a held skate at `MAX_TRACK_POINTS` is proven
  inside a mutation's limits, and once on a throwaway local backend at the edge of its refusal before
  the first pull request opens (`CLAUDE.md`).
- **The renderer** with the credit: snapshot tests of the SVG, and the PNG checked by eye once
  per glyph set (a model with a diacritic, a long model name).
- **The web** invited and not, posting open and closed, every board's state in Storybook, the
  skate door, and placement from server times.
- **On dev**, after each merge deploys itself: `deliverFromGpx` with the founder's own Gli-recorded
  or synthetic tracks, a device of his choosing, times shifted to match photos he took; then the
  email in his inbox, the bell, the push on an EAS `preview` build, the sheet, placement, posting,
  dismissing, expiring (a test clock is the suite's), and a disconnect. Dev never receives a real Garmin delivery (§2.1 item 11), and Garmin credentials are
  never set on dev.
- **On production**, invited and with posting still closed, once (b) exists: the founder connects his own watch, skates,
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
- **The notice to Garmin.** Anyone but the founder's testers is invited, and posting opens (for
  testers too), only once the founder says Garmin is content; that may come much sooner than
  planned, so nothing in the build, the settings or the copy assumes a date. The build doesn't wait
  for it: everything ships dark, and opening posting is a flag he sets himself (§9).
- **The season** has started (the founder confirms production's window is open now); every week it
  stays closed is a week of skates not invited. (a) can
  be finished and proven on dev before Garmin's answer is needed; (b) is the long pole, gated on
  Garmin's answer about the repository and on the portal's facts.

## §15 — Decisions the build will need

Numbered when their pull request's records are written; one decision can carry several lines.
B09-1's are marked; the rest wait for their pull requests.

1. **(B09-1, D491) A delivered activity is filtered in memory on arrival, by two tests**: the person, the
   key, the season window, near a lake to invite, on the ice to keep a track; discarded before any
   write, and never through a scheduled job's arguments, a log line or Sentry. An activity only near
   a lake keeps no points. Amends D24 (the adapter shape) and builds rulings 3, 6 and 8.
2. **(B09-1, D492) The held skate's times are kept on the server until it is posted or deleted**, in a
   table of their own. Amends D478's line D (ruling 9 of 2026-12-21).
3. **(B09-1, D493) Every way a delivered row goes** (§4.3), with its leftovers; dismissing deletes
   nothing; the dedup's delivered loser is deleted; a report's erasure deletes its delivered track.
   Amends D485's scope (from account deletion to every path) and reverses ruling 7 of 2026-12-21.
4. **(B09-1, D494) The two switches**: an invitation list per maker in the manner of D481, and posting
   from a maker's skates opened by flags of its own, everyone or invitees. Builds on D481 and D240.
5. **(B09-1, D495) The connections become provider-neutral**: the let-go hook, the generic begin,
   complete, status and disconnect, a refused minor, the Strava count by index, the maker as data.
   Amends D481 and D482's plumbing, not their behavior.
6. **(B09-2) The invitation's timing and its one evening reminder** (§5.1).
7. **(B09-2) The device credit**: stored at arrival, built in one helper, on the author's line
   wherever the track exists, the brand alone when no model is given; the Tracks layer's source
   line; the console too. B09-1 stores it and serves it on the report reads.
8. **(B09-2) Text in server-drawn images**: one bundled font and its fallback, and Garmin's tag.
9. **(B09-2) The invitation's image is deleted with its skate.**
10. **(B09-5, D501) The adapter's home** (§3.3), and how a maker's calls and its word that someone
    left are handled.

## §16 — The founder's answers (2026-12-21)

His words are quoted; where he changed an option, the quote is the ruling.

1. **The gate.** "B, but instead of staff-only, could we do it with an invite like the Strava
   permission? Equally strippable, because once I give permission to a few people to test
   auth/imports from different devices, and they all look good, I'll want to remove the permission
   check rather than grant permission to every user." Built as §9's invitation list. Posting is its
   own switch, opened independently; whether invitees may post before everyone is a setting (§9).
2. **Days 8 to 14.** "A": a skate is offered only while it can still be posted, and the skate door
   says so plainly past that; still deleted at 14 days (§7.1, §7.3).
3. **Timing.** "B, but we should also do another reminder invitation later that same evening if they
   didn't post right away!" About 15 minutes after arrival, and one reminder that evening (§5.1).
4. **Declining**, reversing ruling 7. "Hybrid of A and C – user can dismiss the notification, but the
   skate will still be remembered for 14 days and available to post about for 7. It should still show
   up in the list for the New Report experience, but maybe at the bottom of the list", and "Declining
   should delete the skate at the 14 day mark; I don't want an accidental click to eliminate
   someone's ability to change their mind and post (so long as it's still recent enough to be
   helpful)" (§4.3, §7.3).
5. **The phone.** "A", and nobody gets a link to the phone app until it has been redesigned to match
   the web, so installed builds are not a launch blocker (§11).
6. **Who may connect.** "A": a minor's connect is refused, and deliveries are discarded on arrival
   while a person can't post, keeping the connection (§4.1).
7. **On the water.** "B, but that's just for showing the track on the report – if the user was doing
   a run on a lakeside road and we prompt them for an ice report, I think that's totally fine. But we
   shouldn't show their run path on the map anywhere. Only paths on the ice should be drawn." Two
   tests (§4.1).
8. **The season window.** "A": the automatic sentinel marker opens it and `closesOn` closes it, with
   discard while there is no season row. Production's window is open now.
9. **Both the watch and our recorder.** "A, or let the user choose." A is built: the delivered copy
   is deleted as it loses (§4.4).
10. **The portal's documentation.** Not for B09-1. The founder is asking Garmin whether a coding
    assistant may read it, and will then sign in himself in a browser session a builder can read.
    B09-5 waits on that.
11. **Testers posting.** Asked whether invitees may post from a Garmin skate before Garmin is
    content: "No, I think not. ... We might get our approval same-day. So no dates set in stone
    please". Both posting flags ship off; he opens them himself,
    and nothing assumes when.
12. **What is thrown away, in a skater's words** (the explainer and the Settings row, B09-3): "Anything
    that isn't on or adjacent to a lake we list, during skating season, is deleted the moment it
    arrives. You can write a report from a skate for 7 days, and anything you haven't posted is
    deleted after 14." No distances in skater-facing text ("No need for specifics"). The privacy
    notice says the same, and the fuller truth for a recording beside a lake but not on the ice: its
    route is never kept, only the lake, the times and the device's name.

## §17 — Facts needed from Garmin's developer documentation

**Answered (2026-12-22)**, in the founder's own notes outside the repository; what Gli does with them is
§25.

None of these is guessed in the code; each is read by whoever is allowed to read the portal (§16
answer 10) before the adapter is written. Listed by what they decide.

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
| B09-1 | **The delivered activity, server only.** §4 whole, §4.6, both switches' server halves (§9), the read shapes the screens need (the credit field on the report reads, the owner's watch skates and a held skate for the sheet), `deviceCredit` and the makers' registry, the no-AI guard, `deliverFromGpx`, the schema (§12), the privacy notice's Garmin section brought into line with §16's answers, the data-model and table-ruling rows | (a) | ~5,000 | #312 merged into it before it is ready (both touch `gpsActivities.ts`) |
| B09-2 | **The invitation and the credit, server and web.** §5 whole (the 15-minute invitation and the evening reminder with it), §6.2 to §6.5: the email with its map, text in the renderer, the group share's credit, the credit on every web surface and in the console, the Tracks layer's line (`listTracksForBody`'s source flag, after #312) | (a) | ~3,500 | B09-1 |
| B09-3 | **The web's screens.** §7 and §8: *Which lake?*'s watch card, the skate door, placement from server times, the Settings rows, the explainer, `/garmin/callback`, the People page's invitation row | (a) | ~4,500 | B09-1 |
| B09-4 | **The phone.** §11: the credit, the push's actions, the sheet from a held skate, the Settings row | (a) | ~2,500 | B09-1 |
| B09-5 | **The Garmin adapter.** §10 | (b) | ~1,500 to 2,500 | B09-1; Garmin's answer (§3.3); §17; §16 answer 10 |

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
notification address in Garmin's portal, runs *Deploy production*, invites himself and his testers,
connects his watch and skates, with posting still closed; then, when he is ready (no date is set),
opens posting (to invitees first if he likes) and takes the invitation check out (§9).

## §19 — What this scoping could not check

- Which season markers production holds for this winter. The founder has since confirmed the
  window is open on production.
- Whether `gpx-import` is on in production. What it gates, from the code: **the web's UI only**.
  It decides whether *Which lake?*'s GPX card and the sheet's *Add a track* take a file
  (`WhichLakeCards.tsx`, `AddTrack.tsx`, `ReportSheet.tsx`); the server's `ingestTrack` takes a GPX
  import from any signed-in skater whatever the flag says, and the phone doesn't read it. The founder
  can check it himself: in the Convex dashboard, on the production deployment, open *Data* →
  `featureFlags`; a row with `key: "gpx-import"` and `enabled: true` is on, and no row (or `false`)
  is off. (`featureFlags:current` run from the dashboard reads all off, since it answers a signed-out
  caller that way.)
- Anything in Garmin's portal (§17), by design.
- The size of the bundled font against Convex's function bundle limit; B09-2 measures it.
- How resvg-wasm's text shaping handles a combining mark versus a precomposed letter in a model name;
  B09-2's renderer tests settle it with both forms.

## §20 — What B09-1's build found

Built on `b09-1-delivered-activity` (2026-12-21), D491–D495. The server half only: no screen
changes, and nothing names a maker's endpoint or payload.

**Where it lives.** Core: `watchMakers.ts` (the makers as data, the device credit, every server
line), `deliveredActivity.ts` (the shape rule, the season window, the on-water verdict, thinning,
the held states and their order). Convex: `deliveries.ts` (arrival, holding, every way a skate goes,
the owner's reads, dev's GPX door), `connections.ts` (the generic connect), `watchGate.ts` and
`lib/watchGate.ts` (the two switches), `lib/watchAdapters.ts` (the empty registry),
`lib/deliveredSkates.ts` (the one delete). `gpsActivities.ts` gains `classifyTrackSamples` (the
resolver's one lookup, inside and near apart), the dedup's delivered loser, the posting switch at the
link and the credit on `getForReport`; `listTracksForBody` and the tracks layer are untouched.

**Settled in the build.**

- **A kept track is kept whole**, as our own recordings are; nothing trims the stretch on land. The
  report's *Display where I got on the ice* and the aggregate layer's clip apply as for any track.
- **The bar is four of the 24 samples, capped at the samples there are**: a short track of six points
  needs four of its six inside. A sample the lookups can't vouch for counts as nothing either way.
- **The near test is the resolver's own**: inside an outline, or within its 120 m buffer from a read
  that reached the buffer. Nothing new to tune.
- **A delivery's times must sit inside its start and end, a minute of slack each side, in order**, and
  it may not end more than an hour past now; anything else is `invalid`.
- **The device model is cleaned once, at arrival**: control characters out, spaces folded, at most 48
  characters. The credit is the brand and the model, never the brand twice, the brand alone with no
  model.
- **The expiry has no cron of its own.** A new cron needs a row on a built Machinery page (family,
  counts, words, fixtures); the prompt sweep's hourly tick schedules it instead, in its own
  transaction, until B09-2's five-minute invitation sweep takes it over and gives it a row.
- **Bell rows of a deleted skate** are found by reading the person's newest rows back to the skate's
  arrival, 200 a pass; none older can name it.
- **The connect completes on the website, as the signed-in person**, rather than at a Convex HTTP
  route with a browser cookie (Strava's way): the state is taken only by its own minter, which closes
  the same account-linking hole with one less hop. B09-3's `/<maker>/callback` page calls
  `connections.complete` and words `session`, `refused`, `declined` and `failed`.
- **The Strava gate's count** reads `by_provider_external` for Strava alone (the fix §2.1 item 3 asked
  for), tested past the read bound with other providers' rows.
- **`literals()` takes a one-value list now**, so a validator over `WATCH_MAKERS` works while Garmin
  is its only maker.
- **Five existing dedup tests used Garmin as a stand-in second provider**; with Garmin's rules real,
  they use COROS (the same rank, no watch rules) and keep testing what they did.

**For B09-2, B09-3 and B09-4.**

- `deliveries.myWatchSkates` answers `WatchSkateView[]` (postable newest first, dismissed at the
  bottom, then reported); `deliveries.skateForSheet` answers `gone`, `posted`, `tooOld` (the words
  in §7.1 are the client's) or `postable` with `track: { path, times } | null`.
- `getForReport` carries `credit`; a feed card's silhouette carries `pathCredit`. The Tracks layer's
  credit line is B09-2's, after #312.
- `connections.status` answers `available`, `connected`, `accountName`, `refusal` (the words to show,
  or `null`) and `invited`; the Settings row draws *Coming soon* when `refusal` is the not-invited
  line, from its own copy.
- B09-2 adds `sheetOpenedAt` and `remindedAt` to `gpsActivities` (widen-only), the five-minute
  invitation sweep, the reminder, and the expiry's Machinery row. Until then a delivered skate is
  invited by the hourly sweep three hours after it lands.
- B09-3 draws the People-page row over `watchGate.forPerson` (an array, one entry per maker).
- The posting refusal is a toast with `WATCH_WORDS.postingClosed`.

**What the review found and the build fixed** (`/code-review xhigh`, before the PR): the expiry could
spin on posted skates left in an unposted state (now put right as it meets them, and the owner can't
write `converted` onto an unposted watch skate); a delivery past the seven days was held for nothing
(now `tooOld`, dropped); a watch copy beat a copy already reported from an import, then invited
about a reported skate (now the watch copy goes, the import stands); held skates counted as a lake's
last use, in a bay's counts and in the console's drawn-skate view (now `isHeldWatchSkate` keeps them
out); three reads could pass a transaction's read limit with long tracks (smaller batches, a
per-maker index, a thinned list drawing); a deleted loser freed the copies it had beaten (now handed
to the winner); a maker failing mid-trade threw; one maker account could connect to two people; a
reconnect as another maker account kept the first one's skates; a near-only skate kept its moving
time and every nearby lake; `ignoreSeason` wasn't refused off dev; the credit could read *Garmin
Garmin* or carry invisible characters. Left as built: an invitation goes while posting is closed,
since the founder's answer 1 has testers invited and opening the sheet before posting opens.

**What Greptile found on the PR, and the build fixed.** A disconnect's or a reconnect's drop could
delete a skate the new account delivered while its passes ran: it now carries the moment it was
asked for and takes only what arrived before. And a busy lake's held skates could fill the few rows
the Standing tab reads for a lake's last use and hide a recording under them: the read now steps
past up to 25 held skates before it counts its tracks (51 rows at most; the July rollover meets
none, since nothing is held outside the season).

**Schema, all widening:** `watchInvites` and `heldTrackTimes` (new tables, `leave` in the table
rulings), `gpsActivities.deviceModel` (optional) and its `by_provider_prompt_detected` and
`by_user_provider_start` indexes, `oauthStates.codeVerifier` (optional). Deploy order: one deploy, nothing to backfill, nothing to
narrow.

**Not exercised without a real delivery:** any maker's sign-in, token trade and let-go (a fake
adapter stands in); a real watch's activity through the season and lake tests; the device names
Garmin sends.

**Proven on a throwaway local backend** (2026-12-21: a copy of the package outside the repository,
its own anonymous local deployment on 127.0.0.1 stating `DEPLOYMENT_TIER=dev`, crons emptied, a
placeholder issuer, no `.env.local` copied in; stopped and deleted after). Every track at the most a
row can hold, 8,192 points with an elevation, full-precision numbers, and a time each; the lake
without bays, so the bay stamp read nothing. Times are the backend's own execution times; the read
limit is 16 MiB (16,777,216 bytes), the execution limit 1 s.

- **The arrival.** A 40,000-point delivery, thinned to 8,192: `arrivalCheck` 52 ms, reading 37 KB
  in 99 documents; `storeDelivery` 42 ms, writing 313 KB in two documents. The row is 237,984 bytes
  and its times row 73,885, against the 1 MiB document limit; `storeDelivery`'s arguments are
  311,633 bytes. The whole receive, as the calling action saw it, 115 ms.
- **The expiry and a disconnect, as first built, failed.** Ten a pass for the expiry (twenty for a
  disconnect) read 8.6 MB when each skate was a different person's, but one person's 22 full tracks
  starting within ten minutes stopped the first pass at 16,927,143 bytes read: each delete reads
  the row again as it goes, its times twice and up to twelve rows around its start. The expiry reads
  one range in arrival order, so that one person would have stopped it for everyone, every hour.
- **Now three a pass for both** (`HELD_DELETE_BATCH`): on the same 22 tracks every pass read at most
  10,442,016 bytes in 48 documents (62% of the limit) in at most 271 ms for the expiry and 284 ms for
  a disconnect, and both finished in eight passes. Two convex tests build that window (fourteen full
  tracks) and fail at the old sizes, so the suite holds it from here.
- **The owner's list** at its thirty full tracks: 7,163,232 bytes in 61 documents, 236 ms, the answer
  about 850 KB with every drawing thinned to 256 points. It reads thirty a maker, so a third watch
  maker with full lists would pass the read limit; B09-5 or the maker after Garmin should bound it.

## §21 — What B09-2's build found

Built on `b09-2-invitation-and-credit` (2026-12-21), D496–D499, from B09-1's branch. The
invitation's timing, its email and map, the bell and the push's server half, the text in the
server's map images, the device credit on the web and the console, the Tracks layer's credit, and
the marks.

**Where it lives.** Core: `skateInvite.ts` (`DELIVERY_INVITE`, the invite and reminder clocks, the
day words, `skateDoorPath` and `SKATE_DOOR_PARAM`, `SKATE_INVITE_PUSH`), `watchMakers.ts`
(`creditModel`, `tracksCreditLine`), `shareMap.ts` (the credit plate), `mapLettering.ts` (generated
advances), `marks/garmin/` (`GARMIN_MARKS`, the tag), `notifications.ts` (the invitation's and reminder's
words). Convex: `skateInvitations.ts` (the sweep, the reminders, the sheet's stamp, the map's plan
and attach), `mapImages.ts` (`rasterize`, `drawInviteMap`), `fonts/` (the renderer's fonts).
Email: `skateDetectedEmail` takes a device, a map, near-only and the reminder; a group post's
byline ends on the device. Web: `components/skater/credit/DeviceCredit.tsx`
(`{ credit?: string | null; lead?: 'via' | 'recordedOn'; className? }`) on the feed card, the report
row and block, the report panel and the console's drawn skate; the Tracks layer's line through the
map's credits, which now take a list.

**Settled in the build.**

- **The push's names**, for B09-4: category `skateInvite`, actions `addReport` (*Add a report*) and
  `notNow` (*Not now*); the data stays `notificationId`, `target` and `url`, with
  `target = { kind: 'unreported_skates', activityId }`. The website's door is
  `/latest?postSkate=<activityId>`.
- **The bell row's device is stored at settle** (D497), not resolved at read; a hand-off to the
  copy that stayed strips it.
- **The reminder's hour** is set as the invitation goes, read through its own index with a lower
  bound (the field is optional), and stamped once, even for a person with the type switched off.
  It carries its last moment (two hours after 7 PM) into the queue, which lets it go once that has
  passed; it replaces the invitation's bell rows (the person's newest 100 read) only as its own is
  written, so a reminder the flush drops leaves the invitation's row where it was.
- **The map is drawn as the skate is stored**, once, and only for a kept track; it goes with the
  skate, at its posting and at the account's deletion. A map file a photo has come to name is left to
  the photo (the emailed address names the file), checked at every delete, a retry's included, in
  the one helper every path's delete goes through.
- **The email's From row is the device** (*Your Garmin fēnix 8 activity*), and its meta drops the VIA
  stamp, which would set the maker in capitals.
- **The tag lives in core**, not `apps/web/src/assets/brands/` as §6.5 had it (D499): the server's
  renderer draws it, and can't import from the website. The Garmin Connect app tile, which only the
  website draws, is B09-3's, in `apps/web/src/assets/brands/`.
- **The expiry's count is the tick's run's only**: the day counter's `expired` is the queue's rows let
  go, and its keys don't include `reminded`.
- **The five-minute cron isn't on the Machinery family rollup**, like the flush: the rollup counts
  crons of at most about 48 runs a day. Its page row, tab and words are built.

**Proven on a throwaway local backend** (2026-12-21, the recipe of §20: a copy outside the
repository, an anonymous local deployment stating `DEPLOYMENT_TIER=dev`, crons emptied, a
placeholder issuer, no `.env.local` copied in; stopped and deleted after). Every track 8,192 points
with elevations, rows of about 238 KB.

- **The bundle**: the fonts are one 315,974-byte chunk in the Node bundle (3.0 MB of JavaScript in
  all), and nowhere in the V8 one; the advances (8 KB) and the tag (28 KB) ride in core.
- **The map**: `drawInviteMap` 196–373 ms for a full track, a 25,402-byte PNG; its plan read 239 KB
  in two documents.
- **The invitations, as first built, failed**: one person's ten full tracks in one tick passed the
  person's 8 MiB budget (the sweep read 13.3 MB) and none was invited. Now three a person a tick,
  and a lake's zone read once a call: the worst tick read 5.96 MB (36% of the limit) in 321 ms, and
  the twelve went in four ticks. Ten people with a full track each: the first tick invited six and
  stopped on its budget at 7.87 MB in 359 ms; the next took the rest.
- **The reminders, as first built**, read 9.5 MB in 570 ms for ten in the sweep's own transaction,
  beside the invitations. Now in passes of their own, five a pass: 4.77 MB in 278 ms.

**What the review found and the build fixed** (`/code-review xhigh`, against B09-1's branch, before
the PR): an account's erasure deleted its held watch skates before their maps could go (the purge
now drops each map with its skate); the map draw could lose track of a file it stored and couldn't
attach (it now lets go, handing a refused delete to the retrying file job); a post's blocks after the
first, a date-headed post and a row shown without its author drew a watch skate's track with no
credit (each now says *Recorded on …*); the evening reminder could ask someone restricted from
posting since the morning; one failing reminder stopped the passes behind it, and its failure never
reached the run. Left as built: the Tracks layer's credit is the makers among the lake's listed tracks, so a maker's track clipped
wholly off the water still credits it; and the website's skate door and the sheet's stamp are
B09-3's, so until it lands a watch skate's links open Latest with no sheet.

**What the PR's review found and the build fixed.** A map's delete checked for a photo naming the
file only before its first try, so a retry could delete a file a photo had come to name in between
(the check is now in the delete every path and every retry takes). A reminder the queue held past
its last moment still went, the next morning if the flush was down overnight (it now carries the
moment and is let go after it). A tick whose invitations all failed read as a healthy quiet tick
(it is now a failed run, with its counts and the people it failed for).

**Not exercised:** a real Garmin delivery and its device names; the push on a phone (B09-4 draws
its category); the email in real mail clients (seen as a preview only); a lake whose document is
near a megabyte under the reminder's zone read.

**Left for later:** the web report map's own key line (*Recorded on …*: the web report map has no
key today); the legacy lake editor's tracks (a page being retired); the console's ask skates.

**Schema, all widening:** `gpsActivities.reminderDueAt`, `remindedAt`, `sheetOpenedAt` and
`inviteMapStorageId` (optional), and the indexes `by_reminder_due` and
`by_provider_prompt_parked_detected`. One deploy, nothing to backfill, nothing to narrow.


## §22 — What B09-3's build found

Built on `b09-3-web-screens` (2026-12-21), restacked onto B09-2's built branch. The website's
screens: Settings' Garmin Connect row and its explainer, the callback, *Which lake?*'s watch card,
the sheet opened from a held skate, the console's invitation row, and the report page's map key. No
schema change, no server code, no decision numbers.

**Where it lives.** Web: `components/skater/settings/` (`WatchTile.tsx`, `WatchExplainer.tsx`,
`useWatchRow.ts`, the row in `ReportingSection.tsx`), `skater/auth/WatchCallback.tsx` and
`routes/$maker.callback.tsx`, `components/skater/sheet/` (`WatchSkates.tsx`, `WatchSkatesList.tsx`,
`watchSkateDoor.ts`, `skateSheetOpened.ts`, `useSkateCredit.ts`, the skate door in
`ReportSheetHost.tsx` and `sheetHostModel.ts`), `components/skater/panels/ReportTrackKey.tsx` (now
`components/skater/map/TrackKey.tsx`, §24),
`components/admin/people/person/watchInvite.ts`, and the words in `lib/watchWords.ts` and
`lib/watchConnection.ts`. The Garmin Connect app tile is `assets/brands/gc-app-tile_@480.png`.

**Settled in the build.**

- **Who sees what.** Someone not invited sees Settings exactly as before: the *Coming soon* row and
  Strava's old mark. The square Strava tile shows only beside the Garmin tile. An invited person
  with no adapter registered is offered Connect, and the server's refusal reaches a toast.
- **The callback** reads only a declined sign-in (`access_denied`) as declined; any other error,
  or a missing state or code, is a broken return. Each outcome is a toast and a return to Settings.
- **The skate door** is the layout's `?postSkate=` (core's `SKATE_DOOR_PARAM`). A draft with unsaved
  work wins over it, with a toast saying where the skate is, except over a Post on its way out. A
  door that opens no sheet counts no opened sheet. A mangled id reads as gone; a failed read says
  so as a failure. The sheet's stamp (`skateInvitations.markSkateSheetOpened`) goes once a sheet
  shows, never for a refusal or a door left while the skate was read.
- **A skate with no usable end** (missing, or not after its start) fills the end alone and leaves
  the start to the author.
- **Which lake?** marks a skate already on another Report of the same Post *In this post*, and never
  offers or leads with it. The card's list fades at its foot while there is more below.
- **The device's name**, bare, is B09-2's `DeviceCredit` with `lead="none"`; in the card's rows it
  wraps rather than truncating, so a narrow card never cuts the lake or the device short.
- **The report page's map key** (at the map's top left as built; §24 moved it into the depth card)
  shows while the report draws a track: the author's first name's track (*Your track* for the viewer's own; *The
  skater's track* for an author it can't name), and beneath it *Recorded on …* from the credit
  `gpsActivities.getForReport` already serves. A track with no credit is keyed alone; Latest's
  drawer, which has no map of its own, has no key. This closes §21's *the web report map's own key
  line*.

**Not exercised:** a real maker sign-in, the redirect to Garmin and the token exchange (no adapter
is registered; the client was tested against a mocked `connections.complete`, the server's outcomes
by B09-1's fake adapter); the live app against dev; the sheet's real map drawing a skate's track (its
story's map is a stand-in).

**Left as built:** only Garmin's connection is read for the card (one maker today); each card row
reads its lake's full outline, where a coarse outline served with the list would be cheaper.

## §23 — What B09-4's build found

Built on `b09-4-phone` (2026-12-21), on top of B09-2. The phone's half only: `apps/mobile`, with
`fast-check` added to its dev dependencies. No schema change and no new decision.

**Where it lives.** `src/lib/watchSkates.ts` (the credit's two forms, the list's order, the skate
door's plan and words, the Settings row's words, the Tracks layer's credit rule),
`src/lib/skateInvitePush.ts` (how the phone reads the push, by core's `SKATE_INVITE_PUSH`), `src/lib/skateSheetOpened.ts` (the stamp that quiets the evening reminder),
`src/components/WatchConnection.tsx` (the Settings row), and the skate door in `sheetDoors.ts`
(`?skate=<activityId>`).

**The credit, everywhere the phone names someone's watch skate.** "Kate Donovan via Garmin fēnix 8"
on a feed card's author line (`FeedCard`, the Latest tab's recommended cards among them), a Post's
byline (`PostCard`, on the Latest tab and a profile), and a report's byline (`ReportDetail`); a
Post's report recorded on another device names its own on its block ("skated … · Recorded on …");
the report map's key reads *Kate's track* and "Recorded on Garmin fēnix 8". The person's own held
skates show the device in `UnreportedSkates`, under the lake in the sheet's header, and in the bell
row (core's description, from the device B09-2 stores on it). The Tracks layer's line (*Some
tracks recorded on Garmin devices*) reads at the bottom of the lake's sheet, beside the contours' credit,
by the web's rule: while the layer draws marks on the open lake (not while one report's own line
has the map) and a maker's skate is among `listTracksForBody`'s `makers`. The string is the server's
`credit` or `pathCredit`, as served; no style uppercases it.

**Not covered, because the server serves no credit there yet.** A lake's report list
(`WaterBodyDetail`, over `reports.listByWaterBody`) and a bounty's candidate reports name their
authors and draw no track.

**The push, as the phone reads it.** Category `skateInvite` (Expo's `categoryId`), buttons
`addReport` (*Add a report*) and `notNow` (*Not now*); the data keeps `notificationId`, `target` and
`url`, and a watch skate's target is `{ kind: 'unreported_skates', activityId }`. A target without an
`activityId` goes to the You tab as before, and so does the bell row; one with it opens the skate
door, from the push and from the bell alike.

**Settled in the build.**

- **Not now brings the app forward.** A button that leaves the app in the background runs no code at
  all once the system has closed the app, short of a background task that would start the app for
  every push that arrives; so the app comes forward, clears the notification, calls
  `setPromptState({ promptState: 'dismissed' })` and goes nowhere. It deletes nothing. Whether the
  founder would rather it stay in the background (and miss the dismissal when the app was closed) is
  his call.
- **The skate door stamps the sheet opened** (`skateInvitations.markSkateSheetOpened`) once, when
  `skateForSheet` answered `postable`, and never for `gone`, `posted` or `tooOld`; a failed stamp is
  dropped.
- **A `gone` answer falls back to the person's own recordings**, which open as the `activity` door
  does, unless already posted from or too old, which the door says up front.
- **The door's words are a toast** (D268): *You already posted a report from this skate.* (with *See
  your report*), the founder's too-old sentence, and *That skate isn't here anymore.* (with *See your
  skates*: a watch copy the dedup let go has a phone recording in its place, waiting on the You tab).
- **The door waits ten seconds for the server**, then offers *Try again*: a one-shot read waits for a
  connection rather than failing, and the push's tap used to open the You tab, which works offline.
- **A held skate with no end time** opens without the device's times, as the `activity` door does,
  rather than a zero-length skate at GPS precision.
- **A watch skate past the seven days leaves the list** on the phone's clock too, since the server's
  cached answer doesn't move as time passes; the list redraws itself at its first skate's last
  moment and as the app comes back.
- **Every read the skate door waits on is bounded**, the put-in lookup included: one that doesn't
  come back opens the sheet without a put-in.
- **Not now on a watch copy the dedup has since let go** dismisses nothing: the server no longer has
  that skate, and the recording that replaced it stays on the list until it is dismissed there.
- **The track's times go into the phone's imported tracks**, so photos place along it as along a GPX
  import; a failed write costs only the placement. A held skate kept without a track opens with the
  lake and the times alone.
- **Report this skate on a dismissed skate leaves it dismissed**: opening it to look isn't taking the
  invitation back.
- **A Post's byline takes its first report's credit, and only its first's.**
- **The Settings row shows** when connected (with *Disconnect*), or when the person may connect to a
  maker Gli can connect to (`available`, `refusal: null`), saying to connect on the website. Anyone
  else sees nothing, as before; no sign-in from the phone.
- **The posting switch** is read where the sheet posts: closed, the sheet says
  `WATCH_WORDS.postingClosed` above its header and refuses Post with it as a toast.
- **A phone recording that was dismissed still leaves the list**, as before; only a
  watch skate stays, at the bottom.

**Owed.** A device pass on a preview build, since nothing here has been seen on a phone.

## §24 — What the mockup review changed (B09-6)

Built on `b09-6-screens-match-mockups` (2026-12-22), after the founder's review of the mockups the
screens were built from. Copy, layout and sizes only: no flag, no schema change, nothing switched on,
no new decision. Where an earlier section describes a screen differently, this one is current.

**What changed, by screen.**

- **Settings.** One paragraph for the watch row, connected or not, on the web and the phone. The web
  row keeps the width of a real *Disconnect* in both states, so the paragraph wraps the same.
- **The explainer.** New wording for what is thrown away, what other skaters see and how to stop; the
  closing line about the maker's own sign-in is gone. Its 7 and 14 days are tied to core's
  `FRESHNESS_WINDOW_MS` and `DELIVERY_KEEP.keepMs` by a test.
- **Which lake?** With a watch connected, the first report's page is headed *Quick start*, with
  nothing over it; a second report and a person with no watch keep the heading they had. The card is
  *From your devices*, the device sits on its own line under the lake, the newest skate keeps its
  filled *Start* without the lighter row, and skates already reported aren't listed. They are
  filtered in the card, not in `skates.listMine`: the sheet's credit and the phone's list still read
  those rows.
- **The emails.** The invitation's promise that nothing is posted without the skater comes before the
  map, and *Where* carries the town and state. The group share's *Put-in* carries the state, and its
  byline names the device in regular weight. In both, the device beside the maker's tag on the map is
  smaller and the legend's marks sit centered on their words.
- **The push** reads *Today, 9:30–11:30 AM · Garmin fēnix 8*; the bell keeps its own form
  (`describeNotification`'s `surface`). Neither the payload nor the phone sets a second icon.
- **The report sheet.** *From Google Photos* stays once photos are added; the device beside the lake's
  title is a step smaller.
- **The report map's key** is the top section of the depth card, bottom left, or a card of its own on
  a lake with no depth. It is part of the map's spec (`MapSpec.trackKey`), drawn by the map's
  controls. Still not on a phone. The device line measures at least 6.3:1 on its card in both themes.
- **The Tracks layer's credit** is *Some tracks recorded on Garmin devices*.

**What the build found.**

- **The map's bottom controls were at its top.** The room kept for a map key was a length named
  `--map-foot`, which is also a color token set on the root. With no key drawn, `bottom` read a color
  and was dropped, so the depth legend, *Latest imagery*, the credits and *Back to the Northeast*
  fell to where they stood in the page. The length is now `--map-foot-room`, and the stories assert
  the bottom edge. This one is live for everyone, not behind the watch flags.
- **No lake serves a town.** The invitation finds it from the town boundaries at the lake's centroid,
  where a report posted there takes its place from, so the two name the same town. With no town there, or past the read budget for one email, the lake stands alone. The lake page's own
  header still names only the state, where the mockup has the town.
- **Lengths of time.** The watch card writes *2 h*, as the mockups do. The feed, the report page, the
  phone and the console write *2h*; the mockups' feed and report page have the space, and the review
  left those screens alone.

## §25 — What B09-5's build found

Built on `b09-5-garmin-adapter` (2026-12-22): the Garmin adapter, and Strava's webhook address. New
decision: D501.

**Where it lives.** Everything of Garmin's is in `packages/convex/convex/garmin/`: `api.ts` (the calls
to Garmin), `notice.ts` (reading a call from Garmin, pure) and `index.ts` (the adapter). The app reaches
it through the import and the entry in `lib/watchAdapters.ts` and nothing else. With the directory and
those two lines gone, the app compiled and the connection tests passed, Garmin reading as not
available. `packages/guards`' `garminAdapter.test.ts` holds the boundary both ways.

**What the interface gained**, each for any maker:

- `configured()`: a deployment without the credentials reads as not available.
- `keepFresh`: a maker whose refresh tokens run out has each connection's tokens traded on a timer
  (`connections.keepFresh`, booked by each store; Garmin's every 30 days), so a disconnect still reaches
  the maker after a summer off.
- `notices`: the secret of the maker's address, reading a call, and asking the maker how a person
  stands. The route is `lib/watchNotifyRoute.ts`, one for every maker.
- `undo` on a refused connect: the tokens of a sign-in that stopped after the maker had connected the
  person.

**Settled in the build.**

- **Where an activity was decides, never what it was called.** Some watches have no skating mode, so
  people record a skate as a run or a ski (the founder, 2026-12-22). Nothing in the adapter or the
  arrival reads the type, and it isn't stored; tests hold a run, a ski and a swim on the ice to a
  skate's own outcome. Left out are an activity typed in by hand, which has no track, and the parent of a
  multi-part one, whose parts come by themselves.
- **A skate from before the connect is like any other**: dropped on arrival when it ended more than
  seven days ago, else held, postable while it is recent, and gone 14 days after it arrived.
- **Worked through, then answered.** Answering first would mean storing an activity to look at later,
  and one nowhere near a lake is never stored. A call that fails here is answered 500 and sent again;
  one past 20 seconds is answered 503, each resend starting from another place in it, so a skate behind
  many other activities is reached.
- **Word that someone left is checked, a minute later.** It can be late, our own disconnect's included,
  and land after they have connected again. The maker is asked with the connection's own token: still
  sharing, and nothing changes. One that can't answer is asked three times over half an hour, then
  taken at its word, as is one that refuses every token held. One check runs at a time for a
  connection, and word that comes during one gets its own after it.
- **A refused refresh token is not the person leaving.** An answer lost on the way leaves Gli holding a
  spent token. The tokens go; the connection, its skates and new deliveries stay. Until the person
  connects again, a disconnect can't be passed on to the maker, and the log says so.
- **Letting go at a maker is of the person, not of one token**, so it is asked before each try whether a
  connection holds them again, and tried five times over about ten minutes.
- **A call is logged by counts**, so one Gli can make nothing of still shows.

**The size of a call.** Measured on a throwaway local backend with made-up skates, a sample a second:

| Call | Size | Answer |
| --- | --- | --- |
| 3 hours | 4.0 MB | 200 in 194 ms |
| 3 hours, off any lake | 4.0 MB | 200 in 78 ms |
| 12 hours | 16.0 MB | 200 in 186 ms |
| 24 hours | 31.9 MB | 200 in 233 ms |
| Eight of 3 hours | 31.7 MB | 200 in 1.1 s |
| Nine of 3 hours | 35.6 MB | 500: out of memory |

Convex sets no limit on such a request (it does on form uploads), but gives an HTTP action 64 MiB of
memory, and past about 32 MB reading the call uses it up before any of our code runs. Such a call fails
the same way each time it is sent, and every activity in it is lost with it. Gli can't choose how much
one call holds. A skate of a few hours is an eighth of the limit, so this is left as it is; the runbook
says where it would show (`docs/deployment-and-release.md`, *Switching Garmin on*). Whether the hosted
platform refuses a large call sooner is not known.

**A webhook's secret goes in the query.** On the same backend, Convex's log named the whole path of an
HTTP action beside each line it logged, and never the query. Garmin's address therefore carries its
secret as `?key=`. Strava's, live since 2026-12-21, had it in the path and a comment saying the log hid
it. The founder ruled it moved now. Production subscribed again with a new secret on 2026-12-25, and the
route takes only the query form; the steps are in `backlog/partnerships.md`.

**Left as it is.** When Garmin was too busy to take a disconnect, Gli tries again over ten minutes. If
the person signs in again in that time, and a try lands in the few seconds between Garmin connecting
them and Gli storing it, the new sign-in is undone. They would see Garmin
as not connected, and could connect again.

**Owed.** The first real sign-in and the first real skate, on production, with everything §21 to §23 wait
on.

## §26 — Quick start for everyone (B09-7)

Built on `b09-7-quick-start-connect` (2026-12-23), from the founder's answers to §24's open calls.
Screens and copy only: no flag, no schema change, nothing switched on, no new decision. Where §24
differs, this section is current.

**What changed.**

- **Which lake? is headed *Quick start* for everyone**, a second report included, which keeps
  *Report 2* over it. The report's tab still asks *Which lake?*. The first card is *From your devices*
  for everyone, and the GPX import is a line at its foot in every state; the *From a GPX file* card is
  gone.
- **The card follows Settings' row.** A connected person sees their skates. Someone who can connect
  sees the prompt to, with the maker's tile at Settings' size; *Connect* opens Settings' own explainer
  over the sheet and leaves for the same sign-in. Anyone else sees *Garmin import coming soon*, with
  the mark dimmed as Settings' row draws it. While the connection loads the card holds only the GPX
  line, so nothing flashes at someone who is connected.
- **One difference from Settings.** An invited person on a deployment that can't start a connect
  still gets Settings' *Connect*, which answers that it isn't available yet. The card says coming
  soon instead: it never offers a button that would only be refused.
- **After the sign-in** the person lands in Settings, as from Settings. Their draft is kept in the
  browser, as any closed sheet's is, and *New report* brings it back.
- **Copy.** *No activities waiting for a report*, since some watches record a skate as a run or a ski;
  unreported activities are deleted *after* 14 days; the photos card *Detects the lake and time if
  available*; lengths of time on the card are the app's own *2h* and *50m*.

**What the build found.**

- **On a phone-width website the cards were drawn over the form.** The step took no height of its own
  in the sheet's single column, so the cards and the words overlapped. The step now keeps its height.
- **The explainer's *Continue* could sit below the fold.** Over the sheet there is less height than
  over Settings, so its points now scroll and its foot stays.
- **Two cards don't fit side by side on every screen.** They are a share of the window's height, so on
  a short one the prompt lies down, the tile beside the words, and *Connect* stays in view at
  1280 × 720. Where the pane is too narrow for two (a tablet's) they stack and the pane scrolls.
- **Losing the connection to Gli looked like losing the invitation.** Offline, the card turned from the
  person's skates to *coming soon*. It keeps its last answer now, and so does Settings' row.
- ***Not now* didn't stop a sign-in already starting.** Press *Continue*, then *Not now* before the
  answer came back, and the page still left. Closing the explainer now calls it off, in Settings too.
- **Leaving for the maker could lose photos without a word.** When the browser has no room to keep a
  draft's photos, leaving the page with them now asks first, as leaving unsaved words does.
- **A GPX file dropped on *Drop a GPX file* went nowhere.** Only the button took it. The whole line does
  now, and a refusal reads across the card under it.

## §27 — One mark per brand, and a card for the search (B09-8)

Built on `b09-8-tiles-and-search-card` (2026-12-23), from the founder's look at §26. Web screens
and copy only: no flag, no schema change, nothing switched on, no new decision. Where §24 and §26
differ, this section is current; so it is for §1's line that the *Coming soon* rows stay as they were.

**What changed.**

- **One mark per brand, whatever the person's state.** Settings' two rows draw a Strava tile and
  Garmin Connect's tile for everyone, coming soon included, and the waiting row is named *Garmin
  Connect™* like the open one. A coming-soon row dims its words, never its tile. The small Garmin
  wordmark and the ruled box it sat in are gone from the repo.
- **The two tiles are a pair, at 44 px.** Strava's is filled now, its mark in white on its orange with
  the Garmin tile's corners, where it was an outlined square (`apps/web/src/assets/brands/README.md`).
  Each stands level with its row's name and state. The explainer before Garmin's sign-in keeps its
  larger pair.
- **The watch box on *Quick start* has one layout:** the tile and *Garmin Connect™* side by side, a line
  under them, then *Connect*. *Garmin import coming soon* is the same without the button. It no longer
  turns on its side in a short window; its gaps close up instead.
- **The search is a third card**, *From a search*, full width under the other two, with their icon
  square, heading and line, and *Search by lake name…* in the field. All three stack on a narrow pane,
  evenly spaced.
- **_Someone went through the ice_ is not on *Quick start*** (D503; the founder's ruling, 2026-12-23). A
  row for it had come in under the search. It is asked in the form alone, under *How was it?*.
- **The report sheet covers the top bar.** Its window has one gap above and below, 20 px, where its top
  edge used to clear the bar; the sides are as they were, and a phone still gives it the whole screen.
  The hazard sheet opened from a lake's page sits in the same window (`sheetFrame.ts`), so it moved too.
- **Copy.** *Activities you recorded on lakes we track*; *Disconnect in Settings anytime*, since the
  explainer also opens over the report sheet.

**What the build found.**

- **The list had to stop pushing the page around.** The two cards were a share of the pane that shrank
  for whatever was under them, so each letter typed would have resized them. Their height now comes
  from the pane alone. The search's card grows once, at the second letter, to the height of a full
  list, and keeps it however many lakes match; the page scrolls once to bring it into view. Each
  result is one line: long names shorten, the state never does.
- **Three cards need about 610 px of pane.** With the taller window all of them are in view at
  1280 × 720 and at 1440 × 700. In a shorter one (a 1366 × 768 laptop under its browser's bars) the pane
  scrolls and the search's field sits at the fold, because the two cards never get shorter than the
  watch prompt and the GPX line need.
- **Opening the sheet could scroll past its heading.** It starts in the search's field, now the last
  thing on the page. It still does, without scrolling to it.
- **The example skate from another sport was already a cross-country ski** in the tests, so nothing
  there changed.

**Since: a report that has its lake offers the watch's skates too** (2026-12-27, D511; the founder's "Yes!"
when asked whether it should, as it offers *Add your GPS track*). *Add from Garmin Connect™* sits beside that
link, on a report being written that has no track yet, and opens *Quick start*'s own list
(`WatchSkatesList`) under the maker's tile and name. Only someone connected, with a skate that can start a
report and isn't on this post, sees it. A skate that fits goes on that report; one that doesn't starts its own,
from *Quick start* as well.

**Since: a skate posted from its file isn't offered again** (2026-12-28, D511). The dedup (§4.4) runs only for
a copy nobody has been asked about yet. A watch skate its owner was invited to, and then posted from their own
file of it, kept being offered for the rest of its seven days. `deliveries.myWatchSkates` now lists it as
reported, on that report, and `skateForSheet` answers that it's posted: both look at the owner's other tracks
that start within the dedup's ten minutes of it (`reportedCopies`). A report its author deleted doesn't count.
Nothing is written, and which copy the report shows doesn't change. What the read found about the dedup itself:

- **The watch's copy never takes a report over from a file.** An account-bound copy can't take the link (D485),
  so when both meet the watch's copy is deleted and the report keeps its file.
- **The phone's own recording did**, and so did a longer file of the same skate on no report: the hourly
  dedup moved the report's link to the recording, or to the file that starts earlier. Someone who trimmed
  their file on purpose got the untrimmed track on the report.
- **The evening reminder still went** for a skate its owner was invited to and then posted from a file
  (`skateInvitations.remindSkate` asked only about the watch's own copy).

**Since: a report keeps the track its author put on it, and a posted skate gets no reminder** (2026-12-28,
D513). The last two above are fixed. The sweep puts a copy on a report ahead of every other and never moves a
link. Filing from a copy the sweep had set aside links that very copy, and it stands for the skate from then on.
`remindSkate` asks `reportedCopies` before it sends. The first invitation needed nothing: the dedup that runs
before it removes a watch's copy whose skate is on a report. What's left as it is:

- **A skate posted from its file in the few minutes an invitation waits in the queue** can still be invited or
  reminded about: the queue's own last check reads only the watch's copy.
- **A bell row already delivered stays**, and pressing it says the skate is posted.
- **The phone's own recording its owner was already asked about**, then posted from a file on the web, can still
  be offered by the phone's own list: neither copy is waiting on the sweep, so nothing brings the two together.
