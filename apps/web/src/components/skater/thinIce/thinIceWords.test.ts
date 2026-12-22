import { inchesToCm } from '@skating/core';
import { describe, expect, it } from 'vitest';

import { thicknessReadingLine, thinIceMark } from './thinIceWords';

describe('thinIceMark', () => {
  it('says what was found, and is nothing at all with no warning', () => {
    expect(thinIceMark({ underTwo: true, throughout: true, found: '1.5″' })).toBe('Thin ice: 1.5″');
    expect(thinIceMark(null)).toBeNull();
    expect(thinIceMark(undefined)).toBeNull();
  });
});

describe('thicknessReadingLine', () => {
  const point = { coord: { lat: 43.6, lng: -72.1 }, radiusMeters: 40 };

  it('says where each reading was, a spot that held or didn’t included', () => {
    expect(
      thicknessReadingLine({
        method: 'measured',
        valueCm: inchesToCm(1.25),
        where: { sector: 'N' },
      }),
    ).toBe('1.25″ (measured), north end');
    expect(
      thicknessReadingLine(
        { method: 'estimated', supportable: false, where: { subAreaId: 'bay' } },
        { bay: 'Mill Bay' },
      ),
    ).toMatch(/^Didn’t hold, .*Mill Bay$/);
  });

  it('says part of the lake for a place with no name, never the whole of it', () => {
    expect(
      thicknessReadingLine({ method: 'estimated', supportable: false, where: { point } }),
    ).toBe('Didn’t hold, part of the lake');
    // A bay this page has no name for is still only a part.
    expect(
      thicknessReadingLine({ method: 'estimated', supportable: true, where: { subAreaId: 'x' } }),
    ).toBe('Held, part of the lake');
  });

  it('adds no place that was not given, and drops a reading with nothing in it', () => {
    expect(thicknessReadingLine({ method: 'measured', valueCm: inchesToCm(4) })).toBe(
      '4″ (measured)',
    );
    expect(thicknessReadingLine({ method: 'measured', valueCm: inchesToCm(4), where: {} })).toBe(
      '4″ (measured)',
    );
    expect(thicknessReadingLine({ method: 'measured', where: { sector: 'N' } })).toBeNull();
  });
});
