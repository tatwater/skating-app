import fc from 'fast-check';
import type { LineString } from 'geojson';
import { describe, expect, it } from 'vitest';
import { haversineMeters, type LatLng } from './geometry';
import { hiddenLaunchPlaces, photoFix, photoSpotWithheld, photoUploadCoord } from './photo';
import { PUT_IN_CLIP_M } from './track';

describe('photoUploadCoord (D42 client gate)', () => {
  const coord = { lat: 44.4, lng: -73.2 };

  it('passes the coord only when placeOnMap is opted in', () => {
    expect(photoUploadCoord(true, coord)).toEqual(coord);
  });

  it('drops the coord when not opted in', () => {
    expect(photoUploadCoord(false, coord)).toBeUndefined();
  });

  it('is undefined when there is no coord regardless of opt-in', () => {
    expect(photoUploadCoord(true, undefined)).toBeUndefined();
  });
});

describe('photoFix — what a file gives for a location', () => {
  it('takes one on the globe, and nothing else', () => {
    expect(photoFix(44.46, -73.15)).toEqual({ lat: 44.46, lng: -73.15 });
    // The equator and the prime meridian are places. Both at once is a camera with no fix.
    expect(photoFix(0, -73.15)).toEqual({ lat: 0, lng: -73.15 });
    for (const [lat, lng] of [
      [0, 0],
      [-0, 0],
      [90.1, 10],
      [10, -180.1],
      [Number.NaN, 10],
      [44.46, undefined],
      ['44.46', -73.15],
    ])
      expect(photoFix(lat, lng)).toBeUndefined();
  });
});

describe('a photo near a hidden launch (D746)', () => {
  const launch = { lat: 44.5, lng: -72.5 };
  const line = (...points: LatLng[]): LineString => ({
    type: 'LineString',
    coordinates: points.map((p) => [p.lng, p.lat]),
  });
  const near = fc.record({
    lat: fc.double({ min: 44.49, max: 44.51, noNaN: true }),
    lng: fc.double({ min: -72.51, max: -72.49, noNaN: true }),
  });

  it('property: one a person didn’t place, within the distance of any place hidden, is withheld', () => {
    fc.assert(
      fc.property(
        fc.array(fc.option(near, { nil: undefined }), { maxLength: 2 }),
        fc.option(fc.array(near, { minLength: 2, maxLength: 5 }), { nil: undefined }),
        near,
        fc.constantFrom(undefined, false, true),
        (launches, track, coord, placedByHand) => {
          const hidden = hiddenLaunchPlaces(launches, track ? line(...track) : undefined);
          const places = [...launches, track?.[0], track?.at(-1)].filter((p) => p !== undefined);
          const within = places.some((p) => haversineMeters(p, coord) <= PUT_IN_CLIP_M);
          expect(photoSpotWithheld({ coord, placedByHand }, hidden)).toBe(
            within && placedByHand !== true,
          );
        },
      ),
      { numRuns: 1_000 },
    );
  });

  it('measures from the ends of a track alone, never from where it came back past', () => {
    const far = (east: number) => ({ lat: 44.5, lng: -72.5 + east });
    const hidden = hiddenLaunchPlaces([], line(far(0), far(0.05), far(0.1)));
    expect(hidden).toEqual([far(0), far(0.1)]);
    expect(photoSpotWithheld({ coord: far(0.05) }, hidden)).toBe(false);
  });

  it('a path with nothing in it hides nothing, and a place that can’t be measured hides the spot', () => {
    expect(hiddenLaunchPlaces([undefined], undefined)).toEqual([]);
    expect(hiddenLaunchPlaces([launch], line())).toEqual([launch]);
    expect(hiddenLaunchPlaces([], { type: 'LineString', coordinates: [[], [1]] })).toEqual([]);
    expect(photoSpotWithheld({ coord: launch }, [{ lat: Number.NaN, lng: 0 }])).toBe(true);
    expect(photoSpotWithheld({}, [launch])).toBe(false);
    expect(photoSpotWithheld({}, 'unknown')).toBe(false);
    expect(photoSpotWithheld({ coord: launch }, [])).toBe(false);
  });

  it('with nothing known to measure from, only what a person picked stays', () => {
    expect(photoSpotWithheld({ coord: launch }, 'unknown')).toBe(true);
    expect(photoSpotWithheld({ coord: launch, placedByHand: true }, 'unknown')).toBe(false);
  });

  it('keeps back one that was near a place named before, until the report hides nothing', () => {
    const far = { lat: 44.5, lng: -71.5 };
    const spot = { coord: far, keptBack: true };
    expect(photoSpotWithheld(spot, [launch])).toBe(true);
    expect(photoSpotWithheld({ coord: far }, [launch])).toBe(false);
    expect(photoSpotWithheld({ ...spot, placedByHand: true }, [launch])).toBe(false);
    expect(photoSpotWithheld({ keptBack: true }, [launch])).toBe(false);
    expect(photoSpotWithheld(spot, [])).toBe(false);
  });
});
