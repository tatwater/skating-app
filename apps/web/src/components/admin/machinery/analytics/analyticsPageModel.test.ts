import {
  ANALYTICS_COUNTS,
  ANALYTICS_JOBS,
  METRIC_FRESHNESS,
  METRIC_FRESHNESS_TONE,
  METRIC_KEYS,
  ROLLUP_LINK_KINDS,
  ROLLUP_SCANS,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';

import type { FamilyCronContext } from '../family/familyModel';
import {
  ANALYTICS_CRONS,
  CAPPED_CATALOG,
  CAPPED_ROLLUP,
  catalogOf,
  DAY_MS,
  EVERY_COUNT,
  FAILED_ROLLUP,
  FAILED_RUNS,
  link,
  NO_ROLLUP_CATALOG,
  NOW,
  QUIET_CATALOG,
  QUIET_ROLLUP,
  QUIET_RUNS,
  R2_REFUSED_ROLLUP,
  ROLLUP_TICK,
  WAITING_ROLLUP,
  WAITING_RUNS,
  ZONE,
} from './analyticsFixtures';
import {
  BAR_COUNT,
  byHandRowsOf,
  COVERAGE_METRICS,
  freshnessCountsOf,
  fullestPercent,
  headTilesOf,
  METRIC_KINDS,
  newestWriteOf,
  percentWords,
  ROLLUP_METRICS,
  ROLLUP_PARTS,
  rollupPartRowsOf,
  rollupRunFactsOf,
  rollupRunHeadline,
  rollupStatsOf,
  runColumnsOf,
  shownRollupRunOf,
  statsOf,
  subLineOf,
  trackingRowOf,
  utcDayTagged,
  utcDayWords,
} from './analyticsModel';
import { actionOf } from './analyticsSpec';
import * as A from './analyticsWords';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The five crons as the scaffold reads them, enough for the head's tiles. */
const states = ANALYTICS_CRONS.map((cron) => ({
  job: cron.job as (typeof ANALYTICS_JOBS)[number],
  cron,
  reading: {
    nextAt:
      cron.job === 'sweep water-body coverage'
        ? // Saturday 17 Oct, 05:00 UTC.
          DAY_MS + 3 * DAY + 5 * HOUR
        : null,
  },
})) as unknown as Parameters<typeof headTilesOf>[0]['crons'];

describe('the page’s counts, from core’s tables', () => {
  test('44 metrics: 35 rolled up, 2 swept weekly, 1 read daily, 5 counted as they happen, 1 catalog', () => {
    expect(METRIC_KINDS).toEqual({
      total: 44,
      rolled: 35,
      swept: 2,
      daily: 1,
      counted: 5,
      catalog: 1,
    });
    // The head's rolled-up count is the rollup's own, the one its Rolled up tile names.
    expect(METRIC_KINDS.rolled).toBe(ROLLUP_METRICS);
    expect(METRIC_KINDS.total).toBe(METRIC_KEYS.length);
  });

  test('a rollup writes 35 metrics over 27 parts; the coverage sweep 2', () => {
    expect(ROLLUP_METRICS).toBe(35);
    expect(ROLLUP_PARTS).toBe(27);
    expect(COVERAGE_METRICS).toBe(2);
  });

  test('every count each cron reports has a word', () => {
    for (const k of EVERY_COUNT) expect(A.COUNT_LABEL[k], k).toBeTruthy();
    for (const job of ANALYTICS_JOBS) {
      for (const col of runColumnsOf(job)) expect(col.label).not.toBe(col.key);
      expect(ANALYTICS_COUNTS[job].keys).toContain(BAR_COUNT[job]);
    }
  });

  test('every part and every capped scan has its words', () => {
    for (const k of ROLLUP_LINK_KINDS) expect(A.LINK_WORDS[k]).toBeTruthy();
    for (const s of ROLLUP_SCANS) expect(A.SCAN_WORDS[s]).toBeTruthy();
  });
});

describe('days and numbers, in any zone', () => {
  test('a UTC day is its own day, never shifted into the viewer’s zone', () => {
    expect(utcDayWords('2026-10-13')).toBe('Tue 13 Oct');
    expect(utcDayWords('2027-01-01')).toBe('Fri 1 Jan');
    expect(utcDayWords('not a day')).toBe('not a day');
    // A lone one says it is a UTC day: the head names the viewer's zone for the page's times.
    expect(utcDayTagged('2026-10-13')).toBe('Tue 13 Oct, UTC');
  });

  test('percents', () => {
    expect(percentWords(0)).toBe('0');
    expect(percentWords(0.00196)).toBe('0.196');
    expect(fullestPercent(0.0028)).toBe('0.3');
    expect(fullestPercent(1)).toBe('100');
  });
});

describe('What we track’s row', () => {
  test('before catalog is in (or after it failed): the count alone, never a zero or Never', () => {
    expect(trackingRowOf(undefined, NOW)).toEqual({
      tone: 'unknown',
      sub: [{ text: '44 metrics', tone: null }],
      when: A.UNKNOWN,
    });
  });

  test('all fresh: quiet, the newest write’s age', () => {
    const row = trackingRowOf(QUIET_CATALOG, NOW);
    expect(row.tone).toBe('ok');
    expect(row.sub).toEqual([{ text: '44 metrics', tone: null }]);
    expect(row.when).toBe('2 min');
    expect(newestWriteOf(QUIET_CATALOG)).toBe(ROLLUP_TICK + 2_000);
  });

  test('stale and partial counted, amber', () => {
    const row = trackingRowOf(CAPPED_CATALOG, NOW);
    expect(row.tone).toBe('amber');
    expect(row.sub.map((p) => p.text)).toEqual(['44 metrics', '2 stale', '2 partial']);
    expect(row.sub.slice(1).every((p) => p.tone === 'warn')).toBe(true);
  });

  test('a failed part of ours and a not-recorded metric say so', () => {
    const c = freshnessCountsOf(catalogOf(FAILED_ROLLUP), NOW);
    // The hazards' part failed (today's): its three metrics read failed.
    expect(c.failed).toBe(3);
    expect(trackingRowOf(catalogOf(FAILED_ROLLUP), NOW).sub.map((p) => p.text)).toContain(
      '3 failed',
    );
  });

  test('none written: Never, quiet', () => {
    const empty = {
      ...NO_ROLLUP_CATALOG,
      metrics: NO_ROLLUP_CATALOG.metrics.map((m) => ({
        ...m,
        date: null,
        updatedAt: null,
        digest: null,
      })),
    };
    expect(trackingRowOf(empty, NOW)).toMatchObject({ tone: 'quiet', when: A.NEVER });
  });
});

describe('the head’s tiles', () => {
  test('on time', () => {
    const tiles = headTilesOf({ catalog: QUIET_CATALOG, crons: states, now: NOW, timeZone: ZONE });
    expect(tiles.map((t) => [t.key, t.value, t.unit ?? null, t.sub])).toEqual([
      [
        'metrics',
        '44',
        null,
        '35 rolled up · 2 swept weekly · 1 read daily · 5 counted as they happen · 1 catalog',
      ],
      ['rolled', '14:10', null, 'Today and yesterday, UTC · 35 metrics'],
      ['coverage', 'Saturday 01:00', null, 'Next run · 24,953 listed bodies · 5 states'],
      ['edh', '0', '%', 'Measured Mon 3 Aug, UTC'],
    ]);
  });

  test('the summary not in, catalog not in: skeletons, never a zero or Not yet', () => {
    const tiles = headTilesOf({ catalog: undefined, crons: null, now: NOW });
    expect(tiles.filter((t) => t.loading).map((t) => t.key)).toEqual(['rolled', 'coverage', 'edh']);
    expect(tiles.some((t) => t.value === A.NOT_YET || t.value === '0')).toBe(false);
  });

  test('never swept, never measured, never rolled up', () => {
    const blank = {
      ...NO_ROLLUP_CATALOG,
      metrics: NO_ROLLUP_CATALOG.metrics.map((m) => ({
        ...m,
        date: null,
        updatedAt: null,
        digest: null,
      })),
      coverage: { date: null, bodies: null, states: null },
    };
    const never = (states ?? []).map((s) => ({
      ...s,
      cron: { ...s.cron, inputs: {} },
      reading: { ...s.reading, nextAt: null },
    }));
    const tiles = headTilesOf({ catalog: blank, crons: never, now: NOW, timeZone: ZONE });
    expect(tiles.map((t) => [t.key, t.value, t.tone ?? null])).toEqual([
      ['metrics', '44', null],
      ['rolled', A.NOT_YET, 'dim'],
      ['coverage', A.UNKNOWN, 'dim'],
      ['edh', A.NOT_MEASURED, 'dim'],
    ]);
    expect(tiles[2]?.sub).toBe(`${A.NEXT_RUN} · ${A.NOT_SWEPT}`);
  });
});

describe('By hand', () => {
  test('the backfill keeps no date; the catalog its share and UTC day', () => {
    expect(byHandRowsOf(QUIET_CATALOG)).toEqual([
      {
        which: 'backfill',
        chip: A.CHIP_CONVEX_RUN,
        title: A.BACKFILL_TITLE,
        sub: A.BACKFILL_SUB,
        when: A.BY_HAND,
      },
      {
        which: 'catalog',
        chip: A.CHIP_LOCAL,
        title: A.CATALOG_TITLE,
        sub: '0 % elevation-derived',
        when: 'Mon 3 Aug, UTC',
      },
    ]);
    expect(byHandRowsOf(undefined)[1]).toMatchObject({ sub: A.UNKNOWN, when: A.UNKNOWN });
  });
});

describe('the rollup’s run', () => {
  test('a quiet run: 27 parts, done', () => {
    const facts = rollupRunFactsOf(QUIET_ROLLUP);
    expect(facts).toMatchObject({ parts: 27, dated: 18, rightNow: 9, metrics: 56, capsHit: 0 });
    const stats = rollupStatsOf(facts, QUIET_RUNS[0]);
    expect(stats.map((s) => s.key)).toEqual(['reported', 'parts', 'metrics', 'caps']);
    expect(stats[0]).toMatchObject({ value: '27', unit: 'of 27' });
    expect(stats[0]?.sub).toMatch(/^Done in /);
    expect(stats[1]?.sub).toBe('18 by the day · 9 right now');
    expect(stats[2]?.sub).toBe(A.METRICS_SUB);
  });

  test('still waiting on parts', () => {
    const stats = rollupStatsOf(rollupRunFactsOf(WAITING_ROLLUP), WAITING_RUNS[0]);
    expect(stats[0]).toMatchObject({ value: '24', unit: 'of 27', sub: 'Waiting on 3 parts' });
    expect(stats[0]?.tone).toBeUndefined();
  });

  test('parts that never reported back: amber, core’s line', () => {
    const stats = rollupStatsOf(rollupRunFactsOf(FAILED_ROLLUP), FAILED_RUNS[0]);
    expect(stats[0]).toMatchObject({
      tone: 'warn',
      sub: 'Stopped waiting on 2 parts of this rollup that never reported back',
    });
  });

  test('caps hit and metrics written short: amber', () => {
    const stats = rollupStatsOf(rollupRunFactsOf(CAPPED_ROLLUP), undefined);
    expect(stats[2]).toMatchObject({ tone: 'warn', sub: '1 metric written short' });
    expect(stats[3]).toMatchObject({ value: '2', tone: 'warn', sub: 'Fullest at 100 %' });
    // Without its row: the parts it has, and how long they took.
    expect(stats[0]?.unit).toBeUndefined();
  });

  test('its links not in: a dash each, never a zero', () => {
    expect(rollupStatsOf(undefined, undefined).every((s) => s.value === A.UNKNOWN)).toBe(true);
  });

  test('the sums are its parts’ sums, and the fullest is the fullest', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            metrics: fc.nat(20),
            scans: fc.nat(5),
            capsHit: fc.nat(5),
            rows: fc.nat(20_000),
            cap: fc.integer({ min: 1, max: 20_000 }),
          }),
          { maxLength: 30 },
        ),
        (parts) => {
          const links = parts.map((p) =>
            link('dayActivity', ROLLUP_TICK, {
              metrics: p.metrics,
              scans: p.scans,
              capsHit: p.capsHit,
              fullest: { scan: 'reports', rows: p.rows, cap: p.cap },
            }),
          );
          const f = rollupRunFactsOf({ startedAt: ROLLUP_TICK, links, more: false });
          expect(f.metrics).toBe(parts.reduce((n, p) => n + p.metrics, 0));
          expect(f.capsHit).toBe(parts.reduce((n, p) => n + p.capsHit, 0));
          expect(f.fullest).toBe(
            parts.length === 0 ? null : Math.max(...parts.map((p) => p.rows / p.cap)),
          );
        },
      ),
    );
  });
});

describe('a run’s parts', () => {
  test('in the read’s order, a dated part’s UTC day, Right now for the rest', () => {
    const rows = rollupPartRowsOf(QUIET_ROLLUP);
    expect(rows).toHaveLength(27);
    expect(rows[0]).toMatchObject({ part: 'Reports and sign-ups', covers: 'Tue 13 Oct' });
    expect(rows[1]).toMatchObject({ covers: 'Wed 14 Oct', outcome: A.OUT_OK, tone: 'quiet' });
    expect(rows.at(-1)).toMatchObject({ part: 'The Cost Ledger’s months', covers: A.RIGHT_NOW });
  });

  test('our failure its class, the service’s refusal the service’s, a cap partial — all amber', () => {
    const failed = rollupPartRowsOf(FAILED_ROLLUP).find((r) => r.state === 'failed');
    expect(failed).toMatchObject({ outcome: 'Failed · TooManyDocumentsRead', tone: 'warn' });
    const r2 = rollupPartRowsOf(R2_REFUSED_ROLLUP).find((r) => r.link === 'r2Storage');
    expect(r2).toMatchObject({
      state: 'outside',
      outcome: 'Reading not recorded: refused (HTTP 403)',
      tone: 'warn',
    });
    const capped = rollupPartRowsOf(CAPPED_ROLLUP).filter((r) => r.state === 'partial');
    expect(capped.map((r) => r.outcome)).toEqual([
      '1 scan stopped at the cap',
      '1 metric written short',
    ]);
    expect(capped[1]?.fullest).toMatchObject({ scan: 'Strip reports', fraction: 1 });
    expect(capped.every((r) => r.tone === 'warn')).toBe(true);
  });

  test('a scan the page doesn’t know yet keeps its own kind', () => {
    const rows = rollupPartRowsOf({
      startedAt: ROLLUP_TICK,
      more: false,
      links: [link('pulse', ROLLUP_TICK, { fullest: { scan: 'newScan', rows: 1, cap: 2 } })],
    });
    expect(rows[0]?.fullest?.scan).toBe('newScan');
  });
});

describe('which run’s parts show', () => {
  const runs = QUIET_RUNS;
  test('the newest unless the URL names an older run the read holds', () => {
    expect(shownRollupRunOf(QUIET_ROLLUP, runs, undefined)).toEqual({ kind: 'newest' });
    expect(shownRollupRunOf(QUIET_ROLLUP, runs, runs[0]?.id)).toEqual({ kind: 'newest' });
    expect(shownRollupRunOf(QUIET_ROLLUP, runs, runs[2]?.id)).toEqual({
      kind: 'older',
      startedAt: runs[2]?.startedAt,
    });
    expect(shownRollupRunOf(QUIET_ROLLUP, runs, 'unknown')).toEqual({ kind: 'newest' });
    expect(shownRollupRunOf(QUIET_ROLLUP, undefined, runs[2]?.id)).toEqual({ kind: 'newest' });
    // catalog not in yet: the newest run is the runs read's first, never read again on its own.
    expect(shownRollupRunOf(undefined, runs, runs[0]?.id)).toEqual({ kind: 'newest' });
  });
});

describe('a rollup run’s words in its runs list', () => {
  test('parts, metrics, caps, never reported back; a failed run’s own words', () => {
    expect(rollupRunHeadline(QUIET_RUNS[0] as never)).toBe('27 of 27 parts · 56 metrics');
    expect(
      rollupRunHeadline({
        outcome: 'ok',
        counts: { links: 27, linksDone: 25, metrics: 30, capsHit: 2, unreported: 2 },
      }),
    ).toBe('25 of 27 parts · 30 metrics · 2 caps hit · 2 never reported back');
    // An R2 reading refused on an OK run: said on its row as the service's, never a failure.
    expect(
      rollupRunHeadline({
        outcome: 'ok',
        counts: { links: 28, linksDone: 27, linksFailed: 1, metrics: 56, capsHit: 0 },
      }),
    ).toBe('28 of 28 parts · 56 metrics · a reading not recorded');
    expect(rollupRunHeadline(FAILED_RUNS[0] as never)).toBeNull();
    expect(rollupRunHeadline({ outcome: 'ok', counts: null })).toBeNull();
  });
});

describe('the crons on the scaffold', () => {
  const at = (over: Partial<FamilyCronContext> = {}) =>
    ({
      counted: true,
      month: {
        worked: 3,
        runs: 3,
        counts: { batches: 40, signInDays: 9, presence: 21, textLengths: 60 },
        floor: false,
      },
      ...over,
    }) as FamilyCronContext;

  test('sub-lines', () => {
    expect(ANALYTICS_JOBS.map(subLineOf)).toEqual([
      '35 metrics in 27 parts',
      A.CARDS_NOTE,
      '2 metrics',
      'kept 180 days',
      A.CLIENT_SIGNALS_NOTE,
    ]);
  });

  test('the bar: Health’s Run now on the rollup, a reason for the other four', () => {
    expect(actionOf('roll up operator metrics')).toEqual({
      kind: 'runNow',
      job: 'roll up operator metrics',
      label: A.RUN_NOW,
    });
    for (const job of ANALYTICS_JOBS.slice(1)) {
      expect(actionOf(job)).toMatchObject({ kind: 'scheduleOnly' });
    }
    expect(actionOf('prune bounty gate events')).toMatchObject({
      reason: 'They delete for good, and the next run is never more than a day away.',
    });
  });

  test('stats past the scaffold’s', () => {
    const inputs = { catalog: QUIET_CATALOG, rollup: undefined, rollupRun: undefined };
    expect(statsOf('sweep body summaries', at(), inputs)).toEqual([
      { key: 'batches', label: 'Batches', value: '40', sub: A.LAST_30_DAYS },
    ]);
    expect(statsOf('sweep body summaries', at({ counted: false }), inputs)[0]).toMatchObject({
      value: A.UNKNOWN,
      tone: 'dim',
    });
    expect(
      statsOf(
        'sweep body summaries',
        at({ month: { worked: 1, runs: 1, counts: { batches: 6 }, floor: true } }),
        inputs,
      )[0]?.value,
    ).toBe('at least 6');
    expect(statsOf('sweep water-body coverage', at(), inputs)).toEqual([
      { key: 'listed', label: A.STAT_LISTED, value: '24,953', sub: 'In 5 states' },
    ]);
    expect(
      statsOf('sweep water-body coverage', at(), { ...inputs, catalog: undefined })[0]?.value,
    ).toBe(A.UNKNOWN);
    expect(statsOf('prune bounty gate events', at(), inputs)[0]).toMatchObject({
      value: '180',
      unit: 'days',
    });
    expect(statsOf('prune client signal events', at(), inputs).map((s) => s.value)).toEqual([
      '2',
      '9',
      '21',
      '60',
    ]);
    expect(statsOf('roll up operator metrics', at(), inputs).map((s) => s.value)).toEqual([
      A.UNKNOWN,
      A.UNKNOWN,
      A.UNKNOWN,
      A.UNKNOWN,
    ]);
  });
});

describe('nothing on the page’s own is red', () => {
  test('a metric’s states, a part’s states, the tiles, the rows, the stats', () => {
    for (const f of METRIC_FRESHNESS) expect(METRIC_FRESHNESS_TONE[f]).not.toBe('red');
    for (const r of [
      QUIET_ROLLUP,
      FAILED_ROLLUP,
      R2_REFUSED_ROLLUP,
      CAPPED_ROLLUP,
      WAITING_ROLLUP,
    ]) {
      for (const row of rollupPartRowsOf(r)) expect(['quiet', 'warn']).toContain(row.tone);
      for (const s of rollupStatsOf(rollupRunFactsOf(r), FAILED_RUNS[0])) {
        expect(s.tone ?? 'default').not.toBe('bad');
      }
    }
    for (const c of [QUIET_CATALOG, CAPPED_CATALOG, catalogOf(FAILED_ROLLUP), undefined]) {
      expect(['ok', 'amber', 'quiet', 'unknown']).toContain(trackingRowOf(c, NOW).tone);
      for (const t of headTilesOf({ catalog: c, crons: states, now: NOW })) {
        expect(t.tone ?? 'default').not.toBe('bad');
      }
    }
  });
});
