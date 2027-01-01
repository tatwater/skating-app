import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  inBothSpellings,
  type LakeCandidate,
  lakeMatcher,
  matchedAliasOf,
  placeAsks,
  placeReads,
  rankLakes,
} from './lakeRank';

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

  it('nor with its state, or as two words: neither is a name', () => {
    // Each has the letters of its state or its county in its name, and is no answer to them.
    const offered = [
      inCounty('Summer Pond', 'Augusta', 'Kennebec', 100),
      lake('Lost Pond', ['NY'], ['Fine'], { counties: ['St. Lawrence County'] }),
      lake('Star Lake', ['NY'], ['Fine'], { counties: ['St. Lawrence County'] }),
    ].map((row) => ({ ...row, placeOnly: true }));
    for (const term of [
      'Kennebec ME',
      'kennebec county me',
      'St Lawrence',
      'St. Lawrence County',
      'st lawrence ny',
    ]) {
      expect(long(term, offered)).toEqual([]);
    }
    // A name beside the county finds it, half typed or whole.
    expect(long('Kennebec Sum', offered)).toEqual(['Summer Pond']);
    expect(long('St Lawrence Star Lake', offered)).toEqual(['Star Lake']);
  });

  it('a word for water beside a county is no name, whole or half typed', () => {
    const rows = [
      inCounty('Lincoln Pond', 'Lincoln', 'Penobscot', 100),
      inCounty('Biscay Pond', 'Bremen', 'Lincoln', 90_000),
      inCounty('Pemaquid Pond', 'Waldoboro', 'Lincoln', 80_000),
      lake('Lake Champlain', ['NY', 'VT'], ['Burlington'], {
        counties: ['Grand Isle County'],
        areaSqM: 9e9,
      }),
      lake('Grand Lake', ['ME'], ['Danforth'], { counties: ['Washington County'] }),
    ];
    /** As the reads offer them: the one of that name by its name, the rest by their places only. */
    const offered = (named: string) =>
      rows.map((row) => ({ ...row, placeOnly: row.hit !== named }));
    // The pond of that name, and not the ponds of Lincoln County for being ponds.
    for (const term of ['Lincoln Pond', 'Lincoln Po', 'lincoln county pond', 'Pond Lincoln'])
      expect(long(term, offered('Lincoln Pond'))).toEqual(['Lincoln Pond']);
    expect(long('Grand Lake', offered('Grand Lake'))).toEqual(['Grand Lake']);
    // A name beside the county, with its word for water or without.
    expect(long('Lincoln Biscay', offered(''))).toEqual(['Biscay Pond']);
    expect(long('Pemaquid Pond Lincoln County', offered(''))).toEqual(['Pemaquid Pond']);
  });

  it('a state typed whole is that state, and the start of no other place', () => {
    const rows = [
      ...LONGS,
      lake('Long Pond/Plymouth', ['MA'], ['Plymouth'], { counties: ['Plymouth County'] }),
      lake('Long Pond/Henniker', ['NH'], ['Henniker'], { counties: ['Merrimack County'] }),
      lake('Long Pond/Eaton', ['NY'], ['Eaton'], { counties: ['Madison County'] }),
      lake('Long Pond/Madison', ['NH'], ['Madison'], { counties: ['Carroll County'] }),
    ];
    // Not Maine's, whose name "ma" starts, nor the ones in Madison, or in Madison County.
    expect(long('Long Pond MA', rows)).toEqual(['Long Pond/Plymouth']);
    // Not the one in Merrimack County.
    expect(long('Long Pond ME', rows)).toEqual([
      'Long Pond/Belgrade',
      'Long Pond/Denmark',
      'Long Pond/Lincoln',
      'Long Pond/Windsor',
      'Long Pond/Oxford',
    ]);
    // A letter more is a place half typed again: the town, then the county.
    expect(long('Long Pond Mad', rows)).toEqual(['Long Pond/Madison', 'Long Pond/Eaton']);
    expect(long('Long Pond Mer', rows)).toEqual(['Long Pond/Henniker']);
  });

  it('a town with its state finds no lake of a county of that name in another state', () => {
    // Each has "ma" in its name, and is in a Franklin County: neither is in Franklin, Massachusetts.
    const rows = [
      lake('Beaver Pond', ['MA'], ['Franklin'], { counties: ['Norfolk County'] }),
      lake('Mallard Pond', ['NY'], ['Santa Clara'], { counties: ['Franklin County'] }),
      lake('Thomas Lake', ['VT'], ['Sheldon'], { counties: ['Franklin County'] }),
    ].map((row, i) => ({ ...row, placeOnly: i > 0 }));
    expect(long('Franklin MA', rows)).toEqual(['Beaver Pond']);
    expect(long('Franklin, Massachusetts', rows)).toEqual(['Beaver Pond']);
    // A letter more is a name half typed, beside its county.
    expect(long('Franklin Mal', rows)).toEqual(['Mallard Pond']);
  });

  it('an active lake in the county typed comes before a dormant one placed by its state', () => {
    const rows = [
      lake('Long Pond/dormant', ['NY'], undefined, { inactive: true, areaSqM: 90_000 }),
      lake('Long Pond/Malone', ['NY'], ['Malone'], { areaSqM: 10 }),
      lake('Long Pond/Acton', ['ME'], ['Acton'], { counties: ['York County'] }),
    ];
    // The live one in York County, whose name is typed whole; then New York's, which "York" is only a
    // word of, the live one first.
    expect(long('Long Pond York', rows)).toEqual([
      'Long Pond/Acton',
      'Long Pond/Malone',
      'Long Pond/dormant',
    ]);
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

  it('nor is it hidden when the only lake found is in a town of the county’s name', () => {
    // The pond in the town of Oxford is found by its town. It is in Oxford County too, so what was
    // typed may be the county, and the pond in Denmark, whose counties aren't on file yet, may be in it.
    const oxford = LONGS.filter((row) => row.hit === 'Long Pond/Oxford');
    const denmark = lake('Long Pond/Denmark', ['ME'], ['Denmark'], {
      counties: [],
      countiesKnown: false,
      areaSqM: 8_000,
    });
    expect(long('Long Pond Oxford', [denmark, ...oxford])).toEqual([
      'Long Pond/Oxford',
      'Long Pond/Denmark',
    ]);
    // With the county's lakes all on file, the pond in another county is somewhere else.
    const lincoln = LONGS.filter((row) => row.hit === 'Long Pond/Lincoln');
    expect(long('Long Pond Oxford', [...lincoln, ...oxford])).toEqual(['Long Pond/Oxford']);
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

  it('with its state typed whole, it is the town in that state and no other', () => {
    const rows = [
      lake('Maranacook Lake', ['ME'], ['Winthrop'], { areaSqM: 9_000 }),
      lake('Lewis Lake', ['MA'], ['Winthrop'], { areaSqM: 10 }),
      lake('Dorrs Pond', ['NH'], ['Manchester'], { areaSqM: 9_000 }),
      lake('Dexter Pond', ['MA'], ['Manchester'], { areaSqM: 10 }),
    ];
    // "ma" starts Maine's name, and Manchester's: neither is Massachusetts.
    expect(rank('Winthrop MA', rows)).toEqual(['Lewis Lake']);
    expect(rank('Winthrop, Massachusetts', rows)).toEqual(['Lewis Lake']);
    expect(rank('Winthrop ME', rows)).toEqual(['Maranacook Lake']);
    expect(rank('Manchester MA', rows)).toEqual(['Dexter Pond']);
    // With no state, each of them.
    expect(rank('Winthrop', rows)).toEqual(['Maranacook Lake', 'Lewis Lake']);
    // A state typed alone may be the town named for it: Maine, New York.
    const maine = [...rows, lake('Finch Pond', ['NY'], ['Maine'])];
    expect(rank('Maine', maine)).toEqual(['Finch Pond']);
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

describe('which town was meant', () => {
  const dormant = { inactive: true };

  it('a county typed whole is a place typed whole, under a town of its name', () => {
    const oxford = { counties: ['Oxford County'], countiesKnown: true };
    const rows = [
      lake('Long Pond/Oxford', ['ME'], ['Oxford'], { areaSqM: 10, ...oxford }),
      lake('Long Pond/Oxford, dormant', ['ME'], ['Oxford'], { ...oxford, ...dormant }),
      lake('Long Pond/Denmark', ['ME'], ['Denmark'], oxford),
      lake('Upper Long Pond/Oxford', ['ME'], ['Oxford'], oxford),
      lake('Long Pond/Oxfordshire', ['ME'], ['Oxfordshire'], { counties: ['Kennebec County'] }),
    ];
    // The whole name leads, by its town and then by its county; a dormant one comes after both, and a
    // town that only starts so after every one of them.
    const page = [
      'Long Pond/Oxford',
      'Long Pond/Denmark',
      'Long Pond/Oxford, dormant',
      'Upper Long Pond/Oxford',
      'Long Pond/Oxfordshire',
    ];
    expect(rank('Long Pond Oxford', rows)).toEqual(page);
    expect(rank('Oxford ME Long Pond', rows)).toEqual(page);
    // Alone it is the town, and no lake for being in the county.
    expect(rank('Oxford', rows)).toEqual([
      'Upper Long Pond/Oxford',
      'Long Pond/Oxford',
      'Long Pond/Oxford, dormant',
      'Long Pond/Oxfordshire',
    ]);
  });

  it('one that only starts with what was typed comes after the lakes that are there', () => {
    const rows = [
      lake('Long Pond/Lincolnville', ['ME'], ['Lincolnville'], { areaSqM: 90_000 }),
      lake('Long Pond/Lincoln', ['ME'], ['Lincoln'], { areaSqM: 10, ...dormant }),
      lake('Little Long Pond/Lincoln', ['ME'], ['Lincoln'], dormant),
    ];
    expect(rank('Long Pond Lincoln', rows)).toEqual([
      'Long Pond/Lincoln',
      'Little Long Pond/Lincoln',
      'Long Pond/Lincolnville',
    ]);
  });

  it('a town whose name is in a state’s isn’t buried under that state’s lakes', () => {
    const newYork = Array.from({ length: 12 }, (_, i) =>
      lake(`Long Pond/${i}`, ['NY'], ['Webb'], { areaSqM: 90_000 }),
    );
    const there = lake('Long Pond/York', ['ME'], ['York'], { areaSqM: 10, ...dormant });
    const page = rank('Long Pond York', [...newYork, there]);
    expect(page[0]).toBe('Long Pond/York');
    expect(page).toHaveLength(6);
    // The state typed whole is the state.
    expect(rank('Long Pond New York', [...newYork, there])).not.toContain('Long Pond/York');
  });

  it('a town’s dormant lakes come before a live one only named like it, which keeps some room', () => {
    const rows = [
      ...Array.from({ length: 8 }, (_, i) =>
        lake(`York Lake/${i}`, ['MA'], ['New Marlborough'], { areaSqM: 90_000 }),
      ),
      ...Array.from({ length: 8 }, (_, i) => lake(`Pond ${i}`, ['ME'], ['York'], dormant)),
    ];
    const page = rank('York', rows, 8);
    expect(page.slice(0, 6)).toEqual([0, 1, 2, 3, 4, 5].map((i) => `Pond ${i}`));
    expect(page.slice(6)).toEqual(['York Lake/0', 'York Lake/1']);
  });

  it('whatever else was found, a lake of the name in the town leads (property)', () => {
    const NAMES = ['Mirror Lake', 'Long Pond', 'York Pond', 'Silver Lake', 'Lake Morey'];
    const TOWNS = [
      'Woodstock',
      'York',
      'Yorktown',
      'New London',
      'Lincoln',
      'Lincolnville',
      'Webb',
    ];
    const one = fc.record({
      name: fc.constantFrom(...NAMES),
      states: fc.subarray(['VT', 'NH', 'ME', 'MA', 'NY'], { minLength: 1, maxLength: 2 }),
      towns: fc.subarray(TOWNS, { minLength: 1, maxLength: 3 }),
      townsKnown: fc.boolean(),
      inactive: fc.boolean(),
      areaSqM: fc.nat(1e6),
    });
    fc.assert(
      fc.property(
        fc.array(one, { maxLength: 60 }),
        one,
        fc.nat(),
        fc.boolean(),
        fc.integer({ min: 2, max: 20 }),
        (others, meant, pick, townFirst, max) => {
          const town = meant.towns[pick % meant.towns.length] as string;
          const rows = [...others, { ...meant, townsKnown: true }].map((l) => ({
            ...l,
            towns: l.townsKnown ? l.towns : [],
            names: [l.name],
          }));
          const term = townFirst ? `${town} ${meant.name}` : `${meant.name} ${town}`;
          const [first] = rankLakes(
            rows.map((l) => ({ ...l, hit: l })),
            term,
            max,
          );
          expect(first?.names[0]).toBe(meant.name);
          expect(first?.towns).toContain(town);
        },
      ),
    );
  });
});

describe('placeReads', () => {
  const read = (term: string) =>
    placeReads(term).map(({ text, state }) => (state === null ? text : `${text} in ${state}`));
  it.each([
    ['Woodstock', ['woodstock']],
    ['Mirror Lake Woodstock', ['mirror lake woodstock', 'woodstock', 'mirror']],
    // The state is where to look.
    [
      'Mirror Lake Woodstock NH',
      ['mirror lake woodstock in NH', 'woodstock in NH', 'mirror in NH'],
    ],
    ['New Hampshire Pleasant Lake', ['pleasant lake in NH']],
    ['York, ME', ['york in ME']],
    // The word of a state's name, in the others too.
    ['York', ['york', 'york in VT', 'york in NH', 'york in ME', 'york in MA']],
    ['Hampshire', ['hampshire', ...['VT', 'ME', 'MA', 'NY'].map((s) => `hampshire in ${s}`)]],
    [
      'Lake Long York',
      ['lake long york', 'york', 'york in VT', 'york in NH', 'york in ME', 'york in MA'],
    ],
    // A state alone is no place to look for.
    ['New York', []],
    ['ny', []],
    ['Vermont', []],
    ['', []],
    ['—', []],
  ])('%s', (term, reads) => {
    expect(read(term)).toEqual(reads);
  });
});

describe('inBothSpellings', () => {
  it.each([
    ['Ft Pond', 'fort Ft Pond'],
    ['ft. pond', 'fort ft. pond'],
    ['Fort Pond', 'ft Fort Pond'],
    ['Mt Hope St. Albans', 'mount saint Mt Hope St. Albans'],
    ['Saint Regis', 'st Saint Regis'],
    // Nothing starts with these but the words they're short for.
    ['Ft', 'fort Ft'],
    ['Lake Mt', 'mount Lake Mt'],
    // Still being typed, this may be Stowe; with its period, or a space after it, it's Saint.
    ['Lake St', 'Lake St'],
    ['Lake St.', 'saint Lake St.'],
    ['st st', 'saint st st'],
    // Both are there already.
    ['Saint Pond St. Johnsbury', 'Saint Pond St. Johnsbury'],
    ['Mountain Pond', 'Mountain Pond'],
    ['First Pond', 'First Pond'],
    // A word every object in the language has, which a plain lookup would find.
    ['constructor', 'constructor'],
    ['', ''],
    ['—', '—'],
  ])('%s', (typed, asked) => {
    expect(inBothSpellings(typed)).toBe(asked);
  });

  it('keeps what was typed at the end, and adds no word past what the index reads (property)', () => {
    const word = fc.constantFrom('St.', 'Saint', 'mt', 'Mount', 'FT', 'fort', 'Pond', "Joe's");
    fc.assert(
      fc.property(fc.array(word, { maxLength: 20 }), (words) => {
        const typed = words.join(' ');
        const asked = inBothSpellings(typed);
        expect(asked.endsWith(typed)).toBe(true);
        const count = (text: string) => text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
        expect(count(asked)).toBeLessThanOrEqual(Math.max(16, count(typed)));
      }),
    );
  });
});

describe('a name typed whole', () => {
  // As on file: the largest is dormant, and OpenStreetMap has "Mountain Pond" for it too.
  const mountainy = lake('Mountainy Pond', ['ME'], ['Dedham'], {
    names: ['Mountainy Pond', 'Mountain Pond'],
    inactive: true,
    areaSqM: 2_940_000,
  });
  const mountains = ['Rangeley', 'Brassua'].map((town) =>
    lake(`Mountain Pond/${town}`, ['ME'], [town], { areaSqM: 900_000 }),
  );

  it('leads the ones it only shares words with, though they’re active and it isn’t', () => {
    expect(rank('Mountainy Pond', [...mountains, mountainy])[0]).toBe('Mountainy Pond');
    // Half typed it could be any of them, and the active ones lead.
    expect(rank('Mountain', [...mountains, mountainy]).at(-1)).toBe('Mountainy Pond');
  });

  it('is never under a name that only holds some of it (property)', () => {
    const word = fc.constantFrom('Fort', 'Ft.', 'Mountain', 'Mountainy', 'Long', 'Little', 'Hope');
    const name = fc
      .tuple(fc.array(word, { minLength: 1, maxLength: 3 }), fc.constantFrom('Pond', 'Lake'))
      .map(([words, water]) => [...words, water].join(' '));
    const any = fc.record({
      name,
      inactive: fc.boolean(),
      bay: fc.boolean(),
      areaSqM: fc.option(fc.integer({ min: 1, max: 1e9 }), { nil: undefined }),
    });
    fc.assert(
      fc.property(fc.array(any, { minLength: 1, maxLength: 10 }), fc.nat(), (found, pick) => {
        const rows = found.map(({ name: own, ...more }, i) =>
          lake(`${own}/${i}`, ['ME'], ['Dedham'], more),
        );
        const typed = (rows[pick % rows.length] as Row).names[0] as string;
        // All of what was typed, not a name with a place beside it: "Fort | Fort Pond".
        const whole = (row: Row) => lakeMatcher(typed)(row).closeness === 0;
        const order = rankLakes(
          rows.map((row) => ({ ...row, hit: row })),
          typed,
          20,
        ).map(whole);
        expect(order[0]).toBe(true);
        expect(
          order.indexOf(false) === -1 || !order.slice(order.indexOf(false)).includes(true),
        ).toBe(true);
      }),
    );
  });
});

describe('a word written short is the word in full', () => {
  // As they are on file: names mostly in full, towns mostly short.
  const upper = lake('Upper Saint Regis Lake', ['NY'], ['Santa Clara'], { inactive: true });
  const lower = lake('Lower Saint Regis Lake', ['NY'], ['Santa Clara'], { areaSqM: 9_000 });
  const inTown = lake('Stiles Pond', ['VT'], ['St. Johnsbury']);

  it('takes any word at all, "constructor" too', () => {
    expect(rank('constructor pond', [upper, inTown])).toContain('Stiles Pond');
  });

  it('makes the name typed the whole name, whichever way each is written', () => {
    for (const term of ['Upper St. Regis Lake', 'upper st regis lake', 'Upper Saint Regis Lake']) {
      expect(rank(term, [lower, upper])[0]).toBe('Upper Saint Regis Lake');
      expect(lakeMatcher(term)(upper)).toMatchObject({ whole: true, closeness: 0 });
      expect(lakeMatcher(term)(lower)).toMatchObject({ whole: false });
    }
    const joes = lake("Joe's Pond", ['VT'], ['West Danville'], { inactive: true });
    for (const term of ['joes pond', "Joe's Pond", 'joe’s pond'])
      expect(lakeMatcher(term)(joes).whole, term).toBe(true);
    const short = lake('St. Marys Pond', ['NY'], []);
    expect(lakeMatcher('Saint Marys Pond')(short).whole).toBe(true);
    for (const [typed, name] of [
      ['Mt. Hope Pond', 'Mount Hope Pond'],
      ['Fort Pond', 'Ft. Pond'],
    ] as const) {
      expect(lakeMatcher(typed)(lake(name, ['ME'], [])).whole).toBe(true);
    }
  });

  it('finds a town either way, alone and beside a name', () => {
    expect(rank('Saint Johnsbury', [upper, inTown])).toEqual(['Stiles Pond']);
    expect(rank('St. Johnsbury', [upper, inTown])).toEqual(['Stiles Pond']);
    expect(lakeMatcher('Stiles Pond Saint Johnsbury')(inTown)).toMatchObject({ whole: true });
  });

  it('is still the start of another word while it’s being typed', () => {
    const stone = lake('Stone Pond', ['NH'], []);
    expect(rank('st', [stone, upper]).sort()).toEqual(['Stone Pond', 'Upper Saint Regis Lake']);
    // Saint isn't Stone, whichever was meant.
    expect(lakeMatcher('Saint Pond')(stone).whole).toBe(false);
  });

  it('never tells two spellings of one name apart (property)', () => {
    const word = fc.constantFrom(
      ['St.', 'Saint'],
      ['Mt', 'Mount'],
      ['ft', 'Fort'],
      ['Regis', 'Regis'],
      ['Hope', 'Hope'],
      ['Pond', 'Pond'],
    );
    const said = fc.array(fc.tuple(word, fc.boolean(), fc.boolean()), {
      minLength: 1,
      maxLength: 5,
    });
    fc.assert(
      fc.property(said, (words) => {
        const typed = words.map(([w, short]) => w[short ? 0 : 1]).join(' ');
        const name = words.map(([w, , short]) => w[short ? 0 : 1]).join(' ');
        expect(lakeMatcher(typed)(lake(name, ['NY'], [])).closeness).toBe(0);
      }),
    );
  });
});
