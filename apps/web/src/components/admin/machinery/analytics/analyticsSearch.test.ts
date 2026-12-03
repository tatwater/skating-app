import { describe, expect, test } from 'vitest';
import { analyticsHref, analyticsSearchValidator, selectionOf } from './analyticsSearch';

const ID = 'j57abc123def456ghi789jkl012mno34';
const PATH = '/admin/machinery/analytics';

describe('the Analytics page’s search', () => {
  test('keeps a cron of the family, a run, a by-hand row and a metric', () => {
    expect(
      analyticsSearchValidator({
        job: ' roll up operator metrics ',
        run: ID,
        show: 'catalog',
        metric: ' photo_orphans ',
      }),
    ).toEqual({
      job: 'roll up operator metrics',
      run: ID,
      show: 'catalog',
      metric: 'photo_orphans',
    });
  });

  test('keeps What we track chosen from the list', () => {
    expect(analyticsSearchValidator({ show: ' tracking ' })).toEqual({ show: 'tracking' });
  });

  test('drops another family’s cron, an unknown row or metric, and anything of the wrong shape', () => {
    expect(
      analyticsSearchValidator({ job: 'expire bounties', show: 'tuning', metric: 'nope', run: 3 }),
    ).toEqual({});
    expect(analyticsSearchValidator({ show: 'BACKFILL', metric: 7, other: 1 })).toEqual({});
  });

  test('what it selects: a cron wins, then a by-hand row, else What we track', () => {
    expect(selectionOf({})).toEqual({ kind: 'tracking' });
    expect(selectionOf({ metric: 'signups' })).toEqual({ kind: 'tracking' });
    expect(selectionOf({ show: 'backfill' })).toEqual({ kind: 'byHand', which: 'backfill' });
    expect(selectionOf({ show: 'tracking', metric: 'signups' })).toEqual({ kind: 'tracking' });
    expect(selectionOf({ show: 'backfill', job: 'sweep body summaries' })).toEqual({
      kind: 'job',
      job: 'sweep body summaries',
    });
  });

  test('builds the URL', () => {
    expect(analyticsHref(PATH)).toBe(PATH);
    expect(analyticsHref(PATH, { metric: 'signups' })).toBe(`${PATH}?metric=signups`);
    expect(analyticsHref(PATH, { job: 'roll up operator metrics', run: ID })).toBe(
      `${PATH}?job=roll+up+operator+metrics&run=${ID}`,
    );
    expect(analyticsHref(PATH, { show: 'catalog' })).toBe(`${PATH}?show=catalog`);
    expect(analyticsHref(PATH, { show: 'tracking' })).toBe(`${PATH}?show=tracking`);
  });
});
