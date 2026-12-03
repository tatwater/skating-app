import { metricDigestOf, ROLLUP_LINK_KINDS, ROLLUP_OUTSIDE_LINKS } from '@skating/core';
import { describe, expect, test } from 'vitest';
import {
  freshnessInputOf,
  type LastRollupRead,
  type MetricLatestRow,
  metricFreshness,
  type RollupLinkRow,
  rollupLinkStateOf,
} from './analyticsModel';

const HOUR = 3_600_000;
/** 15 January 2027, 12:00 UTC: inside the 2026–27 season's record. */
const WINTER = Date.UTC(2027, 0, 15, 12);
/** 15 August 2027, 12:00 UTC: the 2027–28 season's record is closed (July to September). */
const SUMMER = Date.UTC(2027, 7, 15, 12);

const link = (over: Partial<RollupLinkRow> = {}): RollupLinkRow => ({
  link: 'dayActivity',
  covers: '2027-01-15',
  outcome: 'ok',
  errorClass: null,
  metrics: 2,
  scans: 3,
  capsHit: 0,
  fullest: null,
  partial: [],
  startedAt: WINTER - HOUR,
  finishedAt: WINTER - HOUR + 1_000,
  ...over,
});

const run = (...links: RollupLinkRow[]): LastRollupRead => ({
  startedAt: WINTER - HOUR,
  links,
  more: false,
});

const row = (
  metric: MetricLatestRow['metric'],
  at: number | null,
  meta?: unknown,
): MetricLatestRow =>
  at === null
    ? { metric, date: null, updatedAt: null, digest: null }
    : {
        metric,
        date: new Date(at).toISOString().slice(0, 10),
        updatedAt: at,
        digest: metricDigestOf({ scalar: meta === undefined ? 4 : undefined, meta }),
      };

describe('a metric’s state, from catalog’s row and the newest rollup’s links', () => {
  test('never written; fresh; stale past its writer’s window', () => {
    expect(metricFreshness(row('reports_created', null), null, WINTER)).toBe('never');
    expect(metricFreshness(row('reports_created', WINTER - HOUR), null, WINTER)).toBe('fresh');
    expect(metricFreshness(row('reports_created', WINTER - 14 * HOUR), null, WINTER)).toBe('stale');
  });

  test('its writer’s link failed in the last rollup, whichever day it covered', () => {
    const r = row('reports_created', WINTER - HOUR);
    const failed = run(link(), link({ covers: '2027-01-14', outcome: 'failed', errorClass: 'x' }));
    expect(freshnessInputOf(r, failed).writerFailed).toBe(true);
    expect(metricFreshness(r, failed, WINTER)).toBe('failed');
    // Another link's failure is not this metric's.
    const other = run(link({ link: 'dayGate', outcome: 'failed', errorClass: 'x' }));
    expect(metricFreshness(r, other, WINTER)).toBe('fresh');
  });

  test('an outside service’s refusal never marks a metric failed', () => {
    for (const outside of ROLLUP_OUTSIDE_LINKS) {
      const refused = run(
        link({ link: outside, covers: null, outcome: 'failed', errorClass: 'x' }),
      );
      for (const m of ['reports_created', 'text_lengths', 'season_reach'] as const) {
        expect(freshnessInputOf(row(m, WINTER - HOUR), refused).writerFailed).toBe(false);
      }
    }
  });

  test('a metric written past its cap reads partial, by the link or by the row', () => {
    const r = row('reports_created', WINTER - HOUR);
    expect(metricFreshness(r, run(link({ partial: ['reports_created'] })), WINTER)).toBe('partial');
    const capped = row('point_source_composition', WINTER - HOUR, { capped: true, a: 3 });
    expect(metricFreshness(capped, null, WINTER)).toBe('partial');
  });

  test('a text-length part saved as null reads partial; every part null, not recorded', () => {
    const short = row('text_lengths', WINTER - HOUR, { reportNotes: 120, comments: null });
    expect(metricFreshness(short, null, WINTER)).toBe('partial');
    const none = row('text_lengths', WINTER - HOUR, { reportNotes: null, comments: null });
    expect(metricFreshness(none, null, WINTER)).toBe('notRecorded');
  });

  test('the season walk reads fresh while the season’s record is closed, stale when it is open', () => {
    const old = (now: number) => row('season_reach', now - 40 * 24 * HOUR, { firstTimers: 3 });
    expect(metricFreshness(old(SUMMER), null, SUMMER)).toBe('fresh');
    expect(metricFreshness(old(WINTER), null, WINTER)).toBe('stale');
  });
});

describe('a link’s state on the rollup’s table', () => {
  test('ok, partial, ours failed, an outside service’s refusal', () => {
    expect(rollupLinkStateOf(link())).toBe('ok');
    expect(rollupLinkStateOf(link({ capsHit: 1 }))).toBe('partial');
    expect(rollupLinkStateOf(link({ partial: ['signups'] }))).toBe('partial');
    expect(rollupLinkStateOf(link({ outcome: 'failed', errorClass: 'x' }))).toBe('failed');
    expect(
      rollupLinkStateOf(
        link({ link: 'r2Storage', covers: null, outcome: 'failed', errorClass: 'x' }),
      ),
    ).toBe('outside');
  });

  test('only the outside links ever read outside', () => {
    for (const kind of ROLLUP_LINK_KINDS) {
      const state = rollupLinkStateOf(link({ link: kind, outcome: 'failed', errorClass: 'x' }));
      expect(state).toBe(
        (ROLLUP_OUTSIDE_LINKS as readonly string[]).includes(kind) ? 'outside' : 'failed',
      );
    }
  });
});
