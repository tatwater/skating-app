/**
 * Contested as water: the dissents our own name rule raised (B01-7b, D330; founder, 2026-11-28:
 * "B", fix the rule; then "C, might as well settle all that we can as part of the process, right?").
 *
 * Table-driven over **the real rows** — the 20 bodies campaign `n7-4-20261128` queued as
 * `class-dissent`, with their catalogs' claims and refusals as stored, and the OSM name the name rule
 * refused — plus the settled families the rule must not disturb. Every outcome is named, so a change
 * to the rule moves a row here before it moves one on dev.
 */

import {
  CLAIM_SOURCES,
  nameDropWord,
  settledClassDissent,
  WATER_BODY_CLASSES,
  type WaterBodyClass,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { basisOf } from './masterList';
import { classDissentSettled, type RefusalEvidence, settledNameDrop } from './mergeRules';

type Claim = { source: 'osm' | 'nhd' | '3dhp'; value: WaterBodyClass };

const federal = (value: WaterBodyClass = 'lakePond'): Claim[] => [
  { source: 'nhd', value },
  { source: '3dhp', value },
];

/** OSM's copy refused by our name rule: its plain tag, with the word its name matched. */
const byName = (osmName: string): RefusalEvidence => {
  const word = nameDropWord(osmName);
  return { token: 'osm:natural=water', basis: 'name', ...(word !== undefined ? { word } : {}) };
};
const tidalflat: RefusalEvidence = { token: 'osm:wetland=tidalflat', basis: 'catalog' };

/**
 * The 20 bodies, as n7-4 stored them (`contested-rows.md`, the read-back): the body's name, the OSM
 * name the rule refused, the class claims and refusals, and the outcome under D330.
 */
const REAL_ROWS: {
  body: string;
  osmName: string;
  word: string;
  claims: Claim[];
  extra?: RefusalEvidence[];
  settled: boolean;
  why: string;
}[] = [
  {
    body: 'Big Parker Pit',
    osmName: 'Big Parker Pit',
    word: 'pit',
    claims: federal(),
    settled: true,
    why: 'a pit: still form',
  },
  {
    body: 'Borrow Pit',
    osmName: 'Borrow Pit',
    word: 'pit',
    claims: federal(),
    settled: true,
    why: 'a pit: still form',
  },
  {
    body: 'Lower Pit',
    osmName: 'Lower Pit',
    word: 'pit',
    claims: federal(),
    settled: true,
    why: 'a pit: still form',
  },
  {
    body: 'The Ore Pit',
    osmName: 'The Ore Pit',
    word: 'pit',
    claims: federal(),
    settled: true,
    why: 'a pit: still form',
  },
  {
    body: 'Morey Hole',
    osmName: 'Morey Hole',
    word: 'hole',
    claims: federal(),
    settled: true,
    why: 'a hole: still form',
  },
  {
    body: 'Pug Hole',
    osmName: 'Pug Hole',
    word: 'hole',
    claims: federal(),
    settled: true,
    why: 'a hole: still form',
  },
  {
    body: 'Scuttle Hole',
    osmName: 'Scuttle Hole',
    word: 'hole',
    claims: federal(),
    settled: true,
    why: 'a hole: still form',
  },
  {
    body: 'Naukeag Pool',
    osmName: 'Naukeag Pool',
    word: 'pool',
    claims: federal(),
    settled: true,
    why: 'a pool: still form',
  },
  {
    body: 'Poplar Pool',
    osmName: 'Poplar Pool',
    word: 'pool',
    claims: federal(),
    settled: true,
    why: 'a pool: still form',
  },
  {
    body: 'Bearhole Reservoir',
    osmName: 'Bear Hole Resevoir',
    word: 'hole',
    claims: federal('reservoir'),
    settled: true,
    why: 'OSM’s typo defeats the reservoir rule; a hole, and the body goes by a reservoir name',
  },
  {
    body: 'Bennett Pond',
    osmName: 'Bennett Brook',
    word: 'brook',
    claims: federal(),
    settled: true,
    why: 'the brook is a losing spelling — the body goes by a pond name (Name conflicts has it)',
  },
  {
    body: 'Snake Pond',
    osmName: 'Twitchell Creek',
    word: 'creek',
    claims: federal(),
    settled: true,
    why: 'the creek is a losing spelling — the body goes by a pond name (Name conflicts has it)',
  },
  {
    body: 'Little River',
    osmName: 'Little River',
    word: 'river',
    claims: federal(),
    settled: true,
    why: 'a river name against two federal lakes: settled by the ruling (C)',
  },
  {
    body: 'Davidson Brook',
    osmName: 'Davidson Brook',
    word: 'brook',
    claims: federal(),
    settled: true,
    why: 'a brook name against two federal lakes: settled (C)',
  },
  {
    body: 'Nulhedus Stream',
    osmName: 'Nulhedus Stream',
    word: 'stream',
    claims: federal(),
    settled: true,
    why: 'a stream name against two federal lakes: settled (C)',
  },
  {
    body: 'Wastewater Treatment Basin',
    osmName: 'Wastewater Treatment Basin',
    word: 'wastewater',
    claims: federal(),
    settled: true,
    why: 'a built name against two federal lakes: settled (C) — dormant',
  },
  {
    body: 'Canal Basin Park',
    osmName: 'Canal Basin Park',
    word: 'canal',
    claims: federal(),
    settled: true,
    why: 'a canal name against two federal lakes: settled (C)',
  },
  {
    body: 'North Basin',
    osmName: 'North Basin',
    word: 'basin',
    claims: federal(),
    settled: true,
    why: 'a basin name against two federal lakes: settled (C)',
  },
  {
    body: 'May’s Point Pool',
    osmName: 'May’s Point Pool',
    word: 'pool',
    claims: federal(),
    extra: [tidalflat],
    settled: false,
    why: 'the pool settles; OSM’s inland tidal flat is a catalog refusal no family settles',
  },
];

describe('the 20 bodies n7-4 queued as class-dissent, under D330', () => {
  it.each(REAL_ROWS)('$body — settled: $settled ($why)', (row) => {
    const refusal = byName(row.osmName);
    expect(refusal.word).toBe(row.word);
    const refusals = [refusal, ...(row.extra ?? [])];
    expect(classDissentSettled({ refusals, classClaims: row.claims })).toBe(row.settled);
    // Every one of them was raised before D330: none was settled by the families.
    expect(settledClassDissent(refusals.map((r) => r.token))).toBe(false);
  });

  it('Gem Lake stays raised: an absorbed OSM copy tagged tidal flat inland is a catalog’s claim', () => {
    expect(
      classDissentSettled({
        refusals: [tidalflat],
        classClaims: [{ source: 'osm', value: 'lakePond' }, ...federal()],
      }),
    ).toBe(false);
  });

  it('settles 18 of the 20, and leaves the two inland tidal flats a question', () => {
    expect(REAL_ROWS.filter((r) => r.settled)).toHaveLength(18);
    expect(REAL_ROWS.filter((r) => !r.settled).map((r) => r.body)).toEqual(['May’s Point Pool']); // + Gem Lake, above
  });
});

describe('settledNameDrop: the catalogs must agree it is still water', () => {
  const pit = byName('Big Parker Pit');

  it('needs both NHD and 3DHP — one present and the other silent stays a question', () => {
    expect(
      settledNameDrop({
        refusal: pit,
        classClaims: [{ source: 'nhd', value: 'lakePond' }],
      }),
    ).toBe(false);
    expect(
      settledNameDrop({
        refusal: pit,
        classClaims: [{ source: '3dhp', value: 'lakePond' }],
      }),
    ).toBe(false);
    expect(settledNameDrop({ refusal: pit, classClaims: [] })).toBe(false);
  });

  it('refuses when any catalog says something other than lake/pond or reservoir', () => {
    for (const odd of ['wetland', 'river', 'bay', 'unclassified'] as WaterBodyClass[]) {
      expect(
        settledNameDrop({
          refusal: pit,
          classClaims: [...federal(), { source: 'osm', value: odd }],
        }),
      ).toBe(false);
    }
    expect(
      settledNameDrop({
        refusal: pit,
        classClaims: federal('wetland'),
      }),
    ).toBe(false);
  });

  it('never settles a catalog’s own refusal — the families triage those', () => {
    expect(
      settledNameDrop({
        refusal: { token: 'osm:water=wastewater', basis: 'catalog' },
        classClaims: federal(),
      }),
    ).toBe(false);
  });

  it('settles whatever the word, a name refusal with or without one (the ruling, C)', () => {
    for (const word of ['pit', 'river', 'wastewater', 'basin', undefined]) {
      const refusal: RefusalEvidence = {
        token: 'osm:natural=water',
        basis: 'name',
        ...(word ? { word } : {}),
      };
      expect(settledNameDrop({ refusal, classClaims: federal() })).toBe(true);
      expect(settledNameDrop({ refusal, classClaims: federal('reservoir') })).toBe(true);
    }
  });
});

describe('the 242 dissents the families settled stay settled', () => {
  // Every token family the n7-4 read-back counted among the silently settled (`contested-rows.md`).
  const SETTLED_TOKENS = [
    'osm:water=river',
    '3dhp:featuretype=1',
    'nhd:fcode=43612',
    'osm:water=basin',
    'osm:water=wastewater',
    'osm:water=stream',
    'nhd:fcode=43625',
    'nhd:fcode=43624',
    'nhd:fcode=43626',
    'nhd:fcode=43609',
    'nhd:fcode=43606',
    'osm:water=penniman_basin~',
    'osm:water=canal',
    'osm:water=reflecting_pool',
    'osm:water=creek',
  ];

  it.each(SETTLED_TOKENS)('%s still settles, however the body is classed', (token) => {
    for (const classClaims of [federal(), [{ source: 'osm' as const, value: 'river' as const }]]) {
      expect(classDissentSettled({ refusals: [{ token, basis: 'catalog' }], classClaims })).toBe(
        true,
      );
    }
  });

  it('no refusals is no dissent at all', () => {
    expect(classDissentSettled({ refusals: [], classClaims: federal() })).toBe(false);
  });
});

describe('D330 settles more, never less (fast-check)', () => {
  const classes: WaterBodyClass[] = [
    'lakePond',
    'reservoir',
    'wetland',
    'river',
    'bay',
    'unclassified',
  ];
  const tokenArb = fc.constantFrom(
    'osm:natural=water',
    'osm:water=river',
    'osm:wetland=tidalflat',
    'nhd:fcode=43612',
    '3dhp:featuretype=1',
    'osm:water=foo?',
  );
  const refusalArb: fc.Arbitrary<RefusalEvidence> = fc.oneof(
    tokenArb.map((token) => ({ token, basis: 'catalog' as const })),
    fc
      .tuple(
        tokenArb,
        fc.constantFrom('pit', 'hole', 'pool', 'river', 'brook', 'basin', 'treatment', undefined),
      )
      .map(([token, word]) => ({ token, basis: 'name' as const, ...(word ? { word } : {}) })),
  );
  const claimArb = fc.record({
    source: fc.constantFrom('osm' as const, 'nhd' as const, '3dhp' as const),
    value: fc.constantFrom(...classes),
  });
  it('every dissent the families settle, D330 settles too', () => {
    fc.assert(
      fc.property(
        fc.array(refusalArb, { minLength: 1, maxLength: 4 }),
        fc.array(claimArb, { maxLength: 4 }),
        (refusals, classClaims) => {
          if (settledClassDissent(refusals.map((r) => r.token))) {
            expect(classDissentSettled({ refusals, classClaims })).toBe(true);
          }
        },
      ),
    );
  });

  it('a catalog-only refusal set is settled exactly as the families settle it', () => {
    fc.assert(
      fc.property(
        fc.array(tokenArb, { minLength: 1, maxLength: 4 }),
        fc.array(claimArb, { maxLength: 4 }),
        (tokens, classClaims) => {
          const refusals = tokens.map((token) => ({ token, basis: 'catalog' as const }));
          expect(classDissentSettled({ refusals, classClaims })).toBe(settledClassDissent(tokens));
        },
      ),
    );
  });

  it('a name refusal settles exactly when NHD and 3DHP both class it and every claim is still water', () => {
    fc.assert(
      fc.property(refusalArb, fc.array(claimArb, { maxLength: 4 }), (refusal, classClaims) => {
        const sources = new Set(classClaims.map((c) => c.source));
        const allStill = classClaims.every(
          (c) => c.value === 'lakePond' || c.value === 'reservoir',
        );
        const want =
          refusal.basis === 'name' && sources.has('nhd') && sources.has('3dhp') && allStill;
        expect(settledNameDrop({ refusal, classClaims })).toBe(want);
      }),
    );
  });
});

describe('the boundary: a federal catalog absent or saying anything but still water never settles', () => {
  // Over every claim source and every class the corpus knows, not the sample above.
  const claimArb = fc.record({
    source: fc.constantFrom(...CLAIM_SOURCES),
    value: fc.constantFrom(...WATER_BODY_CLASSES),
  });
  const nameRefusal: RefusalEvidence = { token: 'osm:natural=water', basis: 'name', word: 'pit' };
  const still = (v: WaterBodyClass) => v === 'lakePond' || v === 'reservoir';

  it('NHD or 3DHP absent: never settled, whatever the others say', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('nhd', '3dhp'),
        fc.array(claimArb, { maxLength: 6 }),
        (missing, claims) => {
          const classClaims = claims.filter((c) => c.source !== missing);
          expect(settledNameDrop({ refusal: nameRefusal, classClaims })).toBe(false);
          expect(classDissentSettled({ refusals: [nameRefusal], classClaims })).toBe(false);
        },
      ),
    );
  });

  it('a claim of anything but lake/pond or reservoir, from any catalog: never settled', () => {
    fc.assert(
      fc.property(
        fc.array(claimArb, { maxLength: 6 }),
        claimArb.filter((c) => !still(c.value)),
        (claims, odd) => {
          const classClaims = [
            { source: 'nhd' as const, value: 'lakePond' as const },
            { source: '3dhp' as const, value: 'lakePond' as const },
            ...claims,
            odd,
          ];
          expect(settledNameDrop({ refusal: nameRefusal, classClaims })).toBe(false);
        },
      ),
    );
  });
});

describe('basisOf: a refusal says what refused it', () => {
  it('names our rule and its word when the ladder dropped the feature by name', () => {
    expect(basisOf({ token: 'name:flowing-or-built', name: 'Big Parker Pit' })).toEqual({
      basis: 'name',
      word: 'pit',
    });
  });

  it('is the catalog’s otherwise', () => {
    expect(basisOf({ token: 'osm:water=river', name: 'Little River' })).toEqual({
      basis: 'catalog',
    });
  });

  it('keeps the basis without a word if the name no longer trips the rule', () => {
    expect(basisOf({ token: 'name:flowing-or-built', name: 'Mill Pond' })).toEqual({
      basis: 'name',
    });
  });
});

describe('nameDropWord', () => {
  it.each([
    ['Big Parker Pit', 'pit'],
    ['Wastewater Treatment Basin', 'wastewater'],
    ['Canal Basin Park', 'canal'],
    ['Bear Hole Resevoir', 'hole'],
    ['Twitchell Creek', 'creek'],
  ])('%s → %s', (name, word) => {
    expect(nameDropWord(name)).toBe(word);
  });

  it.each(['Basin Pond', 'Clay Pit Pond', 'Big Pond', '', 'Bearhole Reservoir'])(
    '%s → none (a keep-word wins, or no drop-word)',
    (name) => {
      expect(nameDropWord(name)).toBeUndefined();
    },
  );
});
