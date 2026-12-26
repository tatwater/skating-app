import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';

import { draftOverlay } from './useHazardMap';

/** A lake from the shore at `west` to 72° W. */
const lake = (west: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [west, 43],
      [-72, 43],
      [-72, 43.1],
      [west, 43.1],
      [west, 43],
    ],
  ],
});
const SPOT = {
  geometryKind: 'point_radius',
  coord: { lat: 43.05, lng: -72.0999 },
  radiusMeters: 50,
} as const;

describe('the draft on the map', () => {
  it('is drawn again when the lake’s outline arrives, or changes under it', () => {
    const none = draftOverlay(SPOT, 'open_water');
    const first = draftOverlay(SPOT, 'open_water', lake(-72.1));
    const second = draftOverlay(SPOT, 'open_water', lake(-72.0998));
    expect(new Set([none?.key, first?.key, second?.key]).size).toBe(3);
    expect(draftOverlay(SPOT, 'open_water', lake(-72.1))?.key).toBe(first?.key);
  });

  it('is drawn again as a passage, and nothing is drawn before it’s placed', () => {
    expect(draftOverlay(SPOT, 'ridge_crossing')?.key).not.toBe(
      draftOverlay(SPOT, 'open_water')?.key,
    );
    expect(draftOverlay({ ...SPOT, coord: null }, 'open_water')).toBeNull();
    expect(draftOverlay(null, null)).toBeNull();
  });
});
