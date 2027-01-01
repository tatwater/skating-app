import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  ANALYTICS_COUNTS,
  ANALYTICS_DAILY_TIMES,
  ANALYTICS_GROUPS,
  ANALYTICS_JOBS,
  METRIC_DIGEST_NO_TOTAL,
  METRIC_EXPECTED_WITHIN_MS,
  METRIC_FRESHNESS_TONE,
  METRIC_HOME,
  type MetricFreshnessInput,
  metricDigestOf,
  metricFreshnessOf,
  ROLLUP_DATED_LINKS,
  ROLLUP_LINK_KINDS,
  ROLLUP_LINK_OWED_MS,
  ROLLUP_OUTSIDE_LINKS,
  type RollupLinkKind,
  rollupLinkMetrics,
  rollupLinkOwedUntil,
  rollupUnreportedLine,
} from './analyticsPage';
import { CONVEX_ACTION_LIMIT_MS } from './cronLiveness';
import { HEALTH_FAMILY_OF } from './healthFamilies';
import { METRIC_KEYS, METRICS, type MetricKey } from './metrics';
import { seasonOf } from './season';
import { seasonRecordWindow } from './seasonRecord';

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

  test('the rollup’s links write the rollup metrics the weekly sweep and the Clerk read don’t', () => {
    const byLinks = ROLLUP_LINK_KINDS.flatMap((l) => rollupLinkMetrics(l));
    expect(new Set(byLinks).size).toBe(byLinks.length);
    const rollups = METRIC_KEYS.filter(
      (k) => METRICS[k].kind === 'rollup' && !['coverage', 'clerk'].includes(METRIC_HOME[k].writer),
    );
    expect([...byLinks].sort()).toEqual([...rollups].sort());
    expect(rollupLinkMetrics('ledgerMonths')).toEqual([]);
    expect(rollupLinkMetrics('r2Storage')).toEqual([]);
    // The day's thirteen across its five links, every metric of a link only its own.
    expect(
      ['dayActivity', 'dayGate', 'dayHazards', 'dayFlags', 'daySupport'].flatMap((l) =>
        rollupLinkMetrics(l as RollupLinkKind),
      ),
    ).toHaveLength(13);
  });

  test('a dated link is a metric-writing link', () => {
    for (const link of ROLLUP_DATED_LINKS)
      expect(rollupLinkMetrics(link).length).toBeGreaterThan(0);
  });
});

describe('the links that read an outside service', () => {
  test('are rollup links that write no metric, so a refusal never marks a metric failed', () => {
    expect(ROLLUP_OUTSIDE_LINKS).toEqual(['r2Storage']);
    for (const link of ROLLUP_OUTSIDE_LINKS) {
      expect(ROLLUP_LINK_KINDS).toContain(link);
      expect(rollupLinkMetrics(link)).toEqual([]);
    }
  });
});

describe('the run waits on its links', () => {
  test('a mutation link is owed an hour, the walk three, the R2 read the action limit', () => {
    expect(rollupLinkOwedUntil('dayActivity', 0)).toBe(ROLLUP_LINK_OWED_MS);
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

  test('a text-length kind at its cap (saved as null) makes the row short; every kind, not recorded', () => {
    const kind = { writes: 3, bands: { to50: 3 }, longest: 40, cap: 280 };
    const one = metricDigestOf({
      meta: { report_notes: null, photo_caption: kind, flag_note: kind },
    });
    expect(one).toMatchObject({ capped: true, notRecorded: false });
    const all = metricDigestOf({
      meta: { report_notes: null, photo_caption: null, flag_note: null },
    });
    expect(all).toMatchObject({ capped: true, notRecorded: true });
    const now = Date.UTC(2026, 11, 2, 14);
    expect(
      metricFreshnessOf(
        {
          metric: 'text_lengths',
          updatedAt: now - 60_000,
          digest: one,
          writerFailed: false,
          partialInLastRun: false,
        },
        now,
      ),
    ).toBe('partial');
    expect(metricDigestOf({ meta: { photo_caption: kind, flag_note: kind } }).capped).toBe(false);
  });

  test('the season walk’s year and day mark the row, never add to its total', () => {
    // `season_reach`: its only top-level number is the season; its counts are nested.
    expect(
      metricDigestOf({
        meta: { season: 2026, through: '2026-12-01', counts: { reports: 40 }, capped: [] },
      }),
    ).toMatchObject({ total: null, parts: 0, capped: false });
    // `most_reported`: the season, the day, its rows (bodies by name) and its flag.
    const most = metricDigestOf({
      meta: {
        season: 2026,
        through: '2026-12-01',
        rows: [{ name: 'Lake Mascoma', reports: 4 }],
        capped: false,
      },
    });
    expect(most).toEqual({
      scalar: null,
      total: null,
      parts: 0,
      capped: false,
      notRecorded: false,
    });
    expect(JSON.stringify(most)).not.toContain('Mascoma');
    // A count beside the markers still sums.
    expect(metricDigestOf({ meta: { season: 2026, reports: 3, kudos: 2 } })).toMatchObject({
      total: 5,
      parts: 2,
    });
  });

  test('a record of different kinds of count has no total: never bodies and reports in one number', () => {
    const coverage = metricDigestOf({
      metric: 'state_coverage',
      meta: { 'VT:bodies': 900, 'VT:reports': 40, 'NH:bodies': 1200, 'NH:reports': 12 },
    });
    expect(coverage).toMatchObject({ scalar: null, total: null, parts: 4, notRecorded: false });
    const reach = metricDigestOf({
      metric: 'season_reach',
      meta: { season: 2026, reports: 30, people: 9, bodies: 4 },
    });
    expect(reach).toMatchObject({ total: null, parts: 3, capped: false });
    // Without its metric, or for a record of one kind, the parts still sum.
    expect(
      metricDigestOf({ metric: 'weather_strip_coverage', meta: { strip: 3, aged: 2 } }),
    ).toMatchObject({ total: 5 });
    expect(METRIC_DIGEST_NO_TOTAL).toEqual(
      new Set(['state_coverage', 'season_reach', 'sign_in_methods']),
    );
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

  test('a row saved before what it counts was whole is not recorded, and no cap: its mark is no count', () => {
    expect(metricDigestOf({ metric: 'support_volume', meta: { notReady: true } })).toEqual({
      scalar: null,
      total: null,
      parts: 0,
      capped: false,
      notRecorded: true,
    });
    // The mark alone decides it: `false` is no mark, and a counted row is never not recorded.
    expect(metricDigestOf({ meta: { notReady: false } }).notRecorded).toBe(false);
    expect(metricDigestOf({ scalar: 3, meta: { bug: 3 } }).notRecorded).toBe(false);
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
    const day = METRIC_EXPECTED_WITHIN_MS.dayActivity as number;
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
    // Saved with no number before what it counts was whole: not recorded, never stale or partial.
    const fresh = base('support_queue_depth', HOUR);
    expect(
      metricFreshnessOf({ ...fresh, digest: metricDigestOf({ meta: { notReady: true } }) }, NOW),
    ).toBe('notRecorded');
    expect(
      metricFreshnessOf(
        { ...old, digest: metricDigestOf({ scalar: 5000, meta: { capped: true } }) },
        NOW,
      ),
    ).toBe('partial');
  });

  /**
   * The order as a property (D40, safety-sensitive: a wrong order hides a failed writer behind
   * *fresh*): never ⟹ never whatever else is said; a failed writer outranks a row saved with no
   * number, which outranks a short scan, which outranks age; a counter or a catalog is never stale;
   * and nothing but `fresh` and `never` reads other than amber.
   */
  test('the order holds for any metric, row, run and clock', () => {
    const digest = fc.record({
      scalar: fc.option(fc.double({ noNaN: true, noDefaultInfinity: true }), { nil: null }),
      total: fc.option(fc.integer(), { nil: null }),
      parts: fc.nat(50),
      capped: fc.boolean(),
      notRecorded: fc.boolean(),
    });
    const input = fc.record({
      metric: fc.constantFrom(...METRIC_KEYS),
      updatedAt: fc.option(fc.integer({ min: 0, max: NOW }), { nil: null }),
      digest: fc.option(digest, { nil: null }),
      writerFailed: fc.boolean(),
      partialInLastRun: fc.boolean(),
    });
    fc.assert(
      fc.property(input, fc.integer({ min: 0, max: 400 * 24 * HOUR }), (i, ahead) => {
        const now = NOW + ahead;
        const state = metricFreshnessOf(i, now);
        if (i.updatedAt === null) return state === 'never';
        if (state === 'never') return false;
        if (i.writerFailed) return state === 'failed';
        if (i.digest?.notRecorded === true) return state === 'notRecorded';
        if (i.partialInLastRun || i.digest?.capped === true) return state === 'partial';
        const writer = METRIC_HOME[i.metric].writer;
        if (writer === 'counter' || writer === 'catalog') return state === 'fresh';
        // The season walk while its season's record is closed (July to September) is never late.
        const closed = seasonRecordWindow(seasonOf(now), now).days.length === 0;
        if (writer === 'seasonReach' && closed) return state === 'fresh';
        const tone = METRIC_FRESHNESS_TONE[state];
        if (state !== 'fresh' && tone !== 'amber') return false;
        const within = METRIC_EXPECTED_WITHIN_MS[writer] as number;
        return state === (now - i.updatedAt > within ? 'stale' : 'fresh');
      }),
      { numRuns: 2_000 },
    );
    // Only the two ends are anything but amber; none is red.
    for (const [state, tone] of Object.entries(METRIC_FRESHNESS_TONE)) {
      expect(tone).toBe(state === 'fresh' ? 'ok' : state === 'never' ? 'quiet' : 'amber');
    }
  });

  test('the season walk is never stale while its season’s record is closed (July to September)', () => {
    const august = Date.UTC(2026, 7, 15);
    const june = Date.UTC(2026, 5, 28);
    const row = (metric: MetricKey): MetricFreshnessInput => ({
      metric,
      updatedAt: june,
      digest: metricDigestOf({ meta: { season: 2025 } }),
      writerFailed: false,
      partialInLastRun: false,
    });
    expect(metricFreshnessOf(row('season_reach'), august)).toBe('fresh');
    expect(metricFreshnessOf(row('most_reported'), august)).toBe('fresh');
    // Another metric of the same age is stale; in season, the walk's is too.
    expect(metricFreshnessOf(row('reports_created'), august)).toBe('stale');
    expect(metricFreshnessOf(row('season_reach'), Date.UTC(2026, 10, 1))).toBe('stale');
  });
});
