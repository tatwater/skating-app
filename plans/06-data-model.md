# Data model — the map

**The schema is the source of truth:** [`packages/convex/convex/schema.ts`](../packages/convex/convex/schema.ts),
55 tables, with a docblock on nearly every table and field saying what it is and why. This doc is
the **map** over it — the domains, what each table is *for*, how they relate, where the vocabulary
came from, and the modeling rules that bite — so a reader can find the right table before reading
3,500 lines. It does not repeat fields; when a field matters, the schema comment is where it's
explained.

**Kept current by a test.** `packages/guards/src/dataModelRegister.test.ts` fails the build if a
`defineTable` in the schema has no row here, or if a vocabulary key in `packages/core/src/types.ts`
isn't mentioned. Add a table → add its line.

## Guiding constraints

- **Safety framing (D3).** No field asserts ice is safe. Reports are observations; `skateQuality`
  and the surface tags describe the *skating surface*, never a verdict; decay fields are confidence.
- **Reports attach to whole water bodies** (D4) — a bay is a member of its parent (A09), hazards
  carry in-polygon geometry.
- **One table for every water body, however it arrived** (D14): OSM/NHD merge, a GPS track, a
  request. We mint the key (D93); every catalog is a claim on it.
- **Reports are always public; no social graph** (D13). The only privacy switch is the profile's.
- **A body has a standing** — `active` · `dormant` · `removed` · `unlisted` — derived from four
  fields by one function, and only `active` is pushed (D176).
- **Nothing is hard-deleted** where a skater could have depended on it: bodies tombstone into
  survivors (`mergedIntoId`), reports anonymize (D62), hazards decay but never vanish.

---

## The map

One line per table: what it's for, and the decision or phase that made it. Grouped by domain.

### People

| Table | For |
| --- | --- |
| `profiles` | one row per person: the name as `givenName` and `familyName` with `displayName` the two joined by the server, every reader's (D476; the parts optional for good, since a tombstone holds neither and a one-word legacy name only a given name, a living profile's both by its three writers (the acceptance, a staff change on request, the dev seed), held by the `profileNameWriters` guard; backfilled by `profileNameBackfill`, legacy parts not held to the rule; cleared with the name by a deletion), Clerk mirrors, visibility, role, the per-person grants on an admin (ledger editing, `canEditLedger`, D227; expensive runs, `canRunExpensive`, D426), status, the mirrored email and its lowercased `emailKey` (what an emailed ticket's sender is matched against at read time, regardless of case, D430; written beside the address by every writer of it and scrubbed with it, absent for an address that isn't one plausible bare address; indexed `by_email_key`, which is not sparse — every profile with no address sits in it under `undefined` — so it is read only with `eq` on a concrete key, through `lib/supportLookups.profilesByEmailKey`; optional for good, backfilled by `supportAccountBackfill`), `deletionEmailKey` (the mirrored address's key at the moment deletion was requested, kept when the request scrubs `email` and `emailKey` and read by the account erase alone; cleared by a cancel and at the tombstone, never matched on, in no export and in no query result a client is served; B06), DOB (minor status derived at read), the private home coordinate and its cached isochrones (D11, D18), notification prefs (every type's toggle required, `supportEmailReceived` included since its narrow in B06-7c; a new profile is written with it on), reputation points, the aggregate opt-out, and the way in's routing state (the latest terms version and Know Before You Go completion, the pending welcome step; written only by `consent.ts`) — D41, D50, D58, D295–D298; sharing to the skating groups (B08-3b): the staff switch `canShareToGroups` (absent ⇒ on, staff included), and the group reply address — `groupReplyEmail` (absent: the sign-in address), and a change waiting on its code, `groupReplyPendingEmail` and `groupReplyPendingAt` (30 minutes); all three cleared at the deletion request — D460; the answer on usage analytics, `analyticsConsent` (yes or no, when, and the wording's version; optional, cleared at the deletion request and at the tombstone; read by the website to start PostHog only on a current yes) — B07-4 |
| `termsReadings` | one row per (Clerk subject, terms version) being read: when the reader opened and when its end was on screen, server-stamped, keyed by the subject because a new account has no profile yet; consumed by the acceptance; discarded by a repeat acceptance or a canceled deletion; never written for an account whose acceptance of the current version is on record; erased at finalization, pruned 30 days after it opened — D295 (B03 §9) |
| `consentRecords` | one sealed, append-only row per terms acceptance and per Know Before You Go completion: the identity as attested (full name, email, date of birth), the version and hash, the server's stamps, the season, the client-reported surface and user agent, the IP read from the Clerk session; only fill-once fields change after the insert; severed from the account at finalization and purged six calendar years later (`by_purge` ranges start at `purgeAt ≥ 1`) — D297 (B03 §9) |
| `pushTokens` | one row per (person, device) that registered for Expo push — A08 |
| `blocks` | a block is also a mute; it never hides a report, only the person — D32, D3 |
| `dataExports` | one row per export request; the bundle lives in file storage — D33/D62 |
| `clientSignalEvents` | per-user rate-limit bookkeeping for the client analytics signal — 07-2 |
| `analyticsErasures` | one deleted account's PostHog erasure still owed: the Clerk user id PostHog knew it by (`by_distinct_id`, the dedupe), when it was asked, its state (`pending` while a send is scheduled, `owed` while `POSTHOG_PERSONS_KEY` or `POSTHOG_PROJECT_ID` is unset, `failed` past its retries or on a permanent refusal, staff emailed), attempts, the last failure, and when it last moved (`idleSince`, read by `by_state_idle` so `sendOwed` finds stuck rows past ones it just requeued); written by the tombstone, deleted the moment PostHog takes the request, requeued by `analyticsErasure:sendOwed` — B07-4 |
| `signInDays` | one row per person per UTC day they opened the app signed in, written once a day by `syncFromClerk`, erased with the account — what the console's *Signed in* and *came back* read (B01 §5.1) |
| `consolePresence` | one row per staff member, the last instant they had a console page open — the top bar's colleague faces; replaced in place, staff only, erased with the account (B01 §5.1) |
| `sessionNudges` | one row per person who has used *Sign out everywhere else*: when some of their sessions were last ended that way, replaced in place — a nudge their open tabs watch, so each asks Clerk about its own session at once; no session id, erased with the account (B08 §21) |
| `textLengthEvents` | one row per write of a report's notes, a photo's caption or a flag's note: the day, the kind, the length and its band against the cap in force — counts only, never the text, the writer or the item; folded per day into `text_lengths` and pruned after a week (B01-1c; the founder, 2026-11-14) |

### Water bodies and the corpus

| Table | For |
| --- | --- |
| `waterBodies` | the corpus: outline, our key + every catalog's claim, class, name + aliases, area, depth with provenance (D68), elevation, wind rose (D90), display score (A06c §4.2), public-access verdict (A06f), standing fields (D176), the intake reasons and the questions a moderator settled with their evidence (`reviewSettled`, D306; a name *Keep*'s entry also records the spelling kept, `keptName`, which the import leaves shown while the settle holds), each catalog's class claim and refusal with its token (B01-7a), the catalog features the merge folded in as one catalog's duplicates (`absorbedFeatures`: catalog, id, area — B01-7a, D310), the merge's overlap partners as catalog ids (`duplicateOf`), why each duplicate partner was flagged and the overlap then (`dedupEvidence`: partner, reason, IoU), and an orphan bay's best holders by share with the outline they were measured against (`bayHolders`, `bayHoldersFor`) — B01-7b, D320, D322 — D14, D93–D137 |
| `waterBodyCells` | the ladder-grid spatial index: one row per (body, cell) — the read path every map viewport walks, and the prominence key a coord lookup or a bay's holders rank by (one row a body, `by_body`); the lookups themselves read `waterBodyGeoCells` since Ma214 — D5 as rebuilt in A01 |
| `waterBodyShapes` | one row per listed body, none for an unlisted one (as the cells): name, box, outline stamp, vertex count and kept 49-point ring — what the geometry facts' neighbor search reads in place of the whole body (the prominence the old search ranked by went with it, Ma213); written only by `lib/bodyShapes` beside the cell rows and on a rename, mended by the drift repair — D359 |
| `waterBodyGeoCells` | the geometry facts' neighbor search's own index: one row per (listed body, cell its box covers at its **size rung only**, core's `geoCellsFor` over `GEO_LADDER` z6–z16), each carrying the box, none for an unlisted body; nothing in it depends on score, standing or zoom, so a search reads every body whose box meets its own column by column with no take, and no score change reaches it; written only by `lib/geoCells` from the shape writer; read by the neighbor search, the mark walker, and the coordinate and bay lookups (`lib/geoNear`, Ma214) — B01 (the neighbor index) |
| `waterBodyMapRows` | one row per listed body, none for an unlisted one (as the cells): name, class, standing as `active`/`dormant`/`removed` (never why), public-access verdict, label anchor, centroid, area, max depth, states, box, outline stamp and the two outlines' vertex counts — what the skater map's tiles (`mapTiles.mapTile`) and the favorites read in place of the whole body, read without sign-in; written only by `lib/mapRows` from the shape writer and the map-only writes, mended by the drift repair — D381 |
| `waterBodyOutlines` | two rows per listed body: its outline at `coarse` (core's `coarseOutline`, drawn below z11) and `full` (the body's own), each with the stamp it was cut under; written with the map row only when the stamp moves, read by `mapTiles.mapOutlines` / `mapTiles.outline` and kept on the device by `(id, stamp, lod)` — D382 |
| `waterBodySubAreas` | a named region inside one polygon — a bay, an arm — with aliases for the ten spellings of Malletts Bay; a place in its own right since A09; since D201 usually derived from a stored `mouth` (two shoreline points, a side, a sagitta); a chord bay a moved shore re-fitted carries its review (`mouthReview`, D215), and one a moderator kept as drawn holds until its lake's shore moves again (`refitSettled`: the lake's outline stamp then — B01-7c, D324) — D60 |
| `subAreaRefits` | what a chord bay's re-derivation didn't keep, one row per bay under review (the newest, kept after a settle for its undo): the outline not kept, the drawn mouth's side, the cause (campaign, merge, restore), the area ratio, the two outlines' overlap, how far the mouth moved and the ends it re-snapped to, and the lake's shore before the move near the bay — written where every figure is in hand, so no read clips a polygon; the Chord re-fits lane reads it — B01-7c, D324 |
| `waterBodySubAreaCells` | the same cell index for bays — A09 |
| `bodyLandmarks` | a named point on one body that skaters steer by — island, point, reference bay, narrows, river mouth, bridge, marina, lighthouse, dam, shore town, camp or resort; a label and a `where`, never a place; upstream ids as an array, corpus mentions as prominence, capped per body at the write — D202 |
| `corpusPlaceNames` | a place the community's emails name that no landmark took, with its mention count and the lake it is on when known and who set it (`lakeSetByUserId`; absent, the load's) — a moderator's queue, Corpus's Place names lane since B01-7c (served from this table, never a task row, with its search text over the name and its spellings): placed on the map, filed as a landmark's spelling, or dismissed with a reason — D202, D325 |
| `mentionCounts` | the community's emails counted by spelling, parent body's name, state and winter — counts only, never text, a sender, an id or a date finer than the winter (L5a); loaded by hand (`load-mentions`, a derived run, never a campaign pass), each load's rows written beside the published load's and counted only once it is published (`mentionLoads`), tied to a body only at read and only when the spelling names one body in its state; Name conflicts' *Suggested* and totals and Place names' per-spelling counts read it — B01-7c, D325 |
| `mentionLoads` | the mention loads published, one row each: the load id, its row count (read back before it is written, so a load stopped partway is never published), the winters it covers and when; the newest is the load every email fact counts, and the one a prune may clear the others for — B01-7c, D325 |
| `bodyNameLists` | one row per body: each live landmark's id, kind, point and names, and each live bay's names — the short list a page of History checks the landmark undo's whole rule from; rebuilt whole by its one writer (`lib/bodyNames`) beside every landmark or bay write, bounded at 256 KiB at the write (past it `capped` and empty) — D282 |
| `landmarkSourceBaselines` | what each catalog source (`vt.osm`, `ny.gnis`) read on the complete landmark loads this deployment accepted — the bar a later load must clear before it retires a catalog row; one row per accepted load, the newest is the bar — D202 |
| `waterBodyRequests` | a skater asking for a body: activate, admit (resolved live against 3DHP), restore, contest access, takedown, and — the sub-area queue — name a bay; and a place a report named that no map has, filed by the report write; `origin` tells a script's ask (the corpus's seeded bays), which is never an Inbox item — D179, D201, D202, D289 |
| `adminAreas` · `adminAreaCells` | town / county / state polygons and their cells, for the place a point resolves to — Phase 05 |
| `bodyLibraryRows` | the Bodies library's row: what the console's list shows, sorts by and filters on, one per body per scope (`*` and each state it touches), written only by `lib/bodyLibrary.ts` at the writes that change its facts — B01 §12.8. Since B01-8d-2: the body's depth source (`depthSource`, its max depth's, else its mean's) and the coverage keys' version it was counted under (`coverageV`; absent on an older row, stamped by its next refresh) — D352 |
| `bodyNameKeys` | each listed body's folded name keys by state — its shown name, every claim and alias through core's `mentionKey`, the key the email counts are stored under — one row per (key, state); written only by `lib/bodyNameKeys.ts` from the library row its writer builds, so a removed, rejected, merged-away or deleted body carries none; the Names lane's namesake read asks it by (key, state), and fails safe until its backfill (`corpusTaskJobs:nameKeys`) is done — B01-7c, D325 (amended) |
| `bodyLibraryCounts` | the library's counts — each lane's total, the state tabs, every facet option, per lane and scope — moved by the row writer by the difference of each change, so a count is the tally of the rows — B01 §12.8. Since B01-8d-2 also Enrichment's coverage keys (`cover:counted`, `cover:depth`, `cover:elevation`, `cover:wind`, `cover:contours`, `depth:<source>`), counted only for a row with `coverageV` — D352 |
| `peopleRows` | the People lists' row: one per profile, what a list shows, sorts by and narrows on — a profile can weigh a document, so no list pages through them — written only by `lib/peopleRows.ts` at the writes that move its facts, with a drift repair — B01 §12.8, D257 |
| `peopleCounts` | the People lanes' stored counts (Everyone, admins, moderators, Banned, Restricted, Leaving, Deleted), moved by the row writer with each row, so a count is the tally of the rows — B01 §12.8, D257 |
| `peopleJobRuns` | the People chained jobs' runs, one row per job (the four backfills, the lapsed-suspension sweep, its daily retry): the current run's number — the only run whose passes may write — whether it is running or began part-way, whether it chains, its failures as it ended, and for a backfill `ready`, the conclusion of its last run to reach the end of its range; written only when a run starts, ends or finds a gap; the one source of what is finished (the operator's check `peopleJobs.preparation` and every People read's `pending`) — B01 §12.8, D257 |
| `peopleJobProgress` | a People chained job's progress, one row per job, rewritten by every pass of its current run: the pass token (each pass moves it on, so a run is one chain), where the next pass resumes, the failures so far, the heartbeat `stalled` is told by; apart from `peopleJobRuns` so a pass writes nothing a People read depends on — only the operator's check and the passes read it — B01-4j |
| `bodyLibraryQueue` | bodies whose library row is owed a refresh by the machine's bulk writes (imports, enrichment loads, prunes), drained by the minute cron — B01 §12.8 |
| `bodyGeoFacts` | a body's geometry facts, computed at the write by the `bodyGeo` jobs (an action) and stored: the listed bodies touching it (names and simplified rings) and the towns, counties and states it lies in; marked stale where an outline or a neighbor's relation moves, kept only if the outline it was computed for is still the body's, poison-tolerant (`lib/attempts.ts`); `marksV` the rules it was computed under — 2 (`MARKS_RULE_GEO`, the search over the geo index) is the only value written since the narrow (Ma213); a row below it (1, the search over the map's cells; absent, before D364) reads behind to the drift repair, which recomputes it — B01 §12.8 (B01-3b, B01-3w, Ma213) |
| `bodyGeoLinks` | who holds a copy of whose outline: one row per (body, touching body it stored) with the stamp of the outline its ring was cut from, so a changed outline marks every holder stale by index and the drift repair can tell a held copy that is behind — B01 §12.8 (B01-3b) |
| `geometryWalks` | where geometry's two slow nets are, one row each: the drift repair's lap (when it began, rows checked, the last whole lap's rows and length) and the weekly missing-row walk (its pages, rows checked, bodies found missing, probes failed, and the last walk that found any); each written only by its own cron, read by Machinery › Geometry — B01-8i |
| `devRefreshRuns` | dev's record of its refreshes from production, one row a press of the console's Refresh page: who pressed and when, the state and the step the workflow reached, when it closed, its GitHub run, each refresh-set table's count before and after, and whether the Inbox's sample work was filed again. Written by the press (`devRefresh.request`) and by `refresh-dev.yml`'s steps with dev's deploy key; read by the Refresh page and, for its newest succeeded run, by the dev banner (`deployment.current`). Dev only: every function refuses elsewhere, and a refresh leaves it as it is — B07-5 |
| `geoInputMarks` | when an input of the geometry facts outside the bodies changed (the places layer): one row per load batch, insert-only; since D364 the bar only for what no cell index reaches (an unlisted body's row, a row from before D364) and the key a run's namesake reads are held under — B01 §12.8 (B01-3b, B01-3w) |
| `bodyGeoMarkQueue` | bodies to mark by where a change happened (D364): boxes (`all`; the old `capped` scope folded into it by the narrow, Ma213), town names (`namesakes`) and pinned keys (`pins`, `pinCounties`) a boundary change or a body's candidate change queues — insert-only `queued` rows, folded by the one walker (`geoWalk.drainMarks`) into an `active` row it walks a page at a time under a lease, deleted when walked; a walk that fails at its smallest page three times is `parked` (its `pageScale`, attempts and error class on the row) and retried daily, and walks behind it go on — B01 §12.8 (B01-3w; the neighbor index) |
| `bodyGeoPins` | which bodies pin which town: one row per key in a body's facts' pinned half, so a boundary change finds the bodies pinning it by key or county prefix; written only by `lib/geoMarks.ts` `syncGeoPins` where the pinned half is written (its one-time backfill, `bodyGeo:backfillGeoMarks`, ran on dev in November and went with the narrow) — B01 §12.8 (B01-3w) |
| `bathymetrySearches` | what a contour search covered and when: one row per (dataset, state, day) a coverage run searched, the day being when the dataset was captured (UTC midnight, D371), written before the run's coverage writes (`contourCoverage.recordSearches`) — the Water tab's *Searched* — B01 §12.8 (B01-3c) |
| `adminAreaOutlines` | a boundary's largest outer ring kept to 96 points, written beside it at its import — the Names map's town lines, read one small row per town — B01 §12.8 (B01-3c) |
| `imageryPassOverrides` | an admin's call on one satellite pass over one body — show a pass the gates hid, or hide a shown one with a reason; who and when; read by the skater timeline (`buildBodyTimeline`'s `overrides`) and the Imagery tab — B01 §12.8 (B01-3d) |
| `auditBodyLinks` | one row per (audit row, body it concerns) — the body, its bays, landmarks, put-ins, known features, requests, place names and flags, and every body a lot serves — written beside the audit row, so a body's History is one indexed range per body in its merge chain — D259 |
| `bodySummaryRefreshes` | when each body's map summary card next changes by the passage of time — a report aging out of the window, the season turning; the summary sweep reads only the due rows, kept beside every card write |
| `regionStats` | per-state deciles of area, depth, elevation — the comparison basis for generated captions — D70 |
| `bathymetryCoverage` | which bodies have contour tiles and whose credit line to render: one row per (catalog, external id), under the lake's own catalog, refreshed adds-first (D371) — A06b |
| `imageryIngestSeasons` | the season watch's verdict, one row per season: when the ice watch opened and why (with the settings that decided it), the first 20 °F sentinel night, winter region-wide, the end; the staff-email queue; whether imagery was started — D149, D161, D212–D214 |
| `imageryIngestSeasonsSuperseded` | a season-watch row an admin reset, kept whole — D213 |
| `seasonWatchSettings` | every saved version of the watch's thresholds and roster; the highest is current — D213 |
| `seasonWatchSeries` | overnight lows per (season, site), compact: what the watch measured, and the archive back to 2016-17, so a season can be replayed under other settings; `archiveFilledAt` marks a live-kept season the archive has topped up — A06i §3 |
| `seasonFieldDates` | the first and last days anyone skated, per season, admin-entered for the preview to compare against — A06i §6 |
| `imageryGranules` | every pass the live poll queued, and how it settled (landed, empty, failed) — D214; since B01-8b-2 when the catalog published it (`catalogedAt`), an empty cut's reason copied from the cutter's marker (`emptyReason`), and `by_season_queued` for Machinery › Imagery's list — D344 |
| `imageryAttempts` | one cut attempt: one Machine for one granule, inserted at the pump's claim and closed at the settle — its Machine and the image it ran, Fly's start and exit (code, OOM), the verdict, its machine-minutes and where they came from, and whether its log is kept (the merged lines in `runEvents` under `attemptId`); kept with its granule, never swept — D344, D346, D348 |
| `imageryFrames` | one row per frame manifest listed in R2 for the live season: what the season index is composed from — D214 |
| `imageryRuns` | every live-imagery pass (poll, pump beat, index build) — the run history on `/admin/seasons`; no longer written from B01-8b, its rows copied into `cronRuns` and the table dropped later — D214, D347 |
| `imageryPump` | the live job's run state per job (pump, index), both on fixed crons: an owner-token lease, the backoff, the breaker's streak, blind runs, the index's asked-for and built rebuilds, and its run of builds with unreadable manifests and when it next re-reads them — D214; since B01-8b-2 the pump's row also holds the cutter image it spawns with and when it first saw it (`image`, `imageSeenAt`) and the Machines live at its last listing (`liveMachines`, `liveMachinesAt`), and the cut Machines it left stopped then (`stoppedMachines`: while above zero a tick lists and sweeps them) — D344, D348 |
| `imageryUnreadable` | the manifests the index build could not read, one row each until it reads: read last by the next build, least recently tried first, so a stalling few hold back neither good frames nor a repaired one — D214 |
| `imageryCounts` | the granule ledger's totals per season, kept beside every status change — D214; since B01-8b-2 the season's cut machine-minutes (`machineMs`), added at each settle — D346 |
| `dailyThrottle` | once per key per New York day (operator alerts), or busy until a time (the full history fill; the sign-in code alerts' hour, B08) — A06i |
| `personLimits` | one row per person per limited action (B07-2): the times of their counted acts inside its window (`stamps`, at most the limit's max, oldest first) and when the newest leaves it (`expiresAt`); decided and written in the act's own transaction (`lib/limits`), never for staff; the numbers are core's `LIMITS` (`rateLimits.ts`); rows whose window has emptied are deleted hourly (`prune person limits`), so a person's row outlives their last act by a day at most, and an account's deletion leaves it to that prune; left out of the data export, since it holds only the times of counted acts (no content) and is gone within about a day |
| `importRuns` | one row per ETL run — match rates, rejects, coverage — the durable version of a terminal summary; what it set out to cover (`scope`: its pass, its states, whether that was the whole pass — intent, not outcome) and its heartbeat (`progressAt`, stamped by the server, so a dead run reads *stalled*) — D218, D310; listed on Machinery's Corpus or Enrichment page (`/admin/imports` retired in B01-8d-2) — A06c §6.2. Since B01-8a: the campaign's own row (`corpus_campaign`, its flags, plan and exit in `campaign`), each pass's `parentRunId` and `campaignPass`, the Machinery list it rows in (`listedIn`: `corpus`, or since B01-8d-2 `enrichment`, by core's `RUN_LISTING`, D351), and the console's *Mark failed* (`markedFailed`, the loader's late close kept beside it as `loaderFinish`), *Wait 30 minutes* (`stallWait`) and stop request (`stopRequest`) — D341, D342 |
| `rolloverDormantPages` | one page of a standing walk's going-dormant list — every body the July pass made dormant, or a dry run would: its name (cut to 120 characters), states, area and the library's completeness; a place, never a person; at most 500 entries a page (under the 8,192-item cap and about 300 KB at the entry's worst), each page largest first within itself, the run's pages in the order the walk (the corpus by id, the July pass and a dry run alike) reached them; kept 30 days past a dry run and 400 past the July pass, swept by *prune cron records* 16 a pass — B01-8h-2 (D410) |
| `runEvents` | a run's log, line by line: what its run logger saw (start, stages, the counts at each flush, failures, beats, close) and what the console did to it (marked, waited on, asked to stop); capped per run, with one `cap` row counting the rest — Machinery's live tail; since B01-8b also a cron run's log (`cronRunId`, kind `line`, swept past `keepUntil`), and since B01-8b-2 a cut attempt's (`attemptId`, each line's `origin` — the cutter, Fly or the pump — swept past `keepUntil`), each row under exactly one parent — D341, D347, D348 |
| `cronHeartbeats` | one row per cron (the registry in `cronJobs.ts`): its last tick and how it ended, last good and last failed tick, last error and duration, `runningSince` for a long action now running (with `runningTrigger` and `runningByUserId`, what started it, since B01-8b-2), its last run — written only by the cron dispatchers; read through core's `cronLiveness` — D343, D347; since B01-8e its failures in a row (`failStreak`; absent on an older row until its next tick); since D407 the schedule it was last seen under (`scheduleKey`) and when a change was first seen (`scheduleChangedAt`, widen-only), so the day rollup judges the gap across a reschedule from the change — D356, D407 |
| `cronTicks` | a cron's ticks, one row per job per UTC hour (crons more often than every 30 minutes) or day, each tick packed as seconds into the bucket × 8 + its outcome's code, with its duration beside it (an action's; a mutation's clock is frozen, so its 0 reads as not measured); at most 60 a row from the schedule, capped at 240 with manual runs; swept at 35 days — D343, D347 |
| `cronRuns` | a cron tick that did work or failed (a quiet tick has none): outcome, trigger (`cron` or a person's `manual` press), counts, detail, error, with its log in `runEvents`; kept 30 days (the imagery jobs' 200, and since B01-8c the four weather archive crons'); `copiedFrom` marks the rows carried over from `imageryRuns`; since B01-8c a run that continues past its tick (a chained weather job) is one row, opened before its first batch and added to by each (`chain`: branches open, steps, last progress, lines kept), with its failures by cause (`causes`: one per `CRON_FAILURE_CAUSES` entry, a count and one sample, never content); since B01-8g-1a a chained prune's run keeps the pass it still owes a report (`pendingPass`, widen-only), so the next tick can close a run whose pass was cut off `killed`; since B01-8g-2 a delivering run (the notification flush's, the retry's) keeps the delivery batches and receipt checks it still waits on (`owed`, `owedUntil`, widen-only), each adding its counts and lines as it reports and the job's next tick counting the rest `unreported` past the clock; since D407 those reports arrive through `cronRunReports` and one fold a lane — D343, D347, D349, D380, D387, D407 |
| `cronRunReports` | a report owed to a run, waiting to be folded in: a rollup link's, a delivery batch's or a receipt check's counts, lines, change to what the run owes and a failure, its own row, so a burst of reporters never writes one row; folded into its run by its lane's one fold about a second later and deleted in the same transaction, so a row lives seconds; one a run never written is dropped; `keepUntil` seven days, a backstop swept by *prune cron records* — D407 |
| `cronFoldLanes` | one row per fold lane (the metrics rollup; Notifications' delivery, shared by the flush and the retry): whether a fold is on its way (`pending`) and its chain's token (`wokenAt`); a reporter writes it only when no fold is pending; fixed at two rows, never swept — D407 |
| `cronDays` | one UTC day of the crons' trouble, rolled up once by *prune cron records*' own daily tick: per cron with anything to count its failed, killed and same-day-recovered ticks and its late and stalled spells, and the laptop's failed and stalled runs — Health's seven-day bars; since B01-8g-1 also `work` (widen-only): each family-page cron's worked ticks, runs and summed counts that day, kept apart from the trouble so Health's bars never count a cron that merely worked; since B01-8i `counted` (widen-only), the families whose work the day holds, so a family's days before its reports read as missing history, and the four last families' work copied from their day counter (`cronDayCounts`) — kept 35 days, swept by the same prune — D358, D376, D456 |
| `deletionRecords` | one account deletion's chain as it ran: asked, started and finished, and each of the seven stages' times, pages and counts — never a handle, name, email or Clerk subject; its one pointer to the account cleared at the tombstone, so a finalized record reads as a deleted account; kept 30 days past its seal, swept by the finalize cron's own tick — D378 |
| `cronDayCounts` | one UTC day of one cron's work, for the four last families' crons (Privacy, Lists, People, Geometry): its runs, the runs that changed something and their counts summed under the cron's spec — written by the recorder as it writes a run row and by a continuation as it adds to its tick's run (one writer, `lib/cronDayCounts`), so a day equals its runs; the rollup copies it into `cronDays.work` and the family page reads today's; one row a cron, so a tick contends only with its own continuations; kept 35 days, swept by *prune cron records* — D456 |
| `notificationDays` | one UTC day of notification work: the sums of that day's delivering runs' counts (written, dropped, expired, delivery batches, pushes and their receipts, emails, dead tokens, prompts, and the same per notification type) — counts and kinds, never a person; one row per day *and writer* (a job's own ticks, continuations, the prompt sweep, delivery's records), summed on read, so a flush tick never contends with its deliveries' records; written only with counts that reached a run, so a day equals its runs; kept 35 days, swept by *prune cron records* — D388 |
| `staffEmails` | one staff email as sent: its kind (an operator alert by its trigger, the season watch, the imagery alert, a test send), when, how many staff and how many Resend accepted, a reference — never a body, an address or a name; a test send's pushes counted too, and its presser by profile id (`pressedBy`, test rows only, never returned or drawn) for the one-a-minute rule, which is the presser's own; kept 35 days, swept by *prune cron records*; since B08 the email's REF (`refCode`, findable by the console's REF box) — D389, D390, D443 |
| `authEmails` | one sign-in or account email Clerk asked us to send (`email.created`): Clerk's email id (the retry key, `by_clerk_email_id`), its kind, keyed hashes (HMAC under the webhook secret) of the inbox and, for a code, of its network (an IPv4 address or an IPv6 /64), Clerk's time for it, when a send last took it (`claimedAt`), how it ended (`sending`, `sent`, `failed`, or `dropped` at an hourly mark) and its REF. Never the code, the address or the network itself; codes carry `isCode`, so the marks count codes alone through `by_to_code`, `by_to_ip` and `by_ip_kind`, the hour's total through `by_code_created`; the hour's operator alert is held in `dailyThrottle` before it's scheduled; each claim prunes a few rows past two days — D444, D448 (B08) |
| `sentEmails` | one email a person got (a notification, the data export, the terms copy, a support reply): its kind, its REF, the recipient's profile id (absent for none), when, what Resend said and Resend's id — never a body, a subject or an address; kept 90 days (`keepUntil`), swept by *prune cron records*; read by the data export through `by_profile` (B07-4) — D443 |
| `featureFlags` | one row per skater-app feature flag that staff have set (`latest-text-search`, `latest-skater-filter`, `gpx-import`): on or off and when; no row reads as off; set by `featureFlags:set` from the dashboard, read whole by `featureFlags.current` (signed in only); moved from PostHog so a refused PostHog costs no feature — B07-4 |

### Access

| Table | For |
| --- | --- |
| `putIns` | where you get on the ice: official (OSM slipway, operator) or derived from report points; a hide is a separate row, not a status (A09) — Phase 04, D72 |
| `parkingAreas` · `parkingAreaBodies` | where the car goes, many-to-many with bodies — the join table has to exist because Convex can't index an array — D72 |
| `lotLinkHolds` | a lot's link to a body or a put-in that a staffer took off, so the imports don't make it again; released when a staffer links them again — D457 |
| `accessAlerts` · `accessAlertVotes` | "temporarily inaccessible" as a decaying community claim, with each skater's latest word — D73 |
| `accessPhotos` | "is this the right dirt road" — photos of an access point — D88 |

### Reports and the conversation around them

| Table | For |
| --- | --- |
| `posts` | the narrative, the photo set, the ordering, and one or more Reports; what the newsfeed and the profile show; requires a Report by construction — A10, D186 |
| `reports` | the center of the app: author, body (+ bay memberships), skate window (+ its precision), how it was seen, ice types and surface tags as located chips, thickness readings with method (measured / estimated / poke), how the author was out there on thin ice (optional, kept only with a thin reading, D502), snow as facets, quality and suitability, conditions, put-in pin (+ the tapped access point, and whether the author placed it — a pinless report keeps its lake's default point, which is no put-in and names no bay), notes; always public — D4, D13, D21–D25, D190–D195 |
| `reportSubAreas` | one row per (report, bay) — the indexable copy of `reports.subAreaIds` — D175 |
| `photos` | EXIF-stripped on upload, geotag only on opt-in, `placeOnMap` gates pinning — D42; a moderation axis (`moderationStatus`, required since the close-out's narrowing) and a removed photo's 30-day purge (`purgeAt`, `purgedAt`) — D222 (B01-5e) |
| `photoFiles` | every stored photo file no photo row's slot names, one row a file (`by_storage`): a takedown's copy, recorded the moment it is stored and reserved until it is swapped in (`copy`); or a file owed a deletion — an unwanted copy, an old file the swap released, a delete or purge storage refused (`doomed`), retried at 1 min, 10 min, 1 h, then parked and daily, each a Machinery row; the one writer is `lib/photoFiles`, whose header states the seven invariants — D248 (B01-5e) |
| `photoRotations` | one takedown copy attempt of a photo's files, written before it stores anything: when it began, the source files' sha256, and how far the search of its own window for a copy stored and never recorded has got (`scanFrom`); `running` → `ended` → `reconciled` — so a copy from an attempt killed between storing and recording is always found — D222, D248 (B01-5e) |
| `comments` | threaded, arbitrary depth in data, capped in UI — D21, D25 |
| `reportRatings` | helpful thumbs on reports and hazards → reputation — D17, D50 |
| `waterBodyFavorites` | place-based curation, the D13 stand-in for a follow graph; bays favoritable since A09 — Phase 04 |
| `bounties` | "someone please go look"; a gate decides whether one may open (freshness, weather since) — D10, D17, D44, D56 |
| `bountyGateEvents` | one row per create *attempt*, verdict included, append-only — the analytics input the gate would otherwise throw away — 07-2 |
| `pointEvents` | the reputation ledger: every point, with its reason, so trust is explainable — D17, D50 |

### Hazards

| Table | For |
| --- | --- |
| `hazards` | typed (16 keys), geometried (point / line / area, freeform or a shore band — D67), lifecycled by per-type decay and weather (D52, D56), authored per D51; identity across re-reports (D77–D80) |
| `hazardConfirmations` | the Waze-style votes — still there / gone / can't say — D52 |
| `bodyFeatures` | known seasonal hazards of a body — the ridge that forms off the same point every year; persistent, not decayed; when and by whom one was demoted (`demotedAt`, `demotedByUserId`), and Known features' corpus-wide tabs by `by_active_created` (B01-7d) — D53 |
| `hazardRecurrence` | precomputed cross-season recurrence: what was reported here, in how many of the last N winters; each member's first report (`memberReportedAt`), and Recurrence's read-only tabs by `by_suppressed`, `by_promoted` and `by_stale`, each read with a lower bound (B01-7d) — D77, D78 |
| `recurrenceQueue` | the recurrence job's scratch queue, one body per step — A05c §3.4 |
| `corpusPasses` | the Pre-Season Pass, one row per season: the record the yearly rollover gates on, its counts and its run — B01-7d, D328 |

### Tracks

| Table | For |
| --- | --- |
| `gpsActivities` | a recorded skate — ours (`native`), an imported GPX, or one a watch maker delivered (held for an invitation, its emailed map and one evening reminder, credited by `deviceModel`, its route kept only when it was on the ice) — resolved to the body it was on (D44), linked to a report, the substrate of the aggregate layer (D58) — Phase 08, B09 |
| `heldTrackTimes` | a held watch skate's time per track point, one row per skate kept with its track, for placing photos while its owner writes the report; deleted when the report is posted and with the skate — B09 §4.2 |
| `activityConnections` | a person's link to a provider, tokens included; Strava push today — D24 |
| `oauthStates` | short-lived OAuth `state` nonces — Phase 08; Google Photos' too, marked `consumedAt` rather than deleted while its pick is in flight — A10-8; a watch maker's, with a PKCE `codeVerifier` when its sign-in takes one — B09 §4.6 |
| `stravaInvites` | the Strava gate: who an admin invited to connect Strava while Strava caps the app at ten athletes; one row per invited person, erased with the account, exported as a date; goes when the gate does (`plans/backlog/partnerships.md`) — D481 |
| `watchInvites` | the watch makers' gate: who an admin invited to connect a maker that is by invitation; one row per person per maker, erased with the account, exported as a date; goes when no maker is by invitation — B09 §9 |
| `photoPickerSessions` | a web *From Google Photos* in flight: one Photos Picker session and its one-hour access token, no refresh token; deleted when done, swept past its hour, erased with the account — A10-8, D207 |

### Weather

| Table | For |
| --- | --- |
| `weatherCells` · `weatherCellSyncs` | the registry of the grid cells the corpus actually occupies, two tiers (browse / filter), and the memory of each tier's last materialization — D152, D161; since B01-8c each tier's size after its last complete walk and what that walk pruned (`cellCount`, `pruned`), so Machinery › Weather never counts the registry — D349 |
| `bodyWeatherCells` | which filter-tier cell each body and bay sits in — the reverse lookup discovery needs — D159 |
| `weatherDays` | daily observations — an **archive**, not a cache; lazily backfilled 92 days on first open — D153 |
| `weatherHours` | hourly, for the timeline chart only — A06h §4 |
| `weatherCellDigests` | one rolling digest per filter cell — what weather-first discovery reads, so it never scans the report table — D159, D165 |
| `weatherCache` | the per-window "weather since" reduction the strip and the decay multiplier read — Phase 10, D56 |
| `weatherForecastCache` | the short forward forecast for the drive decision — D140 |
| `weatherAlerts` | cached NWS active alerts — the advisory layer, never a physics input — D74 |
| `externalApiCalls` | outbound calls per provider per UTC day — the counter D158's paid-plan trigger reads; since B01-8e also ORS (`ors`), one per in-app drive-time request — D219, D358; since B01-8f the Cost Ledger's meters too: Resend (`resend`, one per accepted email), Fly (`fly`, machine ms per day in `quantity`) and R2 (`r2`, bytes stored, a day's reading in `quantity`), with `backfilled` marking the Fly backfill's share — D361; since B07-2 Geoapify (`geoapify`, one per address query sent) and ORS's walking directions (`ors-directions`, one per linked lot's walk routed; its own key, as ORS's quotas are per endpoint), and the day's row is what B07-2's ceilings read (`CEILINGS`), the crossing call scheduling staff's one alert |

### Notifications

| Table | For |
| --- | --- |
| `notifications` | the inbox — every type a person can hear about, read state, the thing it points at; whether a type may push is a property of the type (core's `NOTIFICATION_PUSHES`), and `support_email_received` — your email to support arrived, written only for a single matched account with a passed sender check — is in-app only: no push, no email, no target, and it holds nothing of the email or the ticket — D167, D432 |
| `notificationQueue` | the coalescing + settle queue: actor-triggered types wait 60 s and are re-checked at flush so a retracted thumb never sends — D169; a report notice re-reads its reports there too, so an edit that makes one thin throughout is followed — D502 |

### Moderation and operations

| Table | For |
| --- | --- |
| `contentFlags` | abuse and safety reports on any target; dedup per target *is* the corroboration count (A06f); corrections dedup per reason (D180); each names its subject — the person, or the author of the flagged content (D257) — D32 |
| `moderationActions` | the audit log: who did what, why — D37; an author's own takedown is `author_delete` — A10-3; an undo is a new row pointing at the one it undoes (`undoesActionId`) — D226 |
| `contentVerdicts` | a moderator's hide or remove on someone's content, kept with the person: standing until a moderator reverses it (restore, undo, overturn), never ended by the author's deletion; a standing verdict holds withdrawn content back from the 30-day erasure — staff-only, never reputation — D248 |
| `contentWithdrawals` | one row per item its author took back (deleted, or an alert retracted by its author), dropped by the eraser, with `held` — whether a moderator's decision stands on it — kept beside every verdict write; the record sheet's Deleted list and its exact count read the unheld rows (`lib/withdrawals`, the one writer) — staff-only — D282 |
| `erasureHolds` | one row per withdrawn item whose erasure clock a moderator's standing decision or an undecided flag has stopped (a Report, Post, comment, hazard or access alert; never a Post still waiting on its Reports): Machinery › Privacy's *Held back*, counted per kind. Written only by the clock's writer (`lib/eraseClock`), in the same transaction as the clock; nothing about a person — Ma284, D463 |
| `erasureHoldBackfill` | one row: where the `erasureHolds` backfill stands (its run, kind, cursor, totals) and `done`, which Privacy's *Held back* waits on before it draws a number — Ma284, D463 |
| `photoSettlements` | a photo settlement the erasure sweep owes: rows per erased item that carried photos (uploader + at most 500 photo ids, no content), written in the erasing transaction, deleted only after `settleStep` has finished with them — so a failed pass never leaves an erased item's photos behind — D248 |
| `photoSettlementQueue` | one row per uploader owed a photo settlement: their turn (`queuedAt`), their settlement's position (phase, cursor, the photo ids and debts it took on), and failed steps in a row (attempts, the error's class, `parkedAt` after three, cleared by any progress, retried daily: `lib/attempts`) — `erasure.settleOwed` walks it round robin, each step its own nested transaction, so one failing uploader never holds up another — D248 |
| `jobFailures` | a recurring job's failing work where the work has no row of its own (a weather cell, a body in a walk, a photo in the orphan walk, a hazard's weather, a state's NWS alerts, the season watch's tick): one row per (job, key) while it keeps failing — failures in a row, the last class (never a message), `parkedAt` after three unless the job is never parked — deleted by the first attempt that goes through (`lib/attempts`) — D258 |
| `jobPositions` | where a walk that laps its table is (the orphan-photo walk, the account finalize and redaction turns, the expired-export sweep): a position in its index, and for a chained lap the run that owns it and its lease — so a failing or kept item takes only its own turn — D258 |
| `auditSnapshots` | what an audited action replaced when it is too big for its row (a polygon, a weather grid, a merge's moved rows), read only by its undo — D226 |
| `contentRevisions` | what a Post or Report said before each author edit, for a moderator's comparison; the card shows only *Edited*; cleared with the words by the departed-user sweep — A10-3 |
| `supportTickets` | the support lane's tickets, one lane with three doors (D428): the app's form and Feedback button (`origin` absent or `app`; the filer's Clerk subject, and profile once made; the address resolved at send, never stored) and email (`origin: 'email'`: no `userId` or `clerkUserId`, since a sender is a hint and never an identity, D430; instead the sender's lowercased `fromEmail` — where every reply goes — `fromName`, `subject`, the DMARC result `emailAuth`, the opening `emailMessageId`, and `inboundCount`, the emails it has taken in). Every ticket row is app-sized: an emailed ticket's `body` is an opening excerpt cut to the app's 5,000 characters, and its full text is on its opening message (B06-2). Any ticket may carry a reply token (`threadToken`) and the chain of message ids seen on it (`emailReferences`): an emailed ticket's is minted when it is filed, an app ticket's in the claim of its first reply once email in is on (B06, answers out), stored once. Any ticket may also carry `lastInboundAt` and `lastInboundFiledAt` (when a person's newest emailed answer arrived, and when one was filed; never an auto-reply, a bounce or the opening email) and `lastReplyWrittenAt` (when the newest sent staff reply was written), which together say whether it waits on staff — never replied to, or answered since the newest sent reply (`lib/supportWaiting`); all three are optional, unindexed and read only on a row already read, filled for older rows by `supportWaitingBackfill` (B06, the first live delivery). The two email indexes are on optional fields, so they are read only with `eq` (`lib/supportLookups`). B06-7b adds, all optional and with no backfill: `lastBounceAt` (when the newest bounce of our reply was filed on it, unindexed; the row says "Our reply bounced" while it is the last word, D454), `erasingAt` (the time an admin pressed Erase on it — the conversation pressed, or, asked for on a confirmed sender, every one from its address — while its erase runs in passes: out of every list, refusing staff writes and mail, D453) with `by_erasing_at` for the daily clear's finish of a stopped press (read with both bounds), and `by_status_origin_auth` (`eq` on all three) for the Appeals lane's emailed appeals (D455). The legal hold adds `legalHold` (optional, no backfill: `'held'` while an admin keeps it for a legal reason, `'accountGone'` once the account it came from was deleted while it was kept, absent otherwise), with `by_from_email_hold_created` and `by_clerk_user_hold_created`, through which every erase door reads only the rows with no hold (`eq` on the address or subject and `eq(undefined)` on the hold, D458) — staff-only, PII — D37, D428–D431, D453–D455, D458 (B06) |
| `supportLegalHolds` | one row per legal hold placed on a support conversation (D458): the ticket, its `origin`, who placed it and when, the admin's note saying why (at most 500 characters, staff-only, never in the audit log; it may name who the conversation was with), when the account it came from was deleted while it was kept (`accountGoneAt`), and who lifted it and when (`liftedBy`, `liftedAt`, with `erasedOnLift` when lifting erased the conversation). Off the ticket row so the row stays app-sized. The current hold is read through `by_ticket_lifted` (`eq` on the ticket and `eq(undefined)` on the lift), the Machinery list and the purge through `by_lifted_at` — the standing holds with `eq(undefined)`, the lifted with `gte(0)`, each to its own bound, and the purge with both bounds (a row is cleared six years after its lift, by the daily clear-out). Kept past the conversation and the account by design — staff-only, PII — D458 (B06) |
| `supportMessages` | a staffer's note or email reply on a ticket — a note soft-removed by its undo, a reply sent only if it still settles at the end of its window (an app ticket's address resolved at send, and kept only on an answerable reply as `recipientEmail`, present exactly while the email may have reached them (recorded before it can leave, cleared when the send is known not to have left) — in the key form an account's address takes (`profileEmailKeyOf`: trimmed, lowercased, absent when it is not one plausible bare address), so an answer can be told from someone else's; beside it `recipientFixedAt`, the instant it was fixed for the send (the claim, the record before the email left, or the send's answer when it is the first to record an address or names another), written, kept and cleared with it, from which an answer that arrived later is read against it (a row without it reads its `createdAt`); indexed `by_ticket_fixed` (`ticketId`, `recipientFixedAt`) for the Inbox thread, whose window of the newest messages can cut away the reply an answer is read against, so a cut app thread reads the ticket's replies newest by that instant too — not sparse (every note, answer and unrecorded reply sits under `undefined`), so every range on it starts above zero, through `lib/supportLookups.repliesFixedNewest`; served by no read, exported nowhere, erased with the message; an emailed ticket's is its `fromEmail`, D431) — or an answer the person emailed in (`kind: 'inbound'`: no author, its sender, how it was matched, whether it was an auto-reply or a bounce, its own message id, a cut body, the attachments it listed and didn't keep (each image with `why`, `removed` for one a staff member deleted), the images it kept (`images`: each cleaned file's `emailImages` row, its storage id, the type its bytes are, size, cleaned name and picture size, and the facts its lane keeps of the photo, as its file claimed them and core checked them — support keeps `takenAt`, the camera's clock and its offset when known, served and exported; `position` is an optional field no lane stores yet — the storage id served by no read; since B06-6) and how many are still being kept (`imagesPending`), the sender check of the email it came from (`emailAuth`), when it arrived (`receivedAt`, copied from its ledger row at filing, which can trail it by hours: what its sender is read against, while thread order stays by `createdAt`; a row without it reads its `createdAt`); `opening` on the one that opened an emailed ticket, which holds its full text). Every stored message id is at most 255 characters. A note or reply always has its author (`insertStaffMessage`) — staff-only, PII — D284 (B01-5f), B06 |
| `supportInbound` | the ledger of email received at the support address: one row per email routed to support, written before its body is fetched — the provider's `emailId` (the retry key), when it arrived, the lowercased sender, its `Message-ID`, a reply token it carried (or that it carried our token tag with none in it, `strayTag`), how it ended (`pending`, `ticket`, `threaded`, `dropped` with a reason class) and the ticket it opened or joined, how many fetches it took, and how often a rate limit put the fetch off and in which generation of the fetch chain it is (`deferrals`, `fetchGen`), how many times it waited for its sender's older mail (`holds`, never indexed), and whether list mail opened its ticket (`listMail`, never indexed: only so many a day may). The caps count it through `by_from_received`, `by_ticket_received`, `by_token_received` (one token's day at accept, pending rows included, read with `eq` on the token) and `by_outcome_received` (the day's emailed tickets), and accept's own bound through `by_accepted_received` (`accepted: true` on every row accept wrote `pending`, read with `eq`); a sender's tokenless mail waits for their older pending mail through `by_from_received`; the chain match reads `by_message_id` on the id and sender together; the purge reads `by_received` with both bounds. Never a subject, a name or a body; purged 30 days on — PII — D431, D432 (B06) |
| `emailImages` | one row per image an email brought that might be kept, for every inbox that keeps them (each row's required `lane`, today only `'support'`; at most the lane's `perMessage`, five for support; B06-6, lane-neutral since 2026-12-14): written by the lane's filing in the message's transaction, under the message and its parent (`messageId`, `parentId`: typed ids, each a union of every lane's message or parent table from `lib/enums`' `EMAIL_IMAGE_LANE_TABLES` — support's message and ticket; `by_lane_message`), then claimed, fetched, cleaned of its metadata and stored one at a time by the keep run (`state`: `pending`, `storing` while a run holds it — `claimedAt`, and `scanFrom`, how far a dead claim's window of `_storage` has been searched — `kept` with its `storageId`, `keptAt` and `bytes`, or `notKept` with `why` and, for a cleaning's refusal, its rule — `detail`, one of core's `IMAGE_CLEAN_DETAILS`, checked at the write and served by no read); the email's `emailId`, `attachmentId`, the sender's `fromEmail` and the declared `filename`, `contentType` and `size` are kept for the run and the lane's day caps (`by_lane_kept`, `by_lane_from_kept`: on optional fields, so read only with a lower bound on `keptAt`). A `doomed` row is a tombstone (`erased`, no email facts, no message): a file owed a delete, carrying the file's `bytes` when the total counted it, and not due again for 1 min, 10 min, 1 h, then a day after each failed delete (`nextTryAt`, `tries`; `by_state_next`, read only with a lower bound on `nextTryAt`), so the nightly sweep never stalls behind a file that won't delete. A claim whose message was erased while a run held it stays `storing` with `erased: true` and nothing of the email on it, so its run, or the window search, still lets its file go, and is then deleted (2026-12-14). The cleaned file carries its row's tag in its content type, so a run that died leaves nothing a sweep can't find, and a photo's paths refuse a file carrying it; erased with its message (support's `eraseImagesOf`, the mechanism's `eraseImagesOfMessage`; every deleter of a message calls it, which `emailImageMessageDeleters` in `packages/guards` holds for every binding's `messageTable`); deleted by a staff member (`support.deleteImage`, 2026-12-14: its file let go, its row deleted, the image listed `removed` on its message in its place, audited as `delete_support_image`); swept daily (*Sweep emailed images*: dead claims, stale pending rows, due tombstones, and any kept, pending or not-kept row whose message is gone, paged over the whole table one page a pass) — staff-only, PII — B06-6 |
| `emailImageTotals` | one row per lane (`lane`, `by_lane`; lane-neutral since 2026-12-14): the `bytes` and `count` of that lane's kept image files in storage now, checked against the lane's ceiling (support's is core's `SUPPORT_IMAGE_BYTES_MAX`, 5 GiB, sized for the Professional plan's included file storage, 2026-12-14) before an image is kept. Added in the transaction that attaches a file, taken off in the one that really deletes it (a `doomed` tombstone keeps a counted file's bytes until then), clamped at zero with a warning; no row means nothing kept, and no backfill (2026-12-14). Its one reader and writer is `lib/emailImageTotals`, which a guard in `packages/guards` holds — counts only — B06-6 |
| `skatingGroups` | the skating groups Gli's member address belongs to (B08-3a): a name, the group's posting address (unique, `by_address`), its states, a dev-test flag and an `active` flag (never deleted, turned off instead); seeded from core's `SKATING_GROUPS`, edited by admins on Machinery › Notifications; read whole (at most 25) — D446, D452 |
| `groupMail` | the group archive (B08-3a): one row per email to `GROUP_MEMBER_EMAIL`, written at the webhook (`pending`, the Resend `emailId` its retry key, `by_email_id`) and filled by the fetch (`stored`) or given up (`failed` with a class), or past its group's day cap (at accept, or when its fetched headers move it into a group already at its cap) kept by its id alone (`capped`: no sender, no words); deleted by address, a tombstone (`deleted`: its id and time only, so a redelivery is a duplicate and never brings it back); a post Gli shared coming back through its group is a tombstone from the start, never counted toward a day's cap (B08-3b, D459); a rate-limited fetch's put-offs (`fetchGen`, `deferrals`, support's shape); `by_status_received` counts the mail still being fetched that a deletion by address waits on; the matched group and how (`listId`, `sender`, `recipient`), the `From` address and name, the original sender and its folded `senderKey` (`by_sender_status`: the deletion by address, which reads only `stored` and `failed` rows, never `pending` ones), the subject, the text and seven allowlisted headers, each capped by core (about 100 KB a row at most), or `tooLarge` with metadata only; admins only, read by no feature, cleared each July through `by_received`, tombstones included — PII — D447, D459 |
| `groupMailDays` | the archive's day counter: one row per UTC day and group (`null`: unmatched, `by_day_group`), its messages (moving with a cross-post), failed fetches, messages past that group's own day cap (each group and the unmatched have their own 300), and the cap's admission budget (`admitted`, spent at the webhook and never given back when a message moves; absent on older rows, read as the count); counts only, read 14 days at a time on Machinery › Notifications, cleared each July — D447 |
| `groupMailDeletes` | one row per deletion by address an admin pressed (B08-3a): when, how many it has deleted, how many messages from before it are still being fetched while it waits on them (`waiting`), and whether it's done; never the address (the audit row is on the admin's own record); cleared each July (`by_started`) — D447 |
| `groupShares` | one row per share of a post to the skating groups (B08-3b): its post and author (`by_post`, `by_author`), its status (`waiting`, then `sent`, `canceled` or `failed` with why), its US Eastern day (`by_author_day`: three posts a day, a canceled or failed one giving its slot back, 20 rows a day at most), `sendAfter` (ten minutes on) and the send's claim, attempts and time sent, the groups it went to and the reply address it carried (sent only), and each report's map PNG (`maps`, a `_storage` id each); a report's map deleted with its report, the row with its post and with its author's account, its maps first (a map storage won't delete stays listed, to be retried) — PII — D462, D461 |
| `inboxItems` | the Inbox's row: one per question a person filed — a flag target in a lane, a body's access reports, an ask and its siblings, a drawn body, a ticket — with its lane, tab, rank, the oldest member's filing time and, once decided, who decided what (the colleague lock, D283), and, on a ticket's item, its latest reopen with the decision that reopen cleared (`reopenedAt`, `priorDecidedAt`, which the depth rollup reads) and whether it waits on staff (`waiting`, B06); written only by `lib/inboxItems.ts` at the writes that file, withdraw or decide a member, with a drift repair; the support queue's counts (Metrics' Keeping up, the day and depth rollups) read a ticket's item rather than the ticket (`lib/supportItems`, B06) — B01 §12.8 (B01-5) |
| `inboxItemMembers` | the source rows an Inbox item holds (a flag, a request, a drawn body, a ticket), who filed each (D289) and which decision closed it, so an undo reopens exactly what one decision closed — B01-5 |
| `inboxCounts` | the Inbox's stored counts — each lane's and tab's open items, the decided total, and Support's open tickets that wait on staff (`waiting:support`, B06) — moved by the item writer with each row, so a count is the tally of the rows; the Overview's Inbox card reads them — B01-5 |
| `inboxJobRuns` | where the Inbox's chained jobs stand — the items backfill, the drift repair, the dev seed's clear: the phase, the cursor, whether it is done — B01-5 |
| `corpusTasks` | Corpus's task row: one per question a machine raised about a body — a `reason` task, one intake reason on one body (B01-7a), a `pair` task, two bodies that may be one, filed under the lesser id with the greater as `pairedWaterBodyId` (B01-7b, D320), a `refit` task, one chord bay under re-fit review, filed under its lake and filed and left by the bay's own sync (B01-7c, D324), or a season's Pre-Season Pass's `pattern` or `candidate` task, with its `season` and the opening's `linkedSubjectId`, filed by the pass's opening and moved after it only by the pass's own sync (B01-7d); in any lane but Place names and Known features (`CORPUS_TASK_ROW_LANES`) — with its lane, tab, rank, search text (what the library finds its body by, so a lane's search reads only the lane's tasks) and status (`open`, `decided` by a person, or `left` when the question went away), and once decided who, when, what and the decision's audit row; written only by `lib/corpusTasks.ts` — B01-7, D306 |
| `corpusTaskCounts` | Corpus's stored task counts — each lane's and tab's open tasks, and Place names' open rows (`open:placeNames`, moved by its own writer, B01-7c) — moved by the task writer with each row, so a count is the tally of the rows; Corpus's sidebar and the Overview's Corpus card read them — B01-7 |
| `corpusTaskJobRuns` | where the Corpus tasks' chained jobs stand — the backfill and the drift repair, from B01-7b the partner backfill and the orphan bays' measure, and from B01-7c the re-fits' backfill and Place names' count: the phase, the cursor, whether it is done — B01-7 |
| `metricSnapshots` | pre-aggregated numbers every `/admin` chart reads, one row per (metric, day) — charts never scan the corpus — 07-2 |
| `metricRollupLinks` | one link of one metrics rollup as it ran — 27 a run (28 with the R2 read), split by scan so each reads at most 16,000 documents and about half a transaction's bytes and index ranges at its caps (D405): nine for each of yesterday and today, seven for right now, the season walk, the ledger's months, the R2 read — keyed by its run's start: the metric rows it wrote, its capped scans and how many hit their cap, its fullest scan by kind, the metrics written from a short scan, a failure's class; counts and kinds only; kept 30 days, swept by *prune cron records* — B01-8h-1 (D399, D405) |

### The Cost Ledger

| Table | For |
| --- | --- |
| `ledgerInvoices` | a bill the founder typed: a provider from core's fixed list (or *Other*, named, tagged running or tooling), the first month it covers, how many months (spread evenly), integer cents, an optional number and note — no link, no file; soft-deleted for its undo; admins only — D360, D361, D363 (B01-8f) |
| `ledgerRates` | a meter's price (integer micro-dollars per unit) or free-tier limit (base units over its own period) from an effective UTC day: append-only versions, withdrawn only by an undo; none exists until the founder types one — D362, D227 (B01-8f) |
| `ledgerMonths` | each meter's UTC month rolled up from its `externalApiCalls` days (the days, total, busiest day, in integer base units) by a job the six-hourly metrics tick fans out, so the ledger prices a season from ≤ 60 rows; no dollars — D360 (B01-8f) |

---

## Relationships

- A **profile** authors reports, comments, hazards, bounties, ratings, flags, requests, and
  records tracks; favorites bodies and bays; holds tokens, connections, and prefs.
- A **water body** has cells, sub-areas (each with cells), put-ins, parking (via the join),
  access alerts and photos, features, recurrence, bathymetry coverage, imagery seasons, one
  weather cell per tier, and a standing. Reports, hazards, bounties, favorites, and tracks point at
  it — or at a bay, which is also a member of it.
- A **report** belongs to one body (+ any bays it touches via `reportSubAreas`), has photos,
  comments, ratings, an optional track, and bundles the hazards filed from the ice (D55).
- A **hazard** has confirmations, may be promoted to a body feature, and is matched to prior
  seasons' hazards by identity; its decay reads the body's weather.
- **Weather** hangs off cells, not bodies: a body → its cell → the cell's days, hours, digest.
- **Notifications** point at whatever they're about; the queue feeds the inbox; tokens deliver it.
- **Moderation** targets anything by (type, id); actions log every ruling.

---

## Vocabulary

The constants are code — `packages/core/src/types.ts` (`ICE_TYPES`, `SURFACE_TAGS`,
`HAZARD_TYPES`, `WATER_BODY_CLASSES`, `SKATE_QUALITIES`, `THICKNESS_METHODS`) and
`hazardDecay.ts` (`HAZARD_DECAY`, the per-type tiers) — and the UI labels sit beside them. What
this section keeps is **where the words came from and why they are what they are**.

**The terms are the community's.** Ice types and surface tags use the vocabulary of the Nordic
Skater reference sites, which the alpha crew uses colloquially, and were validated against 1,197
real posts from the regional groups (L5a, 2026-07-13): every ice type and surface tag in the list
appears in the corpus, `black_ice` and `snow_covered` dominate, and the corpus supplied the
hazard additions of 2026-07-21.

- **Ice types** (what the ice *is*): `black_ice` · `snow_ice` · `white_ice` · `gray_ice` ·
  `shell_ice` · `sandwich_ice` · `crust_ice` · `pack_ice` · `plate_ice` · `candled_ice`.
- **Surface tags** (how it *skates*): `glass` · `smooth` · `rough` · `bumpy` · `orange_peel` ·
  `rubble` · `cracked_surface` · `snow_covered` · `drifted` · `slushy` · `wet` · `overflow` ·
  `frozen_chop` · `windswept`.
- **Skate quality**: `great` · `good` · `fair` · `poor` — the coarse rating alongside the tags
  (both kept, D25). **Suitability** (D190, the second axis of *How was it?*): `dont_go` ·
  `experienced_only` · `not_for_beginners` · `beginner_friendly` — "don't go" lives here, never at
  the bottom of the quality scale. **Thickness method**: `measured` · `estimated` · `poke`, and
  the estimate is lower-trust by construction; a `poke` keeps its count and the skater's own inch
  guess separately (D195). **Thickness scope**: `everywhere_tested` · `at_spot`.
- **How it was seen** (D191, `OBSERVED_FROM`): `on_ice` · `shore` · `secondhand` — provenance the
  reader sees, never a report kind. **Sighting** (D189, located by D210 — `reports.sightings`, a
  list like the chips): `open` · `skim` · `frozen` · `snow_covered`; any from shore or secondhand,
  and from the ice only one whose `where` names a part of the body the author did not skate. **End-time precision** (D192): `gps` · `minute` · `half_hour` — no
  part-of-day value on purpose.
- **Snow** (D194): coverage `none` · `patches` · `lanes` · `mostly` · `everywhere`; impediment
  `didnt_matter` · `slowed_me` · `avoided_areas`; drifts `none` · `avoidable` · `everywhere`; plus
  a depth and `plowedPath`. The corpus talks about snow as coverage and whether it mattered far
  more than as a depth.
- **`where`** (D193): an extent `whole` · `mostly` · `large_areas` · `patches` (most to least;
  `large_areas` is D209), a bay, a sector, a tap — composed.
  Sectors: `N` · `NE` · `E` · `SE` · `S` · `SW` · `W` · `NW` · `middle` (the nine that partition
  the outline) · `near_shore` (a ring, overlapping them) · `head` · `mouth` (bay-relative, legal
  only with a bay). Kinds for display: `whole` · `subArea` · `sector` · `point`.
- **Access conditions** (D197, `ACCESS_CONDITION_REASONS`): `icy_lot` · `mud_at_launch` ·
  `plank_needed` · `walk_in` · `plowed_trail` · `snowed_in` — a **separate set** from the blocker
  reasons (`road_closed` · `gate_locked` · `not_plowed` · `lot_full` · `private_no_access` ·
  `other`) on the same `accessAlerts` row; a condition never demotes a launch.
- **Water body class** (stored): `lakePond` · `reservoir` · `bay` · `river` · `wetland` ·
  `unclassified` — the D109 vocabulary; the earlier eight-value list (`lake`, `pond`, `stream`,
  `marsh`, `other`…) was migrated one-way, and `lake` + `pond` → `lakePond` was its only lossy
  step. Skaters can pick five of the six; `unclassified` is the corpus admitting it doesn't know.
- **Hazard types — exactly one per hazard, 17 canonical keys**, each with a decay tier in
  `HAZARD_DECAY` (calibration in
  [`research/hazard-decay-calibration-and-behavior.md`](./research/hazard-decay-calibration-and-behavior.md)):
  `open_water` · `thin_ice` · `overflow_slush` · `drain_hole` · `wind_hole` · `slush_hole` ·
  `thawed_rotten` · `ridge_crossing` · `wet_crack` · `drilled_hole` · `shell_area` ·
  `air_pockets` (D208) · `pressure_ridge` · `ice_heave` · `spring_current` · `gas_hole` · `reef_hole`.
  - **Canonicalized 2026-07-21 (09a):** the earlier enum stored slash-pairs as separate keys
    (`open_water` *and* `lead`, `ice_heave` *and* `buckling`, `inlet_outlet_current` *and*
    `spring`), so `Record<HazardType, HazardDecay>` couldn't typecheck and two keys could disagree
    about their own tier. Each pair is one key with a two-part label; the alias lives in the UI.
  - Terms worth knowing: `wet_crack` is a *working* crack (dry cracks are normal); `drilled_hole`
    is man-made only (augers re-skin overnight and stay weak for days); `thawed_rotten` is the
    thawed *zone* — about half of ice fatalities involve thaw — and **cold weather must not
    auto-heal it** (the overnight-skin trap; shortest decay of all); `gas_hole` and `reef_hole`
    recur at the same spot every year, so they're the natural `bodyFeatures` candidates (D53);
    `ridge_crossing` is a *passage* marker that reuses the hazard machinery but renders as
    positive-but-cautious (*still crossable / dicey now / ridge closed*), and is the most volatile
    thing on the map; `air_pockets` is air trapped under the sheet at freeze-up — distinct from
    `shell_area`, the drained-puddle crust after a thaw — and since air insulates, **cold weather
    earns it no faster fade**, while a thaw keeps its warning up (`insulated`, D208).
- **Standing**: `active` · `dormant` · `removed` · `unlisted` (`STANDINGS`, D176), with dormancy
  and removal reasons alongside.

---

## Derived, not stored

Values the app shows that no table holds raw — each computed at read time from the tables above,
so they can't go stale:

- **Minor status** from `dateOfBirth` (D41); the 18th birthday needs no job.
- **Standing** from four fields in one order (`standingOf`, D176).
- **Trust class** — the cosmetic chip, never the number — from reputation points
  (`trustClassFor`, D50); the number itself is a sum over `pointEvents`.
- **Drive-time band** (`30 | 60 | 90 | null`) by point-in-polygon against the profile's cached
  isochrones (D18); notification fan-out is the reverse walk, paged and scheduled (A01).
- **Display score and minimum visible zoom** from area, boost and the access verdict (A06c §4.2,
  A06f) — the prominence ladder, clamped.
- **Hazard confidence** from the last confirmation, the type's decay curve, and the body's
  weather since (D15, D52, D56) — never to zero (D3).
- **Weather since** — the one reducer over `weatherDays` / `weatherCache` that the strip, the
  decay multiplier, the bounty gate and the contradiction signal all read
  ([`docs/weather-since.md`](../docs/weather-since.md)).
- **Derived put-in markers** — clustered report points, snapped to shore, merged with official
  put-ins minus hidden ones (Phase 04, A09).
- **Latest** — global, newest event first, distance-weighted from home; a block de-emphasizes,
  never hides (D165, D3).
- **Corroboration** — reports on the same body in a window whose ice descriptors agree; no
  stored edges (D50). **Contradiction** is a signal, never a subtraction.

---

## Modeling rules that bite

The ones this schema learned the hard way; each has a longer story in the phase doc it came from.

- **Spatial reads walk our own cell index** (`*Cells` tables), never a component — the geospatial
  component's reads scaled with result size and one load read 105 GB (A01, A06d). **Bound every
  corpus-wide read** at the write or the query, and pass `marginMeters` to `listedBodiesNearCoord`.
- **An index on an optional field is not sparse**: `undefined` sorts first, so a bare `lte()`
  range matches every row lacking the field. Filter the presence explicitly.
- **Schema changes go widen → deploy → backfill → narrow** — a push validates existing rows.
  Field names are ASCII.
- **Convex can't index an array**, so a many-to-many gets a join table (`reportSubAreas`,
  `parkingAreaBodies`, `bodyWeatherCells`) — and the join is written in the same mutation as the
  array, or they drift.
- **Precompute what discovery reads** (`weatherCellDigests`, `hazardRecurrence`,
  `metricSnapshots`); a query that scans the report table to answer a filter is the read-path
  failure this repo has had twice.
- **Archive vs. cache is a decision, not a name**: `weatherDays` is kept forever and backfilled;
  `weatherCache` expires. Say which in the docblock.
- **Append-only event tables keep the negative cases** (`bountyGateEvents` records the refusals;
  the gate had to stop throwing for that to be possible) — you can't analyze what you discarded.
- **Merges tombstone, imports never delete**: a duplicate becomes `mergedIntoId`, and a separate
  explicit step moves reports, tracks, favorites and hazards to the survivor.
- **Offline drafts are the client's** (`expo-sqlite`), idempotency-keyed; the server sees a report
  once, however many times the flush retries (D9, D30).
- **Chips are read through the accessor, never the array** (`iceTypeKeys` / `surfaceTagKeys`, A10):
  `iceTypes` and `surfaceTags` are located objects, the mutation args still accept the bare key
  from an un-updated client, and a reader that maps the array itself is the one that breaks when
  the shape moves again. A reader that *should* see the `where` is findable by the accessor it
  bypasses.

*Every modeling question the original draft listed as open has been decided; the decisions are the
`D#`s cited above. Product-level open questions are [`02-open-questions.md`](./02-open-questions.md).*
