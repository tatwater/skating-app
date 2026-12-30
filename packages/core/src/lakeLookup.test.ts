import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { haversineMeters } from './geometry';
import { LAKE_LOOKUP_ROUNDING_M, lakeLookupCoord } from './lakeLookup';

describe('lakeLookupCoord', () => {
  it('sends three decimals of a degree, and only the two numbers', () => {
    const at = { lat: 43.987654, lng: -72.123456, accuracyM: 4 };
    expect(lakeLookupCoord(at)).toEqual({ lat: 43.988, lng: -72.123 });
  });

  it('is the figure the privacy notice states: never a full cell away, and a cell is about that', () => {
    expect(LAKE_LOOKUP_ROUNDING_M).toBe(100);
    fc.assert(
      fc.property(
        fc.double({ min: 40, max: 48, noNaN: true }),
        fc.double({ min: -80, max: -66, noNaN: true }),
        (lat, lng) => {
          const at = { lat, lng };
          expect(haversineMeters(at, lakeLookupCoord(at))).toBeLessThan(LAKE_LOOKUP_ROUNDING_M);
        },
      ),
    );
    const cell = haversineMeters({ lat: 44, lng: -72 }, { lat: 44.001, lng: -72 });
    expect(Math.round(cell / 100) * 100).toBe(LAKE_LOOKUP_ROUNDING_M);
  });
});
