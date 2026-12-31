import { describe, expect, it } from 'vitest';
import { lakeHitWords, searchQueryArg } from './lakeSearch';

describe('searchQueryArg', () => {
  it("returns 'skip' below the 2-char floor (after trimming)", () => {
    expect(searchQueryArg('')).toBe('skip');
    expect(searchQueryArg('a')).toBe('skip');
    expect(searchQueryArg('  x ')).toBe('skip');
    expect(searchQueryArg('   ')).toBe('skip');
  });

  it('trims and builds the query arg at 2+ chars', () => {
    expect(searchQueryArg('  morey ')).toEqual({ query: 'morey', limit: 8 });
    expect(searchQueryArg('george', 5)).toEqual({ query: 'george', limit: 5 });
  });

  it('asks for the places when a row will say them', () => {
    expect(searchQueryArg('long pond', 6, true)).toEqual({
      query: 'long pond',
      limit: 6,
      towns: true,
    });
    expect(searchQueryArg('l', 6, true)).toBe('skip');
  });
});

describe('lakeHitWords', () => {
  const ACRE = 4046.8564224;
  const pond = { type: 'lakePond', states: ['ME'] };

  it('leads with where the lake is, then how big, and keeps what it is apart', () => {
    expect(
      lakeHitWords({
        ...pond,
        towns: ['Lincoln'],
        counties: ['Penobscot County'],
        surfaceAreaSqM: 715 * ACRE,
      }),
    ).toEqual({ sub: 'Lincoln, ME · 715 acres', kind: 'Lake or pond' });
  });

  it('tells apart the Long Ponds a plate lists', () => {
    const subs = [
      { towns: ['Belgrade', 'Rome', 'Mount Vernon'], counties: ['Kennebec County'], acres: 2552 },
      { towns: ['Mount Desert', 'Southwest Harbor'], counties: ['Hancock County'], acres: 947 },
      { towns: ['Lincoln'], counties: ['Penobscot County'], acres: 715 },
      { towns: ['Northeast Piscataquis'], counties: ['Piscataquis County'], acres: 370 },
    ].map(
      ({ acres, ...where }) =>
        lakeHitWords({ ...pond, ...where, surfaceAreaSqM: acres * ACRE }).sub,
    );
    expect(subs).toEqual([
      'Kennebec County, ME · 2,552 acres',
      'Mount Desert and Southwest Harbor, ME · 947 acres',
      'Lincoln, ME · 715 acres',
      'Northeast Piscataquis, ME · 370 acres',
    ]);
  });

  it('says the size in the units its reader picked', () => {
    expect(
      lakeHitWords({ ...pond, towns: ['Lincoln'], surfaceAreaSqM: 715 * ACRE }, 'metric').sub,
    ).toBe('Lincoln, ME · 289 hectares');
  });

  it('says its states alone when its places were not asked for or are not on file', () => {
    expect(lakeHitWords({ type: 'reservoir', states: ['NH', 'VT'] })).toEqual({
      sub: 'NH, VT',
      kind: 'Reservoir',
    });
    expect(lakeHitWords({ ...pond, towns: [], counties: [], surfaceAreaSqM: 40 * ACRE }).sub).toBe(
      'ME · 40 acres',
    );
  });

  it('says what it is when nothing else is known, and never an empty line', () => {
    expect(lakeHitWords({ type: 'lakePond', states: [] })).toEqual({ sub: 'Lake or pond' });
    for (const surfaceAreaSqM of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(lakeHitWords({ type: 'lakePond', states: [], surfaceAreaSqM })).toEqual({
        sub: 'Lake or pond',
      });
    }
  });

  it('badges a dormant lake first', () => {
    expect(lakeHitWords({ ...pond, towns: ['Lincoln'], inactive: true })).toEqual({
      sub: 'Inactive · Lincoln, ME',
      kind: 'Lake or pond',
    });
    expect(lakeHitWords({ type: 'lakePond', states: [], inactive: true })).toEqual({
      sub: 'Inactive · Lake or pond',
    });
  });
});
