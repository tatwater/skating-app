import {
  type FeedCardData,
  inchesToCm,
  type ThicknessReading,
  type ThinIceContext,
  thicknessSummaryOf,
  thinIceOf,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  thicknessReadingLine,
  thinIceContextOf,
  thinIceFromSummary,
  thinIceMarkFor,
  withThinIce,
} from './thinIceView';

const cm = inchesToCm;
const at = Date.UTC(2027, 0, 5, 16);

const CARD: FeedCardData = {
  reportId: 'r1',
  waterBodyId: 'wb1',
  bodyName: 'Alder Pond',
  place: { town: 'Fernby', state: 'VT' },
  skateEndTime: at,
  iceTypes: ['black_ice'],
  surfaceTags: ['glass'],
  skateQuality: 'great',
  photoThumbUrls: [],
  author: { displayName: 'Ida', username: 'ida' },
  blocked: false,
};

describe('thinIceMarkFor', () => {
  it('reads the row’s own readings, or takes the server’s answer', () => {
    expect(
      thinIceMarkFor({
        skateEndTime: at,
        iceThickness: { readings: [{ method: 'measured', valueCm: cm(1.5) }] },
      }),
    ).toBe('Thin ice: 1.5″');
    expect(
      thinIceMarkFor({
        skateEndTime: at,
        thinIce: { underTwo: true, throughout: true, found: 'through in 2 pokes' },
      }),
    ).toBe('Thin ice: through in 2 pokes');
  });

  it('marks a spot that only didn’t hold, and says nothing where there is no warning', () => {
    expect(
      thinIceMarkFor({
        skateEndTime: at,
        iceThickness: { readings: [{ method: 'estimated', supportable: false }] },
      }),
    ).toBe('Thin ice: didn’t hold');
    expect(thinIceMarkFor({ skateEndTime: at })).toBeNull();
    expect(
      thinIceMarkFor({
        skateEndTime: at,
        iceThickness: { readings: [{ method: 'measured', valueCm: cm(4) }] },
      }),
    ).toBeNull();
  });
});

describe('thinIceFromSummary — a card saved before cards carried the warning', () => {
  const from = (...readings: ThicknessReading[]) =>
    thinIceFromSummary(thicknessSummaryOf({ readings }));

  it('says one reading exactly as the rule does', () => {
    for (const reading of [
      { method: 'measured', valueCm: cm(1.5) },
      { method: 'estimated', minCm: 0, maxCm: cm(2) },
      { method: 'estimated', minCm: cm(2), maxCm: cm(3) },
      { method: 'estimated', minCm: cm(1) },
      { method: 'measured', valueCm: 0 },
    ] satisfies ThicknessReading[]) {
      expect(from(reading)).toEqual(thinIceOf({ readings: [reading] }));
    }
  });

  it('leads with the thinnest of several, not the span of them', () => {
    expect(
      from({ method: 'measured', valueCm: cm(1.5) }, { method: 'measured', valueCm: cm(4) }),
    ).toEqual({
      underTwo: true,
      throughout: false,
      found: '1.5″',
    });
    expect(
      from({ method: 'estimated', minCm: 0, maxCm: cm(2) }, { method: 'measured', valueCm: cm(5) }),
    ).toEqual({ underTwo: true, throughout: false, found: 'under 2″' });
  });

  it('has nothing to go on without a thin figure', () => {
    expect(thinIceFromSummary(undefined)).toBeNull();
    expect(from({ method: 'measured', valueCm: cm(4) })).toBeNull();
    // The count and the word aren't in the summary: the next fetch brings these.
    expect(from({ method: 'poke', pokeCount: 1 })).toBeNull();
    expect(from({ method: 'estimated', supportable: false })).toBeNull();
  });

  it('never misses a figure the rule warns on, nor warns where it doesn’t', () => {
    const figure = fc.integer({ min: 0, max: 60 }).map((tenths) => cm(tenths / 10));
    const reading = fc.oneof(
      figure.map((valueCm): ThicknessReading => ({ method: 'measured', valueCm })),
      figure.map((minCm): ThicknessReading => ({ method: 'estimated', minCm })),
      fc.tuple(figure, figure).map(
        ([a, b]): ThicknessReading => ({
          method: 'estimated',
          minCm: Math.min(a, b),
          maxCm: Math.max(a, b),
        }),
      ),
    );
    fc.assert(
      fc.property(fc.array(reading, { minLength: 1, maxLength: 6 }), (readings) => {
        const rule = thinIceOf({ readings });
        const saved = from(...readings);
        expect(saved?.underTwo).toBe(rule?.underTwo);
      }),
    );
  });
});

describe('withThinIce', () => {
  it('adds the warning to an older card, and leaves every other card alone', () => {
    const older = {
      ...CARD,
      thickness: thicknessSummaryOf({ readings: [{ method: 'measured', valueCm: cm(1) }] }),
    };
    expect(withThinIce(older).thinIce).toEqual({
      underTwo: true,
      throughout: true,
      found: '1″',
    });
    expect(withThinIce(CARD)).toBe(CARD);
    const newer = {
      ...older,
      thinIce: { underTwo: true, throughout: true, found: 'through in 1 poke' },
    };
    expect(withThinIce(newer)).toBe(newer);
  });
});

describe('thicknessReadingLine', () => {
  it('says where each reading was, and stands with no figure', () => {
    expect(
      thicknessReadingLine({
        method: 'measured',
        valueCm: cm(1.5),
        supportable: true,
        where: { sector: 'N' },
      }),
    ).toBe('1.5″ (measured), held, north end');
    expect(
      thicknessReadingLine({
        method: 'estimated',
        supportable: false,
        where: { point: { coord: { lat: 44, lng: -72 }, radiusMeters: 75, name: 'the inlet' } },
      }),
    ).toBe('Didn’t hold, near the inlet');
    expect(thicknessReadingLine({ method: 'estimated', supportable: true })).toBe('Held');
  });

  it('says a place it can’t name is part of the lake, and never invents one', () => {
    const point = { coord: { lat: 44, lng: -72 }, radiusMeters: 75 };
    expect(
      thicknessReadingLine({ method: 'estimated', supportable: false, where: { point } }),
    ).toBe('Didn’t hold, part of the lake');
    expect(
      thicknessReadingLine(
        { method: 'estimated', supportable: false, where: { subAreaId: 'bay1' } },
        { bay1: 'Heron Bay' },
      ),
    ).toBe('Didn’t hold, Heron Bay');
    expect(
      thicknessReadingLine({ method: 'estimated', supportable: true, where: { extent: 'whole' } }),
    ).toBe('Held');
    expect(thicknessReadingLine({ method: 'estimated' })).toBeNull();
  });
});

describe('thinIceContextOf', () => {
  it('reads the answers where a report has them', () => {
    const context: ThinIceContext = { company: 'alone' };
    expect(thinIceContextOf({ skateEndTime: at, thinIceContext: context })).toBe(context);
    expect(thinIceContextOf({ skateEndTime: at })).toBeUndefined();
  });
});
