import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type LakeCandidate, matchedAliasOf, placeAsks, rankLakes } from './lakeRank';

type Row = LakeCandidate<string>;
/** A lake called what its key says before the slash ("Silver Lake/Barnard"), in the towns given. */
const lake = (
  hit: string,
  states: string[],
  towns: string[] | undefined,
  more: Partial<Row> = {},
): Row => ({
  hit,
  names: [hit.split('/')[0] as string],
  states,
  towns: towns ?? [],
  townsKnown: towns !== undefined,
  areaSqM: 1_000,
  ...more,
});

const SILVERS = [
  lake('Silver Lake/Wilmington', ['MA'], ['Wilmington'], { areaSqM: 9_000 }),
  lake('Silver Lake/Perry', ['NY'], ['Castile', 'Perry'], { areaSqM: 8_000 }),
  lake('Silver Lake/Madison', ['NH'], ['Madison'], { areaSqM: 7_000 }),
  lake('Silver Lake/Leicester', ['VT'], ['Leicester', 'Salisbury'], { areaSqM: 600 }),
  lake('Silver Lake/Barnard', ['VT'], ['Barnard'], { areaSqM: 500 }),
];
const OTHERS = [
  lake('Broad Lake', ['NY'], ['Webb'], { areaSqM: 90_000 }),
  lake('Silver Pug Lake', ['ME'], ['Jackman'], { areaSqM: 90_000 }),
  lake('Barnard Pond', ['ME'], ['Eustis'], { areaSqM: 90_000 }),
  lake('Fern Lake', ['VT'], ['Leicester'], { areaSqM: 700 }),
  lake('Pleasant Lake', ['NH'], ['New London'], { areaSqM: 700 }),
];
const ALL = [...OTHERS, ...SILVERS];
const rank = (term: string, rows: readonly Row[] = ALL, max = 6) => rankLakes(rows, term, max);

describe('a name with its town', () => {
  it.each([
    'Silver Lake Barnard',
    'Barnard Silver Lake',
    'silver lake, barnard vt',
    'Silver Lake Barn',
    'silver barnard',
  ])('%s is the one there, and no other', (term) => {
    expect(rank(term)).toEqual(['Silver Lake/Barnard']);
  });

  it('a state narrows it as a town does', () => {
    expect(rank('Silver Lake VT')).toEqual(['Silver Lake/Leicester', 'Silver Lake/Barnard']);
    expect(rank('New Hampshire Silver Lake')).toEqual(['Silver Lake/Madison']);
  });

  it('with none there, the lakes of the name, then the ones it’s part of, and no strangers', () => {
    expect(rank('Silver Lake Rochester')).toEqual([
      'Silver Lake/Wilmington',
      'Silver Lake/Perry',
      'Silver Lake/Madison',
      'Silver Lake/Leicester',
      'Silver Lake/Barnard',
      'Silver Pug Lake',
    ]);
  });

  it('one whose towns aren’t known is under a proven match and over the ones elsewhere', () => {
    const unsure = lake('Silver Lake/unsure', ['VT'], undefined);
    const rows = [unsure, ...ALL];
    expect(rank('Silver Lake Barnard', rows)).toEqual([
      'Silver Lake/Barnard',
      'Silver Lake/unsure',
    ]);
    expect(rank('Silver Lake Rochester', rows)[0]).toBe('Silver Lake/unsure');
    // Its state is known, and rules it out.
    expect(rank('Silver Lake Rochester NH', rows)[0]).toBe('Silver Lake/Wilmington');
    expect(rank('Silver Lake NH', rows)).toEqual(['Silver Lake/Madison']);
  });

  it('nothing found by the name part leaves the index’s guesses, in its order', () => {
    expect(rank('Sliver Lake Hartland', [ALL[0] as Row, ALL[3] as Row])).toEqual([
      'Broad Lake',
      'Fern Lake',
    ]);
  });

  it('a word half typed is no whole name with a place', () => {
    const rows = [lake('Newfound Lake', ['NH'], ['Bristol']), lake('New Pond', ['ME'], ['Lyman'])];
    expect(rank('New Pond Dover', rows)).toEqual(['New Pond']);
    expect(rank('Dover Newf', rows)).toEqual(['Newfound Lake']);
  });
});

describe('a name with its county', () => {
  const inCounty = (hit: string, town: string, county: string, areaSqM: number) =>
    lake(hit, ['ME'], [town], { counties: [`${county} County`], areaSqM });
  const LONGS = [
    lake('Long Pond/Belgrade', ['ME'], ['Belgrade', 'Rome', 'Mount Vernon'], {
      counties: ['Kennebec County'],
      areaSqM: 9_000,
    }),
    inCounty('Long Pond/Windsor', 'Windsor', 'Kennebec', 500),
    inCounty('Long Pond/Denmark', 'Denmark', 'Oxford', 8_000),
    inCounty('Long Pond/Oxford', 'Oxford', 'Oxford', 300),
    inCounty('Long Pond/Lincoln', 'Lincoln', 'Penobscot', 7_000),
    inCounty('Great Pond/Belgrade', 'Belgrade', 'Kennebec', 90_000),
  ];
  const long = (term: string, rows: readonly Row[] = LONGS) => rank(term, rows, 8);

  it.each([
    'Long Pond Kennebec',
    'long pond kennebec county',
    'Kennebec County Long Pond',
    'long pond, kennebec me',
    'Long Pond Kennebec Co',
    'long pond kenne',
  ])('%s is the ones in that county, and no other', (term) => {
    expect(long(term)).toEqual(['Long Pond/Belgrade', 'Long Pond/Windsor']);
  });

  it('the one in the town of that name comes before the ones in the county of it', () => {
    // The smaller, and first: it is in the town typed.
    expect(long('Long Pond Oxford')).toEqual(['Long Pond/Oxford', 'Long Pond/Denmark']);
    // "County" says which was meant: both are in it, so the larger leads.
    expect(long('Oxford County Long Pond')).toEqual(['Long Pond/Denmark', 'Long Pond/Oxford']);
  });

  it('the word "county", whole or half typed, places no lake by itself', () => {
    const rows = [
      ...LONGS,
      lake('Long Pond/Colchester', ['VT'], ['Colchester'], { counties: ['Chittenden County'] }),
      lake('Long Pond/Errol', ['NH'], ['Errol'], { counties: ['Coos County'], areaSqM: 90_000 }),
    ];
    // On the way to Colchester: the town, then the county that starts so, and no pond for having one.
    expect(long('Long Pond Co', rows)).toEqual(['Long Pond/Colchester', 'Long Pond/Errol']);
    // Every Long Pond, as with any place none of them is in.
    expect(long('Long Pond County')).toEqual(long('Long Pond Rochester'));
    expect(long('Long Pond County')).toHaveLength(5);
  });

  it('a county alone finds nothing by place, as a state alone', () => {
    const offered = LONGS.map((row) => ({ ...row, placeOnly: true }));
    for (const term of ['Kennebec', 'Kennebec County', 'kennebec me']) {
      expect(long(term, offered)).toEqual([]);
    }
  });

  it('one whose counties aren’t on file stays when a county was typed, and only then', () => {
    const before = lake('Long Pond/Sidney', ['ME'], ['Sidney'], {
      counties: [],
      countiesKnown: false,
      areaSqM: 90_000,
    });
    const away = lake('Long Pond/Lempster', ['NH'], ['Lempster'], {
      counties: [],
      countiesKnown: false,
    });
    const rows = [before, away, ...LONGS];
    // Under the proven ones, though it is the largest; its towns rule it out of no county.
    expect(long('Long Pond Kennebec', rows)).toEqual([
      'Long Pond/Belgrade',
      'Long Pond/Windsor',
      'Long Pond/Sidney',
      'Long Pond/Lempster',
    ]);
    // Its state is known, and still rules it out.
    expect(long('Long Pond Kennebec ME', rows)).toEqual([
      'Long Pond/Belgrade',
      'Long Pond/Windsor',
      'Long Pond/Sidney',
    ]);
    // A town was typed: its towns are known, and it isn't in that one.
    expect(long('Long Pond Lincoln', rows)).toEqual(['Long Pond/Lincoln']);
  });

  it('part of a name with its county is found, under a whole name with it', () => {
    const rows = [...LONGS, inCounty('Little Long Pond', 'Augusta', 'Kennebec', 90_000)];
    expect(long('Long Pond Kennebec', rows)).toEqual([
      'Long Pond/Belgrade',
      'Long Pond/Windsor',
      'Little Long Pond',
    ]);
  });
});

describe('a town alone', () => {
  it('its lakes come before one only named for it, larger first', () => {
    expect(rank('Leicester')).toEqual(['Fern Lake', 'Silver Lake/Leicester']);
    expect(rank('Barnard')).toEqual(['Silver Lake/Barnard', 'Barnard Pond']);
    expect(rank('New London')).toEqual(['Pleasant Lake']);
    expect(rank('Barnard, VT')).toEqual(['Silver Lake/Barnard']);
  });

  it('one there and named for it leads', () => {
    const rows = [...ALL, lake('Little Barnard Pond', ['VT'], ['Barnard'], { areaSqM: 1 })];
    expect(rank('barnard', rows)).toEqual([
      'Little Barnard Pond',
      'Silver Lake/Barnard',
      'Barnard Pond',
    ]);
  });

  it('half typed, the names lead', () => {
    expect(rank('Barnar').slice(0, 2)).toEqual(['Barnard Pond', 'Silver Lake/Barnard']);
  });

  it('a lake whose whole name was typed comes before the town of that name', () => {
    const rows = [
      lake('Clear Pond', ['NY'], ['Long Lake'], { areaSqM: 90_000 }),
      lake('Long Lake', ['ME'], ['Naples']),
      lake('Long Lake Outlet', ['ME'], ['Naples']),
    ];
    expect(rank('Long Lake', rows)).toEqual(['Long Lake', 'Clear Pond', 'Long Lake Outlet']);
  });

  it('is typed without what tells it from its namesake', () => {
    const rows = [
      lake('Mud Pond', ['NY'], ['Plattsburgh (city)']),
      lake('Plattsburgh Reservoir', ['NY'], ['Saranac']),
    ];
    expect(rank('Plattsburgh', rows)).toEqual(['Mud Pond', 'Plattsburgh Reservoir']);
  });

  it('with many lakes, it leaves room for the ones named like it', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      lake(`Pond ${i}`, ['ME'], ['Crystal'], { areaSqM: 9_000 }),
    );
    const named = ['a', 'b', 'c'].map((k) => lake(`Crystal Lake/${k}`, ['NH'], ['Eaton']));
    const page = rank('Crystal', [...named, ...many], 8);
    expect(page.filter((h) => h.startsWith('Pond'))).toHaveLength(6);
    expect(page.slice(6)).toEqual(['Crystal Lake/a', 'Crystal Lake/b']);
  });

  it('a state alone finds nothing by place', () => {
    const rows = ALL.map((r) => ({ ...r, placeOnly: true }));
    expect(rank('Vermont', rows)).toEqual([]);
  });
});

describe('bays and dormant lakes', () => {
  it('a bay typed with its lake’s town is found, though its own towns aren’t known', () => {
    const rows = [lake('Hidden Bay', ['VT'], undefined, { bay: true }), ...ALL];
    expect(rank('Hidden Bay Colchester', rows)).toEqual(['Hidden Bay']);
  });

  it('a dormant lake that may be in the town comes under the live one that is', () => {
    const rows = [lake('Silver Lake/dormant', ['VT'], undefined, { inactive: true }), ...ALL];
    expect(rank('Silver Lake Barnard', rows)).toEqual([
      'Silver Lake/Barnard',
      'Silver Lake/dormant',
    ]);
  });
});

describe('the page', () => {
  it('is never longer than asked, holds each lake once, and only lakes it was given', () => {
    const word = fc.constantFrom('silver', 'lake', 'pond', 'barnard', 'new', 'london', 'vt', 'l');
    const phrase = fc.array(word, { minLength: 1, maxLength: 4 }).map((w) => w.join(' '));
    const row = fc.record({
      names: fc.array(phrase, { minLength: 1, maxLength: 3 }),
      states: fc.subarray(['VT', 'NH', 'NY']),
      towns: fc.array(phrase, { maxLength: 3 }),
      townsKnown: fc.boolean(),
      counties: fc.array(phrase, { maxLength: 2 }),
      countiesKnown: fc.boolean(),
      bay: fc.boolean(),
      inactive: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(row, { maxLength: 40 }), phrase, fc.nat(20), (rows, term, max) => {
        const page = rankLakes(
          rows.map((r, hit) => ({ ...r, hit })),
          term,
          max,
        );
        expect(page.length).toBeLessThanOrEqual(max);
        expect(new Set(page).size).toBe(page.length);
        for (const hit of page) expect(rows[hit]).toBeDefined();
      }),
    );
  });
});

describe('matchedAliasOf', () => {
  const where = { states: ['NH'], towns: ['Tuftonboro'], townsKnown: true };
  it('the other name, when it matches closer than the shown one', () => {
    const names = ['Mirror Lake', 'Glass Pond'];
    expect(matchedAliasOf(names, where, 'Glass Pond')).toBe('Glass Pond');
    expect(matchedAliasOf(names, where, 'Glass Pond Tuftonboro')).toBe('Glass Pond');
    expect(matchedAliasOf(['Spruce Lake', 'Spruce Hollow'], where, 'Spruce Hollow')).toBe(
      'Spruce Hollow',
    );
  });
  it('none when the shown name matches, only its town does, or nothing does', () => {
    const names = ['Mirror Lake', 'Mirror Pond'];
    expect(matchedAliasOf(names, where, 'Mirror')).toBeUndefined();
    expect(matchedAliasOf(names, where, 'Tuftonboro')).toBeUndefined();
    expect(matchedAliasOf(names, where, 'Glass Pond')).toBeUndefined();
    expect(matchedAliasOf([], where, 'Glass Pond')).toBeUndefined();
  });
});

describe('matchedAliasOf, by a county', () => {
  it('the other name, typed with the county the lake is in', () => {
    const where = {
      states: ['NH'],
      towns: ['Tuftonboro'],
      townsKnown: true,
      counties: ['Carroll County'],
    };
    const names = ['Mirror Lake', 'Glass Pond'];
    expect(matchedAliasOf(names, where, 'Glass Pond Carroll')).toBe('Glass Pond');
    expect(matchedAliasOf(names, where, 'Glass Pond Carroll County')).toBe('Glass Pond');
    expect(matchedAliasOf(names, where, 'Mirror Lake Carroll')).toBeUndefined();
  });
});

describe('placeAsks', () => {
  it.each([
    ['Silver Lake Barnard', ['barnard', 'silver']],
    ['Silver Lake Barnard VT', ['barnard', 'silver']],
    ['NH Pleasant Lake New London', ['new london', 'pleasant']],
    ['New London Pleasant Lake', ['new london']],
    ['Fairlee Lake Morey', ['morey', 'fairlee']],
    ['Lake Morey Fairlee', ['fairlee']],
    // A name on its own, or nothing to tell the parts apart by.
    ['Silver Lake', []],
    ['Lake Morey', []],
    ['Pleasant Lake New Hampshire', []],
    ['New London', []],
    ['Vermont', []],
    // One letter is no town yet.
    ['Silver Lake B', []],
  ])('%s', (term, asks) => {
    expect(placeAsks(term)).toEqual(asks);
  });
});
