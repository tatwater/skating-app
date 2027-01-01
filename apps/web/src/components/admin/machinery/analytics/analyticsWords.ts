/**
 * **Every word Machinery › Analytics draws itself** (B01-8h-1, D398–D405): the head and its tiles,
 * the list's own rows (*What we track*, the crons' sub-lines, *By hand*), the crons' stats, the
 * rollup's parts, the runs' columns, why a cron can't be pressed, and the reads' toasts. *What we
 * track* and the *By hand* details are W-B's (`tracking/`). Relaxed and plain, US spelling; no
 * decision numbers, no phase tokens, no dollars.
 *
 * **Counts and kinds only**: a scan by its kind, a metric by its label, a failure by its class —
 * never a name, a message or anything a person wrote. These words say whether the console's numbers
 * are being written, never anything about the ice (D3).
 */

import type { AnalyticsJob, RollupLinkKind, RollupScan } from '@skating/core';
import { plural } from '@/lib/ages';

const n = (x: number) => x.toLocaleString('en-US');

// ── The head ────────────────────────────────────────────────────────────────────────────────────

export const TITLE = 'Analytics';
export const kicker = (crons: number) => `${plural(crons, 'cron', 'crons')} · on Convex`;

export const TILE_METRICS = 'Metrics tracked';
export const metricsSub = (
  k: Readonly<Record<'rolled' | 'swept' | 'daily' | 'counted' | 'catalog', number>>,
) =>
  `${n(k.rolled)} rolled up · ${n(k.swept)} swept weekly · ${n(k.daily)} read daily · ${n(k.counted)} counted as they happen · ${n(k.catalog)} catalog`;
export const NO_PART_YET = 'No part of this run has reported back yet.';
export const TILE_ROLLED = 'Rolled up';
/** The rollup writes the two stored UTC days, today and yesterday, and says so. */
export const rolledSub = (metrics: number) => `Today and yesterday, UTC · ${n(metrics)} metrics`;
export const TILE_COVERAGE = 'Coverage sweep';
/** The coverage tile's sub-line: its next run, then what the last one listed. */
export const NEXT_RUN = 'Next run';
export const listedBodies = (bodies: number) => `${n(bodies)} listed bodies`;
export const states = (x: number) => plural(x, 'state', 'states');
export const NOT_SWEPT = 'Not swept yet';
export const TILE_EDH = 'Elevation-derived water';
export const EDH_UNIT = '%';
export const measured = (day: string) => `Measured ${day}`;
/** A lone stored metric day, said to be a UTC day (the page's times are the viewer's). */
export const utcDay = (day: string) => `${day}, UTC`;
export const NOT_MEASURED = 'Not measured yet';
export const NOT_YET = 'Not yet';
/** A figure a read hasn't given (its toast said why). */
export const UNKNOWN = '—';

// ── The list ────────────────────────────────────────────────────────────────────────────────────

export const LIST_TITLE = 'Jobs';
export const LIST_KICKER = 'Last 7 UTC days';
export const LIST_LABEL = 'Analytics jobs';
export const DETAIL_LABEL = 'The job';
export const BACK_TO_LIST = 'Back to the jobs';
export const EMPTY_LIST = 'None of these jobs has reported yet.';
/** A cron the console's summary doesn't carry: never another in its place. */
export const NOT_REPORTED = 'This cron hasn’t reported yet.';

export const GROUP_TITLE = {
  tracking: 'Tracking',
  rollups: 'Rollups',
  retention: 'Retention',
  byHand: 'By hand',
} as const;

export const TRACKING_TITLE = 'What we track';
export const metricsCount = (x: number) => plural(x, 'metric', 'metrics');
/** The amber counts on *What we track*'s row, each said only when there is one. */
export const staleCount = (x: number) => `${n(x)} stale`;
export const partialCount = (x: number) => `${n(x)} partial`;
export const notRecordedCount = (x: number) => `${n(x)} not recorded`;
export const failedCount = (x: number) => `${n(x)} failed`;
export const NEVER = 'Never';

export const BACKFILL_TITLE = 'Backfill the rollups';
export const BACKFILL_SUB = 'A day at a time, each part its own transaction';
export const CATALOG_TITLE = 'Measure the 3DHP catalog';
export const catalogSub = (share: string) => `${share} % elevation-derived`;
export const CATALOG_NEVER = 'Not measured yet';
/** The *By hand* rows' chips: where the command runs. */
export const CHIP_CONVEX_RUN = 'Convex run';
export const CHIP_LOCAL = 'Local';
/** The backfill's right column: it keeps no date of its own (nothing records a backfill). */
export const BY_HAND = 'By hand';

/** Each cron's own sub-line, after its schedule. */
export const rollupNote = (metrics: number, parts: number) =>
  `${n(metrics)} metrics in ${n(parts)} parts`;
export const CARDS_NOTE = 'refreshes the map cards time has changed';
export const coverageNote = (metrics: number) => plural(metrics, 'metric', 'metrics');
export const keptDays = (days: number) => `kept ${plural(days, 'day', 'days')}`;
export const CLIENT_SIGNALS_NOTE = 'kept 2 days, then three more prunes';

// ── A cron's detail ─────────────────────────────────────────────────────────────────────────────

/** The action bar's kicker, each cron's own noun. */
export const BAR_NOUN: Readonly<Record<AnalyticsJob, string>> = {
  'roll up operator metrics': 'This rollup',
  'sweep body summaries': 'This sweep',
  'sweep water-body coverage': 'This sweep',
  'prune bounty gate events': 'This prune',
  'prune client signal events': 'This prune',
};
export const RUN_NOW = 'Run now';

/** Why four of the five can't be pressed (the bar's *Runs on schedule only · …*). */
export const SCHEDULE_ONLY_REASON = {
  'sweep body summaries':
    'It runs every hour and only refreshes the cards time has changed, so a press wouldn’t add anything.',
  'sweep water-body coverage':
    'It reads every water body in the corpus, so it keeps to its weekly slot.',
  'prune bounty gate events':
    'They delete for good, and the next run is never more than a day away.',
  'prune client signal events':
    'They delete for good, and the next run is never more than a day away.',
} as const satisfies Partial<Record<AnalyticsJob, string>>;

export const STAT_REPORTED = 'Reported back';
export const ofParts = (total: number) => `of ${n(total)}`;
export const doneIn = (took: string) => `Done in ${took}`;
export const waitingOn = (x: number) => `Waiting on ${plural(x, 'part', 'parts')}`;
export const STAT_PARTS = 'Parts';
export const partsSub = (dated: number, rightNow: number) =>
  `${n(dated)} by the day · ${n(rightNow)} right now`;
export const STAT_METRICS = 'Metrics written';
export const METRICS_SUB = 'Each replaces its row';
export const writtenShort = (x: number) => `${plural(x, 'metric', 'metrics')} written short`;
export const STAT_CAPS = 'Scan caps hit';
export const ofScans = (scans: number) => `of ${plural(scans, 'scan', 'scans')}`;
export const fullestAt = (pct: string) => `Fullest at ${pct} %`;
export const STAT_KEPT = 'Kept';
export const DAYS = 'days';
export const KEPT_SUB = 'Older rows go for good';
export const KEPT_CLIENT_SUB = 'Then sign-in days, console presence and text-length events';
export const STAT_LISTED = 'Listed bodies';
export const inStates = (x: number) => `In ${plural(x, 'state', 'states')}`;
export const LAST_30_DAYS = 'Last 30 days';
/** A month's total that may be short (a day not rolled up): *at least 6*. */
export const atLeast = (x: string) => `at least ${x}`;

// ── The rollup's parts ──────────────────────────────────────────────────────────────────────────

export const PARTS_TITLE = 'The last run’s parts';
export const partsOfRun = (when: string) => `Parts of the run at ${when}`;
export const PARTS_END = 'Each its own transaction';
export const COL_PART = 'Part';
/** The column of the UTC days a part covers. */
export const COL_COVERS = 'Covers · UTC days';
export const COL_METRICS = 'Metrics';
export const COL_FULLEST = 'Fullest scan · rows of its cap';
export const COL_OUTCOME = 'Outcome';
export const RIGHT_NOW = 'Right now';
export const NO_SCAN = 'No capped scan';
export const OUT_OK = 'ok';
export const shortParts = (metrics: number) =>
  `${plural(metrics, 'metric', 'metrics')} written short`;
export const capsAtCap = (scans: number) => `${plural(scans, 'scan', 'scans')} stopped at the cap`;
export const outFailed = (errorClass: string | null) =>
  errorClass === null ? 'Failed' : `Failed · ${errorClass}`;
/** An outside service refused: its trouble, never the rollup's (the run stays OK). */
export const outOutside = (cause: string | null) =>
  cause === null ? 'Reading not recorded' : `Reading not recorded: ${cause}`;
export const NO_ROLLUP_YET =
  'No rollup has been recorded yet. Its parts show up here after the first one.';
export const moreParts = (shown: number) =>
  `That run had more parts than the page reads. These are the first ${n(shown)}.`;
/** The rollup's run outcome words in its runs list. */
export const rollupRunWords = (reported: number, parts: number, metrics: number) =>
  `${n(reported)} of ${plural(parts, 'part', 'parts')} · ${plural(metrics, 'metric', 'metrics')}`;
export const capsHitWords = (x: number) => `${plural(x, 'cap', 'caps')} hit`;
export const neverReported = (x: number) => `${n(x)} never reported back`;
/** An OK run's parts an outside service refused (the R2 reading): the service's, not the rollup's. */
export const readingsNotRecorded = (x: number) =>
  x === 1 ? 'a reading not recorded' : `${n(x)} readings not recorded`;

/** Each part of a rollup, by what it counts. */
export const LINK_WORDS: Readonly<Record<RollupLinkKind, string>> = {
  dayActivity: 'Reports and sign-ups',
  dayGate: 'Bounty gate and confirmations',
  dayHazards: 'Hazards made, merged and recurring',
  dayFlags: 'Flags resolved',
  daySupport: 'Support tickets',
  pulse: 'Comments, photos and kudos',
  pulsePeople: 'Contributors and sign-ins',
  textLengths: 'Text lengths',
  bounties: 'Bounties posted and fulfilled',
  distributions: 'Profiles and points',
  activeContributors: 'Active contributors',
  bountyFunnel: 'The bounty funnel',
  operational: 'The flag queue',
  stripCoverage: 'Weather-strip coverage',
  supportQueue: 'The support queue',
  photoOrphans: 'Orphaned photos',
  seasonReach: 'The season walk',
  ledgerMonths: 'The Cost Ledger’s months',
  r2Storage: 'R2 storage reading',
};

/** Each capped scan, by its kind. */
export const SCAN_WORDS: Readonly<Record<RollupScan, string>> = {
  reports: 'Reports',
  signups: 'Sign-ups',
  bountyGateEvents: 'Bounty gate events',
  hazardConfirmations: 'Hazard confirmations',
  confirmedHazards: 'Confirmed hazards',
  hazards: 'Hazards',
  hazardMerges: 'Hazard merges',
  recurrenceClusters: 'Recurrence clusters',
  actionedFlags: 'Actioned flags',
  dismissedFlags: 'Dismissed flags',
  supportTickets: 'Support tickets',
  resolvedTickets: 'Resolved tickets',
  comments: 'Comments',
  photos: 'Photos',
  ratings: 'Kudos',
  contributors: 'Contributors',
  signIns: 'Sign-ins',
  textLengthEvents: 'Text-length events',
  bountiesPosted: 'Bounties posted',
  bountiesFulfilled: 'Bounties fulfilled',
  profiles: 'Profiles',
  pointEvents: 'Point events',
  activeContributors: 'Active contributors',
  bountyFunnel: 'Bounty funnel',
  openFlags: 'Open flags',
  stripReports: 'Strip reports',
  openTickets: 'Open tickets',
  ticketsResolvedSince: 'Tickets resolved since',
  orphanPhotos: 'Orphan photos',
  photoReferences: 'Photo references',
  seasonWalk: 'Season walk',
};

/** Every count an Analytics cron reports, as its runs' columns and totals name it. */
export const COUNT_LABEL: Readonly<Record<string, string>> = {
  links: 'Parts',
  linksDone: 'Reported',
  linksFailed: 'Failed parts',
  metrics: 'Metrics',
  scans: 'Scans',
  capsHit: 'Caps hit',
  unreported: 'Never reported',
  refreshed: 'Refreshed',
  batches: 'Batches',
  pages: 'Pages',
  bodies: 'Bodies',
  deleted: 'Deleted',
  signInDays: 'Sign-in days',
  presence: 'Presence',
  textLengths: 'Text lengths',
  passes: 'Passes',
};

// ── The reads' toasts (never inline) ────────────────────────────────────────────────────────────

export const CATALOG_FAILED = 'What we track didn’t load.';
export const LINKS_FAILED = 'That run’s parts didn’t load.';
