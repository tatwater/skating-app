import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { boundsForBody } from '@/lib/waterMap';

import { cardFit, hazardCardFit, overlaysBox } from './panelPhoneFit';
import { photosOverlay, trackOverlay } from './reportMap';

const LAKE = { minLat: 43.6, maxLat: 43.7, minLng: -72.4, maxLng: -72.3 };
const PIN = { minLat: 43.62, maxLat: 43.622, minLng: -72.32, maxLng: -72.318 };

const track = (coordinates: [number, number][]) =>
  trackOverlay('r1', { path: { type: 'LineString', coordinates } });

describe('overlaysBox', () => {
  it('boxes the track and the photo pins together, and nothing when there is nothing drawn', () => {
    const line = track([
      [-72.33, 43.64],
      [-72.31, 43.66],
    ]);
    const photos = photosOverlay('r1', [{ photoId: 'p1', coord: { lat: 43.68, lng: -72.35 } }]);
    expect(overlaysBox(null, line, photos)).toEqual({
      minLng: -72.35,
      maxLng: -72.31,
      minLat: 43.64,
      maxLat: 43.68,
    });
    expect(overlaysBox(null, null, null)).toBeNull();
    expect(overlaysBox(null, track([]))).toBeNull();
  });
});

describe('what’s far from the lake', () => {
  const near: [number, number][] = [
    [-72.36, 43.64],
    [-72.34, 43.66],
  ];
  const home = { photoId: 'p1', coord: { lat: 42, lng: -70 } };

  it('is left out of the frame: a photo from home, or the end of a track that began there', () => {
    const line = overlaysBox(null, track(near));
    expect(overlaysBox(LAKE, track(near), photosOverlay('r1', [home]))).toEqual(line);
    expect(overlaysBox(LAKE, track([[-70, 42], ...near]))).toEqual(line);
    expect(overlaysBox(LAKE, photosOverlay('r1', [home]))).toBeNull();
  });

  it('isn’t what’s a walk from the shore, by a pond too', () => {
    const lot = photosOverlay('r1', [{ photoId: 'p1', coord: { lat: 43.65, lng: -72.25 } }]);
    expect(overlaysBox(LAKE, lot)?.maxLng).toBe(-72.25);
    const pond = { minLat: 43.65, maxLat: 43.651, minLng: -72.27, maxLng: -72.269 };
    expect(overlaysBox(pond, lot)?.maxLng).toBe(-72.25);
  });
});

describe('cardFit', () => {
  it('frames the box under the card’s own key, so it runs once for each card opened', () => {
    expect(cardFit('bounty:b1', LAKE)).toEqual({
      kind: 'bounds',
      key: 'card:bounty:b1',
      bounds: boundsForBody(LAKE),
    });
    expect(cardFit('bounty:b1', undefined)).toBeUndefined();
    expect(cardFit('report:r1', null)).toBeUndefined();
  });

  it('always holds everything drawn, and never zooms to a blank speck on a single pin', () => {
    const lng = fc.double({ min: -80, max: -66, noNaN: true });
    const lat = fc.double({ min: 40, max: 47, noNaN: true });
    fc.assert(
      fc.property(fc.array(fc.tuple(lng, lat), { minLength: 1, maxLength: 20 }), (points) => {
        const fit = cardFit('report:r1', overlaysBox(null, track(points)));
        if (fit?.kind !== 'bounds') throw new Error('nothing framed');
        const [[west, south], [east, north]] = fit.bounds;
        for (const [x, y] of points) {
          expect(x >= west && x <= east && y >= south && y <= north).toBe(true);
        }
        expect(east - west).toBeGreaterThanOrEqual(0.008);
        expect(north - south).toBeGreaterThanOrEqual(0.008);
      }),
    );
  });
});

describe('hazardCardFit', () => {
  it('pressed on the map, brings the mark to the middle and keeps the zoom they chose', () => {
    const fit = hazardCardFit('hazard:h1', PIN, LAKE, true);
    expect(fit).toMatchObject({ kind: 'point', key: 'card:hazard:h1' });
    expect(fit).not.toHaveProperty('zoom');
    if (fit?.kind !== 'point') throw new Error('not a point');
    expect(fit.lng).toBeCloseTo(-72.319, 6);
    expect(fit.lat).toBeCloseTo(43.621, 6);
  });

  it('from a link, frames its whole lake; with no lake, the mark; with no mark, the lake', () => {
    expect(hazardCardFit('hazard:h1', PIN, LAKE, false)).toEqual(cardFit('hazard:h1', LAKE));
    expect(hazardCardFit('hazard:h1', PIN, undefined, false)).toMatchObject({ kind: 'point' });
    expect(hazardCardFit('hazard:h1', undefined, LAKE, true)).toEqual(cardFit('hazard:h1', LAKE));
    expect(hazardCardFit('hazard:h1', undefined, undefined, true)).toBeUndefined();
  });
});
