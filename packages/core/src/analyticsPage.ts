/**
 * **Machinery › Analytics' shared facts** (B01-8h-1, D398–D405): the family's five crons
 * and what each reports, the two daily prunes' fixed UTC times, the metrics rollup's links (the
 * transactions one rollup fans out to, each recorded), and every metric's home — which link or job
 * writes it, the board's group it sits in, where else it is drawn, and how fresh it should be.
 *
 * The founder's rulings (2026-12-02) this module encodes:
 *
 * - **A1 (b)** — *What we track* is a freshness table, one row a metric: its group, its writer, the
 *   day it was last written, its newest value as numbers, *stale* or *partial* flagged, and where it
 *   is drawn ({@link METRIC_HOME}, {@link metricFreshnessOf}); a metric's {@link METRIC_TREND_DAYS}
 *   days open on demand. No six charts.
 * - **A2 (a)** — a rollup is recorded in full: its tick is a run, and each of its links adds its
 *   metrics written, its scans and their caps, and one line to that run, and keeps one row of its own
 *   ({@link RollupLinkTally}, the server's `metricRollupLinks`). A link that never reports is owed
 *   until {@link rollupLinkOwedUntil}, then counted `unreported` by the next tick
 *   ({@link rollupUnreportedLine}).
 * - **A3 (a)** — no backfill button: the backfill stays a developer's command.
 * - **A4 (a)** — no inbox history tile (the stored metric counts flags only).
 * - **A5 (a)** — nothing of PostHog here.
 * - Standing: counts and kinds only (a digest is numbers, never a metric's keys or labels: two
 *   metrics' `meta` name bodies); days are UTC days; a job's trouble that clears itself stays amber.
 *
 * The Convex package's tests hold these to the registry (`cronJobs.ts`), to `HEALTH_FAMILY_OF` and
 * to the rollup's real writers.
 */

import type { CronCountSpec, FamilyCronGroup } from './cronFamilyPage';
import { CONVEX_ACTION_LIMIT_MS } from './cronLiveness';
import type { HealthTone } from './healthState';
import type { MetricKey } from './metrics';
import { seasonOf } from './season';
import { seasonRecordWindow } from './seasonRecord';

// ── The family ──────────────────────────────────────────────────────────────────────────────────

/** The Analytics family's crons (core's `HEALTH_FAMILY_OF` says `analytics` for each), board order. */
export const ANALYTICS_JOBS = [
  'roll up operator metrics',
  'sweep body summaries',
  'sweep water-body coverage',
  'prune bounty gate events',
  'prune client signal events',
] as const;
export type AnalyticsJob = (typeof ANALYTICS_JOBS)[number];

/** The six-hourly metrics rollup: the one Analytics cron Health may run now (`HEALTH_RUNNABLE`). */
export const ANALYTICS_ROLLUP_JOB = 'roll up operator metrics' satisfies AnalyticsJob;

/**
 * The board's two cron groups (6.8's list pane: *Rollups*, *Retention*), each cron once. The page's
 * own rows — *What we track* above them, *By hand* below — are not crons and aren't here.
 */
export const ANALYTICS_GROUPS: readonly FamilyCronGroup<AnalyticsJob>[] = [
  {
    id: 'rollups',
    jobs: ['roll up operator metrics', 'sweep body summaries', 'sweep water-body coverage'],
  },
  { id: 'retention', jobs: ['prune bounty gate events', 'prune client signal events'] },
];

/**
 * **What each Analytics cron reports** (D376's rule, `cronReportOf`): its counts, and the ones that
 * mean it changed something.
 *
 * - The rollup's tick changes nothing itself: it starts its links, which write (`links`, a chain
 *   that will change rows, counts as a change). Each link adds `linksDone` or `linksFailed`, the
 *   metric rows it wrote (`metrics`), its capped scans (`scans`) and how many stopped at their cap
 *   (`capsHit`); the next tick adds `unreported` for a link that never reported.
 * - *Sweep body summaries* refreshes the map cards time has changed (`refreshed`, in `batches`).
 * - *Sweep water-body coverage* pages the corpus (`pages`, `bodies` listed) and writes its two
 *   metrics on its last page (`metrics`): the run opens there.
 * - The two prunes delete (`passes` their continuations); *prune client signal events* also
 *   starts the sign-in days', the console presence and the text-length events' prunes, whose
 *   deletions add to its run.
 */
export const ANALYTICS_COUNTS: Readonly<Record<AnalyticsJob, CronCountSpec>> = {
  'roll up operator metrics': {
    keys: ['links', 'linksDone', 'linksFailed', 'metrics', 'scans', 'capsHit', 'unreported'],
    changed: ['links', 'metrics'],
  },
  'sweep body summaries': { keys: ['refreshed', 'batches'], changed: ['refreshed'] },
  'sweep water-body coverage': { keys: ['pages', 'bodies', 'metrics'], changed: ['metrics'] },
  'prune bounty gate events': { keys: ['deleted', 'passes'], changed: ['deleted'] },
  'prune client signal events': {
    keys: ['deleted', 'signInDays', 'presence', 'textLengths', 'passes'],
    changed: ['deleted', 'signInDays', 'presence', 'textLengths'],
  },
};

/**
 * **The two daily prunes' fixed UTC times** (D346, D379's rule for daily sweeps; were 24-hour
 * intervals from the deploy's phase): 06:50 and 06:55 UTC, after Retention's 06:00–06:40 sweeps and
 * before the 07:00 weather append, each its own minute among every fixed-time cron (a Convex test).
 */
export const ANALYTICS_DAILY_TIMES = {
  'prune bounty gate events': { hourUTC: 6, minuteUTC: 50 },
  'prune client signal events': { hourUTC: 6, minuteUTC: 55 },
} as const satisfies Partial<Record<AnalyticsJob, { hourUTC: number; minuteUTC: number }>>;

// ── The rollup's links (A2 (a)) ───────────────────────────────────────────────────────────────

/**
 * **The transactions one rollup fans out to**, each a link of its run, each its own transaction.
 * The nine dated links run twice, for yesterday and today (`covers` its UTC day); the rest once.
 * `seasonReach` starts a walk that reports when its last page writes; `ledgerMonths` is the Cost
 * Ledger's months (it writes no metric); `r2Storage` is the R2 meter's read, an action, only when
 * its token is set.
 *
 * **Split by scan, each under half of a transaction's limits** (B01-8h-1's proof, D405): with
 * every scan at its cap, a link reads at most {@link ROLLUP_LINK_DOCUMENTS_BOUND} documents — half
 * of Convex's 32,000 — about half its 16 MiB at the proof's ~1 KB reports, and about half its 4,096
 * index ranges at most, far from its second of compute. Before the split the day, the pulse, the
 * activity and the operational chunks read some 60,000, 25,000, 30,000 and 65,000 documents at
 * their caps (the day's hazard joins alone 5,000 ranges), and the proof saw Convex refuse three. A
 * metric is written by one link only ({@link METRIC_HOME}); a scan added to a link must keep it
 * under the bound (a Convex test sums each link's caps).
 */
export const ROLLUP_LINK_KINDS = [
  // A day's — reports and sign-ups; the bounty gate and hazard confirmations; hazards made,
  // merged and recurring; flags resolved; support tickets.
  'dayActivity',
  'dayGate',
  'dayHazards',
  'dayFlags',
  'daySupport',
  // A day's pulse — comments, photos and kudos; contributors and sign-ins.
  'pulse',
  'pulsePeople',
  'textLengths',
  'bounties',
  // Right now — profiles and points; active contributors; the bounty funnel; the flag queue;
  // strip coverage; the support queue; orphaned photos.
  'distributions',
  'activeContributors',
  'bountyFunnel',
  'operational',
  'stripCoverage',
  'supportQueue',
  'photoOrphans',
  'seasonReach',
  'ledgerMonths',
  'r2Storage',
] as const;
export type RollupLinkKind = (typeof ROLLUP_LINK_KINDS)[number];

/**
 * **The links that read an outside service** (the R2 meter's read, from Cloudflare). One refused is
 * the service's trouble, not ours: the link is kept `failed` with its plain cause, its line is amber
 * (*reading not recorded*), it counts `linksFailed`, and **the run stays OK** (D399, register Ma237).
 * The server's link writer and the page read this one list.
 */
export const ROLLUP_OUTSIDE_LINKS = ['r2Storage'] as const satisfies readonly RollupLinkKind[];

/** The links that cover one UTC day, run for yesterday and for today. */
export const ROLLUP_DATED_LINKS = [
  'dayActivity',
  'dayGate',
  'dayHazards',
  'dayFlags',
  'daySupport',
  'pulse',
  'pulsePeople',
  'textLengths',
  'bounties',
] as const satisfies readonly RollupLinkKind[];

/**
 * The most documents one link may read with every scan at its cap (D405): half of
 * Convex's 32,000 a transaction, so a link at its caps has room for its record's scheduling and a
 * slower day. Its bytes stay about half of the 16 MiB likewise, at the documents' measured sizes.
 */
export const ROLLUP_LINK_DOCUMENTS_BOUND = 16_000;

/**
 * **The scans a link reads to a cap, by kind** — a link's `fullest` names one of these, never a
 * day, an id or a name, so a run's lines and the page carry kinds only. The rollup's writers hold
 * every `capped`/`wholeDay` read to one (a Convex test).
 */
export const ROLLUP_SCANS = [
  // dayActivity
  'reports',
  'signups',
  // dayGate
  'bountyGateEvents',
  'hazardConfirmations',
  'confirmedHazards',
  // dayHazards
  'hazards',
  'hazardMerges',
  'recurrenceClusters',
  // dayFlags
  'actionedFlags',
  'dismissedFlags',
  // daySupport
  'supportTickets',
  'resolvedTickets',
  // pulse
  'comments',
  'photos',
  'ratings',
  // pulsePeople
  'contributors',
  'signIns',
  // textLengths, bounties
  'textLengthEvents',
  'bountiesPosted',
  'bountiesFulfilled',
  // distributions
  'profiles',
  'pointEvents',
  // activeContributors, bountyFunnel
  'activeContributors',
  'bountyFunnel',
  // operational, stripCoverage
  'openFlags',
  'stripReports',
  // supportQueue
  'openTickets',
  'ticketsResolvedSince',
  // photoOrphans
  'orphanPhotos',
  'photoReferences',
  // seasonReach
  'seasonWalk',
] as const;
export type RollupScan = (typeof ROLLUP_SCANS)[number];

/**
 * **What one link did**, as its record keeps it and its run sums it: the metric rows it wrote, the
 * capped scans it read and how many stopped at their cap, its fullest scan against its cap, and
 * the metrics written from a scan that stopped short (`partial`: a slice written as the whole —
 * the pulse's capped counts are saved with no number instead, `meta.capped`, and aren't listed).
 */
export interface RollupLinkTally {
  metrics: number;
  scans: number;
  capsHit: number;
  fullest: { scan: RollupScan; rows: number; cap: number } | null;
  partial: readonly MetricKey[];
}

/** How long the rollup's run waits on a mutation link: an hour, for a starved scheduler. */
export const ROLLUP_LINK_OWED_MS = 60 * 60_000;
/** How long it waits on the season walk, which pages on past its first transaction. */
export const ROLLUP_WALK_OWED_MS = 3 * 60 * 60_000;

/**
 * When a link scheduled at `at` must have reported by (`cronRuns.owedUntil`): the R2 read is an
 * action (the action limit and a minute), the season walk pages on, every other link is a
 * mutation. Past it, the rollup's next tick stops waiting (`cronRuns.settleOwedRuns`).
 */
export function rollupLinkOwedUntil(link: RollupLinkKind, at: number): number {
  if (link === 'r2Storage') return at + CONVEX_ACTION_LIMIT_MS + 60_000;
  if (link === 'seasonReach') return at + ROLLUP_WALK_OWED_MS;
  return at + ROLLUP_LINK_OWED_MS;
}

/** The line a rollup's run gets when it stops waiting on links that never reported (plain words). */
export function rollupUnreportedLine(n: number): string {
  return n === 1
    ? 'Stopped waiting on 1 part of this rollup that never reported back'
    : `Stopped waiting on ${n} parts of this rollup that never reported back`;
}

// ── Every metric's home (A1 (b)) ──────────────────────────────────────────────────────────────

/**
 * Who writes a metric: one of the rollup's metric-writing links, the weekly coverage sweep, the
 * daily read of Clerk's accounts (`clerk`), the event site (`counter`), or the laptop's 3DHP pass (`catalog`).
 */
export const METRIC_WRITERS = [
  'dayActivity',
  'dayGate',
  'dayHazards',
  'dayFlags',
  'daySupport',
  'pulse',
  'pulsePeople',
  'textLengths',
  'bounties',
  'distributions',
  'activeContributors',
  'bountyFunnel',
  'operational',
  'stripCoverage',
  'supportQueue',
  'photoOrphans',
  'seasonReach',
  'coverage',
  'clerk',
  'counter',
  'catalog',
] as const satisfies readonly (RollupLinkKind | 'coverage' | 'clerk' | 'counter' | 'catalog')[];
export type MetricWriter = (typeof METRIC_WRITERS)[number];

/** The board's groups for *Every metric*, in its order. */
export const METRIC_GROUPS = [
  'activity',
  'bounties',
  'trust',
  'disagreements',
  'hazards',
  'map',
  'operations',
  'catalogs',
] as const;
export type MetricGroup = (typeof METRIC_GROUPS)[number];

/**
 * Where else a metric is drawn (Analytics lists them all): the Overview's Metrics tab, the old
 * Tuning and Dashboard pages (until Instruments replaces them), Enrichment's catalog chart.
 * Empty: only here.
 */
export const METRIC_SURFACES = ['overview', 'oldPages', 'enrichment'] as const;
export type MetricSurface = (typeof METRIC_SURFACES)[number];

export interface MetricHome {
  writer: MetricWriter;
  group: MetricGroup;
  drawnOn: readonly MetricSurface[];
}

/**
 * **Every metric's home** — the one table: a key of core's `METRICS` without one fails a test, and
 * so does a writer that disagrees with the metric's kind (`counter` ⇔ `counter`, `catalog` ⇔
 * `external`). The rollup's links write exactly their metrics here ({@link rollupLinkMetrics}; a
 * Convex test runs each link and compares).
 */
export const METRIC_HOME: Readonly<Record<MetricKey, MetricHome>> = {
  // Activity
  reports_created: { writer: 'dayActivity', group: 'activity', drawnOn: ['overview', 'oldPages'] },
  signups: { writer: 'dayActivity', group: 'activity', drawnOn: ['overview', 'oldPages'] },
  active_contributors: { writer: 'activeContributors', group: 'activity', drawnOn: ['oldPages'] },
  comments_created: { writer: 'pulse', group: 'activity', drawnOn: ['overview'] },
  photos_added: { writer: 'pulse', group: 'activity', drawnOn: ['overview'] },
  positive_reactions: { writer: 'pulse', group: 'activity', drawnOn: ['overview'] },
  signed_in: { writer: 'pulsePeople', group: 'activity', drawnOn: ['overview'] },
  daily_contributors: { writer: 'pulsePeople', group: 'activity', drawnOn: ['overview'] },
  text_lengths: { writer: 'textLengths', group: 'activity', drawnOn: ['overview'] },
  accounts_total: { writer: 'distributions', group: 'activity', drawnOn: ['overview'] },
  sign_in_methods: { writer: 'clerk', group: 'activity', drawnOn: ['overview'] },
  season_reach: { writer: 'seasonReach', group: 'activity', drawnOn: ['overview'] },
  most_reported: { writer: 'seasonReach', group: 'activity', drawnOn: ['overview'] },
  // Bounties
  bounty_outcomes: { writer: 'bountyFunnel', group: 'bounties', drawnOn: ['oldPages'] },
  bounty_time_to_fulfillment_h: {
    writer: 'bountyFunnel',
    group: 'bounties',
    drawnOn: ['oldPages'],
  },
  bounty_gate_decisions: { writer: 'dayGate', group: 'bounties', drawnOn: [] },
  bounty_weather_reopen_rate: { writer: 'dayGate', group: 'bounties', drawnOn: ['oldPages'] },
  bounty_cap_hit_rate: { writer: 'dayGate', group: 'bounties', drawnOn: ['oldPages'] },
  bounties_posted: { writer: 'bounties', group: 'bounties', drawnOn: ['overview'] },
  bounties_fulfilled: { writer: 'bounties', group: 'bounties', drawnOn: ['overview'] },
  // Trust
  reputation_points_hist: { writer: 'distributions', group: 'trust', drawnOn: ['oldPages'] },
  point_source_composition: { writer: 'distributions', group: 'trust', drawnOn: ['oldPages'] },
  contradiction_count_hist: { writer: 'distributions', group: 'trust', drawnOn: ['oldPages'] },
  // Disagreements (counted as they happen)
  contradiction_detected: { writer: 'counter', group: 'disagreements', drawnOn: ['oldPages'] },
  contradiction_weather_explained: {
    writer: 'counter',
    group: 'disagreements',
    drawnOn: ['oldPages'],
  },
  contradiction_escalated: { writer: 'counter', group: 'disagreements', drawnOn: ['oldPages'] },
  flag_dispositions: { writer: 'counter', group: 'disagreements', drawnOn: ['oldPages'] },
  // Hazards
  hazards_created: { writer: 'dayHazards', group: 'hazards', drawnOn: ['overview'] },
  hazard_confirm_outcomes: { writer: 'dayGate', group: 'hazards', drawnOn: ['oldPages'] },
  hazard_age_at_confirm_h: { writer: 'dayGate', group: 'hazards', drawnOn: ['oldPages'] },
  hazard_merges: { writer: 'dayHazards', group: 'hazards', drawnOn: ['oldPages'] },
  recurrence_clusters_by_seasons: { writer: 'dayHazards', group: 'hazards', drawnOn: ['oldPages'] },
  // The map (weekly)
  zoom_band_distribution: { writer: 'coverage', group: 'map', drawnOn: ['overview', 'oldPages'] },
  state_coverage: { writer: 'coverage', group: 'map', drawnOn: ['overview', 'oldPages'] },
  // Operations
  flag_queue_depth: { writer: 'operational', group: 'operations', drawnOn: ['overview'] },
  flag_oldest_open_age_h: { writer: 'operational', group: 'operations', drawnOn: ['overview'] },
  flag_time_to_resolution_h: {
    writer: 'dayFlags',
    group: 'operations',
    drawnOn: ['overview', 'oldPages'],
  },
  support_volume: { writer: 'daySupport', group: 'operations', drawnOn: ['oldPages'] },
  support_queue_depth: { writer: 'supportQueue', group: 'operations', drawnOn: ['overview'] },
  support_time_to_resolution_h: {
    writer: 'daySupport',
    group: 'operations',
    drawnOn: ['overview', 'oldPages'],
  },
  weather_strip_coverage: { writer: 'stripCoverage', group: 'operations', drawnOn: ['oldPages'] },
  photo_orphans: { writer: 'photoOrphans', group: 'operations', drawnOn: [] },
  report_rejected_future_skate: { writer: 'counter', group: 'operations', drawnOn: [] },
  // Catalogs
  // The chart is still the old Dashboard's (`CatalogCoverage`); Enrichment dates its last measure.
  catalog_edh_coverage: {
    writer: 'catalog',
    group: 'catalogs',
    drawnOn: ['oldPages', 'enrichment'],
  },
};

/** The metrics one rollup link writes, in `METRICS` order (empty for the ledger and R2 links). */
export function rollupLinkMetrics(link: RollupLinkKind): MetricKey[] {
  return (Object.keys(METRIC_HOME) as MetricKey[]).filter((k) => METRIC_HOME[k].writer === link);
}

/** A metric's 14 days, opened on demand (`machineryAnalytics.trend`). */
export const METRIC_TREND_DAYS = 14;

const HOUR_MS = 3_600_000;

/**
 * **How soon a writer's metric should be written again**, or `null` for one with no schedule (a
 * counter is bumped when its event happens; the 3DHP catalog when USGS releases). Six-hourly links:
 * 13 hours, two missed rollups and an hour; the season walk the same; the weekly sweep 8 days; the daily
 * read of Clerk 49, two missed days and an hour.
 */
export const METRIC_EXPECTED_WITHIN_MS: Readonly<Record<MetricWriter, number | null>> = {
  dayActivity: 13 * HOUR_MS,
  dayGate: 13 * HOUR_MS,
  dayHazards: 13 * HOUR_MS,
  dayFlags: 13 * HOUR_MS,
  daySupport: 13 * HOUR_MS,
  pulse: 13 * HOUR_MS,
  pulsePeople: 13 * HOUR_MS,
  textLengths: 13 * HOUR_MS,
  bounties: 13 * HOUR_MS,
  distributions: 13 * HOUR_MS,
  activeContributors: 13 * HOUR_MS,
  bountyFunnel: 13 * HOUR_MS,
  operational: 13 * HOUR_MS,
  stripCoverage: 13 * HOUR_MS,
  supportQueue: 13 * HOUR_MS,
  photoOrphans: 13 * HOUR_MS,
  seasonReach: 13 * HOUR_MS,
  coverage: 8 * 24 * HOUR_MS,
  clerk: 49 * HOUR_MS,
  counter: null,
  catalog: null,
};

/**
 * A metric row's payload reduced to numbers (A1 (b), counts only): never a `meta` key or label,
 * since some name bodies. `scalar` as stored; `total` a histogram's or a record's numbers summed
 * (top level only, leaving out a marker of which row it is: the season walk's `season` year and
 * `through` day); `parts` how many buckets or numeric entries; `capped` the row says its scan
 * stopped short (`meta.capped`, or a part saved as `null`: a text-length kind at its cap);
 * `notRecorded` it was saved with no number — for that reason (every part `null`), or because what
 * it counts wasn't whole yet (`meta.notReady`: the support metrics while the Inbox is still filing),
 * which is no cap.
 */
export interface MetricDigest {
  scalar: number | null;
  total: number | null;
  parts: number;
  capped: boolean;
  notRecorded: boolean;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/**
 * A row's `meta` entries that say which row it is, not how many of anything: its scan's flag, the
 * flag of a row saved before what it counts was whole, and the season walk's season (a year) and the
 * day it counted through. Never summed into a total.
 */
const DIGEST_MARKERS: ReadonlySet<string> = new Set(['capped', 'notReady', 'season', 'through']);

/**
 * **The records whose parts are different kinds of count**, so no one total is honest: coverage by
 * state lists each state's bodies beside its reports, the season's reach counts reports, people and
 * bodies side by side, and the ways to sign in count one person in each they hold. Their digest keeps how many parts it holds and says no total; the page
 * says it has no one-line figure, never bodies and reports added into one number.
 */
export const METRIC_DIGEST_NO_TOTAL: ReadonlySet<MetricKey> = new Set<MetricKey>([
  'state_coverage',
  'season_reach',
  'sign_in_methods',
]);

/** A stored row's {@link MetricDigest} (pure); `metric`, when given, says whether it has a total. */
export function metricDigestOf(row: {
  metric?: string;
  scalar?: number;
  buckets?: readonly number[];
  meta?: unknown;
}): MetricDigest {
  const scalar = finite(row.scalar) ? row.scalar : null;
  const meta =
    typeof row.meta === 'object' && row.meta !== null && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : null;
  // A part saved as `null` is one whose read stopped at its cap (the text lengths' kinds; the season
  // walk's first-timers it couldn't tell): the row is short there.
  const entries = meta === null ? [] : Object.entries(meta).filter(([k]) => !DIGEST_MARKERS.has(k));
  const missing = entries.filter(([, n]) => n === null).length;
  const capped = meta?.capped === true || missing > 0;
  let total: number | null = null;
  let parts = 0;
  if (row.buckets !== undefined) {
    const nums = row.buckets.filter(finite);
    parts = nums.length;
    total = nums.reduce((a, b) => a + b, 0);
  } else if (meta !== null) {
    const nums = Object.entries(meta)
      .filter(([k, n]) => !DIGEST_MARKERS.has(k) && finite(n))
      .map(([, n]) => n as number);
    parts = nums.length;
    const mixed = METRIC_DIGEST_NO_TOTAL.has(row.metric as MetricKey);
    total = nums.length === 0 || mixed ? null : nums.reduce((a, b) => a + b, 0);
  }
  const nothing =
    meta?.capped === true || meta?.notReady === true || (missing > 0 && missing === entries.length);
  return { scalar, total, parts, capped, notRecorded: nothing && scalar === null && parts === 0 };
}

/**
 * **Where a metric stands**: `never` written; its writer's link `failed` in the last rollup;
 * `notRecorded` (its newest row was saved with no number: a scan at its cap, or what it counts not
 * whole yet); `partial` (written
 * from a scan that stopped short, by the row or the last rollup's link); `stale` (not written within
 * {@link METRIC_EXPECTED_WITHIN_MS}, the season walk's only while its season's record is open); else
 * `fresh`.
 */
export const METRIC_FRESHNESS = [
  'fresh',
  'stale',
  'partial',
  'notRecorded',
  'failed',
  'never',
] as const;
export type MetricFreshness = (typeof METRIC_FRESHNESS)[number];

/**
 * Each state's tone, in Health's palette. Nothing here is red: a stale or partial metric is the
 * next rollup's to fix, so it reads amber (the founder's rule: trouble that clears itself stays
 * amber), and the rollup's own row says when the rollup itself is in trouble.
 */
export const METRIC_FRESHNESS_TONE: Readonly<Record<MetricFreshness, HealthTone>> = {
  fresh: 'ok',
  stale: 'amber',
  partial: 'amber',
  notRecorded: 'amber',
  failed: 'amber',
  never: 'quiet',
};

/** What {@link metricFreshnessOf} reads about one metric. */
export interface MetricFreshnessInput {
  metric: MetricKey;
  /** The newest row's write time, or `null` with no row. */
  updatedAt: number | null;
  digest: MetricDigest | null;
  /** The last rollup's link that writes it failed. */
  writerFailed: boolean;
  /** The last rollup's link listed it `partial`. */
  partialInLastRun: boolean;
}

/** A metric's {@link MetricFreshness} at `now` (pure; the web's clock). */
export function metricFreshnessOf(input: MetricFreshnessInput, now: number): MetricFreshness {
  if (input.updatedAt === null) return 'never';
  if (input.writerFailed) return 'failed';
  if (input.digest?.notRecorded === true) return 'notRecorded';
  if (input.partialInLastRun || input.digest?.capped === true) return 'partial';
  const writer = METRIC_HOME[input.metric].writer;
  // The season walk writes nothing while its season's record is closed (1 July to 30 September):
  // its last row then is last season's, never late.
  if (writer === 'seasonReach' && seasonRecordWindow(seasonOf(now), now).days.length === 0) {
    return 'fresh';
  }
  const within = METRIC_EXPECTED_WITHIN_MS[writer];
  if (within !== null && now - input.updatedAt > within) return 'stale';
  return 'fresh';
}
