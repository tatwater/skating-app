import { describe, expect, it } from 'vitest';

import { readingMark, readingSpot } from './readingMark';
import type { ThicknessReading } from './reportView';
import { type ThinIce, thicknessReadingLine, thinFound, thinIceOf } from './thinIce';
import { inchesToCm } from './units';

const SPOT = { lat: 43.6, lng: -72.1 };
const inches = (n: number, over: Partial<ThicknessReading> = {}): ThicknessReading => ({
  valueCm: inchesToCm(n),
  method: 'measured',
  ...over,
});

describe('where a reading is on the map', () => {
  it('is the spot its author marked, in either place a report keeps one', () => {
    expect(readingSpot({ where: { point: { coord: SPOT, radiusMeters: 30 } } })).toEqual(SPOT);
    expect(readingSpot({ coord: SPOT })).toEqual(SPOT);
    // A tap that took a landmark's name is still the tap.
    expect(
      readingSpot({
        where: {
          point: { coord: SPOT, radiusMeters: 30, name: 'near the ramp', landmarkId: 'l1' },
        },
      }),
    ).toEqual(SPOT);
  });

  it('is nowhere for a place in words, a part of the lake, or a landmark picked by name', () => {
    expect(readingSpot({})).toBeNull();
    expect(readingSpot({ where: { words: 'off the red barn' } })).toBeNull();
    expect(readingSpot({ where: { sector: 'N', subAreaId: 's1' } })).toBeNull();
    expect(
      readingSpot({
        where: {
          point: {
            coord: SPOT,
            radiusMeters: 30,
            name: 'the ramp',
            landmarkId: 'l1',
            byName: true,
          },
        },
        // And not by its other field either.
        coord: SPOT,
      }),
    ).toBeNull();
  });
});

describe('what its mark says', () => {
  const said = (reading: ThicknessReading, units?: 'us' | 'metric') =>
    readingMark(reading, units)?.text ?? null;

  it('is the figure, and how sure it is', () => {
    expect(said(inches(4))).toBe('4″');
    expect(said(inches(4), 'metric')).toBe('10 cm');
    expect(said({ minCm: inchesToCm(2), maxCm: inchesToCm(4), method: 'measured' })).toBe('2–4″');
    expect(said({ minCm: inchesToCm(3), method: 'measured' })).toBe('3″+');
    expect(said(inches(3, { method: 'estimated' }))).toBe('~3″');
    expect(said(inches(3, { method: 'told' }))).toBe('3″ told');
  });

  it('says a guess converted to words of its own in words, and never a sign before them', () => {
    const typed = (low: string) => ({ asTyped: { unit: 'cm' as const, low } });
    const guess = (valueCm: number) =>
      said({ valueCm, method: 'estimated', ...typed(String(valueCm)) });
    expect(guess(5.2)).toBe('just over 2″, guessed');
    expect(guess(0.3)).toBe('under 0.25″, guessed');
    expect(guess(10)).toBe('~4″');
    expect(said({ minCm: 5.2, method: 'estimated', ...typed('5.2') })).toBe(
      'just over 2″ or more, guessed',
    );
    expect(said(inches(0.1, { method: 'estimated' }), 'metric')).toBe('under 1 cm, guessed');
    // Measured, it needs no more.
    expect(said({ valueCm: 5.2, method: 'measured', ...typed('5.2') })).toBe('just over 2″');
  });

  it('says at most as the warning over the report does', () => {
    const half = { minCm: 0, maxCm: inchesToCm(0.5), method: 'measured' as const };
    const typed = { ...half, asTyped: { unit: 'in' as const, low: '0', high: '1/2' } };
    for (const reading of [half, typed]) {
      const warned = thinFound(thinIceOf({ readings: [reading] }) as ThinIce);
      expect(said(reading)).toBe(warned);
    }
    expect(said(typed)).toBe('up to 1/2″');
    expect(said(half)).toBe('under 0.5″');
    expect(said({ ...typed, method: 'estimated' })).toBe('up to 1/2″, guessed');
  });

  it('agrees with its line beside the figure a filter asked for', () => {
    const reading = { valueCm: 7.5, method: 'measured' as const };
    const mark = readingMark(reading, 'us', inchesToCm(3));
    expect(mark?.text).toBe('just under 3″');
    expect(
      thicknessReadingLine(reading, undefined, 'us', undefined, undefined, inchesToCm(3)),
    ).toBe(mark?.said);
    expect(said(reading)).toBe('3″');
  });

  it('is a poke test’s pokes, never the inches guessed beside them', () => {
    expect(said(inches(4, { method: 'poke', pokeCount: 5 }))).toBe('5 pokes');
    expect(said({ method: 'poke', pokeCount: 1 })).toBe('1 poke');
    expect(said(inches(4, { method: 'poke' }))).toBe('~4″');
  });

  it('says a spot gave way beside any figure, and never that one held', () => {
    expect(said(inches(4, { supportable: false }))).toBe('4″, didn’t hold');
    expect(said(inches(4, { supportable: true }))).toBe('4″');
    expect(said({ method: 'measured', supportable: false })).toBe('Didn’t hold');
    expect(said({ method: 'measured', supportable: true })).toBe('No figure');
    expect(said({ method: 'told', supportable: true })).toBe('No figure');
    expect(said({ method: 'told', supportable: false })).toBe('Told it didn’t hold');
    expect(readingMark({ method: 'measured' })).toBeNull();
  });

  it('says it in full to whoever hears it, and still not that it held', () => {
    expect(readingMark(inches(3, { method: 'estimated' }))?.said).toBe('about 3″ (estimated)');
    expect(readingMark(inches(4, { supportable: true }))?.said).toBe('4″ (measured)');
    expect(readingMark(inches(4, { supportable: false }))?.said).toBe('4″ (measured), didn’t hold');
    expect(readingMark({ method: 'measured', supportable: true })?.said).toBe('No figure');
  });

  it('has its lowest figure, and none where the pokes are what was found', () => {
    expect(readingMark(inches(1.5))?.inches).toBeCloseTo(1.5);
    expect(
      readingMark({ minCm: inchesToCm(2), maxCm: inchesToCm(4), method: 'measured' })?.inches,
    ).toBeCloseTo(2);
    expect(readingMark(inches(4, { method: 'poke', pokeCount: 1 }))?.inches).toBeNull();
    expect(readingMark({ method: 'measured', supportable: false })?.inches).toBeNull();
  });

  it('is thin by the warning’s own rule', () => {
    expect(readingMark(inches(1.5))?.thin).toBe(true);
    expect(readingMark(inches(2))?.thin).toBe(true);
    expect(readingMark(inches(2.25))?.thin).toBe(false);
    expect(readingMark(inches(6, { supportable: false }))?.thin).toBe(true);
    expect(readingMark({ method: 'poke', pokeCount: 2 })?.thin).toBe(true);
    expect(readingMark({ method: 'measured', supportable: true })?.thin).toBe(false);
  });
});
