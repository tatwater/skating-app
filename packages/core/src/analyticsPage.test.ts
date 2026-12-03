import { describe, expect, test } from 'vitest';
import {
  ANALYTICS_COUNTS,
  ANALYTICS_DAILY_TIMES,
  ANALYTICS_GROUPS,
  ANALYTICS_JOBS,
  METRIC_EXPECTED_WITHIN_MS,
  METRIC_HOME,
  type MetricFreshnessInput,
  metricDigestOf,
  metricFreshnessOf,
  ROLLUP_DATED_LINKS,
  ROLLUP_LINK_KINDS,
  ROLLUP_LINK_OWED_MS,
  rollupLinkMetrics,
  rollupLinkOwedUntil,
  rollupUnreportedLine,
} from './analyticsPage';
import { CONVEX_ACTION_LIMIT_MS } from './cronLiveness';
import { HEALTH_FAMILY_OF } from './healthFamilies';
import { METRIC_KEYS, METRICS, type MetricKey } from './metrics';

/** The recorder's count-key rule (`cronRuns.COUNT_KEY`) and its cap (`RUN_COUNTS_MAX`). */
const COUNT_KEY = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const RUN_COUNTS_MAX = 64;
const HOUR = 3_600_000;

describe('the Analytics family', () => {
  test('its crons are exactly the family’s in HEALTH_FAMILY_OF, each in one group', () => {
    const family = Object.entries(HEALTH_FAMILY_OF)
      .filter(([, f]) => f === 'analytics')
      .map(([job]) => job)
      .sort();
    expect([...ANALYTICS_JOBS].sort()).toEqual(family);
    const grouped = ANALYTICS_GROUPS.flatMap((g) => g.jobs);
    expect([...grouped].sort()).toEqual(family);
    expect(new Set(grouped).size).toBe(grouped.length);
  });

  test('every count key is one the recorder keeps, named once, and every change is a key', () => {
    for (const job of ANALYTICS_JOBS) {
      const spec = ANALYTICS_COUNTS[job];
      expect(spec.keys.length).toBeLessThanOrEqual(RUN_COUNTS_MAX);
      expect(new Set(spec.keys).size).toBe(spec.keys.length);
      for (const key of spec.keys) expect(key).toMatch(COUNT_KEY);
      expect(spec.changed.length).toBeGreaterThan(0);
      for (const key of spec.changed) expect(spec.keys).toContain(key);
    }
  });

  test('the daily prunes have distinct fixed minutes', () => {
    const minutes = Object.values(ANALYTICS_DAILY_TIMES).map((t) => t.hourUTC * 60 + t.minuteUTC);
    expect(new Set(minutes).size).toBe(minutes.length);
  });
});

describe('every metric’s home', () => {
  test('every metric has one, and nothing else does', () => {
    expect(Object.keys(METRIC_HOME).sort()).toEqual([...METRIC_KEYS].sort());
  });

  test('a counter is written at its event, a catalog by its pass, everything else by a sweep', () => {
    for (const key of METRIC_KEYS) {
      const { writer } = METRIC_HOME[key];
      const kind = METRICS[key].kind;
      expect(writer === 'counter', key).toBe(kind === 'counter');
      expect(writer === 'catalog', key).toBe(kind === 'external');
    }
  });

  test('the rollup’s links write the rollup metrics the weekly sweep doesn’t', () => {
    const byLinks = ROLLUP_LINK_KINDS.flatMap((l) => rollupLinkMetrics(l));
    expect(new Set(byLinks).size).toBe(byLinks.length);
    const rollups = METRIC_KEYS.filter(
      (k) => METRICS[k].kind === 'rollup' && METRIC_HOME[k].writer !== 'coverage',
    );
    expect([...byLinks].sort()).toEqual([...rollups].sort());
    expect(rollupLinkMetrics('ledgerMonths')).toEqual([]);
    expect(rollupLinkMetrics('r2Storage')).toEqual([]);
    expect(rollupLinkMetrics('day')).toHaveLength(13);
  });

  test('a dated link is a metric-writing link', () => {
    for (const link of ROLLUP_DATED_LINKS)
      expect(rollupLinkMetrics(link).length).toBeGreaterThan(0);
  });
});

describe('the run waits on its links', () => {
  test('a mutation link is owed an hour, the walk three, the R2 read the action limit', () => {
    expect(rollupLinkOwedUntil('day', 0)).toBe(ROLLUP_LINK_OWED_MS);
    expect(rollupLinkOwedUntil('seasonReach', 0)).toBe(3 * HOUR);
    expect(rollupLinkOwedUntil('r2Storage', 0)).toBe(CONVEX_ACTION_LIMIT_MS + 60_000);
  });

  test('the settle line counts in plain words', () => {
    expect(rollupUnreportedLine(1)).toBe(
      'Stopped waiting on 1 part of this rollup that never reported back',
    );
    expect(rollupUnreportedLine(3)).toContain('3 parts');
  });
});

describe('a metric row as numbers', () => {
  test('a scalar, a histogram, a record — never a key', () => {
    expect(metricDigestOf({ scalar: 4 })).toEqual({
      scalar: 4,
      total: null,
      parts: 0,
      capped: false,
      notRecorded: false,
    });
    expect(metricDigestOf({ buckets: [1, 2, 3] })).toMatchObject({ total: 6, parts: 3 });
    const named = metricDigestOf({ meta: { 'Lake Mascoma': 3, Other: 2, nested: { a: 1 } } });
    expect(named).toMatchObject({ total: 5, parts: 2 });
    expect(JSON.stringify(named)).not.toContain('Mascoma');
  });

  test('a capped row is a floor; one saved with no number is not recorded', () => {
    expect(metricDigestOf({ scalar: 5000, meta: { capped: true } })).toMatchObject({
      capped: true,
      notRecorded: false,
    });
    expect(metricDigestOf({ meta: { capped: true } })).toMatchObject({
      capped: true,
      notRecorded: true,
      total: null,
    });
  });
});

describe('where a metric stands', () => {
  const NOW = Date.UTC(2026, 11, 2, 14);
  const base = (metric: MetricKey, ageMs: number | null): MetricFreshnessInput => ({
    metric,
    updatedAt: ageMs === null ? null : NOW - ageMs,
    digest: ageMs === null ? null : metricDigestOf({ scalar: 1 }),
    writerFailed: false,
    partialInLastRun: false,
  });

  test('never written, then fresh, then stale past its writer’s window', () => {
    expect(metricFreshnessOf(base('reports_created', null), NOW)).toBe('never');
    expect(metricFreshnessOf(base('reports_created', 6 * HOUR), NOW)).toBe('fresh');
    const day = METRIC_EXPECTED_WITHIN_MS.day as number;
    expect(metricFreshnessOf(base('reports_created', day), NOW)).toBe('fresh');
    expect(metricFreshnessOf(base('reports_created', day + 1), NOW)).toBe('stale');
    expect(metricFreshnessOf(base('state_coverage', 7 * 24 * HOUR), NOW)).toBe('fresh');
  });

  test('a counter and a catalog never go stale', () => {
    expect(metricFreshnessOf(base('contradiction_detected', 400 * 24 * HOUR), NOW)).toBe('fresh');
    expect(metricFreshnessOf(base('catalog_edh_coverage', 400 * 24 * HOUR), NOW)).toBe('fresh');
  });

  test('a failed writer outranks a short scan, which outranks age', () => {
    const old = base('photo_orphans', 30 * HOUR);
    expect(metricFreshnessOf({ ...old, partialInLastRun: true }, NOW)).toBe('partial');
    expect(metricFreshnessOf({ ...old, partialInLastRun: true, writerFailed: true }, NOW)).toBe(
      'failed',
    );
    expect(
      metricFreshnessOf({ ...old, digest: metricDigestOf({ meta: { capped: true } }) }, NOW),
    ).toBe('notRecorded');
    expect(
      metricFreshnessOf(
        { ...old, digest: metricDigestOf({ scalar: 5000, meta: { capped: true } }) },
        NOW,
      ),
    ).toBe('partial');
  });
});
