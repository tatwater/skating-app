import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { ALL_LAKES_MIN_ZOOM, wideLakes, widestOpeningZoom } from './wide';

const box = (minLng: number, minLat: number, maxLng: number, maxLat: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [minLng, minLat],
      [maxLng, minLat],
      [maxLng, maxLat],
      [minLng, maxLat],
      [minLng, minLat],
    ],
  ],
});

// The lakes' own extents.
const CHAMPLAIN = box(-73.4606, 43.5577, -73.0759, 45.0851);
const WINNIPESAUKEE = box(-71.4992, 43.4702, -71.1828, 43.7359);
const MASCOMA = box(-72.17, 43.6, -72.1, 43.64);

describe('the wide tiles’ lakes', () => {
  it('opens a longer lake wider, by the side that runs out first', () => {
    expect(widestOpeningZoom(CHAMPLAIN)).toBeCloseTo(5.2, 1);
    expect(widestOpeningZoom(WINNIPESAUKEE)).toBeCloseTo(7.75, 1);
    // Turned on its side it's the width that holds it, and twice as long is a zoom wider.
    const wide = widestOpeningZoom(box(-73, 44, -72, 44.1));
    expect(widestOpeningZoom(box(-74, 44, -72, 44.1))).toBeCloseTo(wide - 1, 5);
  });

  it('takes the ones that open below every lake’s tiles, and no other', () => {
    const wide = wideLakes([
      ['champlain', CHAMPLAIN],
      ['winnipesaukee', WINNIPESAUKEE],
      ['mascoma', MASCOMA],
    ]);
    expect([...wide]).toEqual(['champlain', 'winnipesaukee']);
    expect(widestOpeningZoom(MASCOMA)).toBeGreaterThan(ALL_LAKES_MIN_ZOOM);
  });
});
