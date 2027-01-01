import { describe, expect, it } from 'vitest';

import { photosOverlay } from '../panels/reportMap';
import { photoPinsOf } from './photoPins';

describe('photoPinsOf', () => {
  it('has each placed photo on its spot with its number, and who it shares that with', () => {
    const at = (lat: number, lng = -72.3) => ({ lat, lng });
    const pins = photoPinsOf(
      photosOverlay('r1', [
        { photoId: 'a', coord: at(43.65) },
        // Two meters off the first, and then thirty.
        { photoId: 'b', coord: at(43.65002) },
        { photoId: 'c', coord: at(43.6503) },
      ]),
    );
    expect(pins).toEqual([
      { id: 'a', n: 1, lat: 43.65, lng: -72.3, also: [2] },
      { id: 'b', n: 2, lat: 43.65002, lng: -72.3, also: [1] },
      { id: 'c', n: 3, lat: 43.6503, lng: -72.3, also: [] },
    ]);
  });

  it('has none where a view draws none, or draws something else', () => {
    expect(photoPinsOf(null)).toEqual([]);
    const geometry = { type: 'LineString' as const, coordinates: [] };
    expect(
      photoPinsOf({
        key: 'k',
        data: {
          type: 'FeatureCollection',
          features: [{ type: 'Feature', properties: null, geometry }],
        },
      }),
    ).toEqual([]);
  });
});
