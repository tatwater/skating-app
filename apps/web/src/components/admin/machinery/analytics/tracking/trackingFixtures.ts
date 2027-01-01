import {
  METRIC_HOME,
  METRIC_KEYS,
  METRIC_SPECS,
  type MetricDigest,
  type MetricKey,
  metricDay,
  metricDigestOf,
} from '@skating/core';

import {
  CAPPED_ROLLUP,
  linksOf,
  NOW,
  QUIET_ROLLUP,
  R2_REFUSED_ROLLUP,
  ROLLUP_TICK,
  ZONE,
} from '../analyticsFixtures';
import type {
  AnalyticsCatalogRead,
  AnalyticsTrendRead,
  CatalogHistoryRead,
  LastRollupRead,
  MetricLatestRow,
} from '../analyticsModel';

/**
 * ***What we track*'s and *By hand*'s fixtures** (stories and tests only) on the page's pinned clock
 * (Wed 14 Oct 2026, 18:12:30 UTC; New York): every metric's newest row with numbers shaped as its
 * kind stores them (a scalar, a histogram, a record), and the catalogs a story needs — a quiet day,
 * every state at once, the operational part failed, an R2 reading refused, a text-length kind saved
 * as null, the pulse at its cap, the season walk in August and never written — plus a metric's 14
 * days and the 3DHP catalog's releases. Counts and kinds only: a record's keys are placeholders,
 * never a body or a person, and the page never draws them.
 */

export { NOW, ZONE };

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

type Payload = { scalar?: number; buckets?: number[]; meta?: Record<string, unknown> };

/** A plain count for each scalar that isn't one of the rates or the age. */
const SCALARS: Partial<Record<MetricKey, number>> = {
  reports_created: 3,
  signups: 1,
  active_contributors: 6,
  hazards_created: 0,
  bounty_weather_reopen_rate: 0.125,
  bounty_cap_hit_rate: 0,
  contradiction_detected: 2,
  contradiction_weather_explained: 1,
  contradiction_escalated: 0,
  flag_oldest_open_age_h: 51,
  comments_created: 14,
  photos_added: 9,
  signed_in: 22,
  daily_contributors: 8,
  bounties_posted: 2,
  bounties_fulfilled: 1,
  accounts_total: 38,
  photo_orphans: 2,
  report_rejected_future_skate: 0,
  catalog_edh_coverage: 0,
};

/** A metric's payload as its kind stores it: placeholder keys for a record, never names. */
export function payloadOf(metric: MetricKey): Payload {
  const spec = METRIC_SPECS[metric];
  if (spec.shape === 'scalar') return { scalar: SCALARS[metric] ?? 1 };
  if (spec.shape === 'buckets') {
    const size = spec.edges?.length ?? 6;
    return { buckets: Array.from({ length: size }, (_, i) => (i * 7 + metric.length) % 13) };
  }
  if (metric === 'season_reach') {
    return { meta: { k1: 140, k2: 41, k3: 22, k4: 9, season: 2026, through: '2026-10-14' } };
  }
  return { meta: { k1: 12, k2: 5, k3: 3 } };
}

const key = (at: number) => metricDay(at);

/** When a metric's newest row was written on the pinned day, by who writes it. */
function writtenAt(metric: MetricKey, rollupAt: number, now: number): number {
  const writer = METRIC_HOME[metric].writer;
  if (writer === 'catalog') return Date.UTC(2026, 7, 3, 21);
  if (writer === 'coverage') return Date.UTC(2026, 9, 10, 5, 40);
  if (writer === 'clerk') return Date.UTC(2026, 9, 14, 10, 25);
  if (writer === 'counter') return now - 2 * DAY - 3 * HOUR;
  return rollupAt + 2_000;
}

/** One metric's newest row: its payload's digest, written at `at`. */
export function rowAt(metric: MetricKey, at: number, payload = payloadOf(metric)): MetricLatestRow {
  return { metric, date: key(at), updatedAt: at, digest: metricDigestOf({ metric, ...payload }) };
}

const never = (metric: MetricKey): MetricLatestRow => ({
  metric,
  date: null,
  updatedAt: null,
  digest: null,
});

/** `catalog`'s answer, every row its kind's numbers, with a story's changes over it. */
export function trackingCatalogOf(
  lastRollup: LastRollupRead,
  over: Partial<Record<MetricKey, MetricLatestRow>> = {},
  clock: { rollupAt?: number; now?: number } = {},
): AnalyticsCatalogRead {
  const rollupAt = clock.rollupAt ?? ROLLUP_TICK;
  const now = clock.now ?? NOW;
  return {
    metrics: METRIC_KEYS.map((m) => over[m] ?? rowAt(m, writtenAt(m, rollupAt, now))),
    lastRollup,
    coverage: { date: '2026-10-10', bodies: 24_953, states: 5 },
  };
}

/** A quiet day: every metric written on time. */
export const QUIET_TRACKING = trackingCatalogOf(QUIET_ROLLUP);

/** The operational part failed in the last rollup: the flag queue's two metrics read failed. */
export const OPERATIONAL_FAILED_ROLLUP: NonNullable<LastRollupRead> = {
  ...QUIET_ROLLUP,
  links: QUIET_ROLLUP.links.map((l) =>
    l.link === 'operational'
      ? {
          ...l,
          outcome: 'failed' as const,
          errorClass: 'TooManyDocumentsRead',
          metrics: 0,
          fullest: null,
        }
      : l,
  ),
};
export const OPERATIONAL_FAILED = trackingCatalogOf(OPERATIONAL_FAILED_ROLLUP, {
  // Its last good rows are from the run before.
  flag_queue_depth: rowAt('flag_queue_depth', ROLLUP_TICK - 6 * HOUR + 2_000),
  flag_oldest_open_age_h: rowAt('flag_oldest_open_age_h', ROLLUP_TICK - 6 * HOUR + 2_000),
});

/** Cloudflare refused the R2 reading: the run stays OK, and no metric is marked. */
export const R2_REFUSED_TRACKING = trackingCatalogOf(R2_REFUSED_ROLLUP);

/** A text-length kind's read stopped at its cap and was saved as null: the row reads partial. */
export const TEXT_NULL_ROW = rowAt('text_lengths', ROLLUP_TICK + 2_000, {
  meta: { reportNote: 31, photoCaption: null, flagNote: 4 },
});
export const TEXT_NULL = trackingCatalogOf(QUIET_ROLLUP, { text_lengths: TEXT_NULL_ROW });

/** The pulse's comments at their cap: saved with no number, so not recorded. */
export const CAPPED_PULSE_ROW = rowAt('comments_created', ROLLUP_TICK + 2_000, {
  meta: { capped: true },
});
export const CAPPED_PULSE = trackingCatalogOf(QUIET_ROLLUP, { comments_created: CAPPED_PULSE_ROW });

/** The season walk never written (a fresh deployment). */
export const SEASON_NEVER = trackingCatalogOf(QUIET_ROLLUP, {
  season_reach: never('season_reach'),
  most_reported: never('most_reported'),
});

/**
 * **Every state at once**: the operational part failed (two *failed*), the season walk 20 hours
 * behind in October (*stale*), the weather strips written short by their part and the text lengths
 * saved with a null kind (*partial*), the pulse's comments at their cap (*not recorded*), the
 * future-skate counter never bumped (*never*); the rest on time.
 */
export const EVERY_STATE_ROLLUP: NonNullable<LastRollupRead> = {
  ...OPERATIONAL_FAILED_ROLLUP,
  links: OPERATIONAL_FAILED_ROLLUP.links.map((l) =>
    l.link === 'stripCoverage'
      ? {
          ...l,
          capsHit: 1,
          fullest: { scan: 'stripReports', rows: 8_000, cap: 8_000 },
          partial: ['weather_strip_coverage' as MetricKey],
        }
      : l,
  ),
};
export const EVERY_STATE = trackingCatalogOf(EVERY_STATE_ROLLUP, {
  ...OPERATIONAL_FAILED.metrics.reduce<Partial<Record<MetricKey, MetricLatestRow>>>(
    (o, r) =>
      r.metric === 'flag_queue_depth' || r.metric === 'flag_oldest_open_age_h'
        ? Object.assign(o, { [r.metric]: r })
        : o,
    {},
  ),
  season_reach: rowAt('season_reach', ROLLUP_TICK - 20 * HOUR),
  most_reported: rowAt('most_reported', ROLLUP_TICK - 20 * HOUR),
  text_lengths: TEXT_NULL_ROW,
  comments_created: CAPPED_PULSE_ROW,
  report_rejected_future_skate: never('report_rejected_future_skate'),
});

/** Two scans at their caps (the page's own capped run), the metrics on time. */
export const CAPPED_SCANS_TRACKING = trackingCatalogOf(CAPPED_ROLLUP);

// ── The season walk in August ───────────────────────────────────────────────────────────────────

/** Wed 12 Aug 2026, 18:12:30 UTC: the season's record is closed (July to September). */
export const AUGUST_NOW = Date.UTC(2026, 7, 12, 18, 12, 30);
const AUGUST_TICK = Date.UTC(2026, 7, 12, 18, 10);
/** The walk's last rows are from the end of last season, six weeks old, and read on time. */
export const AUGUST = trackingCatalogOf(
  { startedAt: AUGUST_TICK, links: linksOf(AUGUST_TICK), more: false },
  {
    season_reach: rowAt('season_reach', Date.UTC(2026, 5, 30, 18, 10, 2)),
    most_reported: rowAt('most_reported', Date.UTC(2026, 5, 30, 18, 10, 2)),
  },
  { rollupAt: AUGUST_TICK, now: AUGUST_NOW },
);

// ── A metric's 14 days ──────────────────────────────────────────────────────────────────────────

const digest = (scalar: number, over: Partial<MetricDigest> = {}): MetricDigest => ({
  scalar,
  total: null,
  parts: 0,
  capped: false,
  notRecorded: false,
  ...over,
});

/** The 14 UTC days ending with today's, oldest first: `values[i]` `null` is a day with no row. */
export function trendOf(
  metric: MetricKey,
  values: readonly (number | null | 'notRecorded' | { atLeast: number })[],
  endAt = NOW,
): AnalyticsTrendRead {
  const end = Math.floor(endAt / DAY) * DAY;
  const days = values.flatMap((v, i) => {
    if (v === null) return [];
    const at = end - (values.length - 1 - i) * DAY + 18 * HOUR + 10 * MIN;
    const d =
      v === 'notRecorded'
        ? digest(0, { scalar: null, notRecorded: true, capped: true })
        : typeof v === 'object'
          ? digest(v.atLeast, { capped: true })
          : digest(v);
    return [{ date: key(at), updatedAt: at, digest: d }];
  });
  return { metric, days };
}

/** Reports: two days with no row (a gap each), the rest counted. */
export const REPORTS_TREND = trendOf('reports_created', [
  1,
  0,
  2,
  1,
  null,
  2,
  3,
  1,
  0,
  null,
  1,
  0,
  1,
  3,
]);
/** The comments' 14 days with one at its cap and one floor. */
export const COMMENTS_TREND = trendOf('comments_created', [
  9,
  12,
  8,
  14,
  11,
  'notRecorded',
  10,
  7,
  13,
  { atLeast: 5_000 },
  9,
  12,
  8,
  14,
]);
/** A metric whose 14 days were never written. */
export const EMPTY_TREND: AnalyticsTrendRead = { metric: 'report_rejected_future_skate', days: [] };

// ── The 3DHP catalog's releases ─────────────────────────────────────────────────────────────────

const release = (date: string, name: string, live: number, liveTotal: number) => ({
  date,
  scalar: 0,
  meta: {
    release: name,
    // 14 bodies the measure couldn't label: neither elevation-derived nor NHD's.
    archive: { total: 274_994, elevationDerived: 0, nhdFallback: 274_980, share: 0 },
    live: { total: liveTotal, elevationDerived: live, share: live / liveTotal },
  },
});

/** Two releases measured, oldest first as the read returns them. */
export const CATALOG_HISTORY: CatalogHistoryRead = [
  release('2025-08-21', 'FY25', 0, 274_102),
  release('2026-08-03', 'FY26', 1_590, 276_584),
];
/** One release, its live side missing (an older measure kept only the share). */
export const CATALOG_ONE: CatalogHistoryRead = [
  { date: '2026-08-03', scalar: 0, meta: { release: 'FY26' } },
];
export const CATALOG_NONE: CatalogHistoryRead = [];
