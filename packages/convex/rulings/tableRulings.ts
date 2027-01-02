/**
 * **Every table's ruling for the seed and the refresh** (B07 §2.1, D464): what crosses from one
 * deployment to another, and what never does. Production is seeded once from a filtered snapshot of
 * dev; after that production alone fetches, cuts and curates, and dev is refreshed from it.
 *
 * - **carry**: derived or curated. Seeded into production and refreshed into dev.
 * - **seedOnly**: carried once at the seed, never refreshed — tables holding staff curation beside
 *   rows dev keeps of its own (a refresh replaces a whole table, so it would delete them).
 * - **rebuild**: not copied at the seed; refilled by its own job. Four are in the refresh set anyway
 *   (dev's weather and imagery come from production).
 * - **leave**: people's content and this deployment's own state. Never copied.
 *
 * `satisfies Record<TableNames, TableRuling>` makes a new table fail the type check until it is ruled,
 * and a table that leaves the schema fail it until its ruling goes. `tableRulings.test.ts` walks the
 * schema's validators: no carried table may hold an id into a table that doesn't carry unless the edge
 * is listed below with why it may dangle, every profile-id field is declared, nested ones included,
 * and no file-storage field sits outside a leave table. The filter that applies these
 * (`scripts/deployment-data`) names its row rules and transforms by the names here and type-checks
 * that each one exists.
 *
 * Lives outside `convex/` on purpose: nothing deployed reads it, so it stays out of the bundle and
 * out of `_generated/api.d.ts`. `TableNames` comes from `typeof schema`, so it needs no codegen.
 */

import type { TableNames } from '../convex/_generated/dataModel';

export type Ruling = 'carry' | 'seedOnly' | 'rebuild' | 'leave';

/**
 * A row rule the seed applies (§2.1, §2.4, §2.5): which rows of a carried or seed-only table cross.
 * Each is a predicate `scripts/deployment-data` exports under this name.
 */
export type RowRuleName =
  | 'founderProfileOnly'
  | 'corpusAndLedgerAudit'
  | 'ofCarriedActionsNoMerge'
  | 'ofCarriedActions'
  | 'machineFiledRequests'
  | 'noForeignDrawnBodies'
  | 'noLegacyReportPutIns'
  | 'noPreSeasonPassTasks'
  | 'realGroupsOnly'
  | 'carriedGroupMail'
  | 'carriedGroupDays';

/** A rewrite of a row as it crosses; `seed` applies at the seed, `both` at the seed and every refresh. */
export type TransformName =
  | 'scrubFounderProfile'
  | 'dropSummaryBackfillRun'
  | 'resetOpenJobCursor'
  | 'clearCameraOn'
  | 'clearUncarriedRefs';

/** When a row rule or a transform applies: at the seed only, or at the seed and every refresh. */
export type AppliesAt = 'seed' | 'both';

export interface TableRuling {
  ruling: Ruling;
  /** In the refresh set: read from production and replaced whole on dev. */
  refresh: boolean;
  /** The row rule, when only some rows cross, and when it applies. */
  rows?: { name: RowRuleName; on: AppliesAt };
  /** A rewrite as rows cross, and when it applies. */
  transform?: { name: TransformName; on: AppliesAt };
  /**
   * Every field that holds a profile id, nested ones included (`a.b`, `a[].b`), in a carried or
   * seed-only table: at the seed each is re-pointed to the founder's profile (§2.4).
   */
  profileFields?: readonly string[];
  /** `v.any()` fields, walked at the seed for profile ids by their table number. */
  anyFields?: readonly string[];
  /** One line of why. */
  why: string;
}

/**
 * Audit targets whose `moderationActions` rows carry once (§2.1): the corpus and the ledger. Every
 * people target and `cronJob` stays; `skatingGroup` rows carry only for a group that carries (§2.5).
 */
export const AUDIT_CARRY_TARGETS = [
  'waterbody',
  'waterBodySubArea',
  'bodyFeature',
  'bodyLandmark',
  'corpusPlaceName',
  'corpusTask',
  'putIn',
  'parkingArea',
  'imagerySeason',
  'importRun',
  'ledgerInvoice',
  'ledgerRate',
] as const;

/**
 * The table each audit target names by id, or `null` for a target named by something else (an imagery
 * season by its season string). The seed keeps an audit row only while its target crosses, so every
 * row a row rule, a cascade or a transform drops in one of these tables takes its audit rows with it.
 */
export const AUDIT_TARGET_TABLES = {
  waterbody: 'waterBodies',
  waterBodySubArea: 'waterBodySubAreas',
  bodyFeature: 'bodyFeatures',
  bodyLandmark: 'bodyLandmarks',
  corpusPlaceName: 'corpusPlaceNames',
  corpusTask: 'corpusTasks',
  putIn: 'putIns',
  parkingArea: 'parkingAreas',
  imagerySeason: null,
  importRun: 'importRuns',
  ledgerInvoice: 'ledgerInvoices',
  ledgerRate: 'ledgerRates',
  skatingGroup: 'skatingGroups',
} as const satisfies Record<
  (typeof AUDIT_CARRY_TARGETS)[number] | 'skatingGroup',
  TableNames | null
>;

/**
 * Constants the row rules need, copied here so the filter needn't load Convex modules; the test
 * checks each against its source.
 */
export const RULE_CONSTANTS = {
  /** `waterBodies.ts`' `SUMMARY_BACKFILL_CAMPAIGN`: its `succeeded` run stops a deployment's walk. */
  summaryBackfillCampaign: 'body-summary-refresh-backfill',
  /** `lib/seedPeople.ts`' `SEED_VIA`: what the Inbox seed's audit rows are made through. */
  seedVia: 'seed-inbox',
  /** `lib/seedPeople.ts`' `SEED_CLERK_PREFIX`: a fake person's Clerk subject. */
  seedClerkPrefix: 'seed_inbox_',
  /** The audit action whose snapshot is a merge's change set (copies of moved people's rows). */
  mergeAction: 'merge_waterbody',
} as const;

/**
 * Edges from a carried or seed-only table into one that doesn't cross the same way, each with why it
 * may dangle and where: `both` at the seed and on dev after a refresh, `refresh` on dev only — the
 * seed still checks such an edge, since at the seed its target crosses. Keyed `table.path`.
 * Profile-id fields are declared on their tables instead (production's later actors don't exist on
 * dev; dev's readers tolerate a missing actor).
 */
export const MAY_DANGLE: Readonly<Record<string, { why: string; at: 'both' | 'refresh' }>> = {
  'bodyFeatures.promotedFromHazardId': {
    why: 'the sighting a feature was promoted from is a person’s and stays; the feature reads without it',
    at: 'both',
  },
  'putIns.originReportId': {
    why: 'cleared as a put-in crosses (clearUncarriedRefs): a hidden suppression keeps only its coordinate',
    at: 'both',
  },
  'waterBodyRequests.activityId': {
    why: 'only machine-filed asks carry, and they name no skate',
    at: 'both',
  },
  'waterBodyRequests.reportId': {
    why: 'only machine-filed asks carry, and they name no report',
    at: 'both',
  },
  'profiles.travelBase.expiryJobId': {
    why: 'a scheduled job never crosses; the founder’s scrub clears it',
    at: 'both',
  },
  'waterBodies.reviewSettled[].actionId': {
    why: 'audit rows carry once; on dev a refreshed body names production’s later actions',
    at: 'refresh',
  },
  'waterBodies.unmergeActionId': {
    why: 'audit rows carry once; on dev a refreshed body names production’s later actions',
    at: 'refresh',
  },
  'waterBodySubAreas.refitSettled.actionId': {
    why: 'audit rows carry once; on dev a refreshed bay names production’s later actions',
    at: 'refresh',
  },
  'bodyFeatures.linkActionId': {
    why: 'audit rows carry once; on dev a refreshed feature names production’s later actions',
    at: 'refresh',
  },
  'corpusTasks.decisionActionId': {
    why: 'audit rows carry once; on dev a refreshed task names production’s later actions',
    at: 'refresh',
  },
  'importRuns.markedFailed.actionId': {
    why: 'audit rows carry once; on dev a refreshed run names production’s later actions',
    at: 'refresh',
  },
  'importRuns.stallWait.actionId': {
    why: 'audit rows carry once; on dev a refreshed run names production’s later actions',
    at: 'refresh',
  },
  'importRuns.stopRequest.actionId': {
    why: 'audit rows carry once; on dev a refreshed run names production’s later actions',
    at: 'refresh',
  },
};

/**
 * What happens to a reference to a row the seed or a refresh drops, when the reference is anywhere
 * but a row's top-level `waterBodyId` or `subAreaId` (those take their row with them: the cascade).
 * Nothing that crosses names a row that didn't (B07 §2.1, the ruling of 2026-12-17):
 * - `drop`: the row goes too; it is about the dropped row (a row of the same table included: a body
 *   merged into one that goes, a run whose parent goes; worked to a fixed point).
 * - `clean`: the list loses the entry naming it (an id in an id list, or the whole object holding it,
 *   with whatever it copied from the dropped row: a name, a ring, an extent), and `alongside`, a
 *   list kept in step, loses the entry at the same place. The list may sit inside objects and other
 *   lists (`emailQueue[].email.sites[].waterBodyId`): every such list loses its entries. A list left
 *   empty stays empty (`keep`, where empty says something: measured, none) or goes (`unset`, as its
 *   writer leaves it); `whenEmptySet` then sets a field as that writer does, unless it holds `unless`.
 * - `at: 'refresh'`: the treatment applies on a refresh, which runs unattended, so no row a person
 *   can make on production stops it for good. At the seed such a reference stops the run, named, with
 *   `onDev` (what to settle on dev before the snapshot), unless the seed is told to treat it as a
 *   refresh does (`--clean-references`).
 *
 * Any other reference to a dropped row, at any depth, stops the run, naming its field: cleaning it
 * would change what the row says. Keyed `table.path`; the test holds each to the schema.
 */
export type OnDroppedRow = (
  | { treat: 'drop'; why: string }
  | {
      treat: 'clean';
      why: string;
      whenEmpty: 'keep' | 'unset';
      alongside?: string;
      whenEmptySet?: { field: string; value: string; unless: string };
    }
) & { at?: 'refresh'; onDev?: string };

/** What to do on dev about a history record, which no screen edits. */
const HISTORY =
  'a record of what was, which nothing on dev edits: carry the drawing (--repoint its drawer, if staff drew it)';

/** The season record's lists that name a body, in both of its tables (`seasonRecordFields`). */
const SEASON_LISTS = [
  'sentinels[].waterBodyId',
  'opening.sentinels[].waterBodyId',
  'imageryNudgeSites[].waterBodyId',
  'winter.frozen[].waterBodyId',
  'emailQueue[].email.sentinels[].waterBodyId',
  'emailQueue[].email.sites[].waterBodyId',
  'emailQueue[].email.frozen[].waterBodyId',
] as const;

const seasonLists = Object.fromEntries(
  ['imageryIngestSeasons', 'imageryIngestSeasonsSuperseded'].flatMap((table) =>
    SEASON_LISTS.map((path) => [
      `${table}.${path}`,
      {
        treat: 'clean',
        why: 'the season’s record loses a site that stays behind; its counts stay as recorded',
        whenEmpty: 'keep',
        at: 'refresh',
        onDev: HISTORY,
      } satisfies OnDroppedRow,
    ]),
  ),
);

export const ON_A_DROPPED_ROW: Readonly<Record<string, OnDroppedRow>> = {
  'bodyGeoLinks.neighborId': { treat: 'drop', why: 'a link between two bodies, one of them gone' },
  'corpusTasks.pairedWaterBodyId': {
    treat: 'drop',
    why: 'a duplicate-pair task whose second body is gone; its lane’s counts lose it too',
  },
  'lotLinkHolds.putInId': {
    treat: 'drop',
    why: 'a removed lot link to a put-in that is gone has nothing left to hold off',
  },
  'rolloverDormantPages.runId': { treat: 'drop', why: 'a page follows its run' },
  'waterBodies.bayHolders[].waterBodyId': {
    treat: 'clean',
    why: 'a holder that is gone; an empty list still says the bay was measured',
    whenEmpty: 'keep',
  },
  'waterBodies.duplicateCandidateIds[]': {
    treat: 'clean',
    why: 'a duplicate partner that is gone; left with none, the body is unflagged as clearDuplicateFlag leaves it (no list, dedupStatus clean unless merged)',
    whenEmpty: 'unset',
    whenEmptySet: { field: 'dedupStatus', value: 'clean', unless: 'merged' },
  },
  'waterBodies.dedupEvidence[].otherId': {
    treat: 'clean',
    why: 'the evidence about a partner that is gone, as the partner leaves the list beside it',
    whenEmpty: 'unset',
  },
  'bodyNameLists.landmarks[].id': {
    treat: 'clean',
    why: 'a derived name list loses a landmark that is gone',
    whenEmpty: 'keep',
  },
  'bodyNameLists.bays[].id': {
    treat: 'clean',
    why: 'a derived name list loses a bay that is gone',
    whenEmpty: 'keep',
  },
  'corpusPlaceNames.candidateBodyIds[]': {
    treat: 'clean',
    why: 'a place name loses a candidate lake that is gone, with its label; left with none, both go and the row stays, as the corpus loader leaves it',
    whenEmpty: 'unset',
    alongside: 'candidateLabels',
  },
  'bodyGeoMarkQueue.all[].skip': {
    treat: 'clean',
    why: 'a box is the padded extent of the body it marks around: one about a body that is gone goes whole',
    whenEmpty: 'keep',
  },
  'bodyGeoFacts.neighbors[].waterBodyId': {
    treat: 'clean',
    why: 'a neighbor that is gone goes whole, with the name and ring copied from it; an empty list still says the facts were computed',
    whenEmpty: 'keep',
  },

  // On a refresh only; at the seed each stops, named, with what to do on dev.
  'waterBodies.mergedIntoId': {
    treat: 'drop',
    why: 'a body merged into one that stays behind: its tombstone would point at nothing, so it stays behind too, with what names it',
    at: 'refresh',
    onDev:
      'a body merged into a drawing that stays on dev: unmerge it on dev, or carry the drawing (--repoint its drawer, if staff drew it)',
  },
  'bodyLandmarks.mergedIntoId': {
    treat: 'drop',
    why: 'a landmark merged into one that stays behind stays behind too',
    at: 'refresh',
    onDev:
      'a landmark merged into one on a drawing that stays on dev: carry the drawing (--repoint its drawer, if staff drew it)',
  },
  'corpusPlaceNames.landmarkId': {
    treat: 'drop',
    why: 'a name placed by a landmark that stays behind; a placed name isn’t counted in the queue',
    at: 'refresh',
    onDev:
      'a place name placed by a landmark that stays on dev: carry the landmark’s drawing (--repoint its drawer, if staff drew it)',
  },
  'importRuns.parentRunId': {
    treat: 'drop',
    why: 'a run follows its parent',
    at: 'refresh',
    onDev: HISTORY,
  },
  'rolloverDormantPages.entries[].waterBodyId': {
    treat: 'clean',
    why: 'the July pass’s list loses a body that stays behind, with its name and states',
    whenEmpty: 'keep',
    at: 'refresh',
    onDev: HISTORY,
  },
  'seasonWatchSettings.sentinels[].waterBodyId': {
    treat: 'clean',
    why: 'a sentinel that stays behind leaves the roster',
    whenEmpty: 'keep',
    at: 'refresh',
    onDev:
      'take it off the season watch’s sentinels on dev (Seasons › Settings); an older saved version can’t be edited, so carry the drawing instead if one names it',
  },
  'seasonWatchSettings.pinned[].waterBodyId': {
    treat: 'clean',
    why: 'a pinned site that stays behind leaves the roster',
    whenEmpty: 'keep',
    at: 'refresh',
    onDev:
      'unpin it on dev (Seasons › Settings); an older saved version can’t be edited, so carry the drawing instead if one names it',
  },
  ...seasonLists,
};

const carry = (why: string, more: Partial<TableRuling> = {}): TableRuling => ({
  ruling: 'carry',
  refresh: true,
  why,
  ...more,
});
const seedOnly = (why: string, more: Partial<TableRuling> = {}): TableRuling => ({
  ruling: 'seedOnly',
  refresh: false,
  why,
  ...more,
});
const rebuild = (why: string, refresh = false): TableRuling => ({
  ruling: 'rebuild',
  refresh,
  why,
});
const leave = (why: string): TableRuling => ({ ruling: 'leave', refresh: false, why });

export const TABLE_RULINGS = {
  // ── The corpus and what is derived from it ─────────────────────────────────────────────────────
  waterBodies: carry('the corpus, and every staff corpus decision (D311)', {
    // A person's drawing (a shape from their GPS path, the name they typed, who drew it) stays with
    // its deployment: dropped at the seed and on every refresh (D464). One switch if ruled otherwise.
    rows: { name: 'noForeignDrawnBodies', on: 'both' },
    profileFields: [
      'createdByUserId',
      'removedByUserId',
      'dormant.byUserId',
      'publicAccess.decidedByUserId',
    ],
  }),
  waterBodyCells: carry('derived over the corpus; copying beats a re-cell of every body'),
  waterBodyShapes: carry('derived over the corpus'),
  waterBodyGeoCells: carry('derived; the neighbor index, expensive to rebuild'),
  waterBodyMapRows: carry('derived; what the skater map reads'),
  waterBodyOutlines: carry('derived; outlines cut at the write'),
  waterBodySubAreas: carry('staff-drawn and ETL-seeded bays (D311)', {
    profileFields: ['createdByUserId', 'removedByUserId'],
  }),
  subAreaRefits: carry('re-fit review state over carried bays'),
  waterBodySubAreaCells: carry('derived cell index for bays'),
  bodyLandmarks: carry('catalog landmarks and staff edits (D311)', {
    profileFields: ['createdByUserId'],
  }),
  corpusPlaceNames: carry('corpus names and staff placements (D311)', {
    profileFields: ['decidedByUserId', 'lakeSetByUserId'],
  }),
  lakeCams: carry('the cameras staff placed and ruled on, and the launch list (B10)', {
    transform: { name: 'clearCameraOn', on: 'both' },
    profileFields: [
      'addedByUserId',
      'ownerNo.recordedByUserId',
      'hidden.byUserId',
      'saidOff.byUserId',
      'pin.placed.byUserId',
      'direction.placed.byUserId',
      'width.placed.byUserId',
    ],
  }),
  lakeCamsGone: carry('cameras staff deleted, so a load can’t bring one back (B10)', {
    profileFields: ['byUserId'],
  }),
  lakeCamStates: leave('this deployment’s own pictures; a refresh brings no files'),
  lakeCamDay: leave(
    'this deployment’s own earlier pictures, a day of them; a refresh brings no files',
  ),
  lakeCamChecks: leave('this deployment’s own visits to each camera'),
  lakeCamTroubles: leave('what this deployment’s own checks found'),
  lakeCamChannels: leave('this deployment’s own YouTube searches, on its own key'),
  lakeCamOpens: leave('this deployment’s own counts of opens'),
  mentionCounts: carry(
    'counts from the community email corpus, loadable only from the founder’s file',
  ),
  mentionLoads: carry('the published-load gate for the mention counts; travels with them'),
  bodyNameLists: carry('derived from landmarks and bays'),
  landmarkSourceBaselines: carry('vouches for the carried landmarks’ sources; the next load’s bar'),
  adminAreas: carry('TIGER boundaries'),
  adminAreaCells: carry('derived cell index'),
  adminAreaOutlines: carry('derived outlines'),
  bodyLibraryRows: carry(
    'derived over the corpus; its activity facets are recomputed after a copy',
  ),
  bodyNameKeys: carry('derived name keys'),
  bodyLibraryCounts: carry('tallies of the library rows; move with them'),
  bodyLibraryQueue: carry('owed refreshes over carried bodies (drained before the snapshot)'),
  bodyGeoFacts: carry('computed geometry facts, an action per body; costly to redo'),
  bodyGeoLinks: carry('derived holder links'),
  geoInputMarks: carry('marks the carried facts are held against'),
  bodyGeoMarkQueue: carry('owed marks over carried bodies (drained before the snapshot)'),
  bodyGeoPins: carry('derived pins'),
  bathymetrySearches: carry('what the coverage runs searched'),
  bathymetryCoverage: carry('which bodies the contour tiles draw; the tiles are shared in R2'),
  regionStats: carry('derived per-state deciles; a pass to recompute'),
  bodyFeatures: carry('staff curation: a known feature of the water body', {
    profileFields: ['addedByUserId', 'demotedByUserId'],
  }),
  corpusTasks: carry('machine-raised corpus questions and staff decisions on them (D311)', {
    rows: { name: 'noPreSeasonPassTasks', on: 'both' },
    profileFields: ['decidedByUserId'],
  }),
  corpusTaskCounts: carry('tallies of the tasks; corpusTaskJobs:repair settles them after a copy'),
  corpusTaskJobRuns: carry('gates over carried corpus data that the lanes fail safe on', {
    transform: { name: 'resetOpenJobCursor', on: 'both' },
  }),
  bodySummaryRefreshes: rebuild('when each card next changes; the full summary walk rebuilds it'),

  // ── Access ─────────────────────────────────────────────────────────────────────────────────────
  putIns: carry('OSM launches, staff launches and staff suppressions', {
    rows: { name: 'noLegacyReportPutIns', on: 'both' },
    transform: { name: 'clearUncarriedRefs', on: 'both' },
    profileFields: ['createdByUserId'],
  }),
  parkingAreas: carry('OSM lots and staff lots', { profileFields: ['createdByUserId'] }),
  parkingAreaBodies: carry('lot and body links, inferred and asserted', {
    profileFields: ['createdByUserId'],
  }),
  lotLinkHolds: carry('staff removals of guessed lot links, which the imports honor; no person'),
  accessAlerts: leave('a community claim that decays, filed by a person'),
  accessAlertVotes: leave('a person’s vote'),
  accessPhotos: leave('a person’s photo of a launch'),

  // ── Seasons and imagery ────────────────────────────────────────────────────────────────────────
  imageryIngestSeasons: carry('the season watch’s verdict; leaving it would re-open the watch', {
    profileFields: ['imageryStartedBy'],
  }),
  imageryIngestSeasonsSuperseded: carry('the season’s reset history', {
    profileFields: ['imageryStartedBy', 'supersededBy'],
  }),
  seasonWatchSettings: carry('staff-saved thresholds and roster', { profileFields: ['savedBy'] }),
  seasonWatchSeries: carry('overnight lows back to 2016-17; the history fill is an expensive run'),
  seasonFieldDates: carry('staff-entered first and last skate days', {
    profileFields: ['enteredBy'],
  }),
  imageryGranules: carry('the cut ledger; leaving it would re-cut the season on Fly'),
  imageryAttempts: carry('one Fly cut each and its machine-minutes; bookkeeping of shared outputs'),
  imageryFrames: carry('the index of frame manifests whose files are shared in R2'),
  imageryCounts: carry('the granule ledger’s totals; must match the granules'),
  imageryPassOverrides: carry('staff calls on satellite passes (D311)', {
    profileFields: ['byUserId'],
  }),
  imageryUnreadable: rebuild('re-found by the next index build', true),
  imageryRuns: leave('legacy: no writer since B01-8b, its rows copied into cronRuns'),
  imageryPump: leave('the pump’s lease, backoff and live Machines: this deployment’s runtime'),
  dailyThrottle: leave('once-a-day keys of this deployment'),

  // ── Runs and machinery ─────────────────────────────────────────────────────────────────────────
  importRuns: carry('corpus and R2 lineage that Machinery’s run pages read', {
    transform: { name: 'dropSummaryBackfillRun', on: 'both' },
    profileFields: ['markedFailed.byUserId', 'stallWait.byUserId', 'stopRequest.byUserId'],
  }),
  rolloverDormantPages: carry('the July pass’s going-dormant list; follows its run'),
  runEvents: leave('this deployment’s run logs; the run rows keep the tallies'),
  cronHeartbeats: leave('this deployment’s crons'),
  cronTicks: leave('this deployment’s ticks'),
  cronRuns: leave('this deployment’s runs'),
  cronRunReports: leave('seconds-lived fold input'),
  cronFoldLanes: leave('fold state, recreated on demand'),
  cronDays: leave('this deployment’s cron trouble by day'),
  cronDayCounts: leave('this deployment’s cron counts by day'),
  geometryWalks: leave('this deployment’s geometry walk positions, rewritten by each tick'),
  devRefreshRuns: leave('dev’s own record of its refreshes from production'),
  notificationDays: leave('this deployment’s notification counts'),
  staffEmails: leave('this deployment’s staff mail'),
  metricSnapshots: leave('this deployment’s charts, counting its own traffic'),
  metricRollupLinks: leave('rollup bookkeeping'),
  jobFailures: leave('this deployment’s failing work'),
  jobPositions: leave('this deployment’s walk positions'),
  textLengthEvents: leave('counts of this deployment’s writes, pruned in a week'),
  featureFlags: leave('this deployment’s own flags, set by its staff; dev’s never seed production'),

  // ── Weather ────────────────────────────────────────────────────────────────────────────────────
  weatherCells: carry('the registry of cells the corpus occupies'),
  weatherCellSyncs: carry(
    'the claims the registry rows are stamped with; a prune would delete them',
  ),
  bodyWeatherCells: carry('the body-to-cell lookup'),
  weatherDays: carry('the archive, never a cache; refetching is a days-long cold start (Ma40)'),
  weatherHours: carry('the hourly archive for the timeline'),
  weatherCellDigests: carry(
    'derived from the archive; carrying keeps discovery answering on day one',
  ),
  weatherCache: rebuild('hour-bucketed window cache that expires before it would be read', true),
  weatherForecastCache: rebuild('hour-bucketed forecast that expires', true),
  weatherAlerts: rebuild('NWS alerts, refilled by the next poll', true),
  nwsZones: rebuild(
    'NWS zones the alerts name; each is fetched again by the first poll that names it',
  ),
  nwsZoneShapes: rebuild('the zones’ shapes; kept and fetched with their rows'),

  // ── The Cost Ledger ────────────────────────────────────────────────────────────────────────────
  ledgerInvoices: carry('bills the founder typed: real-world facts, not test data', {
    profileFields: ['createdBy', 'updatedBy', 'deletedBy'],
  }),
  ledgerRates: carry('prices the founder typed', { profileFields: ['setBy', 'withdrawnBy'] }),
  ledgerMonths: carry('monthly rollups (the founder’s ruling); dev’s own rollup rewrites them'),
  externalApiCalls: seedOnly('the usage meters carry once; each deployment meters its own after'),

  // ── Staff, the audit history and requests ──────────────────────────────────────────────────────
  profiles: seedOnly('a person; only the founder’s row crosses, scrubbed (§2.4)', {
    rows: { name: 'founderProfileOnly', on: 'seed' },
    transform: { name: 'scrubFounderProfile', on: 'seed' },
    profileFields: ['moderatedByUserId'],
  }),
  moderationActions: seedOnly('the audit rows behind carried corpus and ledger decisions', {
    rows: { name: 'corpusAndLedgerAudit', on: 'seed' },
    profileFields: ['actorId', 'undoTopActorId'],
    anyFields: ['metadata'],
  }),
  auditSnapshots: seedOnly('what carried actions replaced, never a merge’s change set', {
    rows: { name: 'ofCarriedActionsNoMerge', on: 'seed' },
    anyFields: ['payload'],
  }),
  auditBodyLinks: seedOnly('the carried audit rows indexed by body', {
    rows: { name: 'ofCarriedActions', on: 'seed' },
    profileFields: ['actor'],
  }),
  waterBodyRequests: seedOnly('machine-filed bay asks carry; a skater’s ask stays', {
    rows: { name: 'machineFiledRequests', on: 'seed' },
    profileFields: ['requesterId', 'decidedByUserId'],
  }),

  // ── The group archive, carried once (§2.5) ─────────────────────────────────────────────────────
  skatingGroups: seedOnly('the real groups carry once with their archive; test groups stay', {
    rows: { name: 'realGroupsOnly', on: 'seed' },
  }),
  groupMail: seedOnly('the archive carries once at the seed, and dev’s is then deleted', {
    rows: { name: 'carriedGroupMail', on: 'seed' },
  }),
  groupMailDays: seedOnly('the archive’s day counts, carried with it once', {
    rows: { name: 'carriedGroupDays', on: 'seed' },
  }),
  groupMailDeletes: leave('a deletion by address as it runs on this deployment'),
  groupShares: leave('a person’s share of a post, with its map files in storage'),

  // ── People ─────────────────────────────────────────────────────────────────────────────────────
  termsReadings: leave('a reading keyed by a Clerk subject'),
  consentRecords: leave('sealed consent records'),
  peopleRows: leave('one row per profile; rebuilt on production by peopleJobs:backfillRows'),
  peopleCounts: leave('tallies of the people rows'),
  peopleJobRuns: leave('People backfills’ state over people data that stays'),
  peopleJobProgress: leave('progress of those runs'),
  oauthStates: leave('short-lived OAuth nonces'),
  photoPickerSessions: leave('a person’s Google Photos token'),
  activityConnections: leave('a person’s provider tokens'),
  stravaInvites: leave(
    'who an admin invited to connect Strava (the gate, D481); each deployment its own',
  ),
  watchInvites: leave(
    'who an admin invited to connect a watch maker (the gate); each deployment its own',
  ),
  gpsActivities: leave('a person’s recorded skate'),
  heldTrackTimes: leave('the times along a person’s held watch skate'),
  blocks: leave('a person’s block'),
  dataExports: leave('a person’s export bundle, in this deployment’s storage'),
  clientSignalEvents: leave('per-person rate-limit bookkeeping'),
  personLimits: leave('a person’s counted acts under a limit; each deployment counts its own'),
  signInDays: leave('a person’s sign-in days'),
  consolePresence: leave('staff presence, ephemeral'),
  sessionNudges: leave('when a person last signed out their other devices'),
  pushTokens: leave('a person’s device'),
  deletionRecords: leave('one account deletion’s chain'),
  erasureHolds: leave('holds on the erase clocks of people’s content'),
  erasureHoldBackfill: leave('this deployment’s held-back backfill; production runs its own'),
  analyticsErasures: leave(
    'a deleted account’s PostHog erasure, keyed by this deployment’s Clerk ids',
  ),

  // ── Reports, hazards and the conversation ──────────────────────────────────────────────────────
  accidentNotices: leave('what may lead Latest: rows that point at people’s reports'),
  reports: leave('a person’s report'),
  posts: leave('a person’s post'),
  contentRevisions: leave('a person’s earlier words'),
  reportSubAreas: leave('an index of people’s reports'),
  comments: leave('a person’s comment'),
  reportRatings: leave('a person’s thumb'),
  photos: leave('a person’s photo, in this deployment’s storage'),
  photoFiles: leave('the photo file ledger'),
  photoRotations: leave('takedown copy attempts'),
  photoSettlementQueue: leave('photo debts'),
  photoSettlements: leave('photo debts'),
  waterBodyFavorites: leave('a person’s favorite'),
  bounties: leave('a person’s ask'),
  bountyGateEvents: leave('a person’s attempts'),
  pointEvents: leave('a person’s reputation'),
  hazards: leave('a person’s sighting; staff-authored features live in bodyFeatures'),
  hazardConfirmations: leave('a person’s vote'),
  hazardRecurrence: leave('clusters of people’s hazards; July’s pass rebuilds them'),
  recurrenceQueue: leave('a scratch queue over hazards'),
  corpusPasses: leave('the Pre-Season Pass, computed from people’s hazards; July starts it fresh'),

  // ── Moderation, the Inbox, notifications and support ──────────────────────────────────────────
  contentFlags: leave('a person’s filing, even a flag on a body'),
  contentVerdicts: leave('a moderator’s verdict on a person’s content'),
  contentWithdrawals: leave('a person’s withdrawals'),
  inboxItems: leave('one per question a person filed'),
  inboxItemMembers: leave('the filings an item holds'),
  inboxCounts: leave('tallies of the items'),
  inboxJobRuns: leave('this deployment’s Inbox job state'),
  notifications: leave('a person’s notifications'),
  notificationQueue: leave('a person’s pending notifications'),
  supportTickets: leave('a person’s ticket'),
  supportMessages: leave('staff notes and replies on a ticket'),
  supportInbound: leave('a received support email’s metadata and sender'),
  supportLegalHolds: leave('a legal hold on a person’s support conversation'),
  authEmails: leave('sign-in emails this deployment’s Clerk asked it to send'),
  sentEmails: leave('the email this deployment sent, by kind and person'),
  emailImages: leave('images kept from people’s emails, in this deployment’s storage'),
  emailImageTotals: leave('the kept images’ totals; must match this deployment’s files'),
} as const satisfies Record<TableNames, TableRuling>;

export type RuledTable = keyof typeof TABLE_RULINGS;

/** The tables whose rows cross at the seed: carry and seed-only. */
export const SEED_TABLES: ReadonlySet<string> = new Set(
  Object.entries(TABLE_RULINGS as Record<string, TableRuling>)
    .filter(([, r]) => r.ruling === 'carry' || r.ruling === 'seedOnly')
    .map(([t]) => t),
);

/** The refresh set: the only tables a refresh may ever ask production for. */
export const REFRESH_TABLES: ReadonlySet<string> = new Set(
  Object.entries(TABLE_RULINGS as Record<string, TableRuling>)
    .filter(([, r]) => r.refresh)
    .map(([t]) => t),
);

/** A table's ruling, or undefined for a name the schema doesn't hold. */
export function rulingOf(table: string): TableRuling | undefined {
  return Object.hasOwn(TABLE_RULINGS, table)
    ? (TABLE_RULINGS as Record<string, TableRuling>)[table]
    : undefined;
}
