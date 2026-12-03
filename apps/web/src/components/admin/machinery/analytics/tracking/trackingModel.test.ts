import {
  HEALTH_TONES,
  METRIC_FRESHNESS,
  METRIC_FRESHNESS_TONE,
  METRIC_GROUPS,
  METRIC_HOME,
  METRIC_KEYS,
  METRIC_SURFACES,
  METRIC_WRITERS,
  type MetricDigest,
  type MetricKey,
  metricDigestOf,
  ROLLUP_LINK_KINDS,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { AnalyticsCatalogRead, MetricLatestRow, RollupLinkRow } from '../analyticsModel';
import { metricFreshness } from '../analyticsModel';
import {
  AUGUST,
  AUGUST_NOW,
  CAPPED_PULSE,
  CATALOG_HISTORY,
  CATALOG_ONE,
  COMMENTS_TREND,
  EMPTY_TREND,
  EVERY_STATE,
  NOW,
  OPERATIONAL_FAILED,
  QUIET_TRACKING,
  R2_REFUSED_TRACKING,
  REPORTS_TREND,
  SEASON_NEVER,
  TEXT_NULL,
} from './trackingFixtures';
import {
  catalogReleasesOf,
  drawnOnWords,
  lastWrittenWords,
  newestLine,
  sideWords,
  toneOf,
  trackingGroupsOf,
  trackingHeadOf,
  trendDaysOf,
  writerDetail,
} from './trackingModel';
import * as T from './trackingWords';

const stateOf = (catalog: AnalyticsCatalogRead, metric: MetricKey, now = NOW) =>
  trackingGroupsOf(catalog, now, 'UTC')
    .flatMap((g) => g.rows)
    .find((r) => r.metric === metric)?.state;
const statesOf = (catalog: AnalyticsCatalogRead, now = NOW) =>
  Object.fromEntries(
    trackingGroupsOf(catalog, now, 'UTC')
      .flatMap((g) => g.rows)
      .map((r) => [r.metric, r.state]),
  );

describe('the table', () => {
  it('draws every metric once, in the board’s eight groups and order, each with its count', () => {
    const groups = trackingGroupsOf(QUIET_TRACKING, NOW, 'UTC');
    expect(groups.map((g) => g.group)).toEqual([...METRIC_GROUPS]);
    expect(groups.map((g) => [g.label, g.count])).toEqual([
      ['Activity', '12'],
      ['Bounties', '7'],
      ['Trust', '3'],
      ['Disagreements', '4 · as they happen'],
      ['Hazards', '5'],
      ['The map', '2 · weekly'],
      ['Operations', '9'],
      ['Catalogs', '1'],
    ]);
    const metrics = groups.flatMap((g) => g.rows.map((r) => r.metric));
    expect([...metrics].sort()).toEqual([...METRIC_KEYS].sort());
  });

  it('reads a quiet day on time, every row', () => {
    expect(new Set(Object.values(statesOf(QUIET_TRACKING)))).toEqual(new Set(['fresh']));
    expect(trackingHeadOf(QUIET_TRACKING, NOW)).toEqual([{ text: T.ALL_ON_TIME, tone: null }]);
  });

  it('never says everything was written on time when nothing was written', () => {
    const none = {
      ...QUIET_TRACKING,
      lastRollup: null,
      metrics: QUIET_TRACKING.metrics.map((m) => ({
        ...m,
        date: null,
        updatedAt: null,
        digest: null,
      })),
    };
    expect(trackingHeadOf(none, NOW)).toEqual([{ text: T.neverCount(43), tone: null }]);
  });

  it('draws every state at once, each by the one rule', () => {
    const s = statesOf(EVERY_STATE);
    expect(s.flag_queue_depth).toBe('failed');
    expect(s.flag_oldest_open_age_h).toBe('failed');
    expect(s.season_reach).toBe('stale');
    expect(s.most_reported).toBe('stale');
    expect(s.weather_strip_coverage).toBe('partial');
    expect(s.text_lengths).toBe('partial');
    expect(s.comments_created).toBe('notRecorded');
    expect(s.report_rejected_future_skate).toBe('never');
    expect(s.reports_created).toBe('fresh');
    for (const r of EVERY_STATE.metrics) {
      expect(s[r.metric]).toBe(metricFreshness(r, EVERY_STATE.lastRollup, NOW));
    }
    expect(trackingHeadOf(EVERY_STATE, NOW)).toEqual([
      { text: '2 stale', tone: 'warn' },
      { text: '2 partial', tone: 'warn' },
      { text: '1 not recorded', tone: 'warn' },
      { text: '2 failed', tone: 'warn' },
      { text: '1 never written', tone: null },
    ]);
  });

  it('marks the operational part’s two metrics failed when it failed, and no other', () => {
    const s = statesOf(OPERATIONAL_FAILED);
    const failed = Object.entries(s).filter(([, v]) => v === 'failed');
    expect(failed.map(([k]) => k).sort()).toEqual(['flag_oldest_open_age_h', 'flag_queue_depth']);
  });

  it('never marks a metric for an outside service’s refusal', () => {
    expect(new Set(Object.values(statesOf(R2_REFUSED_TRACKING)))).toEqual(new Set(['fresh']));
  });

  it('reads a text-length kind saved as null partial, the pulse at its cap not recorded', () => {
    expect(stateOf(TEXT_NULL, 'text_lengths')).toBe('partial');
    expect(stateOf(CAPPED_PULSE, 'comments_created')).toBe('notRecorded');
  });

  it('reads the season walk on time in August, though its rows are six weeks old', () => {
    expect(stateOf(AUGUST, 'season_reach', AUGUST_NOW)).toBe('fresh');
    expect(stateOf(AUGUST, 'most_reported', AUGUST_NOW)).toBe('fresh');
    // The same rows in October are stale: the closed season is what holds them fresh.
    expect(stateOf(AUGUST, 'season_reach', Date.UTC(2026, 9, 14, 18))).toBe('stale');
  });

  it('reads the season walk never written as never, quiet', () => {
    const rows = trackingGroupsOf(SEASON_NEVER, NOW, 'UTC').flatMap((g) => g.rows);
    const walk = rows.find((r) => r.metric === 'season_reach');
    expect(walk).toMatchObject({ state: 'never', tone: 'quiet', last: T.NONE, newest: T.NONE });
    expect(walk?.stateWord).toBe(T.STATE_WORDS.never);
  });

  it('says who writes each metric and where else it is drawn', () => {
    const rows = trackingGroupsOf(QUIET_TRACKING, NOW, 'UTC').flatMap((g) => g.rows);
    const by = (m: MetricKey) => rows.find((r) => r.metric === m);
    expect(by('reports_created')?.writtenBy).toBe('Every 6 hours');
    expect(by('state_coverage')?.writtenBy).toBe('Weekly');
    expect(by('flag_dispositions')?.writtenBy).toBe('As it happens');
    expect(by('catalog_edh_coverage')?.writtenBy).toBe('Each 3DHP release');
    expect(by('photo_orphans')?.drawnOn).toBe(T.ONLY_HERE);
    expect(drawnOnWords('flag_time_to_resolution_h')).toBe(
      'Overview · Old Tuning and Dashboard pages',
    );
    expect(drawnOnWords('catalog_edh_coverage')).toBe(
      'Old Tuning and Dashboard pages · Enrichment',
    );
    expect(writerDetail('operational')).toBe(
      'Every 6 hours, by the rollup’s part for the flag queue',
    );
    expect(writerDetail('counter')).toBe(T.WRITER_DETAIL.counter);
  });
});

describe('a state’s tone', () => {
  it('is amber for stale, partial, not recorded and failed; quiet for never; never red', () => {
    expect(Object.fromEntries(METRIC_FRESHNESS.map((f) => [f, toneOf(f)]))).toEqual({
      fresh: 'ok',
      stale: 'warn',
      partial: 'warn',
      notRecorded: 'warn',
      failed: 'warn',
      never: 'quiet',
    });
  });

  const digestArb: fc.Arbitrary<MetricDigest | null> = fc.option(
    fc.record({
      scalar: fc.option(fc.double({ min: 0, max: 1e6, noNaN: true })),
      total: fc.option(fc.integer({ min: 0, max: 1e6 })),
      parts: fc.integer({ min: 0, max: 12 }),
      capped: fc.boolean(),
      notRecorded: fc.boolean(),
    }),
  );
  const DAY = 86_400_000;
  const catalogArb = fc
    .record({
      rows: fc.array(
        fc.record({
          age: fc.option(fc.integer({ min: 0, max: 400 * DAY })),
          digest: digestArb,
        }),
        { minLength: METRIC_KEYS.length, maxLength: METRIC_KEYS.length },
      ),
      failed: fc.subarray([...ROLLUP_LINK_KINDS]),
      partial: fc.subarray([...METRIC_KEYS]),
      now: fc.integer({ min: Date.UTC(2025, 0, 1), max: Date.UTC(2030, 0, 1) }),
    })
    .map(({ rows, failed, partial, now }) => {
      const metrics: MetricLatestRow[] = METRIC_KEYS.map((metric, i) => {
        const r = rows[i] ?? { age: null, digest: null };
        return r.age === null
          ? { metric, date: null, updatedAt: null, digest: null }
          : {
              metric,
              date: new Date(now - r.age).toISOString().slice(0, 10),
              updatedAt: now - r.age,
              digest: r.digest ?? {
                scalar: 1,
                total: null,
                parts: 0,
                capped: false,
                notRecorded: false,
              },
            };
      });
      const links: RollupLinkRow[] = ROLLUP_LINK_KINDS.map((link) => ({
        link,
        covers: null,
        outcome: failed.includes(link) ? 'failed' : 'ok',
        errorClass: null,
        metrics: 0,
        scans: 0,
        capsHit: 0,
        fullest: null,
        partial: partial.filter((m) => METRIC_HOME[m].writer === link),
        startedAt: now - 60_000,
        finishedAt: now - 50_000,
      }));
      const catalog: AnalyticsCatalogRead = {
        metrics,
        lastRollup: { startedAt: now - 60_000, links, more: false },
        coverage: { date: null, bodies: null, states: null },
      };
      return { catalog, now };
    });

  it('holds for any catalog: one row a metric, its state the one rule, no red', () => {
    fc.assert(
      fc.property(catalogArb, ({ catalog, now }) => {
        const rows = trackingGroupsOf(catalog, now, 'UTC').flatMap((g) => g.rows);
        expect(rows.map((r) => r.metric).sort()).toEqual([...METRIC_KEYS].sort());
        for (const r of rows) {
          const raw = catalog.metrics.find((m) => m.metric === r.metric) as MetricLatestRow;
          expect(r.state).toBe(metricFreshness(raw, catalog.lastRollup, now));
          expect(['ok', 'warn', 'quiet']).toContain(r.tone);
          expect(r.tone === 'warn').toBe(METRIC_FRESHNESS_TONE[r.state] === 'amber');
        }
      }),
    );
  });

  it('reads any Health tone core could give a state as one of this pane’s three', () => {
    // Core gives none red today; were it to, the pane still draws amber.
    for (const t of HEALTH_TONES) expect(t).toBeDefined();
    expect(METRIC_FRESHNESS.every((f) => METRIC_FRESHNESS_TONE[f] !== 'red')).toBe(true);
  });
});

describe('the newest value’s line', () => {
  const d = (over: Partial<MetricDigest>): MetricDigest => ({
    scalar: null,
    total: null,
    parts: 0,
    capped: false,
    notRecorded: false,
    ...over,
  });
  it('draws each shape as numbers', () => {
    expect(newestLine('reports_created', d({ scalar: 1234 }))).toBe('1,234');
    expect(newestLine('bounty_cap_hit_rate', d({ scalar: 0.125 }))).toBe('12.5 %');
    expect(newestLine('catalog_edh_coverage', d({ scalar: 0 }))).toBe('0 %');
    expect(newestLine('flag_oldest_open_age_h', d({ scalar: 51.26 }))).toBe('51.3 h');
    expect(newestLine('reputation_points_hist', d({ total: 58, parts: 7 }))).toBe(
      '58 across 7 bands',
    );
    expect(newestLine('reputation_points_hist', d({ total: 1, parts: 1 }))).toBe('1 across 1 band');
    expect(newestLine('support_volume', d({ total: 12, parts: 3 }))).toBe('12 across 3 kinds');
  });
  it('says a row saved with no number, a short one as a floor, and a dash for none', () => {
    expect(newestLine('comments_created', d({ notRecorded: true, capped: true }))).toBe(
      T.NOT_RECORDED,
    );
    expect(newestLine('comments_created', d({ scalar: 5000, capped: true }))).toBe(
      'at least 5,000',
    );
    expect(newestLine('text_lengths', d({ total: 35, parts: 2, capped: true }))).toBe(
      'at least 35 across 2 kinds',
    );
    expect(newestLine('reports_created', null)).toBe(T.NONE);
    expect(newestLine('most_reported', d({}))).toBe(T.NO_FIGURE);
  });
  it('never adds bodies and reports into one number: coverage by state has no one-line figure', () => {
    const coverage = metricDigestOf({
      metric: 'state_coverage',
      meta: { 'VT:bodies': 900, 'VT:reports': 40 },
    });
    expect(newestLine('state_coverage', coverage)).toBe(T.NO_FIGURE);
    expect(newestLine('state_coverage', coverage)).not.toMatch(/940/);
  });
});

describe('when it was last written', () => {
  const row = {
    metric: 'reports_created' as const,
    date: '2026-10-14',
    updatedAt: Date.UTC(2026, 9, 14, 18, 10, 2),
  };
  it('is the write’s own day and clock in the viewer’s zone, for a six-hourly one', () => {
    expect(lastWrittenWords(row, 'UTC')).toBe('Wed 14 Oct · 18:10');
    expect(lastWrittenWords(row, 'America/New_York')).toBe('Wed 14 Oct · 14:10');
    // Far east the write is the next morning: its own day, never the UTC day beside a local clock.
    expect(lastWrittenWords(row, 'Asia/Tokyo')).toBe('Thu 15 Oct · 03:10');
    expect(lastWrittenWords(row, 'Pacific/Honolulu')).toBe('Wed 14 Oct · 08:10');
  });
  it('is the day alone for the weekly sweep, a counter and the catalog', () => {
    for (const metric of ['state_coverage', 'flag_dispositions', 'catalog_edh_coverage'] as const) {
      expect(lastWrittenWords({ ...row, metric }, 'Asia/Tokyo')).toBe('Wed 14 Oct');
    }
  });
  it('is a dash for a metric never written', () => {
    expect(lastWrittenWords({ ...row, date: null, updatedAt: null })).toBe(T.NONE);
  });
});

describe('a metric’s 14 days', () => {
  it('draws 14 UTC days oldest first, a day with no row a gap, never a zero', () => {
    const days = trendDaysOf(REPORTS_TREND, NOW);
    expect(days).toHaveLength(14);
    expect(days[0]?.date).toBe('2026-10-01');
    expect(days[13]).toMatchObject({ date: '2026-10-14', day: 'Wed 14 Oct', figure: '3' });
    expect(days[4]).toMatchObject({ kind: 'notWritten', value: null, figure: T.NOT_WRITTEN });
    expect(days[1]).toMatchObject({ kind: 'written', value: 0, figure: '0', height: 0 });
    expect(days[6]?.height).toBe(1);
  });
  it('says a day saved with no number, and a short day as a floor', () => {
    const days = trendDaysOf(COMMENTS_TREND, NOW);
    expect(days.find((x) => x.kind === 'notRecorded')?.figure).toBe(T.dayNotRecorded);
    expect(days.some((x) => x.figure === 'at least 5,000')).toBe(true);
  });
  it('says a written day of a record with no one-line figure so, with no bar', () => {
    const cov = metricDigestOf({
      metric: 'state_coverage',
      meta: { 'VT:bodies': 9, 'VT:reports': 2 },
    });
    const days = trendDaysOf(
      { metric: 'state_coverage', days: [{ date: '2026-10-14', updatedAt: NOW, digest: cov }] },
      NOW,
    );
    expect(days[13]).toMatchObject({
      kind: 'written',
      value: null,
      figure: T.NO_FIGURE,
      height: 0,
    });
  });
  it('draws every day a gap when none was written', () => {
    const days = trendDaysOf(EMPTY_TREND, NOW);
    expect(days.every((x) => x.kind === 'notWritten' && x.height === 0)).toBe(true);
  });
  it('ends on the given instant’s UTC day in any zone', () => {
    const late = Date.UTC(2026, 9, 14, 23, 59);
    expect(trendDaysOf(REPORTS_TREND, late)[13]?.date).toBe('2026-10-14');
  });
});

describe('the 3DHP catalog’s releases', () => {
  it('lists them newest first with each side’s numbers', () => {
    const r = catalogReleasesOf(CATALOG_HISTORY);
    expect(r.map((x) => [x.date, x.release])).toEqual([
      ['2026-08-03', 'FY26'],
      ['2025-08-21', 'FY25'],
    ]);
    // The NHD count is the measure's own, never total less derived (14 bodies carried no label).
    expect(r[0]?.archive.nhd).toBe(274_980);
    expect(sideWords(r[0]?.archive ?? { total: null, derived: null, share: null, nhd: null })).toBe(
      '0 of 274,994 · 0 %',
    );
    expect(r[0]?.live).toMatchObject({ total: 276_584, derived: 1_590 });
    expect(r[0]?.day).toBe('Mon 3 Aug');
  });
  it('reads a missing or odd field as not given, never guessed', () => {
    const [one] = catalogReleasesOf(CATALOG_ONE);
    expect(one?.archive).toEqual({ total: null, derived: null, share: 0, nhd: null });
    expect(sideWords(one?.live ?? { total: null, derived: null, share: null, nhd: null })).toBe(
      T.NONE,
    );
    const [odd] = catalogReleasesOf([
      { date: '2026-08-03', scalar: null, meta: { release: '<b>x</b> long name here!', live: 4 } },
    ]);
    expect(odd?.release).toBeNull();
    expect(odd?.archive.share).toBeNull();
    expect(catalogReleasesOf([{ date: '2026-08-03', scalar: 0.5, meta: null }])[0]).toMatchObject({
      release: null,
      archive: { share: 0.5 },
    });
  });
});

describe('the words', () => {
  it('give every writer, group, surface and state its words', () => {
    for (const w of METRIC_WRITERS) expect(T.WRITER_WORDS[w]).toMatch(/\S/);
    for (const w of METRIC_WRITERS) expect(writerDetail(w)).toMatch(/\S/);
    for (const g of METRIC_GROUPS) expect(T.GROUP_WORDS[g]).toMatch(/\S/);
    for (const s of METRIC_SURFACES) expect(T.SURFACE_WORDS[s]).toMatch(/\S/);
    for (const f of METRIC_FRESHNESS) {
      expect(T.STATE_WORDS[f]).toMatch(/\S/);
      expect(T.STATE_LINES[f]).toMatch(/\S/);
    }
  });
  it('say nothing about the ice, no dollar, no decision number or phase token', () => {
    const all = Object.values(T)
      .flatMap((v) =>
        typeof v === 'string'
          ? [v]
          : Array.isArray(v)
            ? v
            : typeof v === 'object'
              ? Object.values(v as Record<string, string>)
              : [],
      )
      .join('\n');
    expect(all).not.toMatch(/\b(safe|skateable|good to go|frozen|correct|accurate)\b/i);
    expect(all).not.toMatch(/\$|§|\bD\d{2,3}\b|B01-/);
  });
});
