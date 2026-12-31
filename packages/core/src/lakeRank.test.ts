import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type LakeCandidate, matchedAliasOf, placeAsks, placeReads, rankLakes } from './lakeRank';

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

describe('which town was meant', () => {
  const dormant = { inactive: true };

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
