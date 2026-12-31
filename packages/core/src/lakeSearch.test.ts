import { describe, expect, it } from 'vitest';
import { lakeHitLine, lakeHitsByStanding, lakeHitWords, searchQueryArg } from './lakeSearch';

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
    const lincoln = {
      ...pond,
      towns: ['Lincoln'],
      counties: ['Penobscot County'],
      surfaceAreaSqM: 715 * ACRE,
    };
    // The towns give way on a narrow row; the state and the size are apart, and never do.
    expect(lakeHitWords(lincoln)).toEqual({
      where: 'Lincoln',
      rest: ', ME · 715 acres',
      kind: 'Lake or pond',
    });
    expect(lakeHitLine(lincoln)).toBe('Lincoln, ME · 715 acres');
  });

  it('tells apart the Long Ponds a plate lists', () => {
    const lines = [
      { towns: ['Belgrade', 'Rome', 'Mount Vernon'], counties: ['Kennebec County'], acres: 2552 },
      { towns: ['Mount Desert', 'Southwest Harbor'], counties: ['Hancock County'], acres: 947 },
      { towns: ['Lincoln'], counties: ['Penobscot County'], acres: 715 },
      { towns: ['Northeast Piscataquis'], counties: ['Piscataquis County'], acres: 370 },
    ].map(({ acres, ...where }) =>
      lakeHitLine({ ...pond, ...where, surfaceAreaSqM: acres * ACRE }),
    );
    expect(lines).toEqual([
      'Kennebec County, ME · 2,552 acres',
      'Mount Desert and Southwest Harbor, ME · 947 acres',
      'Lincoln, ME · 715 acres',
      'Northeast Piscataquis, ME · 370 acres',
    ]);
  });

  it('says the size in the units its reader picked', () => {
    expect(lakeHitLine({ ...pond, towns: ['Lincoln'], surfaceAreaSqM: 715 * ACRE }, 'metric')).toBe(
      'Lincoln, ME · 289 hectares',
    );
  });

  it('says a place with no state or no size on file as far as it goes', () => {
    expect(lakeHitWords({ ...pond, towns: ['Lincoln'] })).toMatchObject({
      where: 'Lincoln',
      rest: ', ME',
    });
    expect(
      lakeHitWords({ type: 'lakePond', states: [], towns: ['Lincoln'], surfaceAreaSqM: 40 * ACRE }),
    ).toMatchObject({ where: 'Lincoln', rest: ' · 40 acres' });
    expect(lakeHitWords({ type: 'lakePond', states: [], towns: ['Lincoln'] })).toMatchObject({
      where: 'Lincoln',
      rest: '',
    });
  });

  it('says its states alone when its places were not asked for or are not on file', () => {
    // Still the part a narrow row keeps whole: there is no town to cut short in its place.
    expect(lakeHitWords({ type: 'reservoir', states: ['NH', 'VT'] })).toEqual({
      where: '',
      rest: 'NH, VT',
      kind: 'Reservoir',
    });
    expect(lakeHitLine({ ...pond, towns: [], counties: [], surfaceAreaSqM: 40 * ACRE })).toBe(
      'ME · 40 acres',
    );
  });

  it('keeps the states and the size whole for a lake in more counties than a line names', () => {
    const champlain = {
      type: 'lakePond',
      states: ['NY', 'VT'],
      towns: ['Burlington', 'Plattsburgh', 'Colchester'],
      counties: ['Chittenden County', 'Clinton County', 'Essex County'],
      surfaceAreaSqM: 271_000 * ACRE,
    };
    expect(lakeHitWords(champlain)).toEqual({
      where: '',
      rest: 'NY, VT · 271,000 acres',
      kind: 'Lake or pond',
    });
    expect(lakeHitWords({ ...champlain, inactive: true })).toEqual({
      where: 'Inactive',
      rest: ' · NY, VT · 271,000 acres',
      kind: 'Lake or pond',
    });
  });

  it('says what it is when nothing else is known, and never an empty line', () => {
    expect(lakeHitWords({ type: 'lakePond', states: [] })).toEqual({
      where: 'Lake or pond',
      rest: '',
    });
    for (const surfaceAreaSqM of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(lakeHitLine({ type: 'lakePond', states: [], surfaceAreaSqM })).toBe('Lake or pond');
    }
  });

  it('badges a dormant lake first', () => {
    expect(lakeHitWords({ ...pond, towns: ['Lincoln'], inactive: true })).toEqual({
      where: 'Inactive · Lincoln',
      rest: ', ME',
      kind: 'Lake or pond',
    });
    expect(lakeHitLine({ ...pond, inactive: true })).toBe('Inactive · ME');
    expect(lakeHitWords({ type: 'lakePond', states: [], inactive: true })).toEqual({
      where: 'Inactive · Lake or pond',
      rest: '',
    });
  });

  it('leaves the badge to the line a dormant lake is listed under', () => {
    const said = { underLabel: true };
    const dormant = { ...pond, towns: ['Lincoln'], inactive: true };
    expect(lakeHitWords(dormant, 'us', said)).toEqual(
      lakeHitWords({ ...dormant, inactive: false }),
    );
    expect(lakeHitLine(dormant, 'us', said)).toBe('Lincoln, ME');
    expect(lakeHitLine({ ...pond, inactive: true }, 'us', said)).toBe('ME');
    expect(lakeHitLine({ type: 'lakePond', states: [], inactive: true }, 'us', said)).toBe(
      'Lake or pond',
    );
    // An active lake's words are the same either way.
    expect(lakeHitWords({ ...pond, towns: ['Lincoln'] }, 'us', said)).toEqual(
      lakeHitWords({ ...pond, towns: ['Lincoln'] }),
    );
  });
});

describe('lakeHitsByStanding', () => {
  const hit = (id: string, inactive?: boolean) => ({ id, ...(inactive ? { inactive } : {}) });

  it('puts the dormant lakes under the rest, each kept in the order found', () => {
    const found = [hit('a', true), hit('b'), hit('c', true), hit('d'), hit('e')];
    const { hits, inactiveFrom } = lakeHitsByStanding(found);
    expect(hits.map((h) => h.id)).toEqual(['b', 'd', 'e', 'a', 'c']);
    expect(inactiveFrom).toBe(3);
    expect(found.map((h) => h.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('says where the line goes with none dormant, with none active and with nothing', () => {
    expect(lakeHitsByStanding([hit('a'), hit('b')]).inactiveFrom).toBe(2);
    expect(lakeHitsByStanding([hit('a', true)])).toEqual({
      hits: [hit('a', true)],
      inactiveFrom: 0,
    });
    expect(lakeHitsByStanding([])).toEqual({ hits: [], inactiveFrom: 0 });
  });
});
