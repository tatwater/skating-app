import { describe, expect, test } from 'vitest';
import { rolloversHref, rolloversSearchValidator, selectionOf } from './rolloversSearch';

const ID = 'j57abc123def456ghi789jkl012mno34';
const PATH = '/admin/machinery/rollovers';

describe('the Rollovers page’s search', () => {
  test('keeps a cron of the family, a run, a season, a walk and a page', () => {
    expect(
      rolloversSearchValidator({
        job: ' demote inactive bodies at the rollover ',
        run: ID,
        season: '2027',
        walk: ` ${ID} `,
        page: 3,
      }),
    ).toEqual({
      job: 'demote inactive bodies at the rollover',
      run: ID,
      season: 2027,
      walk: ID,
      page: 3,
    });
  });

  test('drops another family’s cron and anything of the wrong shape', () => {
    expect(
      rolloversSearchValidator({
        job: 'expire bounties',
        season: '2027.5',
        walk: 'x!',
        page: -1,
        run: 3,
      }),
    ).toEqual({});
    expect(rolloversSearchValidator({ season: 1999, page: '1e3' })).toEqual({});
    expect(rolloversSearchValidator({ season: 2101, page: 2.5 })).toEqual({});
    expect(rolloversSearchValidator({ season: 2020, page: '0' })).toEqual({
      season: 2020,
      page: 0,
    });
  });

  test('selects a walk first, then the asked season, then the coming July’s', () => {
    expect(selectionOf({ walk: ID, season: 2025 }, 2027)).toEqual({ kind: 'walk', runId: ID });
    expect(selectionOf({ season: 2025 }, 2027)).toEqual({ kind: 'season', season: 2025 });
    expect(selectionOf({ job: 'demote inactive bodies at the rollover' }, 2027)).toEqual({
      kind: 'season',
      season: 2027,
    });
  });

  test('writes the URL back, the family’s keys first', () => {
    expect(rolloversHref(PATH)).toBe(PATH);
    expect(rolloversHref(PATH, { season: 2027, page: 2 })).toBe(`${PATH}?season=2027&page=2`);
    expect(
      rolloversHref(PATH, {
        job: 'recompute hazard recurrence at the rollover',
        run: ID,
        walk: ID,
      }),
    ).toBe(`${PATH}?job=recompute+hazard+recurrence+at+the+rollover&run=${ID}&walk=${ID}`);
  });

  test('round-trips through the validator', () => {
    const search = { season: 2026, walk: ID, page: 7 };
    const url = new URL(rolloversHref(PATH, search), 'https://x.invalid');
    expect(rolloversSearchValidator(Object.fromEntries(url.searchParams))).toEqual(search);
  });
});
