import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { facetOf, pairFacetOf } from './corpusFacets';
import {
  boxIoU,
  DEDUP_REASONS,
  PAIR_FIELDS,
  PAIR_REASON_UNRECORDED,
  PAIR_REASON_WORDS,
  type PairFacts,
  pairDifferences,
  pairWhy,
} from './corpusPairs';
import { reviewEvidence, UNRECORDED_EVIDENCE } from './reviewEvidence';

/** D3: no word here may speak of the ice, its condition, or a prediction (the banned stems). */
const BANNED =
  /\bice\b|\bsafe|unsafe|skat(e)?able|good to go|all clear|predict|forecast|thick|thin\b|solid|frozen|freez|danger|hazard|risk|caution|warn/i;

const BOX = { minLat: 44, minLng: -72, maxLat: 44.1, maxLng: -71.9 };
const MOORE_A: PairFacts = {
  name: 'Moore Reservoir',
  type: 'reservoir',
  source: 'osm',
  externalId: 'osm/way/41925',
  place: 'Littleton NH',
  states: ['NH'],
  surfaceAreaSqM: 3052 * 4046.86,
  bbox: BOX,
};
const MOORE_B: PairFacts = {
  ...MOORE_A,
  source: 'nhd',
  externalId: 'nhd/3290011',
  place: 'Waterford VT',
  states: ['VT', 'NH'],
  surfaceAreaSqM: 3071 * 4046.86,
};

describe('pairDifferences (board 4.1’s What differs)', () => {
  it('reads the board’s Moore Reservoir: place and states differ, two catalogs’ ids never compared', () => {
    expect(pairDifferences(MOORE_A, MOORE_B)).toEqual(['place', 'states']);
  });

  it('a catalog publishing one water twice differs by its external id only', () => {
    const twin = { ...MOORE_A, externalId: 'osm/way/99' };
    expect(pairDifferences(MOORE_A, twin)).toEqual(['externalId']);
  });

  it('a name the reader takes for another, a class, an area past a tenth, an outline elsewhere', () => {
    const other: PairFacts = {
      ...MOORE_A,
      name: 'Eden Lake',
      type: 'lakePond',
      surfaceAreaSqM: (MOORE_A.surfaceAreaSqM as number) / 2,
      bbox: { minLat: 45, minLng: -71, maxLat: 45.1, maxLng: -70.9 },
    };
    expect(pairDifferences(MOORE_A, other)).toEqual(['name', 'cls', 'acres', 'outline']);
  });

  it('a skater’s drawing against a catalog differs by source', () => {
    expect(pairDifferences(MOORE_A, { ...MOORE_A, source: 'user', externalId: undefined })).toEqual(
      ['source'],
    );
  });

  it('a fact unknown on either side is no difference', () => {
    const bare: PairFacts = { name: 'Moore Reservoir', type: 'reservoir', source: 'osm' };
    expect(pairDifferences(MOORE_A, bare)).toEqual([]);
    expect(pairDifferences(bare, { ...bare, place: '', states: [] })).toEqual([]);
  });

  it('is symmetric, in board order, and never names a field twice', () => {
    const facts = fc.record({
      name: fc.constantFrom('Moore Reservoir', 'Lake Eden', 'Eden Lake', 'moore reservoir'),
      type: fc.constantFrom('reservoir', 'lakePond', 'bay'),
      source: fc.constantFrom('osm', 'nhd', '3dhp', 'user'),
      externalId: fc.option(fc.constantFrom('a', 'b'), { nil: undefined }),
      place: fc.option(fc.constantFrom('', 'Eden VT', 'eden vt', 'Newport VT'), { nil: undefined }),
      states: fc.option(fc.subarray(['VT', 'NH', 'vt']), { nil: undefined }),
      surfaceAreaSqM: fc.option(fc.double({ min: 0, max: 1e8, noNaN: true }), { nil: undefined }),
    });
    fc.assert(
      fc.property(facts, facts, (a, b) => {
        const ab = pairDifferences(a, b);
        expect(pairDifferences(b, a)).toEqual(ab);
        expect(ab).toEqual(PAIR_FIELDS.filter((f) => ab.includes(f)));
        expect(pairDifferences(a, a)).toEqual([]);
      }),
    );
  });

  it('measures boxes by intersection over union', () => {
    expect(boxIoU(BOX, BOX)).toBe(1);
    expect(boxIoU(BOX, { ...BOX, minLng: 0, maxLng: 1 })).toBe(0);
    const half = { ...BOX, maxLng: -71.95 };
    expect(boxIoU(BOX, half)).toBeCloseTo(0.5);
    const point = { minLat: 1, minLng: 1, maxLat: 1, maxLng: 1 };
    expect(boxIoU(point, point)).toBe(1);
  });
});

describe('pairWhy (Why they are one body)', () => {
  it('says the names, the overlap and the reason in one sentence', () => {
    expect(pairWhy({ reason: 'catalog-id', iou: 0.913 }, MOORE_A, MOORE_B)).toBe(
      'Same name, outlines overlap 91 %, and both records carry the same catalog id.',
    );
    expect(pairWhy({ reason: null, iou: null }, MOORE_A, { ...MOORE_B, name: 'Eden Lake' })).toBe(
      `Named Moore Reservoir and Eden Lake, and ${PAIR_REASON_UNRECORDED}.`,
    );
  });

  it('clamps an overlap to 0–100 % and drops a measure that is not a number', () => {
    expect(pairWhy({ reason: 'import-overlap', iou: 1.4 }, MOORE_A, MOORE_B)).toContain('100 %');
    // Floored, as the row and the legend floor it (one rule, core's `sharePercent`): 90.5 % is 90.
    expect(pairWhy({ reason: 'import-overlap', iou: 0.905 }, MOORE_A, MOORE_B)).toContain(
      'outlines overlap 90 %',
    );
    expect(pairWhy({ reason: 'import-overlap', iou: Number.NaN }, MOORE_A, MOORE_B)).not.toContain(
      '%',
    );
  });

  it('never speaks of the ice (D3)', () => {
    for (const reason of [...DEDUP_REASONS, null]) {
      expect(pairWhy({ reason, iou: 0.5 }, MOORE_A, MOORE_B)).not.toMatch(BANNED);
    }
    for (const words of Object.values(PAIR_REASON_WORDS)) expect(words).not.toMatch(BANNED);
  });
});

describe('the Duplicates lane’s tabs', () => {
  it('a pair is Near certain only for a near-certain flag on a catalog id or a drawing', () => {
    expect(pairFacetOf({ nearCertain: true, reason: 'catalog-id' })).toBe('nearCertain');
    expect(pairFacetOf({ nearCertain: true, reason: 'create-overlap' })).toBe('nearCertain');
    expect(pairFacetOf({ nearCertain: true, reason: 'import-overlap' })).toBe('suspected');
    expect(pairFacetOf({ nearCertain: true, reason: 'reconciliation' })).toBe('suspected');
    expect(pairFacetOf({ nearCertain: true, reason: null })).toBe('suspected');
    expect(pairFacetOf({ nearCertain: false, reason: 'catalog-id' })).toBe('suspected');
  });

  it('a reason task: Catalog twice for a catalog’s own twin, a solo candidate Suspected', () => {
    const record = { name: 'Crystal Lake', type: 'lakePond' as const };
    expect(facetOf('duplicates', { ...record, reason: 'same-source-duplicate' })).toBe(
      'catalogTwice',
    );
    expect(facetOf('duplicates', { ...record, reason: 'duplicate-candidate' })).toBe('suspected');
  });
});

describe('the duplicate reasons’ evidence (D306, GR10)', () => {
  it('a candidate’s is its partners’ catalog ids, sorted, each partner’s ids in a fixed order', () => {
    const a = reviewEvidence('duplicate-candidate', {
      duplicateOf: [{ osmId: 'way/2', nhdId: '7' }, { threeDhpId: 'x' }],
    });
    const b = reviewEvidence('duplicate-candidate', {
      duplicateOf: [{ threeDhpId: 'x' }, { nhdId: '7', osmId: 'way/2' }, { threeDhpId: 'x' }],
    });
    expect(a).toBe('partners:["3dhp=x","nhd=7|osm=way/2"]');
    expect(b).toBe(a);
    // A partner gaining a second catalog id is a changed partner.
    expect(
      reviewEvidence('duplicate-candidate', { duplicateOf: [{ threeDhpId: 'x', nhdId: '1' }] }),
    ).not.toBe(reviewEvidence('duplicate-candidate', { duplicateOf: [{ threeDhpId: 'x' }] }));
  });

  it('none recorded is not unrecorded; absent is', () => {
    expect(reviewEvidence('duplicate-candidate', { duplicateOf: [] })).toBe('partners:[]');
    expect(reviewEvidence('duplicate-candidate', {})).toBe(UNRECORDED_EVIDENCE);
    expect(reviewEvidence('same-source-duplicate', {})).toBe(UNRECORDED_EVIDENCE);
  });

  it('a catalog twice’s is the folded-in features, sorted and once each', () => {
    const one = reviewEvidence('same-source-duplicate', {
      absorbedFeatures: [
        { source: 'nhd', externalId: '2' },
        { source: 'nhd', externalId: '1' },
        { source: 'nhd', externalId: '2' },
      ],
    });
    expect(one).toBe('absorbed:["nhd:1","nhd:2"]');
  });

  it('a long list is held to the bound as a digest', () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ nhdId: `id-${i}-${'x'.repeat(10)}` }));
    const evidence = reviewEvidence('duplicate-candidate', { duplicateOf: many }) as string;
    expect(evidence.startsWith('partners#')).toBe(true);
    expect(evidence.length).toBeLessThan(40);
  });
});
