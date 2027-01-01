# Phase B07 — The web launch: production, kept apart from dev, without paying twice

*The web app opens to the public at `skate.report` on its own production backend, and dev keeps
working beside it without a second set of crons, fetches or curation.*

> **Status:** scoped 2026-12-13; brought up to date with the code and the founder's rulings on
> 2026-12-17, when the build started (B07-1). The founder's rulings are in §1 and his answers in
> §12. D464–D468 are minted here (§11), with amendments to D311 and D447. The phone app is deferred
> to early 2027 and nothing here changes how it builds or ships (Phase B02 keeps that scope,
> unpushed). Phases B06 (support email) and B08 (email and group sharing) are complete and took
> parts of this plan: §8 is B08's, and B08 §15 is the code emails' cutover.

Sources read on 2026-12-17, against `main` at `06f921a95`: `CLAUDE.md`, `plans/README.md`, this plan
as scoped, the roadmap's template and its B06, B07 and B08 entries, B08 §4, §6, §9, §10 and §15–§17,
D311, D444, D446, D447, D448, D451, D452, D458 and D463, `docs/deployment-and-release.md`,
`plans/05-accounts-and-credentials.md` § 2a, `backlog/admin-console-backlog.md` and the B01
register's matching rows, `PRIVACY.md`, PR #264's deploy note, and in the code `schema.ts` (dumped
through its own validators), `cronJobs.ts` (the registry, loaded), `lib/deployment.ts` and its
readers, `lib/hudMail.ts`, `lib/groupShares.ts`, `core/src/groupShare.ts`, `lib/seedPeople.ts`,
`importRuns.ts`, `machineryGroups.ts`, `groupReply.ts`, `support.ts`, `waterBodies.ts`
(`SUMMARY_BACKFILL_CAMPAIGN`), `erasureHolds.ts`, `auditLinks.ts`, `ledger.ts`, `convex.json`,
`packages/convex/scripts/link-external-packages.mjs`, `convexExternalPackages.test.ts`,
`.github/workflows/ci.yml`, `apps/web/vercel.json`, `apps/web/src/lib/featureFlags.ts` and the web
routes. The table map, the census and the seed rehearsal of 2026-12-15 are the governor's prep work,
outside the repo; §2.2 records what they measured.

### What changed on 2026-12-17

- **The seed is proven** (§2.2): a filtered snapshot ZIP imports with ids intact, on two throwaway
  cloud deployments (2026-12-15). The fallback stays in the runbook only.
- **A fourth ruling, *seed-only*** (carried once, never refreshed), for tables that mix staff
  curation with rows dev keeps of its own (§2.1). The schema holds 153 tables, not "about 150".
- **Only the founder's profile carries.** Matt signs up fresh; other staff accounts' actor ids
  re-point to the founder (§2.4). This replaces "the founder's and Matt's rows carry".
- **The group archive carries once** (§2.5): the one exception to "people's content never
  crosses", ruled by the founder 2026-12-17.
- **Dev keeps its keys,** reversing "dev never holds the keys": its own R2 bucket and Fly app, and a
  guard that refuses production's names off a deployment that writes shared data (§2.3).
- **Dev writes the shared data until the cutover** (the governor's ruling, closing a gap the build
  found): a deployment writes shared data on `production`, or on `dev` with `DEV_WRITES_SHARED_DATA`
  exactly `until-cutover`; only the production-only crons and production's names read it. Set on dev
  before B07-1a merges, unset at the cutover, its code deleted in the last PR (§2.3, §3, §14).
- **Dev keeps its address,** `skating-app-eight.vercel.app`, on one Vercel project; there is no
  `dev.skate.report` (§3.5, §4).
- **The refresh is a console button that starts a GitHub workflow** (§5), in B07-5.
- **`cronDayCounts` and `geometryWalks` are live tables** since #266; the cutover's clean-up deletes
  only `bodyGeoIndexState` and `follows` and the dead components `geospatial` and `adminAreasGeo`.
- **The seed runs before the first deploy** (§3).
- **Paid plans are in place:** Convex Professional (one team for dev and prod, the founder
  2026-12-14), Clerk Pro (2026-12-16), Resend Pro (2026-12-14), Vercel Pro (2026-12-15).
- **Sign-in codes are B08's and done** (#256, D444, D448); §8 points there.
- **GDPR is supported up front:** consent asked after sign-in, PostHog off until yes (§7.2).
- **Limits** gain global ceilings and the paths the first audit missed (§6).
- **The slicing is six PRs** (§14): B07-1 split in two the same day, the foundations (B07-1a) and
  the data tools (B07-1b).
- **The two questions of 2026-12-17 are ruled** (the founder, A on each): the group archive carries
  once (§2.5), and the privacy notice names it (§7.2, D447 amended).

---

## §1 — What the founder ruled

- **Web first.** The web app launches now; the phone app waits for the new year.
- **Name and domain.** The app is Gli, at `skate.report`, whose DNS stays on Vercel. The apex is
  the site's address and `www.skate.report` redirects to it (2026-12-18, §12).
- **One writer.** Production alone fetches, cuts and curates; dev is refreshed from it (§2).
- **Production is seeded from a dev snapshot** of chosen tables, and is the only curator after.
- **Paid plans,** all in place: Convex Professional (dev and prod are one team), Clerk Pro, Resend
  Pro (received mail counts against the free cap; drop back only if inbound is turned off), and
  Vercel Pro (2026-12-15, a $200 spend budget that pauses).
- **Open signup** from the first day.
- **The home page** is a simple branded page with sign-in on it. The founder's designs aren't ready
  (2026-12-17), so B07-3 ships a small placeholder of our own and the design thread replaces it.
- **Tiles** move to `gliapp.co` on Cloudflare (for example `tiles.gliapp.co`).
- **Deploys.** Production by an approved GitHub workflow; dev automatically on merge to `main`.
- **One Vercel project** (2026-12-15): the production branch `production`, moved only by the
  approved workflow; `main` the preview branch that serves dev at `skating-app-eight.vercel.app`.
  The founder confirmed the Preview environment takes a Git Branch field.
- **Dev keeps Fly and R2 for testing,** on its own bucket and its own Fly app (2026-12-15).
- **Branded sign-in codes** at launch, built by B08 (D444).
- **GDPR supported up front** (2026-12-15): Swedish and Norwegian users are expected, and nothing
  important may break when a person refuses analytics. Consent is asked after sign-in, with a
  Settings switch, and PostHog stays off until yes. PostHog stays in the US; the PostHog and Sentry
  agreements are accepted and IP storage is off on both. The privacy contact stays
  `support@skate.report`.
- **Legal.** Launch without the lawyer review (Q10 stays open); the terms and privacy notice were
  revised for launch on 2026-12-13.
- **Staff.** The founder's dev profile carries; Matt signs up fresh on production and is made admin
  from the console. Production usernames: the founder's is `teagan`; Matt's is taken as input on
  cutover day.
- **The group archive** carries into production once, with the seed (2026-12-17, §2.5).
- **Web push** is the first follow-up after launch, not part of it.

## §2 — One writer, shared outputs

The cost the founder wants to avoid is running every fetch, cut and curation twice. The design:

- **Files** (basemap, bathymetry, imagery frames and their indexes) live once in R2 and are read
  by URL from both environments. Production writes them; dev writes only its own test bucket.
- **Derived rows** (the corpus, the weather archive, imagery bookkeeping) are written by
  production alone. Dev gets them by the refresh (§5).
- **People's content never crosses.** Reports, photos, profiles, tickets and consent records stay
  in the environment they were made in. The one exception is the group archive, carried once
  (§2.5).
- **Curation happens on production only** once it exists. A refresh overwrites dev's copy.

### §2.1 — The table ruling

Every table in `schema.ts` (153 on 2026-12-17) gets one ruling, recorded in code beside the schema
(`tableRulings.ts`) and held by a type check and a test, so a new table can't ship without one:

- **carry**: derived or curated; seeded into production and refreshed into dev.
- **seed-only**: carried once at the seed, never refreshed. For tables that hold staff curation
  beside rows dev keeps of its own: a refresh replaces a whole table, so it would delete them.
- **rebuild**: not copied at the seed; refilled by its own job. Four are in the refresh set anyway
  (the weather caches, NWS alerts and the imagery index's unreadable list), since the founder wants
  dev's weather and imagery from production.
- **leave**: people's content and anything that is this deployment's own; never copied.

Tables on dev that are no longer in the schema are deleted before the snapshot (§3.2), not ruled.

| Ruling | Tables (2026-12-17) |
|---|---|
| carry | 59: the corpus and its derived tables, bays, landmarks, place names, put-ins and lots, admin areas, geometry facts, bathymetry coverage, the season watch and imagery bookkeeping, import runs, the ledger's invoices, rates and months, the weather archive and registry, and `lotLinkHolds` (#268) |
| seed-only | 9: `profiles` (the founder's row), `moderationActions`, `auditSnapshots`, `auditBodyLinks`, `waterBodyRequests` (`origin: seed` rows), `externalApiCalls`, and the group archive's `skatingGroups` (real groups only), `groupMail` and `groupMailDays` (§2.5) |
| rebuild | 7: `bodySummaryRefreshes`, `imageryUnreadable`, `weatherAlerts`, `weatherCache`, `weatherForecastCache`, and (D510) `nwsZones`, `nwsZoneShapes` |
| leave | 80: every person's table, every table of this deployment's machinery, and eleven tables added since the rehearsal that hold people's data or this deployment's state: `authEmails`, `sentEmails`, `emailImages`, `emailImageTotals`, `erasureHolds`, `erasureHoldBackfill`, `groupShares`, `groupMailDeletes`, `supportLegalHolds`, `cronDayCounts`, `geometryWalks` |

**Row rules.** Each applies at the seed alone, or at the seed and on every refresh; a refresh copies
every other carry table whole. The rulings say which (`rows.on`, `transform.on`), and a rule that
reads what only the seed knows throws on a refresh rather than dropping every row.

- `profiles`: the founder's row only, scrubbed (§2.4).
- `moderationActions`: rows whose `targetType` is a corpus or ledger target (`waterbody`,
  `waterBodySubArea`, `bodyFeature`, `bodyLandmark`, `corpusPlaceName`, `corpusTask`, `putIn`,
  `parkingArea`, `imagerySeason`, `importRun`, `ledgerInvoice`, `ledgerRate`), not `via: seed-inbox`
  and not acted by an Inbox-seed profile; and `skatingGroup` rows whose group carries (§2.5). Every
  people target (`report`, `post`, `comment`, `photo`, `user`, `contentFlag`, `hazard`,
  `hazardRecurrence`, `accessAlert`, `waterBodyRequest`, `supportTicket`) and `cronJob` stays. So
  does every audit row about a row the seed drops, in any table an audit row can target: a pass
  task, a place name on a dropped drawing, a derived put-in, the dropped backfill run, a dropped
  drawing and its bays and features. The filter derives that set from the row rules, cascades and
  dropping transforms themselves (`AUDIT_TARGET_TABLES`), so a new rule can't miss it.
- `auditSnapshots` and `auditBodyLinks`: rows whose `actionId` carries; never a body merge's change
  set (it holds copies of moved reports, favorites, hazards and asks). A pre-seed merge then can't be
  undone on production, and its undo refuses with the existing `PREDATES` error.
- `waterBodyRequests`: `origin: seed` rows only (machine-found bay asks filed in a staffer's name).
- `waterBodies`, **at the seed and on every refresh** (D464): no `source: user` body drawn by anyone
  but carried staff, accepted into the corpus or not. A person's drawing is a shape from their GPS
  path, the name they typed, and who drew it. Carried staff are the founder and the re-pointed staff
  at the seed (on 2026-12-15 all nine drawings on dev were Inbox-seed fakes), and on a refresh the
  production staff the workflow names with `--staff`. With a drawing go its bays and every row that
  names either at the top level (`waterBodyId`, `subAreaId`); a put-in keeps its body's place and
  loses only the bay. One row rule, `noForeignDrawnBodies`, so a founder's ruling otherwise is one
  switch.
- **Nothing that crosses names a row that didn't**, at the seed and on every refresh alike (ruled
  2026-12-17, `ON_A_DROPPED_ROW` in the rulings, `references.ts` in the filter). A reference to any
  dropped row deeper than the cascade's top-level fields is treated one of two ways. *The row goes*:
  a geo link whose neighbor is gone, a duplicate-pair task whose second body is gone (the Corpus
  queue's counts lose it), a lot-link hold on a put-in that is gone, a dormant-list page whose run is
  gone. *The list loses the whole entry*, with anything it copied from the dropped row: a geo fact's
  neighbor (its name and ring with it), a bay holder, a duplicate partner and its evidence, a name
  list's landmark or bay, a mark-queue box (the drawing's padded extent), and a place name's
  candidate with its label. Where the app has a writer that removes the same thing, the list is left
  as that writer leaves it: a body left with no duplicate partner loses the list and reads
  `dedupStatus: clean` unless it is merged (`clearDuplicateFlag`), and a place name left with no
  candidate loses the list and its labels and stays, open or decided (the corpus loader). Each is
  counted by the entries it lost.
- **A refresh is never stopped for good by a row a person makes on production.** It runs unattended
  in a workflow, so every reference it judges has a treatment (`references.test.ts` holds the rulings
  to that, so a new schema field can't reopen it). These apply on a refresh alone: *the row goes* for a
  body or landmark merged into one that stays behind (`waterBodies.mergedIntoId`,
  `bodyLandmarks.mergedIntoId`: a tombstone would point at nothing on dev; read to a fixed point, so
  a chain of merges goes whole, with whatever names the merged body), a place name placed by such a
  landmark (`corpusPlaceNames.landmarkId`) and a run whose parent stays behind
  (`importRuns.parentRunId`); *the list loses the entry* in the season watch's roster
  (`seasonWatchSettings` sentinels and pinned), its records (`imageryIngestSeasons` and its
  superseded copies: sentinels, opening, nudge sites, frozen, queued mail, at any depth) and the July
  pass's going-dormant list (`rolloverDormantPages.entries`). A record's counts beside its lists
  (sites sampled, "out of how many") stay as recorded.
- **At the seed each of those stops the run**, each named with its table, field, count and what to do: on
  dev, unmerge the body, or take the site off the season watch (Seasons › Settings), or carry the
  drawing (`--repoint` its drawer, if staff drew it); where nothing on dev can settle it (a record, an
  older settings version, a run's lineage), `--clean-references` on both the census and the seed
  treats each as a refresh does, counted. A reference the rulings treat nowhere says a ruling is
  owed. At the seed, an audit row whose metadata or snapshot names a dropped row stays on dev with
  its snapshots and links, since a snapshot is a copy of what it was about.
- **What else could carry a dropped drawing's content** was checked table by table (2026-12-17):
  catalog ids (`absorbedFeatures`, `duplicateOf`) and claims hold no drawing; a pair task's search
  text holds both names, and the pair goes; the Bodies library, map rows, pins and summaries are
  per body and cascade; `regionStats` and `weatherCells.bodyCount` hold counts only. None else
  holds a copy.
  Clearing the Inbox seed on dev before the snapshot (§3.2) does the seed's share through the app's
  own writers; the filter checks it.
- `putIns`, at the seed and on every refresh: not the legacy `source: derived` + `status: visible`
  rows (none on 2026-12-15).
- `corpusTasks`, at the seed and on every refresh: not the Pre-Season Pass's `pattern` and
  `candidate` tasks (they stay with `hazardRecurrence` and `corpusPasses`, which are leave). On dev,
  `import --replace` deletes dev's own pass tasks with the rest of `corpusTasks`, so after a refresh
  dev's pass holds counts and no tasks (§5).

**Transforms:**

- `importRuns`, on the seed and every refresh: drop the `body-summary-refresh-backfill` run
  (`SUMMARY_BACKFILL_CAMPAIGN`). Its `succeeded` row tells the hourly tick that the full summary walk
  is done, so carrying it would stop each deployment's own walk. Shorten a laptop home path to `~`
  in every text a run kept: its stages (command, input, output, detail), notes, failures and error.
- `corpusTaskJobRuns`, on the seed and every refresh: set `cursor` to null on any row with `done:
  false`. A pagination cursor belongs to one deployment; the rehearsal's carried one threw "Failed
  to parse cursor" in the repair cron on both sides.
- `putIns`, on the seed and every refresh: `subAreaId` cleared where it names a bay that didn't
  carry (one on 2026-12-15, an Inbox-seed bay), and `originReportId` always cleared. A moderator's
  suppression of a legacy marker (`source: derived`, `status: hidden`) crosses with its coordinate,
  which is the suppression, and the moderator's id; the report it came from stays.
- `bodyLibraryCounts`, on the seed and every refresh: each count less the dropped drawings' share
  (their library rows' footprint, by the library's own `footprintOf` and count addresses); a count
  left at zero goes. No job recounts the tallies from scratch (each write moves them by its own
  delta, and `repairDrift` doesn't fix an overcount), so the filter makes them right as they cross.

Decided on the table map's evidence, and recorded in D464: imagery attempts and import runs carry
(their log lines in `runEvents` stay); the ledger's invoices, rates and months carry, and the usage
meters (`externalApiCalls`) carry once; known features, put-ins and lots carry; access alerts,
recurrence decisions and the Pre-Season Pass stay (July's pass rebuilds them from production's own
hazards).

### §2.2 — The proof (2026-12-15)

Neither `convex export` nor `convex import` filters by table, so the seed edits the snapshot ZIP:
it drops or filters documents per §2.1, keeps the full `_tables` list (so production's table numbers
are dev's), and imports that ZIP into the empty production deployment. Convex calls the ZIP's layout
undocumented, so the runbook keeps a fallback (§3.3). The rehearsal ran on two throwaway cloud
deployments in the same Convex project, from a read-only snapshot export of dev:

- **The export** of dev took two minutes (05:18:45 to 05:20:47 UTC).
- **The seed:** the filtered ZIP added 595,684 documents to an empty deployment. Ids and creation
  times came through byte-identical. The first deploy afterward took 2.94 minutes and validated
  every carried row against the schema.
- **A full import** into the second deployment added 1,703,784 documents in 443 s; its deploy took
  4.16 minutes. `weatherDays` (128,786 rows, 110 MB) is the largest table, `waterBodies` (97 MB)
  the next.
- **The refresh:** a ZIP of only the refresh set, imported with `--replace`, added 548,369
  documents. All 63 refreshed tables then matched the source in ids, creation times, content and
  table numbers.
- **What a refresh deletes on dev:** rows dev made itself in a refreshed table (on the rehearsal, 9
  drawn bodies and their derived rows), which leaves dev's own reports, favorites and audit rows
  pointing at nothing. Dev's readers must tolerate a missing body or actor; the console page warns
  (§5). Since B07-1b's review, production's own people's drawings don't come either (§2.1).
- **Table numbers:** a table that exists on one side only collides by number with a different table
  on the other ("New table … has IDs that conflict with existing table …"), and the import stops. So
  dev's orphans are deleted before the snapshot, and each refresh stops and names any dev table that
  must go first.
- **The data sync endpoint** (`/api/v1/data/sync`, one table at a time, with a key) read
  `weatherDays` whole, and its rows imported into the second deployment: the refresh's read path.
- **Post-refresh rebuild times** on the second deployment: `waterBodies:backfillCells` 584 s (250
  pages, 24,961 bodies), `waterBodies:sweepAllBodySummaries` 20 s, `corpusTaskJobs:repair` under 1 s
  once the cursor was cleared, `bodyLibrary:backfillAll` 1,628 s wall (its chain), and
  `bodyLibrary:repairDrift` under 1 s. On the seeded deployment, `bodyGeo:backfillMapRows` started
  under two minutes before `backfillCells` did.
- **A full prune page** of the weather cache (500 rows) took at most 103 ms of user time and 437 ms
  of execution on Convex's own servers (Ma178).
- **Dangling after the filter:** 2 `bodyGeoFacts.neighbors[].waterBodyId`, 2
  `bodyGeoLinks.neighborId`, 1 `putIns.subAreaId` and 3 `waterBodySubAreaCells.subAreaId`, all naming
  Inbox-seed rows. Clearing the Inbox seed on dev first (§3.2) removes them at the source.
- **The read key:** a key holding only `deployment:data:view` reads the data sync endpoint, component
  tables too (about 10,000 rows a second). Asking it for the table numbers (`getTableMapping`) was not
  tried, so the refresh never asks production for them (§5).

**The filter in the repo, proven again** (B07-1b, 2026-12-17, `scripts/deployment-data`). The
rehearsal's scripts were rebuilt as one package and proven on throwaway local backends only, from
fixtures, never against dev or production:

- **The seed** of a local export: imported into an empty backend, the schema pushed over it, and
  `verify` found all 153 tables equal. At 113 MB the seed took 3 s and 212 MB of memory; import, push
  and verify 13 s and 238 MB.
- **The refresh** of the 63 tables, read through the sync endpoint into a ZIP and imported with
  `--replace` into a second backend: every table equal, the seed-only tables untouched. At 113 MB it
  took 14 s and 758 MB.
- **Numbers on the wire:** an export writes a float as `2.0` and an integer as `2`, and the import
  reads a bare `2` as an integer, which a float field refuses. Rows cross as written, never
  re-serialized.
- **Table numbers:** `import --replace` moves a table whose number differs to the incoming number and
  keeps its ids. Only an incoming number that belongs to *another* table on the target stops a run,
  and the filter names both before the import does.
- **The review round's proof** (the same day, after an independent review of the filter): a fixture
  built to be unkind (pass tasks, a place name on a skater's drawing, a derived put-in, the backfill
  run, and a drawing staff had accepted, each with audit rows; a chunked audit snapshot naming a
  re-pointed staffer; library counts that included the drawing; the founder's group-reply, lapse and
  reconcile state; home paths in a run's notes, failures and error), loaded into a local backend and
  exported. The census came back clean, and the seed kept 42 of 81 rows: none of the six actions
  about dropped rows nor their snapshots and links, 24 library counts moved or dropped, the chunked snapshot re-pointed inside its
  part. Imported into an empty backend with the schema pushed over it, all 153 tables verified
  equal. Snapshots with every §3.2 condition, or with an id cut across two parts, stopped in one
  message. A refresh of the 63 tables from a schema-valid copy of the fixture with `--staff` left
  the skater's drawing and its bay, rows, pass tasks and derived marker on production, and imported
  with `--replace` into the seeded backend, where all 63 verified equal to the ZIP and the six
  seed-only tables were untouched.
- **Staff a refresh names:** after a refresh, dev's corpus, imagery, run and ledger rows can name
  production's staff, whose profiles dev doesn't hold. Every reader of those fields shows no one,
  *Someone*, or the day alone rather than throwing; the two that showed an empty name (the Imagery
  head's *Started by*, and the person on a run marked failed or held) say so in words since B07-1b.

### §2.3 — The tier, the off-switch, and dev's own names

- **A tier variable.** Each deployment states its tier (`DEPLOYMENT_TIER`, `production` or `dev`),
  replacing the URL check in `lib/deployment.ts`, its one reader. The host is a contradiction check,
  never the answer: `production` stated on dev's own host, or `dev` on production's, is refused
  loudly and read as no tier, logged once by the variable's name, never its value. A function that
  needs to know and can't tell fails toward dev, as below.
- **Its readers, and which way each fails.** Today the URL check fails toward production: any
  deployment that isn't exactly dev's host (production, a rehearsal's throwaway deployment, a local
  backend) sends real group posts and unmarked mail. Under the tier variable, only an explicit
  `production` counts as production:
  - `lib/hudMail.ts` (the `[DEV]` subject, the banner, the `+dev` reply addresses): an unknown tier
    marks the mail as dev's. It never skips the mark.
  - `lib/groupShares.ts` (dev shares to test groups only, through `shareGroupsFor`'s `dev` flag): an
    unknown tier shares to test groups only, or refuses. It never sends to a real group.
  - `lib/seedPeople.ts` (the Inbox seed refuses off dev): runs only on an explicit `dev`.
  - The run rows' `isProd` is stamped by `importRuns.start` alone, from the tier: `true` only on an
    explicit `production`. A caller's own `isProd` (the ETL's flag, an older laptop) is accepted
    and ignored; `standing.ts`, `regionStats.ts` and `waterBodies.ts` no longer send one.
  - The production-only crons (below), and production's bucket and Fly app names, are allowed only
    where the deployment **writes shared data** (next).
- **Which deployment writes shared data** (the governor's ruling, 2026-12-17, closing a gap: dev
  writes the shared data today, and must go on doing so until production takes over). A deployment
  writes shared data when its tier is `production`, or when its tier is `dev`, it runs on dev's own
  host, and `DEV_WRITES_SHARED_DATA` is exactly `until-cutover` (`lib/deployment`'s
  `writesSharedData`; the host check keeps a rehearsal that copied dev's variables from becoming a
  second writer). Only the production-only crons and production's names read it; the `[DEV]` mark,
  the test groups, the Inbox seed and `isProd` read the tier alone. The variable is set on dev with
  `DEPLOYMENT_TIER` before B07-1a merges (so no dev deploy of main runs without them), and unset at the cutover — the same moment dev's
  own `R2_BUCKET` and `FLY_APP` are set, before production's first deploy (§3.1, §3.4). Its code is
  deleted in B07's last PR after the cutover (§14): since then a deployment writes shared data on
  `production` alone. Machinery's Health says which deployment writes
  the shared data, in a line under its head — red when the deployment states no tier, since then
  nothing writes it and weather and imagery stop quietly; the web app reads the tier and the writer through one
  public query, `deployment.current` (no sign-in: B07-2's sign-in guard must let it through, and
  B07-3's banner draws from it).
- **Crons that fetch, spend or write shared data run on production only.** Each entry in
  `cronJobs.ts` carries a required mark (`production` or `both`), and dev skips the production-only
  ones where the deployment doesn't write shared data. The registry holds 58 crons on 2026-12-17.
  Production only, 16 (verified job by job in the build; none moved): the weather archive's four
  (*reconcile weather cell registry*, *append daily weather archive*, *append daily bay weather
  archive*, *repair weather archive gaps*); imagery's four (*watch for the imagery season to open*,
  *poll for new satellite imagery*, *pump live satellite imagery*, *rebuild the live imagery index*);
  the corpus walks (*sweep water-body coverage*, *demote inactive bodies at the rollover*, and
  geometry's four: *compute body geometry facts*, *retry parked body geometry*, *repair body
  geometry drift*, *find bodies missing geometry*); and the drift repairs of the Bodies library and
  the Corpus tasks. The other 42 run on both, because each works on its own deployment's rows:
  deletion, erasure and retention, the Clerk ban reconcile, notification delivery, hazard weather and
  NWS alerts (they serve dev's own test content), the Inbox's and People's repairs, the three daily
  crons B06 and B08 added (*sweep email images*, *clear group archive*, *clear old support
  conversations*), and B07-2's *prune person limits*.
- **What a skipped job looks like.** The dispatcher skips a production-only tick before reading or
  writing anything: no heartbeat, tick or run, so it can never read late, failed or stalled. Core's
  liveness and health rules carry a quiet word, *not run here*, which Health, the Overview, the cron
  cards, the family lanes and the week's rollup read from the registry and the deployment. A press
  (*Run now* on Health and Weather, *Start imagery*, *Poll now*, *Retry failed*, *Try again now*,
  the standing pass's dry run) is refused in one sentence, and Weather's and Health's tooltips say
  the same. A job's work that passes no dispatcher — a weather chain's next batch, the corpus
  sweep's next page, the geometry walks, the season watch's own retry, the registry walk a corpus
  load asks for, the standing walk's continuation — asks first and stops: a chain's branch closes
  with one plain line, the standing walk's run closes `failed` (never `succeeded`, so the July check
  retries on the deployment that writes), and a missing-geometry walk cut mid-way is marked
  `stopped` on its `geometryWalks` row (never `done`; Geometry reads *Stopped after page N*). The daily
  retry of parked work passes over the rollover's bodies where the rollover doesn't run, and
  Health's *Run now* on it doesn't count them as something to retry. The Bodies library, Corpus
  tasks and geometry drift repairs' function bodies are not gated, because the post-refresh
  rebuilds on dev run them by hand; only their ticks are. The week's rollup judges a production-only
  job by its own ticks: a day it didn't tick here is skipped, and the cutover's day keeps its
  failures and every late or stalled spell between its ticks, dropping only the quiet after its last
  tick. A deployment with no tier counts once in Machinery's *needs a hand* (the rail's badge, the
  Overview, Health's callout and a row opening Imagery), and Imagery's page says the missing tier
  before anything about names. Lists and Enrichment state the library drift's lap from the
  library's size, or say plainly that it doesn't run here.
- **The drift repairs' cadence** (Ma76, Ma91; the founder's ruling): the Bodies library repair laps
  the corpus every 7 days, about 2.1 GB of database I/O a month, against about 3.7 GB measured at
  its present lap of about four days; the Corpus tasks repair runs hourly; both on production only.
  The Inbox repair runs hourly, on both. As built: the Bodies library repair ticks every 4 minutes
  and sizes its batch from the library's own body count (`driftBatchFor`: 10 at 24,961 bodies, a
  6.9-day lap; it holds 7 days to 50,400 bodies, after which the cap of 20 a tick lets the lap
  stretch, 8.3 days at 60,000). The two hourly repairs keep their pages, so their laps are 20 times
  slower than at 3 minutes; they record every tick, leaving three sparse crons. The Inbox repair
  takes 12 items a tick. The Corpus tasks repair's 8 bodies a tick (`REPAIR_PAGE`) is a cap, not
  what it takes: its page is sized by the transaction's worst case, and on dev it takes about 2. Its
  current lap there began 2026-12-16 05:02 UTC at every 3 minutes and was still on its next-to-last
  phase at 2026-12-17 09:41, so at hourly a lap is roughly a month — an estimate from that one lap.
  The founder's ruling stands (hourly; no code change). What waits on the lap is only a question
  whose task was missed when it was written: every write files its own task, and the repair only
  finds the ones a write missed.
- **Dev keeps its keys,** under names of its own: its own R2 bucket and its own Fly app. A `dev/`
  prefix in the shared bucket is not enough: dev's pump would destroy production's Machines and
  overwrite the public index. **What the names guard covers:** the Convex side — the code that
  signs, lists, writes, starts and destroys from a deployment. It refuses production's bucket and
  app names on any deployment that doesn't write shared data, and on any that states `production`
  from a host other than production's own, so a rehearsal or local backend running production's
  crons never reaches its Machines or index. On Convex `R2_BUCKET` and `FLY_APP` both **default** to
  `skating-imagery`, the name production keeps, when unset; the guard refuses the default too.
  `R2_BUCKET`, `R2_ENDPOINT`, `FLY_APP` and `FLY_API_URL` are also checked before they go into a
  URL, and refused by the variable's name otherwise: a bucket or app is lowercase letters, digits
  and hyphens; `R2_ENDPOINT` is exactly R2's account origin (`<account>.r2.cloudflarestorage.com`,
  or a jurisdiction's), never the bucket-first `<bucket>.<account>.…` host that would put every
  request in that bucket, or a loopback stand-in; `FLY_API_URL` is a loopback stand-in only. Each is
  judged as the URL parser reads it and must already be in the form it would leave it (no
  backslash, control character, capital or escape for it to rewrite), and every request is built
  from the checked origin and held inside its bucket or app, so what was checked is what is used.
  A fast-check property holds that no accepted endpoint and bucket ever addresses production's
  bucket, by path or by host.
  The guard sits in `lib/r2`'s and `lib/fly`'s config readers, before anything is signed, listed,
  written, started or destroyed; `imageryLive`'s `configured()` is the one gate the poll, the pump,
  the sweep and the index build pass, and its refusal names the variables, never a value. **What
  it doesn't cover, and what does instead:** a cut runs on a Fly Machine with the Fly app's own
  secrets, and a Fly secret wins over a Machine's env of the same name, so Convex can't set the
  cutter's bucket. The pump passes the bucket it writes as `CUT_EXPECTED_BUCKET`, and the cutter
  (`cut-log.sh`, sourced first) refuses before any read or write when its `R2_BUCKET` is unset or
  differs; it no longer defaults `R2_BUCKET`. The image that carries the check must be rebuilt and
  pinned before dev gets its own Fly app (§3.1); an older image ignores `CUT_EXPECTED_BUCKET`, so
  the new Convex code runs with it unchanged. The laptop's listers (`backfill.sh`, `status.sh`) still
  default to `skating-imagery`: they only list. The last line of defense is the tokens: dev's R2
  token scoped to dev's bucket, dev's Fly token to dev's app. Reading the public archive by its URL
  is untouched. Imagery's page says when the tier is missing, when imagery doesn't run here, and
  when its names are production's or not plain, with *Start* off.
- **People's tables are never fetched** by the refresh, and its logs print counts only (§5).

### §2.4 — Staff, and every field that names a profile

Only the founder's dev profile carries, with its id, scrubbed: its terms acceptance and
know-before-you-go fields, `welcomeStep`, `travelBase.expiryJobId`, `emailUnsubscribeSecret`,
`profileImageUrl`, `clerkUpdatedAt`, `moderatedByUserId`, a group-reply address awaiting confirmation
(`groupReplyPendingEmail`, `groupReplyPendingAt`), the lapse sweep's retry state (`lapseAttempts`,
`lapseErrorClass`, `lapseParkedAt`, `lapseRetriedAt`) and `photoReconcileStartedAt` cleared; its role, grants
(`canEditLedger`, `canRunExpensive`), home, cached isochrones, preferences and `username` kept. Its
`clerkUserId` is re-pointed to the production Clerk id **before** his first acceptance there:
`consent.acceptTerms` looks the profile up by subject, and an unknown subject inserts a second
profile. The sealed consent records stay on dev; he accepts the terms again on production, which
seals a real record. Matt, with no carried rows, signs up fresh and is made admin from the console.

Every field in a carried or seed-only row that names any other staff profile is re-pointed to the
founder's id by the filter. On the 2026-12-15 census, one other staff account had carried rows
(five). Inbox-seed profiles' rows are gone by then (§3.2); any other id stops the filter and asks.
The fields, read from the schema on 2026-12-17:

| Table | Fields holding a profile id |
|---|---|
| `waterBodies` | `createdByUserId`, `removedByUserId`, `dormant.byUserId`, `publicAccess.decidedByUserId` |
| `waterBodySubAreas` | `createdByUserId`, `removedByUserId` |
| `bodyLandmarks` | `createdByUserId` |
| `corpusPlaceNames` | `decidedByUserId`, `lakeSetByUserId` |
| `corpusTasks` | `decidedByUserId` |
| `bodyFeatures` | `addedByUserId`, `demotedByUserId` |
| `putIns`, `parkingAreas`, `parkingAreaBodies` | `createdByUserId` |
| `imageryPassOverrides` | `byUserId` |
| `imageryIngestSeasons` | `imageryStartedBy` |
| `imageryIngestSeasonsSuperseded` | `imageryStartedBy`, `supersededBy` |
| `seasonWatchSettings` | `savedBy` |
| `seasonFieldDates` | `enteredBy` |
| `importRuns` | `markedFailed.byUserId`, `stallWait.byUserId`, `stopRequest.byUserId` |
| `ledgerInvoices` | `createdBy`, `updatedBy`, `deletedBy` |
| `ledgerRates` | `setBy`, `withdrawnBy` |
| `moderationActions` (seed-only) | `actorId`, `undoTopActorId`, and inside `metadata` (typed `any`): `publicAccess.decidedByUserId`, on four carried `waterbody` rows on 2026-12-15 |
| `auditBodyLinks` (seed-only) | `actor` (#268: a profile id or `machine`) |
| `waterBodyRequests` (seed-only) | `requesterId`, `decidedByUserId` |
| `auditSnapshots` (seed-only) | `payload` (typed `any`; no rows on dev on 2026-12-15). A long one is split into parts (`{ chunk, of }`, `lib/audit.ts`): the filter reads the parts joined, re-points each id inside the part that holds it, and stops on a missing part or an id cut across two |
| `profiles` (seed-only) | `moderatedByUserId` (cleared on the founder's row) |

That is 35 typed fields and two `any` fields. No carried table holds a profile id in a field typed
`string` (`moderationActions.targetId` does on `user` rows, which stay). `lotLinkHolds` and the
group archive's three tables hold none. The filter walks the `any` fields' values for ids carrying
`profiles`' table number, so a new key inside `metadata` can't slip past. After launch, production's
carried rows fill with ids of production-only people, and those dangle on dev after a refresh:
dev's readers must tolerate a missing actor.

### §2.5 — The group archive, carried once

D452 started the archive on dev so this season's group mail isn't lost. At the seed, the real
groups' rows of `skatingGroups` (not the test groups), `groupMail` and `groupMailDays` carry into
production, with the `skatingGroup` audit rows of those groups. Dev's archive (`groupMail`,
`groupMailDays`) is then deleted, and nothing of it ever syncs back: the three tables are seed-only.
`groupMailDeletes` records stay on dev. With the groups carried, `machineryGroups:seed` is not needed
on production. On 2026-12-17 dev held 4 archived messages, all unmatched, none from a real group.

- **Rows:** `groupMail` rows whose `groupId` is a carried group or absent (unmatched mail); a test
  group's mail stays. Deleted rows carry as the tombstones they are (an id and a time), so a
  redelivered webhook stays a duplicate. `groupMailDays` rows whose `groupId` is a carried group or
  `null`.
- **Pending fetches:** a `pending` row's fetch is a scheduled job, and scheduled jobs don't carry, so
  it would sit pending on production for good. The snapshot is taken only once no row is `pending`,
  and the filter refuses a snapshot that holds one rather than guess (with §3.2's other conditions,
  in one stop).
- **The member address** (`GROUP_MEMBER_EMAIL`) is held by exactly one deployment: it moves from dev
  to production at the cutover and is unset on dev the same day, set on production first. No
  webhook moves: each deployment's inbound endpoint receives every email the shared account does,
  and archives mail to the member address only while it holds it (§3.6).

## §3 — Standing up production

> **⚠ Before B07-1a merges, on dev's dashboard:** set `DEPLOYMENT_TIER=dev` and
> `DEV_WRITES_SHARED_DATA=until-cutover`. Nothing on main before B07-1a reads either name, so they
> are harmless to the code dev runs now. Without them, the first dev deploy of merged main — by any
> thread — reads dev as having no tier: its weather, imagery and corpus crons stop (Health says so
> in red), and its mail and group shares fall back to dev's test behavior. Check on dev's Health,
> after that deploy, that its line reads *This deployment writes the shared data until production
> takes over*.

The cutover is a runbook the founder walks with the thread. B07-5 writes it out in
`docs/deployment-and-release.md`, whose present list still describes a full import (its top note
says this section supersedes it). The order, each step checked before the next.

**Everything run by hand that day goes through the package's own commands** (`scripts/deployment-data`),
never the Convex CLI by hand: CLI 1.50 needs a `package.json` naming convex in the folder it runs in,
so a bare `convex run`, `convex env`, `convex export` or `convex import` from a folder outside the
repository fails. Each command runs the CLI as the preflight does: from an empty temporary folder
holding only that `package.json`, without any variable that chooses a deployment, with `--deployment
<its own name>` (never `--prod`), and only once the deployment that answers is proven, by the CLI's
own words, to be the one named and of the tier's type. Each says what it is about to do before it
does it. They are run from the folder that holds the files, outside the repository: `pnpm --dir <the
repository> --filter @skating/deployment-data <command> -- …`.

- **`export-data`** writes a snapshot without file storage; an output inside the repository is
  refused.
- **`import-data`** takes only a seed onto production, into empty tables, and only a refresh's ZIP
  onto dev, replacing the tables it lists. Before it writes, it prints the deployment, the file, and
  the file's tables and rows (and, on production, how many tables production lists). Onto production
  it runs without `--yes`: an import into empty tables asks nothing, and with another import still
  running there the CLI refuses to start a second. A failed import is read from the CLI's own words.
  Only an import known to have ended (it failed, and an import is all or nothing) is followed by
  whether production is still empty. One the CLI says is still running on the server, one refused
  because another is running, and anything else, a killed command among them, says the import may
  still be running: wait for it on production's dashboard (Data lists snapshot imports and their
  state) before doing anything else.
- **`empty-production`** deletes every table on production, and only while production has never
  been deployed (it lists no function); it is for a cutover abandoned after the seed's import.
- **`run-function`** runs one function (`--function <module:export>`, `--args <JSON object>`) and
  prints its result. Every `convex run` in §3 is this, but `backfill-cells` (§3.4 step 3).
- **`set-variables`** sets and unsets variables **in one change** (`--set <NAME>`, `--unset <NAME>`,
  each repeatable): one `convex env set` carries every set and every unset, an unset as an empty
  value, which the code reads as unset; each emptied name is then removed. So the handover never
  leaves dev half switched, even if a removal fails (it says which to remove again). Each value comes
  from a hidden prompt, or one line each on standard input, never an argument, so it lands in no
  shell history and no output; only names are printed. **Secrets are refused: set them on the
  deployment's dashboard.** Every `convex env` in §3 is this or the dashboard.

These commands are for the founder's hand; B07-5's workflow keeps its own import step with dev's
deploy key (§5). **A dev deploy is announced before it happens**, and never made to make a snapshot
fit.

**The freeze.** From the snapshot (§3.2 step 5) until production takes over (§3.4 step 2), dev is
frozen: imagery stays paused, no campaign runs, and nobody curates on dev (no Inbox decision, no
drawing, edit or merge, no Corpus task, no settings change). Anything done on dev in that window is
in neither the snapshot nor production, and the handover makes it dev's alone. So the seed's import
(§3.3 step 2) and the handover (§3.4 step 1) are made in the same sitting, and the first production
deploy right after. **The first production deploy (§3.4 step 2) ends the freeze**: from then
production writes the shared data, and what is done on dev stays on dev. The imagery pause carries
(it is a field of the season's `imageryIngestSeasons` row), so production starts paused, and stays
paused until someone signed in to production's console resumes it on Machinery › Imagery. Nobody can
sign in there before the website serves production (§3.5), so the resume is on the founder's first
sign-in checklist (§3.6 step 1); until then production's imagery doesn't run, and nothing else waits
on it.

**If the cutover is abandoned partway:**

- *Before the seed's import* (§3.3 step 2): production is untouched. Lift the freeze on dev, delete
  `dev.zip` and `seed.zip`, and start again at §3.2: a snapshot is stale once dev is curated again.
- *After the seed's import, before the handover:* dev still writes the shared data (its switch is
  set), and production holds the seed but has never deployed, so nothing runs there. Lift the freeze
  on dev. Before the next attempt production must be empty again, tables and all: the seed's import
  keeps the CLI's empty-tables mode, which refuses a table that exists even with no rows, so clearing
  each table's rows on the dashboard isn't enough. **First, on production's dashboard, no import may
  be in progress** (Data lists snapshot imports and their state): a required step whenever an import
  failed, said it may still be running, or was killed and printed nothing, since an import still
  running can write tables a moment later. Then `empty-production -- --tier production --deployment
  <production's name>` deletes every table in one step (only while production has never been
  deployed) and ends by listing none. Recreating the deployment instead would give production a new
  name and URL, and everything that names the old one would have to change with it: the host the code
  pins as production's own (`PROD_HOST` in `lib/deployment.ts`, and the code and tests that name
  it: a PR), its deploy key in the GitHub
  environment, every variable set on it (secrets included), Vercel's production variables, the
  webhooks pointed at it (Clerk, Resend, inbound mail), and this plan, `05` and the runbook. Emptying
  it is far less work.
- *After the handover, before the first production deploy:* nobody writes the shared data. Undo the
  handover on dev in one change: `set-variables -- --tier dev --deployment <dev's name> --set
  DEV_WRITES_SHARED_DATA --set FLY_IMAGE --unset R2_BUCKET --unset FLY_APP` (the value
  `until-cutover`, then the cutter image's ref in production's app's registry, at its two prompts);
  from its next tick dev runs its production-only crons again, and the weather gap repair fills the
  days missed. Then as above.
- *After the first production deploy* the cutover is done; going back is a new decision for the
  founder, not this runbook.

### §3.1 — Before the day

1. The founder's items: `gliapp.co` on Cloudflare, and a custom domain on each of the two buckets
   the website reads, with the same CORS policy on both. **Done on 2026-12-19** (the runbook's
   step 1.1 records what was seen). `gliapp.co` was on Vercel's nameservers (`tiles.gliapp.co`
   answered 404 from Vercel on 2026-12-18), and an R2 custom domain needs the zone in the bucket's
   Cloudflare account (§10), so it was a nameserver move; the Vercel zone held only Vercel's own
   records, and Cloudflare's holds the apex and `www`, both DNS only. `skating-basemap` (the
   basemap, the bands, the world map) is on `tiles.gliapp.co`, and `skating-imagery` (the summer
   aerial, and the winter imagery's index at its root) on `imagery.gliapp.co`, since a bucket's
   `r2.dev` address is rate-limited and not meant for production. Both allow the origins
   `http://localhost:3000`, dev's address, `https://skate.report` and `https://www.skate.report`
   (the apex is the site's address, §12; `www` stays listed while it redirects there), for `GET`
   and `HEAD` with the `Range` header. Both answer before the runbook's step 4.4 sets Vercel
   Production's archive URLs for the first production build: a ranged request with each origin gets
   a `206` with its `content-range` and an `access-control-allow-origin` line naming the origin (the
   runbook's step 1.1 gives the `curl`). The `r2.dev` addresses stay on: dev's website reads them.
   The production Clerk instance, its application domain
   the apex `skate.report`, never `www` (email code only; no required password, username or name; the legal checkbox
   off; the `convex` JWT template, matching dev's (checked 2026-12-19); sessions of at most 100
   days (dev's 7, the inactivity timeout off on both); the application name *Gli* and support
   address `support@skate.report`; the Native API off until the phone app's first production build;
   its own OAuth credentials; the new sign-up protection (on in the dashboard, off in Clerk's public
   settings on 2026-12-19: settled before sign-up opens, the runbook's steps 1.1 and 5.5);
   **sign-up mode Restricted**, lifted only after the `--launch` preflight
   passes, §3.6, §12); its webhook endpoint on production's own `.convex.site` host, and Resend's
   inbound endpoint there, so their signing secrets exist for item 3's preflight (the runbook's
   step 1.4); a Google Cloud project holding only `skate.report` addresses with its own
   Photos client; production's own read-only Cloudflare analytics token (dev's is set, Ma124); a
   production PostHog project of its own, required wherever Vercel Production's `VITE_POSTHOG_KEY`
   is set (its token is that key, and its id is production's `POSTHOG_PROJECT_ID`, so a deleted
   account's erasure goes to the project that counted it; made 2026-12-20, the founder's ruling:
   the project that existed before is dev's, renamed for dev, and the token goes into Vercel only
   at §3.5, since until then Production serves dev's address); the favicon and share image.
   - **PostHog's IP storage, checked by eye.** In PostHog's dashboard, the founder opens the
     production project's settings and confirms client IP storage is off, as D468 says. It's a
     dashboard setting, not code, so nothing in the repository can check it.
   - **The founder's user on production's Clerk, made first** (from the Clerk dashboard, by his
     address), so its subject is known before the seed: the filter re-points his row to it with
     `--founder-clerk` (§2.4, §3.3), and his first sign-in finds his own profile. Made on
     2026-12-19; the repository is public, so its id is kept in the thread, never here.
2. Dev's own R2 bucket and Fly app made, not yet set on dev's deployment: dev keeps writing
   production's until the cutover (§2.3). The names guard is already deployed with B07-1a, which set
   `DEPLOYMENT_TIER=dev` and `DEV_WRITES_SHARED_DATA=until-cutover` on dev before it merged.
   - **The cutter image first,** in this order, before dev's deployment is pointed at its own app
     (§3.4 step 1). An older image defaults `R2_BUCKET` and ignores `CUT_EXPECTED_BUCKET`. The new
     cutter refuses before any read or write when `R2_BUCKET` is unset, when it isn't a plain bucket
     name, and when `R2_ENDPOINT` isn't exactly R2's account address
     (`https://<account>.r2.cloudflarestorage.com`, as the imagery README stages it). A Machine runs
     the image its deployment's `FLY_IMAGE` names, in the app its `FLY_APP` names (`lib/fly.ts`),
     and dev cuts on production's app until the handover, so each image a deployment names comes
     from the registry of the app it cuts on.
     1. `R2_BUCKET` on production's app, `skating-imagery`, before the rebuilt image is pinned
        anywhere: `fly secrets list --app skating-imagery` (names only) lists it, or it is staged
        there (`R2_BUCKET=skating-imagery`, the bucket dev's deployment writes until the handover
        and passes each cut as `CUT_EXPECTED_BUCKET`).
     2. The image rebuilt from main (it carries the bucket check, `scripts/imagery/cut-log.sh`) and
        pushed to both registries, production's `skating-imagery` and dev's own app's, each push
        printing its own ref.
     3. Production's `FLY_IMAGE` names the ref in `skating-imagery`'s registry; so does dev's, from
        now until the handover (`set-variables -- --tier dev --deployment <dev's name> --set
        FLY_IMAGE`, announced), since dev still cuts on that app. Dev's own app's ref is set at the
        handover (§3.4 step 1).

     Values can't be read back from Fly, so if the first cut on the new image refuses, its log names
     which variable.
   - **What dev's Fly app stages** (`fly secrets import --app <dev's app> --stage`):
     `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` from an R2 token scoped to dev's bucket alone,
     `R2_ENDPOINT`, and `R2_BUCKET=<dev's bucket>`. Dev's deployment gets `FLY_API_TOKEN` as a
     deploy token scoped to dev's app alone, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` from a
     second R2 token scoped to dev's bucket alone (its Convex lists `frames/` and writes `index/`
     with them, and today holds a key for production's bucket), and `FLY_APP`, `R2_BUCKET` and
     `FLY_IMAGE` naming dev's own (all at §3.4 step 1, the three secrets first; not before).
     Production's Convex gets its own R2 token scoped to `skating-imagery` and its own deploy token
     for `skating-imagery` (item 3), neither the one staged on the Fly app nor the ones dev used.
3. Every variable in `05` § 2a set on production, by name — `DEPLOYMENT_TIER=production` among them,
   `POSTHOG_PERSONS_KEY` and `POSTHOG_PROJECT_ID` together (one group, owed by launch), and never
   `DEV_WRITES_SHARED_DATA`. Secrets on production's dashboard; the rest there or with
   `set-variables` (which refuses a secret, and `DEV_WRITES_SHARED_DATA` on production). The two
   webhook signing secrets come from item 1's endpoints. `SUPPORT_INBOUND_EMAIL` is the bare
   `support@skate.report` from here: dev holds its own `+dev` form, and each deployment files only
   mail to its own address (`packages/core/src/supportEmail/routing.ts`), so nothing is filed twice
   and nothing moves from dev; only `GROUP_MEMBER_EMAIL` moves, at §3.6. `OPERATOR_ALERT_EMAIL` is a
   monitored staff address the founder supplies, never the public support address. Imagery's keys
   are production's own: an R2 token made for its Convex, scoped to `skating-imagery`, and a new
   deploy token for `skating-imagery`. Three come from dev (the founder's choices, 2026-12-20):
   `ORS_API_KEY` and `GEOAPIFY_API_KEY` are dev's keys, so the two draw on one daily quota until a
   limit says otherwise, and `STRAVA_CLIENT_ID` and `STRAVA_CLIENT_SECRET` are dev's app's, which
   moves to production at §3.6 item 6. Dev's own
   PostHog names are set here too, from dev's own project, and `analyticsErasure:sendOwed` run on
   dev (§3.4 step 4): done 2026-12-20, the run answering `queued: 0`, and production's two PostHog
   names set that day from its own project. The last preflight that day read only
   `RESEND_WEBHOOK_SECRET` required and missing, and `AUTH_FROM_EMAIL` and `GROUP_MEMBER_EMAIL`
   owed (the runbook's step 1.4). The preflight (`scripts/deployment-data`, §13; `preflight --
   --tier production --deployment <production's name>`) compares the names set on a deployment with
   each name's level on its tier, and never reads a value. It takes the deployment by its own name
   only, runs the CLI from an empty folder without any variable that chooses a deployment, and
   opens with the deployment that answered (`checked prod deployment <name>`), stopping if it isn't
   the one named or of the tier's type. It prints every list each run:
   - **required** — an unset one fails it;
   - **owed by launch** — listed as still owed, and fails only under `--launch`, production's last
     check before the doors open (§3.6); `--launch` on dev stops;
   - **optional** — listed with what is off without it.

   On dev, `R2_BUCKET` and `FLY_APP` go by the switch: while `DEV_WRITES_SHARED_DATA` is set they read
   *owed at the handover* and don't fail; once it's gone they are required, since unset they default
   to production's. `DEV_WRITES_SHARED_DATA` set on production fails it. A value's shape is the
   running deployment's to judge, and Health names a bad one; the preflight says so every run. It
   also prints the one check it can't make by name: Clerk's delivery stays on for every template
   while `AUTH_FROM_EMAIL` is unset.
4. **Production's own host.** Production's `CONVEX_CLOUD_URL` must be its own
   `diligent-guanaco-965.convex.cloud`, never a custom domain: the guard allows production's names
   only on production's or dev's own host, so production would refuse its own bucket and app.
   Checked 2026-12-20 from the founder's screenshot of production's **Settings** → **General**:
   that Cloud URL, *Never deployed*, and no custom domain (the runbook's step 1.5).

### §3.2 — On dev, before the snapshot (announced: a deploy and writes on dev)

1. **Quiesce.** The census and the seed refuse a snapshot that shows any of these eight, each with
   its count and how to settle it, in one message; each is a half-finished state whose finisher (a
   scheduled job or a chain) doesn't carry:
   - no `groupMail` row `pending` (§2.5): wait for their fetches;
   - no `waterBodies.unmergeActionId`: let the unmerge finish;
   - no running `importRuns` row: no campaign (the 2026-11-29 rule), each run finished or stopped;
   - no `imageryAttempts` still cutting: imagery paused and each cut settled;
   - `imageryIngestSeasons.emailQueue` empty: the table crosses, so mail queued at the snapshot
     would go out from dev until the handover and again from production; wait for the season watch
     to send it (one a day);
   - `bodyLibraryQueue` drained;
   - `bodyGeoMarkQueue` drained (a queue row is also the mark chain's lease, so this covers it);
   - no `corpusTaskJobRuns` row mid-phase (`done: false`): let each Corpus job finish its phase.

   Not in the snapshot, so checked by hand: imagery paused, and the link backfills done, so the
   carried `auditBodyLinks` hold their actors (`auditLinks:backfillActors` was owed after #268's
   deploy and its run wasn't confirmed on 2026-12-17; it pages itself, 200 links a page, and is run
   once if it hasn't been: `run-function -- --tier dev --deployment <dev's name> --function
   auditLinks:backfillActors`).
2. **The clean-up:** delete dev's two orphan tables, `bodyGeoIndexState` (0 rows on 2026-12-16) and
   `follows` (0), and the dead components `geospatial` and `adminAreasGeo` (retired from the code in
   July; nothing reads them). Not `cronDayCounts` or `geometryWalks`: both are live since #266.
3. **Clear the Inbox seed**: `run-function -- --tier dev --deployment <dev's name> --function
   inboxSeed:clear`, again until it prints `done: true` (each call clears what fits in one
   transaction, and one waiting on a photo says so). Then check that no seed profile is left and no
   corpus-target audit row is `via: seed-inbox`.
4. **Experiments:** test invoices and rates, the newest `seasonWatchSettings` version (the highest
   governs), test `seasonFieldDates`, imagery resets and pass overrides, and names that say "Test",
   cleaned up on dev, so none is in the snapshot.
5. **The snapshot**, which starts the freeze (§3): `export-data -- --tier dev --deployment <dev's
   name> --out dev.zip`, from a folder outside the repository. Read-only, and without file storage:
   the filter stops on `_storage/` and on `_components/`.
6. **The census on the snapshot** (`census -- --snapshot <folder>/dev.zip --founder <id> --repoint
   <ids>`): every field in §2.4, grouped by profile; any id but the founder's and the staff he
   re-points is the founder's call. It also lists every field that would still name a row that
   won't cross, and every §3.2 condition the snapshot shows, each with its count and how to settle
   it, and exits 2 on any, so one run says everything that would stop the seed. **Drawings left on
   dev** are printed by the drawer's role there (counts only); one by an admin or moderator who isn't
   carried fails the census and stops the seed, since production would start without it and every
   row about it: carry that person (`--repoint`), or accept the loss with `--leave-staff-drawings` on
   both commands. **A chunked audit snapshot** is read whole: an id cut across two of its parts is
   re-pointed like any other (the founder's needs nothing), and one missing a part is a finding,
   since it can't be read for its profile ids. If dev holds the part, the export was cut short: take
   the snapshot again. If dev lacks it too (dev can't read that snapshot either), pass
   `--leave-incomplete-audit` to both commands: its parts stay on dev, counted, and its action and
   links cross, reading as having no snapshot, as a merge's do. Anything else it finds is settled on
   dev, and steps 5 and 6 run again.

### §3.3 — The seed (before the first deploy)

1. The filter builds the seed ZIP from the snapshot (§2.1, §2.4, §2.5): carry and seed-only tables
   with their row rules and transforms, every other table empty, the full `_tables` list (`seed --
   --snapshot dev.zip --out seed.zip --founder <id> --repoint <ids> --founder-clerk <subject>
   --target-empty`, the subject from the user made in §3.1; `--target-empty` without
   `--founder-clerk` stops). It prints counts only, never overwrites a file, and stops on what the
   census reports, listing every finding in one message. A relative path is taken from where the
   command was run, and an output inside the repository, or in a folder that doesn't exist, is
   refused: the snapshot and the seed hold everyone's data (the root `.gitignore` ignores `*.zip` and
   `*.partial` as well).
2. `import-data -- --tier production --deployment <production's name> --file seed.zip` into the
   empty production deployment: it takes only a seed, and only into empty tables. Seeding before the
   first deploy means the deploy then checks every carried row against the schema, and no cron runs
   on an empty production. **If it doesn't end with `imported into prod deployment …`** (it failed,
   said the import may still be running, or was killed and printed nothing), look on production's
   dashboard for an import in progress before anything else, and wait for it to finish; only then
   clear or retry (§3, *If the cutover is abandoned partway*).
3. **Counts, and more:** `export-data -- --tier production --deployment <production's name> --out
   prod.zip` before the first deploy, then `verify -- --expected seed.zip --actual prod.zip`: every
   table's rows, ids, creation times, content (numbers as written) and number, so every table the
   seed left empty is shown empty too. Exit 1 on any difference. After the deploy, production's
   crons write tables of their own; compare then with `--seed-set`.
4. **The Inbox seed re-applied** on dev (`scripts/seed-inbox`), now that the seed file is written and
   imported: the seed's rows are dev's test data, and the census and the seed require them cleared.
5. **The fallback,** if the edited ZIP is ever refused: a full import, then every leave table and
   every non-carried row of a split table deleted in one step, before anyone is let in. Dev's people
   rows would pass through production, which is why it is not the plan.

### §3.4 — The first deploy, and the one-offs after it

1. **Dev hands over the shared data**, the moment before. First, on dev's dashboard, three secrets,
   which `set-variables` refuses: `FLY_API_TOKEN` to the deploy token scoped to dev's app, and
   `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` to the R2 token scoped to dev's bucket (§3.1 item
   2; `R2_ENDPOINT` stays, the same account). So dev's own app and bucket already have their keys
   when dev is pointed at them, and dev never names its own bucket while holding a key that can
   write production's. Imagery is paused through the freeze, and only imagery's jobs use those
   keys, so nothing cuts, lists or writes in between. Then, in one change: `set-variables --
   --tier dev --deployment <dev's name> --set R2_BUCKET --set FLY_APP --set FLY_IMAGE --unset
   DEV_WRITES_SHARED_DATA` (dev's own bucket name, app name, and the cutter image's ref in its own
   app's registry, §3.1 item 2, at its three prompts). No dev deploy is needed: from its next
   tick dev skips its production-only crons, which read *not run here* on its Health. Nothing writes
   the shared data until step 2 (the weather gap repair fills the days missed). The preflight on dev
   now requires both names, and passes.
   - **Then wait for dev's two imagery leases to clear.** A pump run or index build already going
     when the switch is unset keeps the settings it started with, production's bucket and app
     among them, for as long as an action lives (30 minutes measured). On dev's dashboard, table
     `imageryPump`: both rows, `pump` and `index`, must show `runningUntil` in the past, and
     Machinery › Imagery's pump and index crons must show no run going. Only then step 2.
2. The first production deploy, from the approved workflow (§4).
3. **Rebuilds** (times from §2.2), each with `run-function -- --tier production --deployment
   <production's name> --function <name>`, except the first: `waterBodies:backfillCells` (about 10
   minutes) through `pnpm --filter @skating/etl backfill-cells --prod`, since the function does one
   page of bodies a call and the corpus takes hundreds; that command walks it, keeps its run row, and
   asks the deployment that answers for its tier and name before it writes, every page after on
   that answer (B07-5, §3.7). Then `bodyLibrary:backfillAll` (about 27 minutes) and
   `bodyLibrary:repairDrift` (the library's counts already lost the dropped drawings' share at the
   seed, §2.1); `waterBodies:sweepAllBodySummaries` (20 s; the hourly tick also runs
   it, since the dropped run row leaves no `succeeded` walk); `corpusTaskJobs:repair`; the People
   backfills (`peopleJobs:backfillRows`, `backfillFlagSubjects`, `backfillUndoChains`,
   `backfillVerdicts`, `backfillWithdrawals`), so People stops reading *pending* (seen at the
   founder's first sign-in, §3.6 step 1); `profiles:backfillContributionCounts` and
   `reputation:backfillReputation` for the founder's row; and `profileNameBackfill:backfill`, its
   name's two parts (§8.2), once production runs a build that has it, then
   `profileNameBackfill:countUnfinished` until it reads `unfinished: 0`.
   Not `bodyGeo:backfillMapRows`: on the rehearsal it had nothing to do, the map rows carrying.
4. **One-offs**, with `run-function` the same way: `erasureHolds:backfill`, again until its run row
   on production's dashboard reads `done` (till then Privacy's *Held back* reads *Not counted yet*); `ledger:seedRates` only if no rates carried (dev held none on 2026-12-15);
   `inboxItems:backfill` only if a carried body is pending review (none on 2026-12-15);
   `analyticsErasure:sendOwed` once on any deployment where a deletion finished before both PostHog
   names were set (dev's ran on 2026-12-20, once both were set, and answered `queued: 0`; staff get
   one email when one is waiting), and on production only if its names came after a deletion. Not
   needed: `machineryGroups:seed` (the groups carry); `auditLinks:backfillActors` and
   `auditLinks:backfillContent` (their rows carry, as long as dev ran them before the snapshot:
   §3.2 confirms `backfillActors` ran on dev, or runs it there first); the support backfills (`supportWaitingBackfill`,
   `supportAccountBackfill`), whose tables start empty and whose live writers keep them;
   `ledger:seedEditor` (the grant carries on the founder's row; confirm it on production's dashboard,
   where his profile row holds it, since nobody can sign in yet); and the old list's
   loaders, coverage run and standing seed (the carried tables replace them). Never
   `ledgerMeters:backfillFly`.
5. Production's crons run from this deploy; dev's production-only ones stopped at step 1. The freeze
   on dev ends with step 2 (§3). Imagery stays paused on production until the founder resumes it at
   his first sign-in (§3.6 step 1): the pause carried, and only production's console can lift it.

### §3.5 — Vercel: the website serves production

The founder can sign in on production only once the website serves it, so this comes before
people.

Its settings were planned before §3.4 step 2, since that run moves the `production` branch Vercel
builds. On the day they came after it (the runbook's step 4.4, after the first deploy at 4.3):
Vercel refused to track a `production` branch that didn't exist yet, and the first deploy is what
creates it (§3.8). The order then: production's branch tracking to `production`; dev's address to
Preview and a `dev` deployment made; the apex to Production and `www` redirecting; production's
variables; a deployment made from `production`.

1. Vercel Authentication off for the project first (`docs/deploy-settings.md` 3.5, the founder's
   ruling of 2026-12-18, §12), so dev's address isn't put behind a Vercel sign-in. Reassign dev's
   address (`skating-app-eight.vercel.app`) to the Preview environment on its `dev` branch
   (`docs/deploy-settings.md` Part 3), and build that branch for Preview by hand at once (Vercel's
   **Create Deployment**): dev's deploys are held through the cutover, so nothing else would, and
   dev's console is needed before the hold lifts. All of it **after** the first deploy has made
   the `production` branch, and right after production's branch tracking changes to it (as it ran,
   above). In the same sitting the site's two addresses swap on Vercel's **Domains**:
   `skate.report` is served by the production branch and `www.skate.report` redirects to it with a
   `308`, the other way round from before (§12, 2026-12-18; `docs/deploy-settings.md` 4.4).
   Production's `WEB_APP_URL` is `https://skate.report`.
2. The production variables on Vercel, then the first Production build made by hand from
   `production`; from the second deploy on, the approved workflow moves the branch after the
   backend and Vercel builds it.

### §3.6 — People and services, and last

1. **The founder's first sign-in.** He signs in on production; his row is re-pointed before he
   accepts (§2.4); he reaches the console. Then, on production's console, the steps no one could
   take before anyone could sign in:
   - **resume imagery** on Machinery › Imagery (the pause carried from dev, §3);
   - People reads no *pending* (§3.4's People backfills), and Privacy's *Held back* is counted
     (`erasureHolds:backfill`);
   - his Cost Ledger editor grant shows (it carried on his row).

   Then Matt, made admin once he is in. Sign-up is restricted until item 7, so he needs letting
   past it first: his user made from production's Clerk dashboard by his address, as the founder's
   was (§3.1), and a sign-in with a code, onboarding making his profile on the way in. An
   invitation or an allowlist entry would also do, but the app's sign-up form takes no invitation
   link, so whether an invitation completes there is not confirmed.
2. B08 §15 on the production instance: the settings; the `email.created` subscription with Clerk's
   delivery still on; the proof (each code email twice, ours a `sentEmails` row `accepted`); then
   Clerk's delivery off one template at a time. The founder is on Clerk Pro, so the switches are
   available.
3. Resend: the keys, the senders, the support address and both webhook endpoints are in place since
   §3.1. Production's inbound endpoint is checked still enabled (Resend disables an endpoint that
   keeps failing, B06 §1.3, and it failed every delivery until §3.4 step 2). Then `GROUP_MEMBER_EMAIL`
   moved from dev, set on production first and then unset on dev (§2.5):
   `set-variables -- --tier production --deployment <production's name> --set GROUP_MEMBER_EMAIL`,
   then `set-variables -- --tier dev --deployment <dev's name> --unset GROUP_MEMBER_EMAIL`. Both
   endpoints receive every email, so in that order a message in between is archived on both, never
   on neither. Keys go on the dashboard; addresses may go either way. A group message that arrives
   between the snapshot (§3.2) and this item is archived on dev only and never reaches production,
   since the archive carried once (§2.5); the founder accepted that gap on 2026-12-18 (§12):
   nothing is live and nobody is writing to Gli yet.
4. The tiles on `tiles.gliapp.co` and the imagery on `imagery.gliapp.co`, answering since §3.1 and
   built into the website at §3.4 step 2: checked in the browser only (the map's archive requests
   go to each, and it draws).
5. Sentry and PostHog tagged by environment and release. Dev's website builds as Vercel's
   `preview` from §3.5, so its analytics events say `preview` where they said `production`.
6. Google's verification submitted (`docs/google-oauth-verification.md`). **Strava moved to
   production** (the founder's choice, 2026-12-20): Strava allows one API app per account, so
   production holds dev's app's id and secret from §3.1 item 3, and here the app's Authorization
   Callback Domain moves to production's own `.convex.site` host and dev's two Strava names are
   unset, which turns Strava off on dev cleanly (its settings say uploads aren't available). The
   app's athlete cap is 10; asking Strava to raise it is owed.
7. **The last check before the doors open:** `preflight -- --tier production --deployment
   <production's name> --launch`, which fails on anything still owed by launch. Once it passes, the
   founder lifts the sign-up restriction on production's Clerk: that is the opening (§12,
   2026-12-18). The check: a new address can sign up.
8. **The snapshots and exports deleted:** `dev.zip`, `seed.zip`, `prod.zip` and any `*.partial` or
   `*.partial.zip` beside them, from the folder they were written to; then `ls` there shows none, and `git status
   --ignored` in the repository lists no `.zip`. Each held everyone's data.
9. **Dev's old imagery keys revoked**, once production holds its own (§3.1 item 3) and dev its own
   (§3.4 step 1): the R2 token and the Fly token dev's Convex used before the handover, which can
   still write production's bucket and start Machines on production's app. The R2 token in
   Cloudflare's token list (if it is also the one staged on `skating-imagery`, that app gets a new
   one first), the Fly token, `convex-dev-live-imagery` in `skating-imagery`'s list, with
   `fly tokens list --app skating-imagery` and `fly tokens revoke`, keeping production's own (made
   2026-12-20 under flyctl's default name).
   The check: production's next cut runs, and dev's once its imagery is resumed.

### §3.7 — Every loader's target, proven and pinned (B07-6, D473)

After the cutover the loaders run against production with `--prod`, and dev is a copy of
production's data, so a script that picked its deployment by a label could write a campaign onto
the wrong one. B07-6 gives every writer one way in (`openTarget`, `scripts/run-log/README.md`'s
*The target*). What the build found:

- **The CLI's choice, read from its own source** (Convex CLI 1.50.0,
  `dist/cjs/cli/lib/deploymentSelection.js`): `CONVEX_DEPLOY_KEY` and `CONVEX_DEPLOYMENT_TOKEN`
  outrank `--prod`; then a self-hosted URL with its admin key; then `CONVEX_DEPLOYMENT`. A name in
  `.env.local` is read only when the process doesn't define it, and an empty value keeps the file's
  out. So the pin is a frozen child environment: the choice is read once, and every call gets all
  of the variables, empty where unset.
- **`deployment:current` answers the deployment's name** (from its own URL) beside its tier, so a
  label that names one deployment while another answers is refused.
- **What the pin can't hold:** the CLI's own sign-in, through which `--prod` finds the project's
  production on each call, and a local backend restarted under the same name. A campaign's shell
  re-proves at each pass, against the tier and name it confirmed first (`RUN_TARGET_TIER`,
  `RUN_TARGET_NAME`).
- **Shell scripts called `convex run` themselves** (`run-corpus.sh`'s by-hand loop, the basemap's
  `upload.sh`): they now go through `run-log call`, which proves each call. `mirror-r2.sh` confirms
  its target before the upload and exits non-zero when its receipt isn't filed. A guard
  (`loaderTargets.test.ts`) reads each file whole under `scripts/` and every package's `scripts/`,
  and refuses a spawned `convex run` (an argv laid out one item a line included), `convexRun` used
  anywhere but as the first argument of an open, run-log's own parts (`callerFor`, `convexRunVia`,
  `selectDeployment`) imported elsewhere, `resolveDeployment(`, and a root script that runs
  `convex deploy`. Strengthened in review, it caught the aerial choosing its own deployment
  (`selectDeployment`); it now reads the choice off the opened target (`chosen`).
- **Local and rehearsal backends state `DEPLOYMENT_TIER=dev`** to be loaded; one with no tier is
  refused, and one that gives no name is judged by its tier.
- **Production by its name** (review): `--prod` opens only `diligent-guanaco-965`, so a production
  that gives no name (code older than the field) or another project's is refused, and a choice
  naming dev must be answered by `agile-bee-397`. Until dev and production run this code, every
  loader against them refuses and names the route to main's code; the runbook's step 4.5 says so
  for `backfill-cells --prod`. run-log keeps its own copy of the two names, held to the backend's
  by `packages/guards`' `deploymentNames.test.ts`.
- **The shells read `confirm-target` strictly** (review): only `dev <name>`, `dev -` or
  `production <name>`; an empty line (a launcher can exit 0 on an interrupt), a tier alone or
  anything else is refused before anything is exported, so a campaign's hold can't silently turn
  off.
- **The campaign's proof is bookkeeping** (review): `deployment:current` from the campaign CLI and
  from `record` gets one beat, like their other calls, and `run-corpus.sh`'s backstop is 300 s for
  four bounded calls a verb, so a stalled proof can't outlast the limit on the close and leave the
  row open (what D369 bought).
- **Turbo's test cache missed dependency changes** (review): `test` had no edge to its
  dependencies, so after a run-log change a local run replayed etl's and the aerial's passes. A
  transit node (`turbo.json`) now carries every workspace dependency's files into the hash, and
  `turboCache.test.ts` holds it.
- **A label on a closed pull request still runs CI**, on purpose: `CI` is a required check and a
  skipped job reports as passing, so a skip could pass a head an open pull request shares.

B07-6's second part (D474) found:

- **The console offered campaign commands for whatever row it showed.** A copied campaign's resume
  lines, Health's owed pass, the enrichment's *Afterwards*, an aerial build's run lines and the
  analytics' by-hand backfill and catalog commands now appear only on the console of the deployment
  they would write to, with `--prod` on production's; a console that can't tell offers none.
- **The aerial** takes `--prod` (the founder, 2026-12-18, superseding B05's F-4 a). Its tiles go
  to the bucket `R2_BUCKET` names and the Machines to the app `FLY_APP` names (unset: production's
  `skating-imagery`), neither chosen by the deployment. Both directions are now checked against the
  deployment's answer: under `--prod` both must be production's; without it, once dev answers that
  it no longer writes the shared data (after §3.4's handover), neither may be, so a dev build names
  dev's own bucket and app. A backend whose answer gives no `writesSharedData` is refused the same
  way while production's names are given; dev already answers it (B07-1a), so no build today is
  stopped. A pilot isn't checked: its throwaway backend never writes the shared data.
- **A known wart:** the archive's keys keep their `dev/naip/` prefix (B05) on production too; it is
  historical and names no deployment, and renaming it would orphan the archives already there.
- **The first real runs of `confirm-target`, on 2026-12-19:** against dev it answered `dev
  agile-bee-397`; with `--prod` it reached production and refused, rightly, with the CLI's own
  sentence (production has no functions yet); in a checkout with no deployment chosen it refused,
  but gave a line of pnpm's error box (`│ packages/convex`) as its reason and said the deployment
  needed main's code. Fixed in this part: the reason is the CLI's own line, and no deployment
  chosen has its own refusal that says how to name one. Through `pnpm --filter`, a refusal exits
  1, so the shells stop. `call` and a loader have still not been run for real.
- **Review, before the pull request opened:** a by-hand pass's page read every pass as dev's (a
  by-hand pass has no parent row), so on production's console it said a production pass ran on dev,
  and on dev's, after a refresh, offered its line without `--prod`; it now reads its own row's
  `isProd` by core's one rule, and a pass outside any campaign is offered only on its own
  deployment's console. *Afterwards* gave dev's commands on a console that can't tell its tier; it
  now gives none. The aerial page's Fly lines named production's app on every console; they now
  name the console's own deployment's app (`FLY_APP`, unset read as production's only where
  production's may be used), for its own builds only. An enrichment run's *Run it again* and its *Steps* copies printed dev's command on
  every console (D474's list didn't name them); they now follow core's one rule: *Run it again*
  only on the console of the deployment the run recorded on, with `--prod` on production's, and a
  step's own copy on the console's tier, but for the three steps that record no run (the
  transforms, the tiling), which reach no deployment. A guard holds each step's script to its
  `--prod`. The old Dashboard's catalog panel named dev's `measure-3dhp` on every console; it now
  names the console's own.
- **A bucket that isn't a plain name** (Greptile, review of #290): `skating-imagery/dev` passed the
  check for production's bucket and spliced into production's own. Core now holds the one rule for
  a bucket and a Fly app name; the aerial refuses any other before it reads, writes or launches, and
  so does every shell that writes to a named bucket. The aerial's run with no cloud, which named
  its bucket by an absolute path, now stands it in with an rclone `alias` remote and a plain name.
- **Every command the console prints, swept 2026-12-19:** the corpus resume and pass lines, the
  enrichment's *Afterwards*, *Run it again* and *Steps*, the aerial's run lines and Fly lines, the
  analytics' backfill and catalog lines and the old Dashboard's catalog panel follow the console's
  tier. The aerial's `scripts/aerial/spawn.sh status` and `tail -f` read only. Health's owed pass
  links to its campaign's page and prints nothing.
- **The unfinished uploads' `rclone` lines** (Greptile, review of #290) named production's bucket on
  every console, so dev's, after the handover, would have printed a `cleanup` that aborts
  production's uploads in flight. The build view now carries the deployment's own bucket
  (`imageryBucket`, by `lib/r2`'s config rule: production's only on production's own host or on
  dev until the handover, never a fallback after it), and the page names it for its own builds
  only, as it does the Fly app; with none, the two lines are left out. The Fly app now follows the
  same rule (`imageryNameOf`, shared by both): an unset `FLY_APP` read as production's had left dev's
  console, after the handover, printing production's app in its Fly lines; there it names none, and
  the list, the stop line and the logs are left out.
- **Owed, not fixed here:**
  - A build page with nothing reported yet has no build row, so it learns no Fly app and draws no
    Fly line.
  - `scripts/imagery/src/publishSearchPlan.ts` still defaults to production's bucket with no check
    of the tier, and the basemap's and the mirrors' rclone remote names are not checked.
  - The aerial's `preflight.ts` reads `FLY_APP` and `R2_BUCKET` from the process's environment,
    while `spawn.sh` sources `.env.local` again: a stage CLI run directly (not through
    `run-aerial.sh`) with shell values that differ from the file can pass the check and spawn on
    another app.
  - `preflightVerify` doesn't hold `R2_PUBLIC_BASE_URL` to the deployment the build records on.

### §3.8 — The cutover as it ran (2026-12-20 and 2026-12-21)

The runbook (`docs/deployment-and-release.md`, *The cutover*) now reads as it should be done next
time; this is what the day found.

- **The first deploy came before Vercel.** Vercel refused to track a `production` branch that
  didn't exist yet, and the first production deploy is what creates it, so the runbook's steps 4.3
  and 4.4 swapped: the deploy first, then Vercel's branch tracking, dev's address to Preview with a
  `dev` deployment made by hand, the apex to Production and `www` redirecting with a `308`,
  Production's variables, and last a deployment made from `production` (§3.5).
- **The first deploy needed the large-index box.** Run unticked, Convex stopped the push at the
  indexes on the weather archive (about 135,000 rows): production holds the seed, so its first
  deploy builds every index on it. That failed run changed nothing, since Convex applies a push
  only once it completes, and the deploy went again as a new run with **Accept index changes on
  large tables** ticked (`docs/deploy-settings.md` 4.3).
- **The quiet check's corpus repair row** isn't met by waiting: the hourly Corpus repair job laps
  in about ten days, so its row almost always reads not done. It was met by running the same job by
  hand until its lap finished, and taking the snapshot before the job's next hourly tick (the
  runbook's step 2.1).
- **The Inbox seed's clear left rows behind:** `bodyWeatherCells` rows for the sample lakes it
  deleted, and one put-in naming a deleted sample bay in `subAreaId`. Deleted and unset by hand on
  dev's dashboard before the snapshot; the fix in the clear itself is owed (the roadmap's B07
  entry). After the clear, the snapshot waited a few minutes for its geometry writes to settle
  (the runbook's step 2.3).
- **The Inbox on production read *Still being prepared*** until `inboxItems:backfill` ran there:
  the seed leaves its done record (`inboxJobRuns`) on dev. It ran every phase, `failed: 0`, and is
  now always run at step 4.6.
- **`ledger:seedRates` takes its arguments.** The runbook ran it bare; it needs the founder's
  handle and the rates, so step 4.6 now gives `--args`.
- **Production's Google Photos client is its own**, in its own Google Cloud project (*Gli
  Production*), with the Picker scope, which Google labels sensitive; dev and production hold
  different client ids and secrets. A pick worked on production. The verification is owed
  (`docs/google-oauth-verification.md`).
- **Production sets no `VITE_WORLD_PMTILES_URL`.** Unset, the map draws the regional archive
  alone, ending at its edge (`apps/web/src/lib/waterMap.ts`). The tile and imagery URLs on
  Vercel's Production are plain config on `tiles.gliapp.co` and `imagery.gliapp.co`.
- **Dev's refresh key needed nine permissions, not seven.** The imports check reads
  `_system/cli/queryImport:list`, which needs `deployment:backups:view`, and the snapshot import
  needs `deployment:backups:import` (Convex's source, read 2026-12-21; `docs/deploy-settings.md`
  5.1). The miss showed oddly: a system query refused for a missing permission answers HTTP 200
  with an error status, and the refresh said *the deployment answered without its list of
  imports*. It now names the likely permission (`scripts/deployment-data/src/source.ts`). A key's
  permissions can't be changed once it is made, so the wider key was a new key. A key holding only
  `deployment:data:view` on production begins `prod:diligent-guanaco-965|` like a full key. Dev's
  first refresh from production then finished.
- **Dev's old imagery keys** (the runbook's step 5.8). The Fly token dev's Convex used,
  `convex-dev-live-imagery`, was revoked. The R2 token dev's Convex held turned out to be the one
  production's cutter (the `skating-imagery` Fly app) used too, and the one this Mac's loaders read
  the buckets with through rclone, so it couldn't simply be deleted. The founder replaced it
  outright: a new token scoped to `skating-imagery` staged on the cutter's Fly app, a new token for
  the loaders on the same buckets put into the rclone remote and read with, and only then the old
  token deleted in Cloudflare, after which rclone still read both buckets. No key that sat in dev's
  Convex works anywhere now. The cutter's new key
  is proven: with the old token gone, it wrote its nothing-to-cut records to production's bucket at
  20:35 UTC on 2026-12-21 and 02:35 UTC on 2026-12-22. No full frame has landed since; one is
  written with the same key.
  Fly dates a secret by when its name was first made, not when it was last set.
- **Dev's own imagery keys go unused** (found at B07's close): the imagery jobs are marked
  `runsOn: 'production'`, so dev, having handed over, never cuts, and a press there is skipped too.
  Dev's bucket and Fly app (§10's ruling of 2026-12-20, to try a change on dev first) wait for a way
  to let dev cut on purpose; nothing proves dev's keys until then.
- **Strava's deauthorization webhook went live on production** after production deployed main at
  `32ff1b39d` (2026-12-21, 18:43 UTC): the secret set, the subscribe run, one subscription pointing
  at production with a matching secret, and a real removal at Strava cleared the founder's
  connection within minutes, with no push (D487; `backlog/partnerships.md`).

## §4 — Deploys

- **Production** deploys from a workflow a person approves: the backend first, the website only if
  the backend succeeded. Vercel's automatic production deploy is off; the workflow moves the
  `production` branch, so no Vercel token sits in GitHub.
- **Dev** deploys on every merge to `main`, backend then website. A branch pushed to dev for testing
  is overwritten by the next merge, and that is accepted. Dev's website follows its backend the way
  production's does: the workflow moves a `dev` branch, forward only, which Vercel's Preview
  environment builds for dev's address (D466, amended).
- **As built (B07-5):** `deploy-production.yml`, `deploy-dev.yml` and `.github/scripts/deploy.mjs`,
  each **inert until its repository variable is on** (`DEPLOY_PRODUCTION`, `DEPLOY_DEV`,
  `DEPLOY_DEV_WEBSITE`); the founder applies them from `docs/deploy-settings.md`. The rules they
  keep are D469: production takes only a commit whose `CI` check passed; the key's prefix names the
  deployment, nothing else that could choose one may be in the job (a chooser variable,
  `CONVEX_DEPLOYMENT_TOKEN`, a `.env` or `.env.local`), and `convex deploy --cmd` asks the
  deployment its own address before pushing; the log is filtered, the key masked and a schema
  error's document withheld. Dev's deploys and its refresh share one lock (`deploy-dev`); GitHub
  keeps one waiting run per lock, so a third that queues cancels the one waiting, which is started
  again by hand.
  - **Neither moves backward, measured against the backend.** The `--cmd` step, which runs before
    the push, also writes the commit being deployed into `packages/convex/convex/lib/deployedCommit.ts`
    (committed as `null`), so the record lands with the code; `deployment.current` answers it as
    `commit`. The gate and the backend step (again, just before it pushes) ask the deployment over
    its public query endpoint and refuse a commit behind or off the line of that one; an answer
    without one (an error of the function's own, or `null`) measures against the branch instead,
    and the summary says which it used. A deployment that can't be reached (a timeout, a network
    error, a 5xx) is refused while the branch exists, since the branch can lag behind the backend;
    with no branch yet, the first deploy goes through. Each refusal as older says the way out:
    forward, by a revert on main (built in review round 2).
  - **A stale gate never deploys.** The gate outputs the attempt it answered in; the backend step
    refuses when its own attempt differs, so **Re-run failed jobs** on a failed backend (which keeps
    an earlier gate's outputs) is refused and **Re-run all jobs** (which runs the gate again) goes
    on. The backend step also reads the hold again after the approval.
  - **A refused branch move** leaves a summary saying the backend is deployed and the website
    isn't, with the `gh api` command that moves the branch by hand. Whether GitHub would refuse the
    run's own token a move past a workflow change was open until 2026-12-19: it doesn't. With `dev`
    made just behind the workflows' landing (`docs/deploy-settings.md` 3.1), the first real **Deploy
    dev** run's third job moved it from `62580ed` to `a6d360d`, past the commits that added and
    changed the workflows, with the run's own token. No other token is needed.
  - **The holds.** `DEV_DEPLOY_HOLD` holds dev for a campaign on dev and through the cutover;
    `PRODUCTION_DEPLOY_HOLD` holds the production workflow for a campaign against production, which
    is where campaigns run after the cutover.
  - **The environments are `convex-dev` and `convex-production`**, named apart from Vercel's
    **Production** and **Preview**, which the repository already holds (GitHub's names ignore
    case).
- **Packaging.** The share map's renderer (`@resvg/resvg-wasm`) is an external package: the Convex
  CLI ships it whole only when it finds it in `packages/convex/node_modules`, which
  `packages/convex`'s `postinstall` links (`convexExternalPackages.test.ts`). Both workflows do a
  fresh install whose `postinstall` runs, and check that the link is there before deploying.
- **The notice's hash** is pinned in the server and bundled in the web app (PR #264's deploy note).
  Between the backend deploy and the website's, someone who must accept the terms on the old bundle
  is refused `client_outdated` and stops on *Time for an update* until a reload; a skater who has
  already accepted is never asked. Backend first stays right; the runbook notes the window.
- **There is no rollback for the backend**, so schema changes keep to widen, deploy, backfill,
  narrow, and a deploy that would fail a campaign is still announced first.
- The production deploy key lives in a protected GitHub environment (`convex-production`) that only
  the founder can approve. CI runs in shards, and the one check a ruleset requires is still `CI`, the job that
  gathers them.

## §5 — Knowing which environment you are in

- **An amber banner** across the top of every page on dev, skater and staff, driven by the tier
  the backend reports (`deployment.current`, a public query landed in B07-1a: the tier, `null` when
  unknown, and whether this deployment writes shared data), showing when the last refresh ran. Dev also gets its own tab title and icon,
  `noindex`, and sign-up mode **Restricted** on the dev Clerk instance (the founder's ruling,
  2026-12-19: existing accounts sign in, a new one needs an invitation or a user made on the
  dashboard).
- **The refresh** (B07-5) is a console page on dev that any staff member can use. Its button starts
  a GitHub Actions workflow through a fine-grained token (Actions: write) held on dev; that token
  can do far more than start a refresh, as the token bullet below says. The workflow
  reads production one table at a time through Convex's data sync endpoint with a view-only key,
  only the refresh set (people's tables are never fetched); builds a refresh ZIP; clears the Inbox
  seed on dev; imports the ZIP into dev by replacing, with its own import step and dev's deploy key;
  exports dev at once the same way and checks it with `verify -- --expected refresh.zip --actual
  dev-after.zip --refresh-set`; re-applies the seed; and runs the
  post-refresh rebuilds (§3.4's third step and the transforms of §2.1). No step reads a full export
  of production: the refresh ZIP is production's side, already through the transforms, drops and
  cleaning, under dev's numbers, and `verify --refresh-set` refuses an expected side listing any
  table a refresh never writes. Its logs print counts only, since the repository is public. It
  brings weather, season and imagery too.
  - **What `verify --refresh-set` may show after a refresh.** Only the tables dev's own running jobs
    write between the import and the export can differ: the weather caches and alerts
    (`weatherCache`, `weatherForecastCache`, `weatherAlerts`, and the hourly hazard-weather refresh),
    `waterBodies` (body summaries swept as they come due) and the Bodies library's tables
    (`bodyLibraryQueue`, `bodyLibraryRows`, `bodyLibraryCounts`, as its queue drains). The export is
    taken right after the import and before the rebuilds, so the window is short; any other table
    that differs is a failed import.
  - **The read key is `REFRESH_SOURCE_KEY`**, read by the refresh alone and never passed to a child
    process; never `CONVEX_DEPLOY_KEY`, which the Convex CLI prefers over `--prod` in a job that also
    imports into dev (`05` § 2e).
  - **The workflow keeps its own import and export steps, with dev's deploy key**, which can reach
    dev alone; `import-data` and `export-data` are for the commands the founder runs by hand (§3).
    Both strip every deployment-choosing variable, a deploy key included, so in a job with no
    `convex login` they would have no credential; nothing here depends on another way in. What the
    workflow's import shares with `import-data` is the reading of a failed import
    (`importOutcome.ts`, below).
  - **It never asks production for its table numbers** (§2.2). An empty table's number comes from
    dev's own list, the `_tables` of a dev export, or `tables` run with dev's key. A refresh-set table
    dev's list lacks stops the run, named; so does a production number that belongs to another table
    on dev, naming both.
  - **People's drawings stay on production** (§2.1, D464). The workflow names production's staff
    with `--staff <the founder's id, each moderator's>`, each checked as an id from the profiles
    table; anyone else's drawing, and every row that names it or its bays at the top level, stays off
    dev, and the library's counts lose their share. `--staff` is required: `--staff none` keeps every
    drawing off dev, the founder's own included, and leaving it out stops the run. What dev loses
    by it: every body a production skater drew, **those staff have since accepted into the corpus
    included**, with their bays, put-ins, features, landmarks, place-name placements, corpus tasks,
    library rows, geometry facts, links and pins, cells, shapes, outlines, map rows and weather
    links. Staff can't see or try curation on those bodies on dev. Rows deeper in other bodies that
    name one are dropped or cleaned as at the seed (§2.1), and the run prints each field with its
    count. Every reference a refresh judges has a treatment (§2.1), so no row anyone makes on
    production can stop it for good.
  - **The Pre-Season Pass on dev after a refresh.** Production's `pattern` and `candidate` tasks never
    come, and `import --replace` deletes dev's own with the rest of `corpusTasks`, so dev's pass
    row keeps its counts (`total`, `decided`) with no tasks behind them, and a decision made on dev's
    pass is lost. No table holds a task's id, so the pass's readers find its tasks by index and find
    none; none was found to throw (`corpusPass.ts`, `corpusPasses.ts`, read, not run). Dev's own
    audit rows about those tasks stay, naming tasks that are gone; their undo wasn't checked. A rebuild
    restores it: delete dev's `corpusPasses` row for the season, then `corpusPasses:startNow` with
    the season and `dryRun: false`, which recomputes `hazardRecurrence` from dev's own hazards and
    files the tasks again (an open pass's row makes the rollover do nothing, so the row goes first);
    `corpusTaskJobs:repair` confirms `corpusTaskCounts` (the refresh already took the pass tasks'
    share out). **Decisions made on dev's pass tasks are lost**; nothing brings them back.
  - **After a refresh, dev's rows can name production's staff**, who aren't on dev; the console shows
    no one in their place (§2.2), never an error. The page shows the last run (when, and each table's
    count before and after) and warns that a refresh overwrites curation made on dev and deletes
    bodies drawn there, and: *A refresh replaces dev's Pre-Season Pass tasks with none: any decision
    made on them is lost, and the pass comes back only by deleting its row and starting it again.*
- **Never on production.** The page's route is not registered there and the server refuses the
  call.
- **As built (B07-5).** `refresh-dev.yml` runs `.github/scripts/refresh.mjs` one step at a time
  (gate, begin, count, read, clear, import, seed, rebuild, finish), each recording its step on the
  press's `devRefreshRuns` row so the page follows it; `docs/deployment-and-release.md` has the
  steps, and what dev is left with when one stops.
  - **Inert until switched on** (`REFRESH_DEV`), held by the campaign hold, main only, and dev's lock
    shared with its deploys.
  - **It can't target production.** Every step that writes holds dev's deploy key (refused unless it
    begins `dev:agile-bee-397|`), refuses anything else that could choose a deployment, and first
    asks the deployment that answers for its own host (`devRefresh:answering`), stopping unless it
    is dev's; every `devRefresh` function refuses off dev besides. Production's read key reaches the
    read step alone, which refuses a deploy key beside it, and never a command that writes.
  - **Counts only, in public.** The `deployment-data` commands print counts and table names; the
    import's *Added N* and the seed's count lines are shown; every other output goes to a file on
    the runner. The ZIP is written by absolute path to the runner's temporary folder, never uploaded,
    and deleted with the run's files in the last step however the job ended.
  - **Counts before, copied and after** come from the CLI's own count query (`counts`, a new
    `deployment-data` command, reading dev) and the rows the ZIP wrote (`refresh --counts`). The
    import is atomic, so once it succeeds a table whose count after differs from what it wrote was
    changed since. Dev reads the counts as it takes the last of them (`devRefresh.counts`, core's
    `reviewRefreshCounts`): a move in a table dev's own jobs write is theirs, by
    `lib/devJobTables` (each table with the crons that add or remove its rows, counted only while
    one of them runs here by its `runsOn` mark); any other difference, or rows left in a table the
    copy emptied, is kept on the row as `unexplained`, and the run goes on to the seed and the
    rebuilds and closes *succeeded* but reading *Finished, but it needs a look*, naming the tables.
    It stops only when a table the copy filled is empty afterward and no job of dev's writes it.
    Measured on a throwaway local backend (review round 2): `convex import --replace` with a table
    whose `documents.jsonl` is empty empties that table, and a table listed in `_tables` with no
    folder is emptied too; one absent from both is left alone. A refresh leaves out bodies people drew on production
    and production's pass tasks, so those tables' counts after sit below production's own; the page
    says that is expected.
  - **Staff drawings, optional.** The read step passes `--staff`: the profile ids in the `convex-dev`
    environment's secret `REFRESH_STAFF_IDS` (a secret: GitHub prints a variable's value in the
    step's public log), or `none` when it is unset; no other step sees it. The
    founder approved it (2026-12-17): once `REFRESH_STAFF_IDS` is set, the drawings of the staff it
    names cross to dev on every refresh.
  - **Staff ids kept off the public log** (Greptile, review of #286). GitHub masks a secret only as
    it is stored: one stored as `a, b` reaches the child as `--staff a,b`, which pnpm repeats in its
    header, and no single id of a list is masked on its own. Before the read starts any child, the
    step masks each id (`::add-mask::`, as the seed masks its operator's id) and hands each to the
    filter its shown lines pass through (`makeRedactor`'s other values, blanked as `***` like the
    key), so the summary, which no mask reaches and which is drawn from those lines, never carries
    one either. The private file on the runner keeps the lines whole.
  - **An import that may still be running** (Greptile, review of #286). A failed or canceled
    `convex import` can leave the import running on Convex, and the next press's `import -y` would
    start a second beside it. The import step reads a failed import by the seed tools' own rule,
    moved into `scripts/deployment-data/src/importOutcome.ts` (no imports, erasable types only, so
    `refresh.mjs` loads it with plain Node in the step that needs it; the gate's checkout holds
    `.github/scripts` alone): *as they were* only for an import known to have ended, and otherwise a
    stop that says it may still be running, where the dashboard lists it, and not to press Refresh
    until it ends. The run closes *failed* or *canceled* as before; nothing holds the button. The
    next press is what's held: `count` asks dev first (`deployment-data imports`, dev's key read as
    `REFRESH_SOURCE_KEY`, reading `_system/cli/queryImport:list`, the list the CLI itself checks
    before an import, counting `in_progress` as it does) and stops, nothing started, unless dev
    lists none; a state it doesn't know, or a list it can't read, stops too. `import` asks again right
    before it imports. The page's words for a stop while importing say the import may still be
    running, since the row doesn't keep how it ended. Not seen: an import started by hand on dev in
    the seconds between that check and the CLI's own start, and one Convex leaves out of the list.
    Read from the CLI's source (1.50), not run against a real import.
  - **How a run closes.** The seed step records *failed* before it starts, so an early stop never
    reads as filed. `begin` refuses a press older than the start wait, so a stop before the import
    leaves dev unchanged. The last step runs whenever `begin` ran: a run is *succeeded* only on
    `begin`'s word and a green job, *canceled* when GitHub reports it canceled (a cancel and,
    perhaps, a timeout: the page says *Canceled or out of time*), and *failed* otherwise; a row no
    longer running is left as it is.
  - **No step fetches a full export of production.** Checking a refresh by hand compares its ZIP
    with a fresh dev export (B07-1b's command).
  - **The seed is filed again as the person who pressed**, when they are an active admin on dev (its
    moderator acts need one); a moderator's refresh leaves it cleared, and the page says so before
    the press.
  - **"Not registered on production", as built:** TanStack's route tree is one bundle for both, so
    `/admin/refresh` exists in it; the rail draws the page only where `deployment.current` says the
    tier is dev, the layout and the page send anyone elsewhere to the Overview, and every function
    behind it refuses off dev.
  - **The banner's value:** `deployment.current` also answers `lastRefreshedAt`, the newest
    succeeded run's finish on dev and `null` elsewhere, for B07-3's *Last refreshed* slot.
  - **The token** (`REFRESH_DISPATCH_TOKEN`, fine-grained, Actions write only) is read by the server
    alone; the preflight fails it on production. GitHub has nothing narrower, so it can do much more
    than start a refresh: start any workflow by hand with any inputs (the deploys among them), re-run,
    cancel or delete runs and their logs, delete artifacts and caches, turn workflows off or on,
    approve a fork's run, change the OIDC subject template. It can't approve a deployment waiting in
    `convex-production`, touch secrets or variables, or push. Its expiry is 30 days; revoking it is
    deleting it on GitHub and unsetting it on dev (`docs/deploy-settings.md` 5.2).

## §6 — Per-person limits, and global ceilings

There was no general per-person limiter before B07-2 (checked 2026-12-17). The build is one limiter
keyed by person and action (the table `personLimits`; `takeLimit` refuses, `countLimit` counts
without refusing), plus a global ceiling per shared provider, with a guard
(`packages/guards/src/outsideCallLimits.test.ts`) that fails when a public function reaching an
outside service, mail or a stored file declares neither, nor a staff gate, an older bound of its own
or a written exemption. A limit is at most so many in any rolling window, not a calendar day. At a
per-person limit the skater gets a toast that says when it lifts; at a ceiling the skater gets a
toast and staff an alert. Staff are exempt from the per-person limits, not from the ceilings. **The
limiter never blocks a sign-in code:** B08 caps those itself (D448), and they are exempt from every
ceiling. Every row blocks launch. Every number is in one settings block, `LIMITS` and `CEILINGS` in
`packages/core/src/rateLimits.ts`; the "prune person limits" cron clears expired rows on both
deployments, and `personLimits` stays behind at the seed and on a refresh (§2.1).

| Action | Per person | Global ceiling |
|---|---|---|
| Home or travel base change (`profiles.setHome`, `setTravelBase`; an ORS recompute each) | 10 a day | ORS 450 isochrones a day, shared with their retries (D514; 1,500 until then) |
| Address suggestions (`geocode.suggest`) | 100 a day | Geoapify 2,500 a day |
| Weather a person asks for, fetched on a cache miss (forecast, weather since, past weather) | 200 a day | Open-Meteo 7,000 weighted calls a day |
| Weather fetched by `reports.create` and `posts.create` | none of its own (§6.1) | Open-Meteo, the same 7,000 |
| Reports, counted as reports (a post of three costs three) | 20 a day | none |
| Photo uploads (`photos.generateUploadUrl`) | 60 photos an hour (120 upload addresses: a full image and a thumbnail each) | none |
| Comments (a notification each) | 30 an hour | none |
| Flags (`contentFlags.flag`; a staff email per new flag; re-flagging an open one is free) | 20 a day | none |
| Data export (`dataExport.requestExport`) | 1 a day | none |
| Hazard photos, counted apart from other photos | 60 photos an hour (120 upload addresses) | none |
| Lake and bay requests (each asks the national catalog and is an Inbox item) | 20 a day | none |
| Google Photos picks started (a consent and a picker session at Google) | 20 a day | none |
| Google Photos photos fetched (each up to 8 MB through the server) | 300 an hour | none |
| Group reply address confirmations (`groupReply.confirm`; each asks Clerk) | 20 a day | none |
| Group reply codes sent (`groupReply.begin`, `groupReplyBegin`: each starts a change and sets off a code email, a resend included) | 20 a day | none |
| Strava pushes (the app's Strava quota is one for everyone) | 10 a day | none |

The first eight rows' numbers are the founder's (2026-12-17). The rows after them, but the group
reply codes, are the build's answer to the paths the first audit missed (seven of them; this line
said six), and the founder kept them as built (2026-12-17). The group reply codes row came with
B07-7 (D475), when `begin` stopped refusing another account's address. Of that audit's other paths, a bounty counts under the weather limit, the terms copy at
signup is one per account per terms version, and the export email rides the export limit. Already capped by their own phases, so not limited again: support
tickets (5 an hour, `support.create`), group shares (3 posts a day and 20 share rows a person a day,
D461), the code emails (D448, the group reply address's code among them), and the inbound mail of
the group archive and support (300 a day a group; the webhooks' own checks). The emailed images are
read by staff only.

**Reads without sign-in** (the founder's answer of 2026-12-15, by default): visible reports, their
photo addresses, and profile names and avatars answered anyone holding the deployment address. From
B07-2 they require sign-in, so a scraper needs an account that can be banned. The lists are in
`packages/guards/src/signedInReads.test.ts`, each open one with its written reason:

- **Answered empty to a signed-out call:** `reports` (`listByWaterBody`, `listCardsByWaterBody`,
  `get`, `recentCardsForBodies`, `recommended`), `posts` (`listFeed`, `listFavoritePosts`,
  `searchFeed`, `getForReport`), `comments.listByReport`, `photos.getUrls`, `profiles`
  (`publicByIds`, `getPublicProfile`, `searchProfiles`), `gpsActivities.getForReport`,
  `search.resolveRecents`, and `bounties` (`getDetail`, `listForBody`, `listOpen`).
- **Every hazard in full, without who (D3):** `hazards` (`get`, `listClusterMembers`,
  `listForBody`, `listInViewport`) and `hazardConfirmations.listForHazard` answer a signed-out call
  with every hazard, sighting and vote, but no reporter's or confirmer's name, avatar or profile id.
- **Still open:** hazard photo addresses (D3; an empty answer could read as "no hazards", and the
  founder rules on these), the seasons a lake has reports in, the map labels' report counts, put-in
  markers, and access photos. `deployment.current` answers anyone (§2.3).

Both apps subscribe to a gated read only once Convex says the caller is signed in
(`useSignedInArgs` / `useSignedInQueries`), so the empty answer a loading token gets never draws as
"none"; the guard holds that and catches a gated read defaulted on the client.

### §6.1 — What the build found (2026-12-17)

- **The weather repair leaves room for people.** The cron's partial-day weather repair, and staff's
  *Run now* on the Open-Meteo jobs, stop at a repair line of 6,000 weighted calls: the 7,000 ceiling
  less a headroom of 1,000 (`OPEN_METEO_REPAIR_HEADROOM`), so a catch-up day can't spend the line a
  skater's own weather is refused at. Days it leaves partial wait for the next run. Safety work (the
  hazard weather refresh, the weather alerts, the archive's crons) goes past the ceiling; only
  lookups a person asks for are checked.
- **A hazard is never held (D3).** A post that really files a hazard is counted toward the day's
  reports but never refused, and creating a hazard and voting on one have no limit. A hazard whose
  photos meet their own limit posts without the photos it couldn't send, and the toast says so.
- **A post that can't file a hazard is refused before anything is written.** No hazard drawn, no id
  to bundle, and no located open or skim sighting that could pin: such a post is decided first, so a
  refusal costs one row's read. Any other post is decided inside the create's transaction after its
  members are written, from what it really filed, so an id that attaches nothing is no way past the
  limit. A property test holds that the early decision never refuses a post the late one would let
  through. On a throwaway local backend, the early refusal took 41–91 ms and read two documents, and
  of two posts sent at once by someone with room for one, one landed and the other was refused on
  its retry.
- **The weather `reports.create` and `posts.create` fetch** is bounded only by the service-wide
  Open-Meteo ceiling, not by the 200-a-day weather limit; the 20-a-day report limit bounds it per
  person. Accepted in review.
- **A refusal loses nothing.** A report a limit holds stays queued and editable and sends itself
  once the window clears; a Strava push the limit holds uses up none of its three tries; Google
  Photos stops asking for the rest of a pick after the first refusal; the weather panel shows the
  days already held.
- **A ceiling is a check, not a reservation.** Calls in flight when the day's count reaches the line
  still go out, so a ceiling can be passed by as many calls as are running at once.

## §7 — The public pages, and privacy

### §7.1 — The pages (B07-3)

- **Home** at the root, with no redirect: signed out, a small placeholder of our own (what Gli is,
  in a few sentences, sign-in, and links to the terms and the privacy notice), which the designed
  page replaced on 2026-12-30 (D537); signed in, the map, so no existing link changes. Nothing on it
  says or implies that ice is safe.
- **`/privacy`** rendered from `PRIVACY.md`, replacing the link to GitHub in `links.ts` (every client
  links the notice on GitHub's `main` today).
- **`/terms`** becomes a public reading page and still works as the acceptance step part-way
  through sign-up.
- **`/delete-account` and `/support`** as public pages that say how, for people who are signed out.
- Headers, `robots.txt`, the favicon and share image, fewer and larger chunks, and no prefetch while
  signed out. The pages also satisfy Google's verification rules
  (`docs/google-oauth-verification.md`).
- **Ma281's web words:** the report delete confirmation, and a new confirmation on a comment's
  *Delete* titled "Delete this comment?", both saying: "It comes off the lake and the feed now, and
  you can't bring it back. We erase it for good after 30 days. If it's been flagged or a moderator
  stepped in, we keep it until that's settled." `PRIVACY.md` already says it (#264). A comment's has
  had words of its own since 2027-01-01 (D666).
- **Clerk's sign-up challenge** needs no code change (checked 2026-12-14, again 2026-12-20). The
  report-only Content-Security-Policy B07-3 added (`lib/securityHeaders.ts`) already allows what
  the challenge needs, and any enforcing one must keep it: `script-src` the Clerk Frontend
  API host, `https://challenges.cloudflare.com` and `https://*.protect.clerk.com`; `connect-src` the
  Frontend API host and `https://*.protect.clerk.com:*`; `frame-src`
  `https://challenges.cloudflare.com` and `https://*.protect.clerk.com`; `worker-src 'self' blob:`;
  `img-src https://img.clerk.com`; `style-src 'unsafe-inline'`. Production started on the new
  protection; development moved to it on 2026-12-20, and with both on it the legacy
  `<div id="clerk-captcha">` came out of the sign-up card. A challenged sign-up by hand (a VPN, an
  emailed code and a provider) has not been tried yet.

**What the build found (B07-3, 2026-12-18).**

- **The tier, until the backend answers.** The website asks `deployment:current` on the server and
  only an explicit `production` goes unmarked; `dev`, a `null` tier or an unknown word is marked,
  and a `null` tier on production's host is logged as an error. With no usable answer (a timeout,
  an error, a non-200, or a backend without the query, which is the cutover's case), the tier comes
  from the Convex host the website talks to: only `https://diligent-guanaco-965.convex.cloud`, with
  no port, goes unmarked. This is how D465 behaves until the backend answers (the governor's
  ruling: keep it); it can't let dev pass as production, since dev's website talks to dev's host.
  An explicit `production` or `dev` is kept for the life of the server; anything else is asked
  again after 30 seconds. Web keeps its own copy of the host, and `packages/guards`'
  `productionHost.test.ts` holds it to `lib/deployment.ts`'s `PROD_HOST` and `isProdHost`.
- **The dev strip** sits over the full-screen pages (sign-in and the way in) and under every
  dialog, sheet, menu and toast. It first drew under sign-in; stories that ask the browser what is
  painted now fail without the fix. It has room for the last refresh's time, which waits on
  B07-5's refresh. Dev also gets a `[Dev]` tab title, an amber icon, and `noindex` in the head and
  as an `X-Robots-Tag` header.
- **The CSP is report-only,** built per deployment from its own hosts, with every Clerk host
  listed above. It sends no reports anywhere yet.
- **A visitor downloads none of the skater app.** The skater layout and Explore load on demand.
  Cold loads of a local production build (`pnpm build`, then Nitro's node server, against dev's
  Convex and Clerk), main before and B07-3 after:

  | Page | Requests | Bytes | Same-origin JS requests |
  |---|---|---|---|
  | Signed-out `/` | 218 → 21 | 5,242,076 → 3,195,472 | 201 → 6 |
  | Signed-in map `/` | 225 → 118 | 5,889,612 → 5,865,729 | 204 → 97 |
  | Console `/admin/inbox` | 264 → 157 | 7,014,839 → 6,997,485 | 245 → 138 |

  - main's signed-out `/` ends at `/sign-in`, so that row compares main's sign-in page with the
    home page.
  - Nitro's node server sends files uncompressed and Vercel compresses them: the signed-out home's
    same-origin part is about 746 KB with brotli, and reading the page needs about 77 KB (the HTML,
    the CSS and Saira).
  - The numbers predate B07-3's last commits, which change the gate's return rules, words, focus,
    the strip's stacking and tests, not the chunking.
  - The startup chunk (about 2.4 MB before compression) has no dominant part. What could shrink
    it after B07, each its own measured change: PostHog loaded after first paint (14.6%), core's
    barrel kept out of startup, the console's word files moved back behind its routes, and Martian
    Mono preloaded only where mono text is drawn.
- **Back where you were after signing in.** A signed-out deep link comes back after sign-in,
  including through a new account's steps, with 30 minutes from sign-in. A session that runs out,
  or a sign-out in another tab, keeps the tab's page for the same Clerk user only; *Sign out*
  pressed in the tab keeps nothing. Every address handed in goes through one check
  (`lib/sitePath`): a plain path on this site, or the default.
- **The open pages reach everyone.** `/support` and `/delete-account` open at any step, including
  someone held on a step and a skater whose sign-in Convex refused.
- **The deletion page follows the code:** the email leaves the profile at once but stays with the
  sign-in until the deletion is final (`requestDeletion`'s `deletionEmailKey`). `PRIVACY.md`'s
  matching line is B07-4's to correct.

### §7.2 — Privacy and consent (B07-4)

- **Consent is asked after sign-in** (a welcome step) with a Settings switch, and PostHog stays off
  until yes. Nothing else depends on it, so a refusal breaks nothing. PostHog's three feature flags
  (`latest-text-search`, `latest-skater-filter`, `gpx-import`) move to Convex, so a refusal turns no
  feature off.
- **What the notice lacks** (read 2026-12-17): sharing a post to a Google Group; the group archive
  (D447 amended); Vercel among the processors; the lawful bases; transfers out of the EEA; the right
  to complain to a supervisory authority; cookies and local storage; and the retention of the code
  emails' records (`authEmails`, two days) and the send log (`sentEmails`, 90 days). All go in, and
  the export's gaps are closed.
- **Deletion reaches PostHog,** and the dormant `/rink` rewrite to PostHog in `apps/web/vercel.json`
  is removed (a same-origin proxy would send the Clerk session cookie to PostHog).

**What the build found (2026-12-18):**

- **The ask docks below the page, with a quiet *Not now* (D470).** A new account meets the question
  as the first page of `/welcome`, after the terms. An account past the welcome that was never
  asked, or answered older wording, sees it as a strip at the foot of the page: `SkaterFrame`'s
  `dock` slot takes its own room, so the map's controls, a hazard mark and the end of a list stay
  above it. Its ✕ answers nothing and keeps it away for the rest of that tab's visit. *Yes* and *No
  thanks* are the same button at the same size, neither preselected. A build with no PostHog token
  never asks, since one check decides both starting PostHog and asking.
- **PostHog starts only after a signed-in yes.** Signed out, the SDK isn't even downloaded. A *no*
  stops it and clears its storage in this browser before the answer is saved, so a failed save
  still leaves it stopped. After a yes it gets the typed events, page views with handles and query
  strings removed, and taps as an element's shape, never its words; no replay, flags or outside
  scripts. A real SDK test holds this at the network and storage level.
- **The flags fall back to their defaults (D472).** `featureFlags` rows hold the three flags (no
  row is off), read signed in by `featureFlags.current` and set by staff with `featureFlags:set`. A
  missing or throwing read, as when the website deploys before the backend, gives each flag's
  default instead of taking a page down.
- **Every finalized deletion asks PostHog, whatever the answer was (D471).** The tombstone writes an
  `analyticsErasures` row and schedules the send and a watch in its own transaction. Either PostHog
  name unset makes the row *owed* (one staff email, not one per deletion); a retryable answer
  retries on the Clerk delete's schedule; past it, or on another refusal, it's *failed* and staff
  are emailed. The watch finds a send that died after two hours, and `sendOwed` requeues owed,
  failed and stuck rows, 50 a run. An id PostHog never saw answers with nothing found, and counts as
  done. None of this has run against a real PostHog project: every test stubs the request.
- **The export gained what it lacked,** read in a query of its own with per-table caps
  (`RECORD_CAPS`; at worst 15,013 documents and 1,109 ranges, proven in the harness) and a
  `recordsCapped` list when one is cut, and `moderationDecisions`: what moderators decided about a
  person and their posts, and when, never who decided or flagged it, nor the reason staff wrote
  down. Usage analytics aren't in it, since PostHog holds them; the notice says to ask support.
- **The seed leaves both new tables behind.** `featureFlags` (each deployment's own; dev's mustn't
  seed production) and `analyticsErasures` (keyed by this deployment's Clerk ids) are ruled leave,
  and the founder's `analyticsConsent` is cleared at the seed, so production asks him again. With
  B07-2's `personLimits` the schema holds 156 tables. The preflight lists the two PostHog names as
  one group, owed by launch on production and optional on dev.

## §8 — Branded sign-in codes (B08's, done)

Built in Phase B08 (D444, D448; #256): our sender and templates through Clerk's `email.created`,
capped per inbox and per network. What stays here is the production half, in §3.6: B08 §15 run on
the production instance at the cutover.

### §8.1 — The ways in on the web (B07-7, D475)

Asked for by the founder on 2026-12-19 and ruled the same day: Google and passkeys first, then a
phone number added in Settings (his option A), Apple beside Google, Microsoft off, and Clerk's
first and last name no longer required (the name is ours, asked in onboarding).

**What was built.**

- **The cards.** Below the email form, an *or* rule and one button per provider from a closed list
  (`auth/socialProviders.tsx`: Google, Apple), each with its own mark and *Continue with …*. Both
  cards start the trip with `signIn.sso`; the sign-up card's old `signUp.sso` was refused before
  leaving while sign-ups are Restricted, and its one advantage, the bot check before leaving, is
  covered on the callback page, where Clerk challenges a suspicious sign-up in
  `<HandleSSOCallback />`. Clerk's `sso` does nothing, and says no
  error, on an attempt that already has an id and nowhere to go, so a stale attempt (an emailed
  code's, a passkey try's, one from before a reload) is reset once Clerk has loaded and after each
  passkey try that didn't sign in. Whether the page is leaving is read off Clerk's own attempt, the
  provider address it sends the browser to: with one the button spins for as long as the provider
  takes, with none the card says at once that it didn't finish. Coming back by the browser's Back
  button from its page cache clears the card.
- **`/sso-callback`** renders Clerk's `HandleSSOCallback` in the *Signing in* look, remembers which
  card the trip started from (`?from=sign-up`), and answers every way it can end: signed in (counted
  as `sign_in_completed` with the provider), a new account (onboarding), sign-ups closed, backed out
  or refused at the provider (*That sign-in didn’t finish*), a step we don't build (*incomplete*,
  said once, on the sign-in card), or a slow page (a link back to the card after 12 s). The word goes
  back to the card in memory only, tied to the trip and cleared when read. It is never a place to
  return to after sign-in.
- **Passkeys.** *Sign in with a passkey* on the sign-in card where the browser supports one; a
  dismissed sheet says and counts nothing, any other failure says *That passkey sign-in didn’t go
  through*. Settings › Account lists them (name, added, last used), adds, renames and removes them
  behind a confirm, ten at most, each through Clerk's reverification.
- **A phone number.** Settings › Account's *Phone number* block adds one US or Canadian number,
  confirmed by a texted code, shown masked, removable behind a confirm; a number left unconfirmed
  shows as *not confirmed yet* with *Confirm* and *Remove*. The sign-in card's first field then
  takes an email or a number and sends the code by text; the sign-up card answers a number with a
  line saying to start with an email. The parser takes forgiving input to E.164 and refuses
  N11 codes. The number never reaches Convex, PostHog, Sentry or a log line.
- **Onboarding.** The single *Your full name* field is prefilled from the given and family name
  Google or Apple gave Clerk (`onboarding/nameParts.ts` keeps the two parts apart for the split
  that follows). A Google sign-up's picture becomes the profile photo through the existing mirror;
  the welcome Profile step shows it and can remove it.
- **Settings › Change email** goes through reverification, says its refusals in our words (an
  address problem on the field, the rest as toasts), and the Account row names only verified links.
- **Clerk** moved to `@clerk/tanstack-react-start` 1.7.33 (`@clerk/react` 6.22.2 nested under it,
  `@clerk/shared` 4.54.0 for the web app), whose `HandleSSOCallback` has the sign-up-side dead end
  that 6.18.9 lacked. The phone app's `@clerk/expo` 4.16.2 and its `@clerk/react` 6.18.9 are
  unchanged, but the one `@clerk/shared` under both moved from 4.46.0 to 4.54.0. The Clerk plan is Pro
  (confirmed by the founder, 2026-12-19).
- **Strict enumeration protection** (the founder's ruling, 2026-12-19; he set it on production's
  and dev's Clerk that day: read from outside that afternoon, `enumeration_protection.enabled` is
  `true` on both, Microsoft is off on both, and Google and Apple are the only social connections
  on). Under Strict an email with no account still reaches the code step (Clerk emails
  the address a notice instead of a code), a number with no account reaches it and nothing is
  texted, a sign-up with an address that has an account gets no code (Clerk tells the owner to sign
  in), and adding a taken address or number in Settings shows its code step and sends nothing. So
  every one of those steps now says *if*: "If … has a Gli account, a code is on its way", "If the
  number ending in … is on a Gli account, we’ve texted it a code", "If … is new to Gli, a code is
  on its way", and in Settings "A code is on its way to …, unless it’s already on another Gli
  account", each with a quieter way out (the spelling, the other card, the email for a number). The
  wrong-code line no longer says to check the newest email or text. The lines live in core
  (`codeStepWords.ts`), so the phone app's two code screens and its *Change email* say the same
  (they said *Enter the code we emailed to …*); a test reads every string the web's code steps and
  their refusals can show and fails on one that claims an account or a send, outside a short list
  kept by key with the reason for each. The three lines that state an account fact are what Bulk
  returns and are not expected under Strict; the docs don't name which error codes stop, so the
  Bulk path is kept as it was rather than assumed away, and the by-hand walk below is what checks
  it. **Measured on dev** (by the B07 thread, 2026-12-19, with Strict on and sign-up Restricted:
  each attempt created only, no code asked for): a sign-up for a known test address and for an
  unknown one both answer `sign_up_mode_restricted` (403), so the card's closed line shows either
  way; a sign-in for a known and for an unknown address both answer `needs_first_factor`. On
  production a sign-in for an unknown address also answers `needs_first_factor`, with an
  `email_code` factor offered. In Settings (by the B07 thread, the same day, signed in as a test
  account on dev): adding an address that is already another test account's primary answered
  exactly as adding a free one, the create 200 with an id and the first send 200 with an expiry
  set, and the address stayed on the account, unverified, until removed. So the check that a code
  really went out (`settings/clerkState.ts`) can't tell the two apart on a first send; the code
  step's *unless it's already on another Gli account* is what covers it. A resend couldn't be
  compared: Clerk's own send limit answered `too_many_requests` from the fourth send in about a
  minute, for both addresses alike, and was still refusing more than three minutes later (a code
  tried then answers `verification_not_sent`). So the rate-limit line says *Wait a few minutes*,
  and `verification_not_sent` reads as the wrong-code line, true either way. A right code that
  ends in a sign-up transfer (`firstFactorVerification` *transferable*; the cards never pass
  `signUpIfMissing`) says the address or number isn't on an account, on its own line. The runbook's
  step 1.1 keeps the click path and a read-back of Clerk's public settings, as the check for the
  cutover. `preflight --launch` reads only Convex's variables, not Clerk, so it has no check of
  its own.
- **Production's providers, from outside** (by the B07 thread, 2026-12-19, after the founder saved
  Google's credentials in Clerk): the Google start now carries a client id, comes back to
  `https://clerk.skate.report/v1/oauth_callback` and asks for `profile`, `openid` and `email`, and
  Google's sign-in page loads with no error, reading *to continue to skate.report* (the app's name
  and logo show only after Google's brand verification); Apple is unchanged; a Microsoft start is
  refused (`form_param_value_invalid`). The consent screen's domain and links, and what a logo
  sets off, are in the runbook's step 1.1. Photos' first real run is a by-hand check after the
  cutover.
- **Last used** (the founder's request, 2026-12-19). Both cards mark the way in this device used
  last with a small outline badge on that button's top-right corner, straddling its top edge (the
  founder's choice, 2026-12-19), out of the flow, and in the button's name through hidden text, never an `aria-label`. It is Clerk's
  `client.lastAuthenticationStrategy` read through a closed list (`auth/lastUsed.ts`, its provider
  entries built from the providers' list): Google, Apple, a passkey, an emailed code (`email_code`,
  and `email_address`, which Clerk may record for the same sign-in), a texted code. Nothing shows before Clerk loads, for no record, or for a way the card doesn't offer;
  the sign-up card never marks its emailed code, which makes an account; and the sign-in card's
  empty field offers a texted code to a device that came in by one, so its mark has a place. The
  installed SDK's type lists no `passkey` value (it lists `email_address`, which Clerk may record
  for an emailed-code sign-in, as for a password one, and which the cards read as the emailed
  code); `passkey`, Clerk's own strategy name, is read anyway. The
  type doesn't say whether the value survives sign-out (clerk-js clears it when the client itself
  is destroyed). **The badge always shows**, on every marked button at every
  card width: it sits above the words' line, so it never meets the words. It is 0.875rem tall
  (the kit's outline badge, shorter than its default 1.0625rem), on the card's own ground, rises
  0.25rem above the edge and ends 0.625rem into the button, inset 0.75rem from the right, clear of
  the corner and its dots. The kit's focus ring reaches 4px out; in the cards' 0.625rem gap the badge
  is 0.375rem clear of the button above, 2px clear of that button's ring. The badge lies over the
  marked button's own ring, which covers it for its width, so its letters are never cut (the
  founder's call, after a render of the ring drawn over it flattened their tops); the stories
  check the geometry, the badge over the lit ring and every kind of button (the three
  method buttons at the card's widest and at a phone's width, the code button, and the real card
  with the middle one of three marked). While a marked button is busy, its badge fades with its
  words under the spinner. The measured fit check it replaces hid the badge on all three method
  buttons in the real card. **Not fixed:** on a device whose last way in was a texted
  code, the sign-in card's main button reads *Email me a code* until Clerk loads, then *Text me a
  code*; the card has no not-yet-loaded state to hold it in, and building one is more than the
  swap is worth.
- **The group-reply address** (Settings, B08 §17) no longer says whether an address is on another
  account before a code proves it is the person's own: `groupReply.begin` used to look the address
  up and refuse a taken one at once. Now `begin` takes any well-formed address and `confirm`, after
  a right code, refuses one on another profile (*That address belongs to another account*).
  `begin` is limited to 20 a day per person (`groupReplyBegin`, a proposed number; each *Send a new
  code* counts, as it starts again). Its Clerk calls go through reverification, as *Change email*'s do, and a new
  address goes on Clerk before `begin`, so Clerk's *confirm it's you* comes before a change is
  counted (under Strict Clerk answers another account's address as a free one, so this tells no one
  more than `begin` does; an address `begin` then refuses comes off again). A right code for
  another account's address has verified it on this person's Clerk user too, where it would stay
  as a second way to sign in, so `confirm` refuses it as `taken` and the page takes back off an
  address its own code verified (remembered by id for the visit, so a retry still knows), judged by
  the account, through reverification; never the primary or an address verified before. A removal
  that doesn't land goes to Sentry as a message (the flow and why, no address); the person reads
  only the taken line. `taken` is thrown as its words, as `confirm`'s refusals always were, so a
  page from the build before shows its ordinary toast while the backend deploys first; the page
  knows it by those exact words (core's `isGroupReplyRefusal`). A retry after a lost answer that
  the server had stored answers *Start again*; with the address already where replies go, the
  page takes that as the success it was. The other functions that read an address or a handle were
  checked: the support and consent lookups are staff-only or internal, and the username check at
  onboarding says whether a handle is free by design.
- **Sentry** never saw a typed value, but its element paths copy an element's `aria-label`,
  `title` and `alt` with no escaping, and a passkey's row buttons were labeled with its name. They
  are fixed labels now, and core cuts every element path at its first such attribute: in UI
  breadcrumbs (`beforeBreadcrumb`) and in span names and attributes (`beforeSendSpan`: the LCP
  element, CLS sources, INP and click targets).

**What the review found** (an independent review of the first build in two passes, all fixed on
the branch; the second pass is the last paragraph): the
spin on a stale attempt; the sign-up-side dead end of the older SDK, and a backed-out sign-up read as
*incomplete*; the passkey name in Sentry; every WebAuthn failure dismissed as a cancel; a new
account sent home instead of back where it was headed, because the callback was remembered as a
destination; the frozen card after Back; Clerk's own text inline in *Change email*; the sign-up
card refusing an existing Google account; *incomplete* said on the card that can't fix it; an
unconfirmed number left on the account unseen; social sign-ins never counted; a number that can't
be texted getting no line; a property test that almost never made a valid number; unverified links
counted as sign-ins; a handed-off word that could outlive its trip; and two hook tests whose
reverification mock never reran.

The second pass: every new account read *didn't finish* instead of *incomplete*, because a
transfer's verification holds a code too; the reset ran before Clerk loaded, so a reload still
failed the first press, and a passkey try left an attempt that stopped the next trip; a value
holding a quote got past the breadcrumb scrub, and web-vitals spans carried element paths no hook
scrubbed; a slow but real trip was called a failure after four seconds; an address refusal on
the code step said nothing; *Cancel* removed a number that was already there; and the handed word's
ten seconds could run out on a slow network (now a minute).

The third pass: the group-reply step said whether an address was taken before any code (above),
and showed Clerk's own text for a refused address; an emailed-code sign-in recorded as
`email_address` got no mark; the badge sat on the button's top edge, over its focus ring (it is
back there by the founder's choice, its own ground covering the ring for its width); the phone app's code screens
still said *we emailed*; the account-fact lines were called unreachable rather than not expected;
and the test of the code steps' words read only some of them.

**Owed.**

- **Drafts for the founder's copy pass** (2026-12-19): after a right code whose change can't be
  checked (*Change email*, the group reply address), *We couldn’t check that went through. Check
  your connection and try again.*; the group reply limit, *That's a lot of codes for one day. You
  can send another {when}.*
- **The group reply row's Clerk refusals show inline**, under the field (a refused address, a code
  that didn't verify): they predate this PR and still break D268's every-refusal-is-a-toast rule.
  Its newer lines (the server's, and *We couldn’t check that went through*) are toasts.
- **A right code after the group reply change lapsed** (before this PR): past its pending window,
  or after the change was cleared, `confirm` answers *Start again*, and the address the code
  verified stays on the Clerk account as a way to sign in.

- **Sign-in analytics never send** (before this phase): PostHog starts only for a signed-in person
  who said yes, so `sign_in_code_sent` and `sign_in_completed`, fired while signed out, are dropped.
  A sign-in Clerk finishes on its own goes straight home and isn't counted either.
- **Passkey autofill is left out:** the browser's autofill request shares Clerk's one sign-in
  attempt with the email path, with no public way to cancel it when someone types an email, and it
  would start a sign-in on every visit.
- **No passkey nudge:** the welcome steps after onboarding, or a Settings prompt after a code
  sign-in, are where one would go.
- **The `.well-known` files** (`apple-app-site-association`, `assetlinks.json`) on `skate.report`,
  served without a redirect, once a native app shares the website's passkeys; the website alone
  doesn't need them.
- **Apple's private relay** (`…@privaterelay.appleid.com`): mail reaches a relay address only from
  the sources registered with Apple (step 1.1: the three From domains, their three `send.`
  return-path names and Clerk's own source; the From domains show a failed SPF mark, which is
  expected). No mark proves delivery: one real mail reaching a hidden address after an Apple
  sign-up on production does (step 5.5's check); support mail from the person's real address won't
  match the account (D430's match key); the group reply address defaults to the sign-in address,
  which the Google Group won't know as a member; and after a change of email the relay address
  stays on the account, linked to Apple.
- **The avatar** depends on the `convex` JWT template carrying `picture`: no longer owed, checked
  on both instances on 2026-12-19, production's template identical to dev's (the runbook's step
  1.1).
- **The phone app on this lockfile:** an EAS preview build and a device pass before the phone app
  is relied on with `@clerk/shared` 4.54.0 under its Clerk; its type check passes, which proves
  nothing at run time.
- **By hand on dev**, which no test can do: the browser runs whatever clerk-js 6.x Clerk's CDN
  serves, not the installed copy, so each trip (both cards, backing out, a reload mid-attempt, Back
  from the provider), a passkey on a preview address, a reverification rerun, and a texted code
  (`+1 201 555 0100`, code `424242`, sends no text) are walked once dev's Clerk matches the list in
  the runbook's step 1.1. With Strict on: an unknown email, an unknown number, and adding a known
  phone in Settings, each reaching a code step that says nothing false, and the texted case sending
  nothing; and a resend to an address already on another account beside one to a free address,
  once Clerk's send limit has cleared, to see whether the two answer alike. While sign-up is Restricted, a sign-up with a known email and with an unknown one both
  get the closed line (as measured above); a sign-up with a known email reaching a code step that
  says nothing false is checked once sign-up opens (the runbook's step 5.5). Sign out, come back: the *Last used* mark sits on the way in
  that was used (if Clerk's record doesn't survive sign-out, that is a finding to record, not to
  work around), and after an emailed-code sign-in the badge sits on *Email me a code*, whichever
  of `email_code` and `email_address` Clerk records. On the *Change email* and group reply code
  steps, two *Send a new code* presses a minute apart each keep the code step, never *We couldn't
  send a new code*: that checks whether Clerk reuses a code's expiry inside its resend window,
  which `codeWasSent` would read as no send.
- **The sign-up challenge, seen by hand** (2026-12-20). Both instances are on Clerk's newer bot
  protection, *Challenge suspicious sign-ups*, which challenges only a sign-up that looks
  suspicious (automated, or through a VPN, Tor or a proxy), never a sign-in, and doesn't set the
  legacy `captcha_enabled` flag (the runbook's step 1.1). Clerk shows its challenge in a custom
  flow like ours given the hooks, `@clerk/tanstack-react-start` 1.7.20 or later (1.7.33 here),
  ClerkJS 6.39.0 or later (6.44.0 installed), Clerk's UI prefetch, a CSP that allows it (ours is
  report-only) and `<HandleSSOCallback />` on the way back from a provider. All of those were checked
  on 2026-12-20. Nobody has yet seen the challenge appear in our sign-up form. The test: a clean
  browser profile on a commercial VPN or in Tor Browser (free; Clerk's docs name Tor among the
  connections it challenges), a sign-up with a fresh address, the challenge appearing, the
  sign-up completing after it, and `protect.sign_up.challenged` in Clerk's Application Logs. It
  is not a launch gate (the founder, 2026-12-20: he has no commercial VPN); it can be made on dev
  at any time, and the runbook's step 5.5 carries it as owed, by hand.
- **A challenge Clerk wanted and the page couldn't show is now handled** (2026-12-20). If Clerk
  can't show its challenge, the attempt stops short: a sign-up stays incomplete with
  `protect_check` among `signUp.missingFields`, and a sign-in sits at `needs_protect_check`.
  Clerk says a sign-in is never challenged under this protection; it is read anyway. Before the
  fix, our email sign-up (`SignUpFlow.tsx`) answered `incomplete` after a right code: the code
  step's *We couldn’t finish setting up your sign-in. Try again in a little while.*, a false line
  and a dead end. Now each path says the same as every other failed person check,
  *We couldn’t confirm you’re a person. Reload this page and try again.* (the `captcha` reason):
  - the emailed-code sign-up;
  - the emailed-code, texted-code and passkey sign-ins;
  - the way back from Google or Apple (`ssoFailure`, before a `missing_requirements` sign-up is
    called `incomplete`, on the card the trip began from).

  Each stopped attempt also sends one warning to Sentry (`protectCheck.reportUnshownChallenge`),
  tagged with the card and the way in and carrying no address, user or Clerk id, since it means the
  page stopped meeting Clerk's requirements. Clerk's refusal codes for the check
  (`protect_check_*`, `action_blocked`) already said the captcha line. The legacy
  `clerk-captcha` element is gone from the sign-up card, now both instances are on the new
  protection.
- **Owed lows in the person check, from review 15** (2026-12-20), none fixed:
  - A sign-up left stopped at `protect_check` on the client can turn a later Google or Apple
    return that ends unfinished for another reason into the person-check line, with its Sentry
    warning under the wrong flow, because the way back reads both resources (`protectCheckLeft` in
    `SsoCallback.tsx`). Both outcomes are dead ends. Owed: read only the resource the trip used.
  - A `protect_check_required` refusal thrown at a code send (either flow's `sendCode`) or at the
    start of a Google or Apple trip says the person-check line but sends no Sentry warning, so the
    count of "the page couldn't show it" misses those.
  - Each retried verify on the same stopped attempt sends another warning, so the count is of
    tries, not attempts.
  - The warning's breadcrumbs carry Clerk ids in request paths, like every event from the app; that
    is the scrub already owed in `packages/core/src/sentryPrivacy.ts` (§8.3's *Owed*).

### §8.2 — The name in two parts (B07-8, D476)

Ruled by the founder on 2026-12-19, on §8.1's review: given and family name rather than first and
last, labeled *Given name* and *Family name*; on dev every real person's name is two words with one
space between, so the existing names are split at the space (confirmed fine for the real people
there, one-word names included; a test account that splits oddly is accepted); production has no
users yet. On the review of this build, the same day: the line *Your two names together can be up to
50 characters.* stays; the throwaway-backend proof is waived (below); and a name can be changed
later only by staff, on the person's request to support, never in Settings. On the review of the
change, the same day: a staffer's own name may be changed too, and the line saying where to ask
comes off the phone's You tab, too loud there, for the phone's Settings only.

**What was built.**

- **The rule, in core** (`profile.ts`): each part normalized (`normalizeNamePart`: every control
  character but the whitespace ones (`\p{Cc}`), every format mark but the zero-width non-joiner and
  joiner (`\p{Cf}`: the bidirectional marks, the zero-width space, word joiner, byte-order mark and
  soft hyphen among them) and the Hangul fillers (U+3164, U+115F, U+1160, U+FFA0) taken out, then
  Unicode's composed form, trimmed, inner whitespace collapsed), not empty, and at least one letter
  in it (`\p{L}`), any other character allowed beside it; the two joined at most 50 characters
  (`DISPLAY_NAME_MAX_LENGTH`, unchanged) and not "Deleted skater" in any case. `storedName` makes the
  three stored fields from the two parts, or one of six closed reasons (`given_missing`,
  `given_no_letter`, `family_missing`, `family_no_letter`, `too_long`, `not_allowed`), whose words
  are `NAME_REFUSAL_MESSAGES`: *Add your given name.*, *Your given name needs at least one letter.*,
  *Add your family name too.*, *Your family name needs at least one letter.*, *Your two names
  together can be up to 50 characters.*, *That name can’t be used. Try another.* Property tests hold
  that a valid pair whose family name is one word splits back at the last space, that the normal
  form is idempotent and the same on client and server, and that any pair is either refused or
  makes a name every display-name rule takes, over letters from several scripts, an astral letter,
  Hangul jamo the composed form joins, punctuation, a combining accent, controls, the invisible
  marks, the fillers and a lone surrogate. Which line each field shows is core's too
  (`nameFieldLines`): a part's own problem under its field once that field has been left; the two
  too long, or not allowed, under the family name at once, a prefilled name included.
- **Whitespace includes U+0085** (PR review, fixed 2026-12-20). The rule spares the tabs and line
  breaks so they part words, but the next-line control (U+0085) is one neither JavaScript's `\s`
  nor `trim()` matches, so a pasted "Mary\u0085Ann" kept it, invisible. `normalizeDisplayName` now
  counts it as whitespace, so the part, the joined name, an older client's one full name and the
  backfill's split all make it one plain space. A test walks every code point the rule names and
  finds no control or format character left but the two joiners, and exactly the five tabs and line
  breaks and U+0085 become a space.
- **The schema, widened, and no narrow:** `profiles.givenName` and `familyName`, optional for good,
  not indexed. A tombstone holds neither and a one-word legacy name only a given name, so the
  schema can't require them; a living profile has both because its three writers make them (the
  acceptance, the staff change, the dev seed), and `packages/guards`' `profileNameWriters` fails on
  a write of `displayName`, `givenName` or `familyName` under `packages/convex/convex` by any
  function it doesn't list (inventoried by `file:function`, as `profileEmailWriters`): a write
  through `ctx.db` or a bare `db`, or a function that takes one of the three as a string argument
  and writes `profiles`. What it can't see is in its header: a helper in another declaration, a
  validator declared apart, a key computed from a constant. `displayName` stays required and is still what every
  reader, the search index and the People rows read; none of them changed.
- **The acceptance** takes `givenName` and `familyName` and writes all three through
  `lib/profileName.profileNameFields`, on a new profile and on a canceled deletion's re-introduced
  one; the consent record's `fullName` is the joined name. An older client that sends one
  `displayName` is cut at its last space and held to the same rule, so a one-word name is refused
  `family_missing`, as a two-field client's would be. The parts win when both come. A refusal keeps
  the `name_invalid` code every client already sends back to the Account step, with `reason` and
  words beside it, so an older build shows them and goes back to fix them. The words fit what was
  sent: the two fields' (`NAME_REFUSAL_MESSAGES`) when a part came, one field's when only a
  `displayName` did (`ONE_FIELD_NAME_REFUSAL_MESSAGES`: *Enter your given name and your family
  name.*, *Each part of your name needs at least one letter.*, *Your name can be up to 50
  characters.*, or *That name can’t be used. Try another.*).
- **The deletion** clears both parts in the request's wipe and in the tombstone, beside "Deleted
  skater".
- **The backfill,** `profileNameBackfill:backfill`, shaped as `supportAccountBackfill`: one page a
  transaction, bounded by rows and by weight, rescheduling itself to the end, paced, counted in one
  log line of numbers. For each profile with no given name that isn't deleted or "Deleted skater",
  the display name cut at its last space; a one-word name gets a given name only. It writes the two
  parts and nothing else, so no People row needs refreshing. **Backfilled parts are legacy and not
  held to the rule:** they are what the split gives, so "- Smith" stores the given name "-". The
  check after the run is `profileNameBackfill:countUnfinished`, shaped as `supportAccountBackfill`'s:
  every page of `unfinishedPage`, each its own bounded query, summed; `unfinished: 0` means every
  living profile it can give parts has a given name, and `tooLarge` and `nameless` (no name to cut
  one from) count apart the rows it never can. The runbook has both commands for dev after the
  merge and lists them at the cutover's step 4.5.
- **Both apps' Account step** asks *Given name* (`autocomplete="given-name"`) and *Family name*
  (`family-name`), the web prefilled part by part from what Google or Apple gave Clerk (a
  returning draft's own values win) and opening on the first empty field; the phone prefills its
  two fields the same way (`prefilledAccountDraft`, Clerk's `useUser()`; core's `clerkNameParts`,
  moved there from the web, reads it for both). Each field's amber line is core's `nameFieldLines`:
  its own problem once its field has been left, the two too long or not allowed at once. The username suggestions read the joined name.
- **The greeting and the signatures:** the season card's *Welcome back*, a staffer's signature on a
  support reply, and a group share's *See Mary Ann’s report* (`sharerFirstName`, from the author's
  row) use the stored given name, and the display name's first word on a profile without one.
- **A name changed by staff, on request** (`profileNameChange:changeName`, the runbook's one-off
  command, *Changing a person's name*). **An operator one-off:** whoever holds the deployment (the
  founder, today) runs it and names the staffer who took the request; a moderator can't run it
  until the console has an action for it (owed, below). The scope found every copy of a living
  profile's name: the profile's three fields; its People row (`peopleRows.displayName`, `nameKey`,
  `searchText`, from `lib/peopleRows.refreshPersonRow`, the way `changeUsername` keeps its copy in
  step); the profile search index on `displayName`, which follows the row; and Clerk's first and
  last name, which onboarding prefills from after a canceled deletion. Every other use reads the
  name when it shows or sends it (cards and panels, a group share at its claim, a staffer's
  signature, operator alerts, the export at its build). Kept on purpose: the consent records'
  `identity.fullName`, the name as attested (D297); an export bundle already built; an alert
  already scheduled. It is an internal action over an internal mutation. The mutation,
  `applyNameChange`, takes the person's username, the two parts and the staffer's username; holds
  the name to onboarding's rule (`storedName`, `name_invalid` and the two fields' words); writes it
  through `profileNameFields` and refreshes the People row in the same transaction; refuses an
  account being deleted, deleted or emptied (core's `hasLivingName`), and a named staffer who
  doesn't exist, lacks `people.name` (new: moderators and admins), isn't active or is leaving,
  which guards against a mistyped or wrong username and is not an authorization; changes a
  staffer's own name like anyone's; and writes one `change_name` audit row by the named staffer
  with fixed words (*Changed on the person’s request to support*) and no metadata, so neither name
  is kept in the log. Once it has committed, the action sets Clerk's `first_name` and `last_name`
  (`clerkAdmin.clerkRequest`, `PATCH /users/{id}`) and says in its result what Clerk did:
  `updated`, `skipped` (a dev seed person, or a deployment with no Clerk key) or `failed` with
  Clerk's status, which is logged with the status alone, never a name. A failure leaves the profile
  changed; running it again writes nothing to the profile and asks Clerk again, and the runbook
  says to set the name in Clerk's dashboard otherwise. The verb is not undoable
  (there is no name to put back); its History label is *Changed a name*, and the person's own export
  says *Your name was changed, as you asked*. The People page's per-person actions were weighed and
  not used: the verb, its dialog, story, undo and tests there come to well over the 400 lines the
  route was allowed, and an undo would need the old name kept.
- **Where to ask:** Settings › Account on the web shows the line under the name, *Need to change
  your name? Write to support@skate.report.* (core's `nameChangeLine`), the address a link to write
  to as About's is, and only beside a name that can still change (`hasLivingName`: not leaving,
  deleted or "Deleted skater"). **The phone has no line.** Its only settings are the You tab (there
  is no separate Settings screen), which is where the founder found the line too loud, so by the
  ruling's own fallback the phone goes without it. Were it wanted, the quiet place is the foot of
  the You tab's *Your profile* block, under the fields a person edits.
- **Sentry** treats `givenName` and `familyName` as names, beside `fullName` and `displayName`.
- **The seed and the test fixtures** write the parts; about 40 convex test fixtures that onboarded
  with a one-word name now give two.

**What the build found.**

- **No held draft to migrate.** The web's carried Account fields live in `entryHold`'s store, in
  memory only (a reload loses them by design), and the phone's in the screen's state, so a new
  bundle never meets the old shape. A tab still on the old bundle keeps its own store and sends one
  `displayName`, which the server takes.
- **`profiles.backfillNotificationPrefs` rebuilds a row from the schema's own field list**, so the
  two new fields survive it; nothing needed changing there.
- **The split at the last space** reads "Kate van der Berg" as "Kate van der" and "Berg". The
  founder's word is that no such name is on dev; the parts are only read for a greeting today.
- **A part could carry a right-to-left override** ("Ann" then U+202E then "kcab" shows as
  "Annback") and pass the letter rule, so the part's normal form now takes the invisible marks out
  before anything else; the joiners Persian and the Indic scripts spell with stay.

**Waived, with the founder's OK (2026-12-19): the proof on a throwaway local backend** (CLAUDE.md
asks one of a write whose size scales with user data). The repo describes the recipe only in prose
(B06's proofs: a copy of the package, its own anonymous deployment, crons emptied, dummy values)
with no script to follow, so it was not run. Why the risk is small: each row's write is two short
strings (cut from a display name of at most 50 characters); a page is capped at 256 rows and 2 MiB
read by real weight (`PAGE_ROWS`, `PAGE_BYTES`), so a page (at most one row past the cap) and its
patches' re-reads come to at most about 6 MiB of the 16 MiB a transaction may read; a row the parts
would push past the 1 MiB document limit is skipped and counted (`oversize`, and `tooLarge` in the
check); and the chain is paced to half the smallest deployment's write rate. That is
`supportAccountBackfill`'s shape exactly, proven on a throwaway backend at 20,560 profiles in 101
pages (B06 §12.4, *The backfill's proof*). Dev holds a few dozen profiles.

**Owed.**

- **No narrow.** The two parts stay optional for good (above); nothing is owed for the schema.
- **The other first-name helpers,** which read a name from a view that carries no given name:
  admin's `bodyModel.firstName` and its callers (the body frame, shape, hazards, features,
  merges, town pins), `personModel`, `feedWords`, `recordModel`, `RecordSheet`, `historyFilter`
  and `HistoryFilterParts`, the request model, the access tab's lot card (`lotCardModel`, its
  `by` line) and Machinery's People (`peopleModel`'s first-name helper). Each takes the first word
  of a name string; threading `givenName` through those views is its own change.
- **The privacy notice** was checked: it doesn't describe a name as fixed, so nothing is owed for
  the rename. It says *display name* where the name is now asked in two parts, and its consent
  record line ("as they stood on your account at that moment") stays true after a change.
- **A console action for the name change.** Until one exists, only the deployment's holder can
  change a name, and a moderator who takes the request hands it on. Not built now because the
  People page's per-person actions undo, and an undo of a name change would have to keep the old
  name, which the audit row deliberately doesn't.
- **On a phone:** the two fields seen in an EAS preview build, with Android's autofill.
- **On dev after the merge:** the backfill run, its log line read, and `countUnfinished` reading
  `unfinished: 0`.


### §8.3 — Google and Apple connected from Settings (B07-9, D477)

Asked by the founder on 2026-12-19: can someone who signed up one way add another in Settings, and
will that button then reach the same account? Ruled the same day: yes, Google and Apple, before
sign-up opens.

**What was built.** Settings › Account's *Sign in with* block (`settings/SignInWithSection.tsx`,
bound in `useSignInLinks.ts`, its rules and words in `signInLinks.ts`): one row per provider in the
cards' list, connected (the address that provider account uses, or *a hidden Apple address* for
Apple's relay) or *Not connected*.

- **Connect.** Through reverification, the press reloads the account and first removes any link an
  earlier trip to that provider left unfinished (`isClearableLeftover`): one `failed` or
  `expired`; one `unverified` only when it is this tab's own earlier trip (the tab's trip marker
  names its link) or its `verification.expireAt` has passed, with a minute's slack for the
  browser's clock. Never an unverified link still within its expiry, or with none, since another
  tab's consent page may still be open on it; never one another tab just finished, nor one with no
  verification. Best effort: one that won't go doesn't stop the trip. Clerk's call for a fresh session is passed back to reverification rather than
  counted as a failure. Whether they went is read from the account after a reload, and one that
  stayed goes to Sentry as a message whose text and tags (the provider and why) say nothing about
  the account. Then it calls
  `user.createExternalAccount` for this trip's link. The tab notes the trip in `sessionStorage`
  (the provider, the link's id, the time) and goes to the provider address on the link's
  verification, read as the cards read theirs (`isLeaving`); a create that gives no link, or one
  with nowhere to go, is a failure to start. The provider sends the person back to
  `/settings/account?connecting=<provider>`.
- **The way back** needs no page of its own: Clerk keeps the link's state on the account. Once Clerk
  has loaded the user, the page takes the trip (cleared as it's read), reads this trip's link alone,
  says how it went in a toast, and takes the marker off the address, keeping the rest of it. A
  marker with no trip behind it (typed, bookmarked, from history), another provider's trip, or one
  older than fifteen minutes says and counts nothing. A success is counted
  (`sign_in_connected`, by provider) once the analytics client is live, which on the fresh page
  after the trip it often isn't yet. Back from the provider brings the page out of the cache, where
  the button draws ready again (`auth/pageRestore.ts`, now shared with the cards) and nothing is
  said.
- **Disconnect** asks first and removes the link through reverification. The outcome is read from
  the account afterward, not from which call threw: clerk-js answers an offline request with
  nothing rather than an error, so the link still being there is the failure line, and the link
  gone is success (counted as `sign_in_disconnected`) whatever the reload after did
  (`confirmByState`, as #291's flows read theirs). A removal whose call failed on the network with
  the link still there can't be told either way, so it says *We couldn’t check that went through.
  Check your connection and try again.*, the line #291 uses after a right code. Nothing in this
  block starts a removal from a cancel or a back step: the leftovers come off inside the press, with
  the button busy, and Back from the provider removes nothing.
- **One source.** The email's line under Account reads the same links, so the two can't disagree.
  The block is `ph-no-capture`, and its buttons' labels name only the provider.

**`reauthorize` or a new link.** clerk-js's `externalAccount.reauthorize({ redirectUrl })` patches an
existing link for a new trip. A new link is used instead: Clerk's own screen reauthorizes only a
verified link that needs more scopes and reconnects a failed one by a new `createExternalAccount`;
and a new link per trip gives the way back an id that belongs to this trip alone.

**What Clerk's docs and types say** (read 2026-12-19: the SDK's types, Clerk's "manage SSO
connections" custom-flow guide, its account-linking page, and Clerk's own connected-accounts screen
in the installed `@clerk/mosaic`):

- `createExternalAccount({ strategy, redirectUrl })` makes an unverified link and returns it; its
  `verification.externalVerificationRedirectURL` is where the browser goes. The `redirectUrl` is the
  page to come back to, and the guide's is the same management page: no callback handler.
- Both creating and destroying a link go through `useReverification` in the guide and in Clerk's own
  screen.
- **A second link for the same provider beside an unverified one.** Clerk's docs don't say whether
  `createExternalAccount` refuses it, replaces the first, or keeps both (read again 2026-12-20: the
  JavaScript `User` reference says only "A new ExternalAccount will be created and associated with
  the user"; the Frontend API reference's page returned a 404). Clerk's own screen relies on it
  being accepted: it offers *Connect* for a provider whose only link is unverified with no error,
  and reconnects a failed one by a new `createExternalAccount`, neither removing the old link first
  (`@clerk/mosaic` 0.22.0's connected-accounts model). Whether Clerk's server then drops the earlier
  unverified link is unknown, and the dev walk below records it.
- A failed trip leaves the unverified link with `verification.error`. Which codes Clerk gives isn't
  documented. The page reads two different facts apart: `external_account_exists` and
  `oauth_account_already_connected` as the provider account being linked to another Gli account;
  `identification_exists` and `form_identifier_exists` as its address being another Gli account's
  own. `oauth_access_denied` (a canceled consent) is backing out; anything else is the plain line.
  None of these is said for a call that fails before the trip or for a removal.
- **Connecting adds the provider's address to the account.** Clerk's *Email sync* setting, unless set
  to *Never*, adds the provider account's email to the user and uses it to link by address; *Never*
  would also stop a sign-in from linking to an existing account by its address, which the cards
  rely on, so it stays as it is. The docs don't say what removing the link does to that address.
- **Clerk does say which link the account's email belongs to:** the address's `linkedTo` names it,
  and Clerk refuses to remove an address while that link stands (core's `changeEmail.ts`). The keep
  rule reads that, and the link's `identificationId` being the address; the addresses matching,
  ignoring case, keeps it too, as a fallback. Every account keeps a required email and the emailed
  code works for it, so with that link kept, no removal leaves an account with no way in. An
  account the page reads with no email at all, which the settings shouldn't allow, offers no
  *Disconnect* on any row, since a link might then be its last way in, and no line about the
  email either. Whether a link may go is judged again from Clerk's account at the press, not from
  the row as drawn.

**A second address and our records.** Our mirror (`profiles.email`, `emailKey`) holds only the
primary address (`lib/clerkEmail.ts`'s `primaryEmailOf`), so a connected provider's other address:

- signs in by an emailed code too, as any verified address on a Clerk account does (our sender sends
  the code Clerk asks for);
- is not matched by support mail or a data request from it, which go by the primary (the same as an
  address kept after a change of email);
- can be chosen as the group-reply address, which `groupReply` confirms through Clerk as verified.

Nothing leaks: no other profile can hold the same address in Clerk, and nothing of ours lists an
account's other addresses. Nothing was changed for it. Two things follow from it, recorded and not
built. If the walk below shows Clerk keeps the provider's address on the account after a disconnect,
that address still signs in by an emailed code, and Settings shows no list of extra addresses to see
or remove it; the follow-up would be to remove it on disconnect when it is neither the primary nor the
group-reply address. And the data export lists neither the links nor a second address, since only
Clerk holds them; whether it should say so is the founder's call.

**Strict enumeration protection.** No line speaks of an address or another account before the
trip. The two that do (*That Google account is already linked to another Gli account, so we didn’t
connect it.* and *That Google account’s email is already on another Gli account, so we didn’t
connect it.*) follow the person signing in to that provider account; the code steps' claims test
reads the block's files and allows exactly those two, by reason.

**By hand on dev**, which no test can do against the clerk-js Clerk's CDN serves:

- Connect Google under an address other than the account's, sign out, *Continue with Google* on the
  sign-in card, and land in the same account; the toast on return, and the email's line naming
  Google.
- The same with Apple choosing *Hide My Email*: the row shows *a hidden Apple address*.
- Disconnect one, and its button on the card no longer reaches the account; an account that started
  with Google or Apple shows that link staying, with no *Disconnect*.
- Connect a provider account already on another Gli account, and one whose address is another Gli
  account's own: each line says so, and which code Clerk sent is recorded here; the same for a
  canceled consent and for Back from the provider.
- Reverification past its window, on connect and on disconnect.
- Two tabs: start a connect in one, start the same provider in another, finish the first. Record
  whether Clerk kept the first tab's link beside the second, and what the first tab's way back said.
- After a connect, whether the provider's address shows on the account in Clerk's dashboard; after
  a disconnect, whether it stays, and if it does, whether an emailed code to it still signs in.

**A refusal at the press reaches a toast** (review 15, fixed 2026-12-20). *Disconnect* judges again
from the account as Clerk holds it at the press. Before the fix, a refusal there (another tab had
changed the email to that link's, say) left the confirm open with nothing said. Now the confirm
closes and a toast says why: the row's keep line when the email is that link's, *Your account has no
email to sign in with, so Google stays connected.* on an account with no email, and the line a
removal ends with when another tab already took the link off.

**Two tabs connecting the same provider** (PR review, fixed 2026-12-20). The sweep before a new trip
used to remove every unverified link for that provider, so a second tab's press cancelled a first
tab's trip whose consent page was still open: back from the provider, its link was gone and the way
back said *Google didn’t connect*. The sweep now leaves an unverified link that is within its
expiry and isn't this tab's own (above). A link left that way can't sign anyone in, and the next
press after it expires clears it. A duplicated tab copies `sessionStorage`, so its marker names the
first tab's link as its own; a press there still clears it.

**Known limit.** The trip kept in `sessionStorage` isn't tied to the signed-in user, so someone
else who signs in on the same tab within its fifteen minutes can see *Google didn’t connect* for a
trip that wasn't theirs. Nothing leaks: the line names only the provider, and the link it reads is
not theirs to find.

**Owed.**

- The phone app (B04's running list).
- What Clerk does with a connected provider's address on a disconnect, from the walk above, and the
  follow-up it calls for, if any.
- Scrub Clerk Frontend API path ids (`…/external_accounts/<id>`, `…/sessions/<id>/…`) from Sentry
  breadcrumbs in `packages/core/src/sentryPrivacy.ts`: every event from the app carries them today,
  this block's leftover report among them.

## §9 — The repository

Applied by the founder, or on his word, never silently:

- A ruleset on `main`: pull requests only, the `CI` check required, no force pushes, linear history.
  `main` has no ruleset or branch protection today (`ci.yml`'s note). A second, `deploy-branches`,
  on `dev` and `production`: no deletion, no force push (`docs/deploy-settings.md` 1.6). It doesn't
  stop a forward push by hand.
- Secret scanning, push protection, Dependabot security updates and private vulnerability
  reporting on.
- Actions restricted to GitHub's and verified creators', pinned by commit; fork pull requests need
  approval for every outside contributor; workflow tokens stay read-only.
- The `convex-production` environment requires his approval; `SECURITY.md`, `CODEOWNERS` and issue and
  pull request templates added; a line in `CONTRIBUTING.md` on the license contributions come under.
- `greptile.json` limiting automatic reviews to listed authors, as a cost control and not a
  security boundary.
- `minimumReleaseAge` raised to three days.
- Map glyphs self-hosted instead of loaded from a third party's GitHub Pages.
- **Not launch work:** letting `pnpm install` succeed without the FontAwesome Pro token, by an
  icons package with a free fallback. It needs a spike first.

**As built (B07-5):** the files are in the repository (`SECURITY.md`, `.github/CODEOWNERS`, the
templates, `greptile.json`, `minimumReleaseAge`, the license line), every action pinned by commit,
and every workflow's token read-only unless a job names more. The settings themselves are the
founder's, in order, in `docs/deploy-settings.md`; nothing in the repository changes them. He applied
them on 2026-12-19, and they were read back on 2026-12-22: both rulesets active, secret scanning and
push protection on, and production's environment requires a reviewer. The
founder approved the `dev` branch and the license line as proposed (2026-12-17). The map glyphs,
the lettering files the map loaded from Protomaps' GitHub Pages, moved to our own R2 storage after
the cutover (2026-12-20): four stacks, 1,024 files and the font license under `fonts/20261220/` in
`skating-basemap`, read at `tiles.gliapp.co` by every deployment (`GLYPHS_URL` in
`apps/web/src/lib/waterMap.ts` then). What was uploaded and checked, and what isn't covered, is in
the runbook's step 5.4 (`docs/deployment-and-release.md`). The mobile app and the sprites still
load from Protomaps. On 2026-12-21 the labels moved from Noto to Saira, the app's own face (D483):
a new folder, `fonts/20261221/`, with three Saira stacks that fall back to Noto letter by letter
and the Devanagari stack carried over; `GLYPHS_URL` moved to `apps/web/src/lib/mapFonts.ts`, and
`fonts/20261220/` stays as it is.

## §10 — What is confirmed, and what is not

**Confirmed:** from the vendors' pages (2026-12-13), Convex Professional's included usage, backups
and custom domains; that a Clerk production instance needs an owned domain and its own OAuth
credentials, and that users do not carry over; Resend's quotas and its over-quota refusal; that
`r2.dev` addresses are rate-limited and a custom domain needs the domain in the same Cloudflare
account; Open-Meteo's free limits and its terms for a free app; Google's verification rules. From
the rehearsal (2026-12-15): the filtered seed, the refresh and the data sync read (§2.2). From the
founder: the team is on Convex Professional (2026-12-14) and on Clerk Pro (2026-12-16), so Clerk's
per-template delivery switches are available; Vercel's Preview environment takes a Git Branch field
(2026-12-15). From the Convex CLI 1.50 and a throwaway local backend (2026-12-17, B07-1b): the CLI
needs a `package.json` naming convex in the folder it runs in; an import into empty tables asks for
no confirmation, so production's runs without `--yes`, and with another import running the CLI then
refuses to start rather than hang; the empty-tables mode refuses a table that exists even with no
rows (*Table … already exists*), which is why an abandoned seed import is undone by deleting the
tables (`--replace-all` of a ZIP listing none, on a deployment with no schema), not by clearing
them; a running import can't be listed through `convex run` or `convex data`, only on the
dashboard; `convex env set` with dotenv lines on standard input applies them in one update, and an
empty value is accepted.

**From the founder's walk of the settings checklist** (2026-12-18 and 2026-12-19,
`docs/deploy-settings.md` Parts 1 to 3): a Convex deploy key holding `deployment:deploy` alone
deploys (the first real **Deploy dev** run, `a6d360d`, its key masked in the public log); the run's
own token moves `dev` past commits that change `.github/workflows` (`62580ed` to `a6d360d`); a
pull request's preview answers `200` with `x-robots-tag: noindex, nofollow` and no Vercel sign-in.
Dev's Clerk instance was found in sign-up mode **Public** with its allowlist off, though the
checklist had said it was restricted to an allowlist; the founder set it to **Restricted**
(2026-12-19).

**From the founder's tiles work** (2026-12-19, the runbook's step 1.1): the Vercel zone for
`gliapp.co` held only Vercel's automatic records (three `CAA`, a wildcard and an apex `ALIAS`);
after the nameserver change, made on Vercel's team **Domains** page, the `.co` registry and three
public resolvers named Cloudflare's within minutes, and `gliapp.co` and `www.gliapp.co` still
served dev's website. Both custom domains answered a ranged request from each listed origin with a
`206`, its `content-range` and the origin's allow line, for all four archives and the winter index;
an unlisted origin got the data and no allow line. For a minute after the switch, a machine that
had just looked a name up still got Vercel's answer.

**Each cleaning against the app's own** (B07-1b, 2026-12-17): every list entry `ON_A_DROPPED_ROW`
cleans, beside the app function that removes the same thing.

| What is cleaned | The app's own | Same end state? |
| --- | --- | --- |
| A duplicate partner (`duplicateCandidateIds`) | `clearDuplicateFlag` | Yes: the list goes and `dedupStatus` reads clean unless merged. The Inbox item and the body's tasks follow from the rebuilds (§3.4). |
| A partner's evidence (`dedupEvidence`) | `clearDuplicateFlag` keeps it | No, harmlessly: the seed takes it out, and evidence is read only for a partner still listed. |
| A bay holder (`bayHolders`) | `measureBayImpl` re-measures the best three | Not until the bay is measured again: the seed keeps fewer, where a re-measure could name another. |
| A name list's landmark or bay (`bodyNameLists`) | `refreshBodyNames`, `dropBodyNames` | Yes. |
| A place name's candidate (`candidateBodyIds`) | the corpus loader | Yes: both lists go when empty and the row stays; its queue count depends on its status alone. |
| A geo fact's neighbor (`bodyGeoFacts.neighbors`) | the geometry recompute | Not until it runs again: a recompute could find another neighbor, and `neighborsCapped` can be stale. |
| A mark-queue box (`bodyGeoMarkQueue`) | `lib/geoMarks.ts` | Yes: the whole box goes, as if the drawing never existed. |
| A place name on a dropped landmark (`corpusPlaceNames.landmarkId`) | none: the app soft-removes a landmark and the name keeps it | The row is dropped; a placed name isn't counted in the queue. |
| A roster or imagery-season entry | Seasons › Settings, or the next season's lists | Yes: the entry goes and the rest of the list stays. |

**Not confirmed:**

- Whether Google's 100-user cap ever resets.
- How `pnpm install` behaves when the Pro registry cannot be reached.
- Whether the snapshot ZIP's layout stays as it is: Convex calls it undocumented, so the filter
  checks the layout it expects and stops on anything else, and §3.3 keeps the fallback.
- **Dev's imagery after the handover: ruled, but for one value.** From the runbook's step 4.1,
  dev's cutter writes the winter frames and their index to dev's own bucket, and a dev aerial build
  its archive there. The founder ruled on 2026-12-20:
  - **Dev gets a bucket and a Fly app of its own**, as the runbook's step 1.3 says, both named
    `skating-imagery-dev` (the thread's suggestion, which he kept). He chose that over leaving
    dev's imagery job off after the cutover, so a change to the imagery job or the cutter can be
    tried on dev before production. He had asked why dev and production don't share them; the
    answer was that reading is shared and only writing can't be.
  - **Dev's map keeps showing production's published imagery** after the handover, as Vercel
    Preview's `VITE_IMAGERY_ARCHIVE_URL` and `VITE_NAIP_PMTILES_URL` already do (step 4.4 keeps
    them). So dev's own bucket stays private: no public address and no CORS policy.

  The R2 keys for dev's bucket: two tokens scoped to dev's bucket alone, one staged on dev's Fly
  app and one for dev's Convex, which replaces dev's key for production's bucket at step 4.1,
  before the names change (the runbook's steps 1.3 and 4.1, added 2026-12-20, when walking step
  1.3 found the second missing; the founder made it later that day). The keys dev used before the
  handover are revoked at the runbook's step 5.8. Still open, and a founder call before step 4.1:
  what dev's Convex
  `IMAGERY_ARCHIVE_URL` becomes (the base it reads manifests, masks and the search plan through,
  today production's bucket's).

## §11 — Decisions

Minted 2026-12-17 in `01-decisions.md`:

- **D464** — production is seeded once from a filtered dev snapshot and is the only writer of shared
  data after; every table carries a ruling (carry, seed-only, rebuild, leave); only the founder's
  profile carries; the group archive carries once. Amends D311.
- **D465** — a deployment states its tier; crons that fetch, spend or write shared data run on
  production only, with the drift repairs' cadence; dev keeps its keys under names of its own; dev is
  refreshed by a staff button that starts a workflow.
- **D466** — production deploys only from an approved workflow, backend before website; dev on
  every merge to `main`; one Vercel project. D231, the store's version of this, is minted in Phase
  B02's unpushed tree; B02 reconciles the two when it lands.
- **D467** — one per-person limiter and a global ceiling per shared provider cover every public
  function that reaches an outside service, held by a guard, and never block a sign-in code; public
  reads require sign-in.
- **D468** — GDPR is supported at launch: consent after sign-in, PostHog off until yes; the notice
  gains its missing parts, the group archive and group sharing among them (amends D447); the lawyer
  review (Q10) no longer gates the web launch.

Minted in B07-5's build: **D469** — a deploy takes only a commit that passed CI, never moves
backward, confirms which deployment answered before it writes, and writes a public log with only
what is safe to print. D466 amended the same day: dev's website follows its backend by a `dev`
branch.

Minted 2026-12-18 with B07-4 (§7.2):

- **D470** — the analytics ask docks below the page and never covers it, with a *Not now* that
  answers nothing for the rest of the visit.
- **D471** — every finalized deletion asks PostHog to delete the person, whatever their answer was.
- **D472** — the feature flags live in Convex, and a missing or failing read falls back to each
  flag's default.

Minted 2026-12-18 with B07-6 (§3.7): **D473** — every loader opens its target once, proves tier and
name before its first write, and stays pinned to it; no script deploys Convex by hand. **D474** —
a command is offered, and a build's imagery written, only for the deployment it reaches; the aerial
records on production with `--prod`.

Minted 2026-12-19 with B07-7 (§8.1): **D475** — the ways in on the web are an emailed code, Google,
Apple, a passkey and a texted code to a number added in Settings; every account keeps its email;
Microsoft is off; the name is ours, asked in onboarding. Minted with B07-9 (§8.3): **D477** —
Google and Apple are connected and disconnected from Settings, the link the account's email
belongs to stays, and only after the trip is another account spoken of.

Minted 2026-12-19 with B07-8 (§8.2): **D476** — a person's name is a given name and a family name,
stored apart and both required for a new profile, by its three writers (the schema keeps both
optional for good); `displayName` stays, stored, as the two joined by the server; existing names are
split at the last space; a name is changed only by staff, on the person's request to support, as an
operator one-off that keeps Clerk's copy in step.

## §12 — The founder's answers

**2026-12-14:**

1. **Every *before launch* row in the console backlog gates this launch.**
2. **Dev is refreshed only when someone presses the button.** No schedule.
3. **The Google Photos button ships at launch,** and verification is submitted that week
   (`docs/google-oauth-verification.md`). Until Google verifies it, people see the unverified
   screen and the 100-person cap applies.
4. **Every limit in §6 blocks launch,** not only the two that drain a shared quota.

**2026-12-15** (the governor's 27 questions; an unanswered one took the recommendation): the seed by
an edited ZIP, before the first deploy, rehearsed first; seed-only for the audit history, requests
and profiles; the corpus and ledger subset of the audit history; import runs and imagery attempts
carry; the usage meters carry once; D311's undrawn lines as §2.1 draws them; the census; what still
runs on dev (§2.3); dev keeps its keys; an allowlist and `noindex` on dev (the allowlist became
sign-up mode Restricted, 2026-12-19); the limiter's scope and
numbers (§6); public reads behind sign-in; sign-in codes from our own sender (B08); `/` stays the
map when signed in; the refresh as a console button and workflow; one Vercel project; branch pushes
to dev accepted; Ma195 moved to before production's first corpus campaign; Ma281's words; Bo22 and
Ma86 in scope (both since merged, #268 and #267).

**2026-12-17:** the group archive carries once (§2.5); the privacy notice names it (§7.2); the home
page starts as a placeholder (§7.1); hazard marks draw on top of the satellite imagery on a real
map (Bo37 closes). On B07-5: staff-drawn lakes cross to dev on a refresh once `REFRESH_STAFF_IDS`
is set (§5); the `dev` branch for dev's website (D466's amendment); the license line in
`CONTRIBUTING.md` as proposed; and the map's lettering files move to our own R2 storage at the
cutover (§9).

**2026-12-18:**

1. **Vercel Authentication is off for the project.** At the cutover dev's address moves to Vercel's
   Preview environment, whose protection would put dev behind a Vercel sign-in as well as its own.
   The app has its own sign-in and nobody can sign up on dev by themselves (sign-up mode
   Restricted since 2026-12-19), so a second sign-in protects nothing; a pull request's preview address is then open to anyone who has it, talking to dev and
   carrying `noindex` (`docs/deploy-settings.md` 3.5).
2. **Sign-up on production is restricted until the doors open.** The production Clerk instance is
   made in Restricted sign-up mode (§3.1), and the restriction is lifted only after the `--launch`
   preflight passes (§3.6 item 7): lifting it is the opening. The website serves production from
   the first production deploy, but nobody signs up until then; staff are let past it by hand
   (§3.6 item 1).
3. **The site's address is the apex, `https://skate.report`;** `www.skate.report` redirects to it
   (§3.5). No redirect hop on the address people say and share, a phone app's links later attach
   to one origin, and the origin is hard to change after launch because drafts, sign-in and web
   push are bound to it. Emails and speech always say `skate.report`. Production's Clerk instance
   is on the apex (§3.1), production's `WEB_APP_URL` is `https://skate.report`, and the tile
   bucket allows both addresses and dev's while the redirect is in place.
4. **Group mail between the snapshot and the address's move is left on dev.** Dev holds the group's
   member address until §3.6 item 3 and the archive carries once, from the snapshot, so a group
   message in between is archived on dev only and never reaches production. Accepted as written:
   nothing is live and nobody is writing to Gli yet, so no step moves.

**The backlog rows that gated launch, as they stand on 2026-12-17.** Closed: Ma213 and Ma214 (#248);
Pe14 (17 real runs of the Clerk ban reconcile read on dev, none failed); Ma178 (§2.2); Bo22 (#268);
Ma86 and Ma20 (#267, #266); In1 (a real reply went out and was answered from Gmail, the founder,
2026-12-15); Bo42 (36 NHD rows in dev's `bathymetryCoverage`, read 2026-12-17; the table carries);
Pe28 (one ledger editor on dev, an admin, read 2026-12-17); Bo37; Ma124 (both Cloudflare variables
set on dev, the R2 meter holding rows for 16 days from 2026-12-02, the newest updated
2026-12-17T03:20Z, read by the governor 2026-12-17; production sets its own at the cutover, §3.1);
In3 (on dev, 2026-12-17: a photo taken down, its old link answered 404 within 2 to 7 seconds with
no cache serving it; a restore gave it a new link, and a removal killed that one too; In32, a
restored photo's content type carrying its `gli-rotation` tag, registered as a small follow-up);
Ma27 (measured on dev the same day: an action is killed at 30 minutes in the default runtime and at
25 in a `"use node"` file, not the docs' 10; the windows that wait out an action derive from those
in B07-1a).
Moved out of the web launch: In2
(a phone pass) and Ma44 (the store app). With the lawyer, not gating: Ma174. Not a launch row:
Ma195 (it returns with a new region's campaign). Still open: Ma76 with Ma91 (ruled, §2.3; built in
B07-1a) and Ma281 (B07-3).

## §13 — Tests that land with it

- The table ruling: `satisfies Record<TableNames, TableRuling>` fails the type check on a missing or
  extra table; a test walks each carried table's validators and fails on an id into a table that
  doesn't carry unless it is listed as allowed to dangle; every `_storage` field sits in a leave
  table; every row rule names a predicate the filter exports.
- The filter: fixtures for each row rule, transform and re-point (§2.4), the walk of the `any`
  fields and of chunked audit snapshots (a missing part, an id cut across two), §3.2's conditions in
  one stop (§2.5's pending rows among them) and the table-number check; counts only in its output;
  the census and the seed listing every unknown profile and every field naming a row that won't
  cross in one run, a may-dangle edge excused only on the refresh checked at the seed; audit rows
  about every row the seed drops kept off, and a property test that nothing crossing names a row
  that didn't, audit targets, place names and string ids included; the library's counts less the
  dropped drawings' share, checked against the library's own tally; every treated reference to a
  dropped row checked against the schema, and each treatment (row dropped, entry cleaned with its
  label, at any depth and counted by entries, a body left with no partner unflagged as
  `clearDuplicateFlag` leaves it, a place name left with no candidate kept as the loader leaves it);
  every reference a refresh judges treated, so none can stop it; the refresh-only treatments (a merge
  chain dropped to a fixed point, the season watch's roster and records, the July list, a run's
  parent) each a seed stop naming its table, field, count and what to do, and treated as a refresh
  does with `--clean-references`;
  the Corpus queue's counts less the dropped tasks and place names; a property test on the refresh
  as on the seed that nothing crossing names a row that didn't and that every queue count equals the
  tally of what crossed; on the refresh, people's drawings and their rows left off with `--staff`,
  each table read after the tables its drops depend on, or read alone for them, and a rule that
  reads seed-only context failing loudly; the refresh's allowlist checked where each
  request is built, its key's name, its retries, and its table numbers from a dev export without a
  mapping call; `--staff` required, as profile ids or `none`; paths taken from where the command ran
  (`INIT_CWD`), an output in the repository refused (in any letter case, in a `..`-named folder, in
  the main checkout or any worktree of it, or a checkout of the project it sits in), and one whose
  folder is missing, a missing input and a leftover partial named; `verify` on every table, and
  `--refresh-set` comparing the refresh's own ZIP with dev and refusing a full export; drawings left
  on dev counted by the drawer's role, uncarried staff's stopping the seed unless left with
  `--leave-staff-drawings`; a chunked snapshot re-pointed across its cuts, and one missing a part a
  census finding that `--leave-incomplete-audit` carries without its parts.
- `export-data`, `import-data`, `empty-production`, `run-function` and `set-variables`, with a
  stand-in CLI: the deployment proven before anything is read or written (another name, another
  type, an *Ignoring* line, an unprovable name each stop with nothing asked after), the export's
  partial moved into place or removed, an existing output or partial refused, production's import in
  the empty-tables mode, without `--yes`, and only for a seed, dev's by replacing and only for a
  refresh's ZIP, the plan line printed before any write; a failed import read from the CLI's words
  (still running, another running, ended, unknown or killed), *still empty* said only after one that
  ended, and the rest saying it may still be running; a table's name kept through the redaction;
  `empty-production` refusing a deployed production; `set-variables` making the handover and its
  undo one change, a failed removal saying how to finish, values never an argument or printed, and
  a secret, an unknown name, a never-set name and a wrong exact value refused before anything is
  asked; the CLI's errors redacted. The real CLI's runner proven with standard input.
- The cron marks: every registered job carries one, the 16 named; the dispatcher on each kind of
  deployment (production, dev until the cutover, dev after it, a rehearsal with dev's variables, no
  tier, an unknown or contradicted one) skips the production-only ones unrecorded; every press and
  continuation obeys the same rule; Health, the Overview, the cards and the week's rollup read a
  skipped job *not run here*, never late, failed or stalled (stories with tests).
- The tier: each reader's failure direction (§2.3), with fast-check over tiers, hosts and the
  switch; the refresh page's call is refused on production; the names guard refuses production's
  bucket and app, the defaults included, where shared data isn't written, at each of its callers,
  and refuses a bucket, endpoint or app that isn't a plain name by the variable's name; the cutter
  refuses an unset or unexpected `R2_BUCKET` before any read or write; a missing tier is one item
  needing a hand, on the server's count and the frame's.
- The stops: a press is refused before its first write (a context that records each write survives
  the refusal's rollback, with a control); the daily retry and its *Run now* leave the rollover's
  bodies alone where the rollover doesn't run; a cut-short missing-geometry walk reads stopped; the
  cutover day's rollup keeps a spell from before the switch.
- The drift lap: fast-check that the Bodies library's batch holds a seven-day lap to its cap and
  never shrinks as the corpus grows; the lap math lives in core, and the Lists and Enrichment words
  read it.
- The limiter: property tests for its window math; a `convex-test` case per limited function; the
  guard over public functions; no sign-in code is ever refused by it.
- The banner and the refresh page: stories and component tests for dev, and for their absence on
  production.
- The preflight: each level on each tier (required fails; owed by launch fails only under
  `--launch`, on production alone; optional never fails), dev's bucket and app by the switch, the
  switch failing production, no value ever read or printed, the deployment named by its own name
  (`--prod` and `prod` refused), the CLI's child run from an empty folder without any variable
  that would choose its deployment, and the deployment that answered, by the CLI's own words, the
  one named and of the tier's type. `packages/guards` holds its list equal to what the backend reads
  and to § 2a.
- Dev's console after a refresh: the two Machinery renders that named an absent staffer say so in
  words (a unit test and stories).
- The seed itself was proven on throwaway deployments (§2.2), since `convex-test` can't stand in
  for an import; any change to the filter is proven the same way before cutover day (the review
  round's, §2.2).

## §14 — Slicing

The PRs land one at a time. The limiter, the pages and the consent PR don't depend on each other.
B07-1 was one PR until 2026-12-17, when it split in two along the review boundary: what deploys, and
the tools that run beside it.

1. **B07-1a** (#279) — this plan update, the tier and its readers, the cron marks (with Ma76's and
   Ma91's cadence), and the production-names guard for R2 and Fly. **Its deploy order** (§3's note):
   `DEPLOYMENT_TIER=dev` and `DEV_WRITES_SHARED_DATA=until-cutover` are set on dev before it merges,
   or the first dev deploy of main stops dev's weather, imagery and corpus crons.
   **B07-1b**, after it — the table ruling and its guards; `scripts/deployment-data`, the seed and
   refresh filter (from the prep's scripts and table map) with its census, `verify` and the
   preflight; the preflight's guard; Machinery's words for a staffer dev doesn't hold; and this
   plan's record of what it proved. Nothing in it deploys or runs by itself.
2. **B07-2** — the limiter, the ceilings and their guard; public reads behind sign-in. Built
   2026-12-17 on top of B07-1b, and opened after it merges; what it found is §6.1.
3. **B07-3** — the public pages (home, `/privacy`, `/terms`, `/delete-account`, `/support`), headers,
   `robots.txt`, favicon and share image, the dev banner and `noindex` on dev, fewer and larger
   chunks, no signed-out prefetch, and Ma281's web words. The home page is a placeholder here; the
   founder's design thread replaces it.
4. **B07-4** — privacy and consent (§7.2): the ask after sign-in with its Settings switch, PostHog
   off until yes, the three feature flags moved to Convex, the notice's missing parts, the export's
   gaps, deletion reaching PostHog, and the dormant `/rink` rewrite removed.
5. **B07-5** — the deploy workflows, the refresh workflow with its console page (it lands with the
   workflow it starts), the repository files, and the runbook in `docs/deployment-and-release.md`
   rewritten from §3. Built in two parts on one branch: the deploys and the repository's files
   (with the settings checklist, `docs/deploy-settings.md`), then the refresh, its page and the
   runbook. Every workflow lands switched off; the founder turns each on from the checklist.
6. **B07-6** — every loader's target opened once, proven by tier and name, and pinned (§3.7); the
   root's `convex-deploy` script removed; CI skipped on a closed pull request. Then its second part,
   a PR of its own: the console's commands on their own deployment's console, the aerial's
   `--prod`, and its imagery held to the deployment it records on.
7. **B07-7** — the ways in (§8.1, D475): Google and Apple on both cards and their callback page,
   passkeys on the card and in Settings, a phone number in Settings and on the card, the name
   prefill, the Clerk upgrade, and the Sentry breadcrumb scrub. Over the 5,000-line guide: more than
   half of it is tests, among them the Sentry wire proof and the coupled Clerk mocks the review
   asked for.
8. **B07-8** — the name in two parts (§8.2, D476): the schema widened, the rule in core, the
   acceptance taking the parts (and an older client's one name), the deletion clearing them, the
   backfill, the two fields on both apps' Account step, and the staff one-off that changes a name on
   request. Built on B07-7's branch, for its prefill.
9. **B07-9** — Google and Apple connected from Settings (§8.3, D477), after B07-7 and before
   sign-up opens. B07-8 and B07-9 open as one PR (the founder's call, 2026-12-20), to spend one
   metered review on both before the cutover; together they are over the 5,000-line guide.

Each PR is expected under the 5,000-line guide, except B07-1b and B07-7: the filter's fixtures and tests are
about as long as the filter, and the ruling of 153 tables is one file the type check holds whole. The cutover (§3) is walked with the founder after
B07-5, not a PR.

**After the cutover, one last PR** removes `DEV_WRITES_SHARED_DATA`: `writesSharedData` becomes
`isProduction`, `sharedDataWriter`'s `devUntilCutover` and Health's words for it go, and the
register's row is deleted (§2.3). Small on purpose: the variable and its reader live in
`lib/deployment.ts` alone.

10. **B07's close** (#314), after the cutover — what it found:
    - **The switch is gone.** `DEV_WRITES_SHARED_DATA` is out of the code, the preflight's register
      and its tests: production alone writes shared data, production's bucket and Fly app names
      are allowed on production's own host alone, and a dev that still has the variable set is told
      by the preflight that no code reads it (a warning, not a failure). The tests now prove the
      old switch, left set, does nothing.
    - **`deployment:current` keeps `writesSharedData`**, now always `isProduction()`. The loaders
      read it (the aerial's imagery check, D474, and `@skating/run-log`'s `openDeployment`), and an
      answer without it reads as code older than the field and is refused, so dropping it would
      need those readers changed first; keeping it costs one boolean. No schema narrowing: the
      variable was never stored.
    - **The Refresh page says how to renew its token.** When `REFRESH_DISPATCH_TOKEN` is unset, and
      after GitHub turns the token down on a press (HTTP 401; or 403 unless it is GitHub's rate
      limit: `x-ratelimit-remaining: 0`, a `retry-after`, or a message naming a rate limit), the page shows four short steps
      matching `docs/deploy-settings.md` 5.2 and a link to that section on GitHub. The refusal is
      still a toast (D268); the steps are help text. A refused press is kept on the server's record,
      as `devRefreshRuns.refusal: 'token'` (an optional field, a widen only), not in the page: it
      survives a reload, every staff member sees it, and the next press clears it. The token itself
      is never shown, logged or returned. `packages/guards`' `refreshTokenSteps.test.ts` holds the
      page's steps and its link's anchor to the checklist's section.
    - **The Connect with Strava button is ours** (D489, the founder's ruling): our small button's
      height and corners, Strava's orange, around Strava's wordmark copied unaltered.
    - **The runbook, the checklist and the registers corrected** to what the cutover found (§3.8).
