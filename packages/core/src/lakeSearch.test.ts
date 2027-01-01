import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { haversineMeters } from './geometry';
import { lakeMatcher } from './lakeRank';
import {
  type LakeHitListed,
  lakeHitLine,
  lakeHitSections,
  lakeHitsByStanding,
  lakeHitWords,
  nearestLakesFirst,
  OTHER_INACTIVE_LAKES_LABEL,
  OTHER_LAKES_LABEL,
  searchQueryArg,
} from './lakeSearch';
import { INACTIVE_LAKES_LABEL } from './standing';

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

describe('lakeHitSections', () => {
  const hit = (name: string, more: Partial<LakeHitListed> = {}): LakeHitListed => ({
    kind: 'body',
    name,
    states: ['NY'],
    towns: ['Brighton'],
    ...more,
  });
  const off = { inactive: true };
  const laid = (hits: LakeHitListed[], term: string, near?: { lat: number; lng: number }[]) =>
    lakeHitSections(near ? nearestLakesFirst(hits, term, near) : hits, term).map((s) => [
      s.label,
      s.hits.map((h) => h.name),
    ]);

  it('lists the active over the inactive where no whole name says otherwise', () => {
    const found = [hit('Silver Pond', off), hit('Silver Lake'), hit('Silver Bog', off)];
    expect(laid(found, 'silver')).toEqual([
      [null, ['Silver Lake']],
      [INACTIVE_LAKES_LABEL, ['Silver Pond', 'Silver Bog']],
    ]);
    // An active one of the name typed leads as it is.
    expect(laid(found, 'silver lake')).toEqual([
      [null, ['Silver Lake']],
      [INACTIVE_LAKES_LABEL, ['Silver Pond', 'Silver Bog']],
    ]);
    expect(laid([], 'silver')).toEqual([]);
  });

  it('puts an inactive lake whose whole name was typed first, and says what the rest are', () => {
    expect(
      laid(
        [
          hit('Upper Saint Regis Lake', off),
          hit('Lower Saint Regis Lake'),
          hit('Saint Regis Pond', off),
        ],
        'Upper St. Regis Lake',
      ),
    ).toEqual([
      [INACTIVE_LAKES_LABEL, ['Upper Saint Regis Lake']],
      [OTHER_LAKES_LABEL, ['Lower Saint Regis Lake']],
      [OTHER_INACTIVE_LAKES_LABEL, ['Saint Regis Pond']],
    ]);
  });

  it('keeps an active lake of the name over an inactive one, and both over the rest', () => {
    expect(
      laid(
        [
          hit('Mountain Pond', off),
          hit('Mountain Pond', { aliases: ['Hill Pond'] }),
          hit('Iron Mountain Lake'),
        ],
        'mountain pond',
      ),
    ).toEqual([
      [null, ['Mountain Pond']],
      [INACTIVE_LAKES_LABEL, ['Mountain Pond']],
      [OTHER_LAKES_LABEL, ['Iron Mountain Lake']],
    ]);
  });

  it('with a town typed, takes the one there for the whole name', () => {
    const there = hit('Mountain Pond', { ...off, towns: ['Webb'] });
    const elsewhere = hit('Mountain Pond');
    const [first] = lakeHitSections([elsewhere, there], 'Mountain Pond Webb');
    expect(first?.hits).toEqual([there]);
  });

  it('a dormant lake typed whole leads the active ones of a name it only starts like', () => {
    // As on file: OpenStreetMap calls Mountainy Pond "Mountain Pond" too.
    const mountainy = hit('Mountainy Pond', { ...off, aliases: ['Mountain Pond'] });
    const found = [mountainy, hit('Mountain Pond'), hit('Mountain Pond')];
    expect(laid(found, 'Mountainy Pond')[0]).toEqual([INACTIVE_LAKES_LABEL, ['Mountainy Pond']]);
    expect(laid(found, 'mountainy pond')[1]).toEqual([
      OTHER_LAKES_LABEL,
      ['Mountain Pond', 'Mountain Pond'],
    ]);
  });

  const at = (lat: number) => ({ centroid: { lat, lng: -74 } });
  it('puts the nearest first among lakes that match alike, and leaves a guess where it was', () => {
    const near = [{ lat: 44.4, lng: -74 }];
    const found = [
      hit('Square Pond', { ...at(41), towns: ['Far'] }),
      hit('Square Pond', { towns: ['Unknown'] }),
      hit('Square Pond', { ...at(44.5), towns: ['Near'] }),
    ];
    expect(nearestLakesFirst(found, 'square pond', near).map((h) => h.towns?.[0])).toEqual([
      'Near',
      'Far',
      'Unknown',
    ]);
    // A match in part is never over a whole one for being near.
    expect(
      laid([found[0] as LakeHitListed, hit('Square Pond North', at(44.4))], 'square pond', near),
    ).toEqual([[null, ['Square Pond', 'Square Pond North']]]);
    const guesses = [hit('Heron Marsh', at(41)), hit('Osgood Pond', at(44.4))];
    expect(laid(guesses, 'osgud marshes', near)).toEqual([[null, ['Heron Marsh', 'Osgood Pond']]]);
  });

  it('holds for any page (property)', () => {
    const names = [
      'Mountain Pond',
      'Upper Saint Regis Lake',
      'Saint Regis Pond',
      'Pond',
      'Mount Hope',
    ];
    const listed = fc.record({
      kind: fc.constantFrom('body' as const, 'subArea' as const),
      name: fc.constantFrom(...names),
      aliases: fc.array(fc.constantFrom(...names), { maxLength: 2 }),
      states: fc.constant(['NY']),
      towns: fc.array(fc.constantFrom('Brighton', 'St. Armand', 'Santa Clara'), { maxLength: 2 }),
      inactive: fc.boolean(),
      centroid: fc.record({
        lat: fc.double({ min: 41, max: 47, noNaN: true }),
        lng: fc.double({ min: -79, max: -67, noNaN: true }),
      }),
    });
    const terms = fc.constantFrom(
      'Mountain Pond',
      'upper st. regis lake',
      'Saint Regis',
      'pond',
      'Mt Hope Brighton',
      'mountain pond saint armand',
      'reg',
    );
    fc.assert(
      fc.property(
        fc.array(listed, { maxLength: 20 }),
        terms,
        fc.array(
          listed.map((l) => l.centroid),
          { maxLength: 3 },
        ),
        (hits, term, near) => {
          const nearest = nearestLakesFirst(hits, term, near);
          const sections = lakeHitSections(nearest, term);
          const rows = sections.flatMap((s) => s.hits);
          // Every one found is there once, under the word for its standing.
          expect(new Set(rows)).toEqual(new Set(hits));
          expect(rows).toHaveLength(hits.length);
          for (const s of sections) {
            expect(s.hits.every((h) => h.inactive === s.inactive)).toBe(true);
            expect(s.inactive).toBe(s.label?.toLowerCase().includes('inactive') ?? false);
          }
          expect(new Set(sections.map((s) => s.label)).size).toBe(sections.length);
          // A lake whose name is all that was typed is never under one it isn't the name of.
          const match = lakeMatcher(term);
          const is = rows.map(
            (h) => match({ ...h, names: [h.name, ...h.aliases], townsKnown: true }).closeness === 0,
          );
          expect(is.lastIndexOf(true)).toBeLessThan(
            is.includes(false) && is.includes(true) ? is.indexOf(false) : rows.length,
          );
          // Among those of one section, the nearest leads.
          if (near.length > 0) {
            const away = rows
              .filter((h, i) => is[i] && !h.inactive && h.kind === 'body')
              .map((h) => Math.min(...near.map((n) => haversineMeters(n, h.centroid))));
            expect(away).toEqual([...away].sort((a, b) => a - b));
          }
        },
      ),
      { numRuns: 500 },
    );
  });
});
