import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { haversineMeters } from './geometry';
import type { PassedTrackPoint } from './passedHazards';
import {
  assignmentWindow,
  assignPhoto,
  byTheLake,
  onLake,
  onWater,
  PHOTO_PLACE_SHORE_SETBACK_M,
  PHOTO_TRACK_MAX_GAP_MS,
  PHOTO_TRACK_MAX_SPAN_M,
  PHOTO_WINDOW_MARGIN_MS,
  photosNearPoint,
  placeOnLake,
  trackPositionAt,
} from './photoAssignment';

const H = 3600_000;
const T0 = Date.UTC(2026, 0, 10, 19);
const crystal = { minLat: 43.63, maxLat: 43.65, minLng: -72.15, maxLng: -72.12 };
const mascoma = { minLat: 43.66, maxLat: 43.7, minLng: -72.2, maxLng: -72.12 };

describe('assignPhoto', () => {
  const reports = [
    { reportId: 'm', startMs: T0 - 4.5 * H, endMs: T0 - 3.5 * H, bbox: mascoma },
    { reportId: 'c', startMs: T0 - 2 * H, endMs: T0, bbox: crystal },
  ];

  it('goes by time first: inside a window, with the margin, the nearest end on a tie', () => {
    expect(assignPhoto({ takenAtMs: T0 - H }, reports)).toEqual({ reportId: 'c', by: 'time' });
    expect(assignPhoto({ takenAtMs: T0 + PHOTO_WINDOW_MARGIN_MS }, reports)).toEqual({
      reportId: 'c',
      by: 'time',
    });
    expect(assignPhoto({ takenAtMs: T0 - 3.5 * H }, reports)).toEqual({
      reportId: 'm',
      by: 'time',
    });
    // Two visits to one lake, windows overlapping: the nearer end wins.
    const twice = [
      { reportId: 'a', endMs: T0 - H },
      { reportId: 'b', endMs: T0 },
    ];
    expect(assignPhoto({ takenAtMs: T0 - 1.2 * H }, twice)?.reportId).toBe('a');
    expect(assignPhoto({ takenAtMs: T0 - 0.4 * H }, twice)?.reportId).toBe('b');
  });

  it('falls back to location when the time says nothing, and to the pool when neither does', () => {
    const lunch = T0 - 2.75 * H; // between the two windows
    expect(assignPhoto({ takenAtMs: lunch }, reports)).toBeNull();
    expect(assignPhoto({ takenAtMs: lunch, coord: { lat: 43.64, lng: -72.13 } }, reports)).toEqual({
      reportId: 'c',
      by: 'location',
    });
    expect(assignPhoto({ coord: { lat: 43.68, lng: -72.15 } }, reports)).toEqual({
      reportId: 'm',
      by: 'location',
    });
    expect(assignPhoto({ coord: { lat: 44.5, lng: -73 } }, reports)).toBeNull();
    expect(assignPhoto({}, reports)).toBeNull();
  });

  it('never assigns by time to a Report with no end', () => {
    expect(assignPhoto({ takenAtMs: T0 }, [{ reportId: 'x' }])).toBeNull();
  });

  describe('where a photo’s lake is looked up', () => {
    const at = { takenAtMs: T0 - H };
    // Mascoma as a triangle: its box's north-west half is dry, or somebody else's water.
    const outline: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [mascoma.minLng, mascoma.minLat],
          [mascoma.maxLng, mascoma.minLat],
          [mascoma.maxLng, mascoma.maxLat],
          [mascoma.minLng, mascoma.minLat],
        ],
      ],
    };
    const said = {
      reportId: 'm',
      waterBodyId: 'mascoma',
      endMs: T0,
      bbox: mascoma,
      polygon: outline,
    };
    const looked = { ...said, looksUp: true as const };
    const elsewhere = { lat: 43.64, lng: -72.13 };
    const inTheBox = { lat: 43.695, lng: -72.19 };
    const onIt = { lat: 43.67, lng: -72.13 };

    it('takes none by its time but one on its lake for certain', () => {
      // A surface that can't look it up has only the time to go by.
      expect(assignPhoto({ ...at, coord: elsewhere }, [said])).toEqual({
        reportId: 'm',
        by: 'time',
      });
      expect(assignPhoto({ ...at, coord: elsewhere }, [looked])).toBeNull();
      expect(assignPhoto({ ...at, coord: onIt }, [looked])).toEqual({ reportId: 'm', by: 'time' });
      expect(assignPhoto(at, [looked])).toEqual({ reportId: 'm', by: 'time' });
      // Its lake's outline hasn't come: it can't say, so it waits.
      expect(
        assignPhoto({ ...at, coord: onIt }, [{ ...looked, bbox: undefined, polygon: undefined }]),
      ).toBeNull();
    });

    it('takes none for being near, or in the box, by time or by place: that may be a pond’s', () => {
      for (const taken of [at, {}]) {
        expect(assignPhoto({ ...taken, coord: inTheBox }, [said])?.reportId).toBe('m');
        expect(assignPhoto({ ...taken, coord: inTheBox }, [looked])).toBeNull();
      }
      expect(assignPhoto({ coord: onIt }, [looked])).toEqual({ reportId: 'm', by: 'location' });
    });

    it('goes by the lake found, and by the time or being near where none is', () => {
      const found = (coordLakeId: string, taken = {}) => ({
        ...taken,
        coord: inTheBox,
        coordLakeId,
      });
      expect(assignPhoto(found('mascoma', at), [looked])).toEqual({ reportId: 'm', by: 'time' });
      expect(assignPhoto(found('mascoma'), [looked])).toEqual({ reportId: 'm', by: 'location' });
      expect(assignPhoto(found('pond', at), [looked])).toBeNull();
      expect(assignPhoto(found('pond'), [looked])).toBeNull();
      // Of two visits to the lake found, the one it was taken on.
      const morning = { ...looked, reportId: 'first', endMs: T0 - 5 * H };
      expect(assignPhoto(found('mascoma', at), [morning, looked])?.reportId).toBe('m');
      const nowhere = { ...at, coord: elsewhere, coordUnlisted: true as const };
      expect(assignPhoto(nowhere, [looked])).toEqual({ reportId: 'm', by: 'time' });
      expect(assignPhoto({ coord: inTheBox, coordUnlisted: true }, [looked])?.by).toBe('location');
    });
  });
});

describe('the window and the lake', () => {
  it('reaches two hours back without a start', () => {
    expect(assignmentWindow(undefined, T0)).toEqual([
      T0 - 2 * H - PHOTO_WINDOW_MARGIN_MS,
      T0 + PHOTO_WINDOW_MARGIN_MS,
    ]);
    expect(assignmentWindow(T0 - H, T0)).toEqual([
      T0 - H - PHOTO_WINDOW_MARGIN_MS,
      T0 + PHOTO_WINDOW_MARGIN_MS,
    ]);
  });
  it('counts the margin off the box as on the lake, and nothing beyond it', () => {
    expect(onLake({ lat: 43.64, lng: -72.13 }, crystal)).toBe(true);
    // ~150 m north of the box
    expect(onLake({ lat: 43.6513, lng: -72.13 }, crystal)).toBe(true);
    // ~1 km north
    expect(onLake({ lat: 43.66, lng: -72.13 }, crystal)).toBe(false);
    expect(onLake(undefined, crystal)).toBe(false);
    expect(onLake({ lat: 43.64, lng: -72.13 }, undefined)).toBe(false);
  });
  it('suggests the photos near a pin, nearest first', () => {
    const pin = { lat: 43.64, lng: -72.13 };
    const photos = [
      { id: 'far', coord: { lat: 43.7, lng: -72.13 } },
      { id: 'near', coord: { lat: 43.6405, lng: -72.13 } },
      { id: 'nearer', coord: { lat: 43.6401, lng: -72.13 } },
      { id: 'none' },
    ];
    expect(photosNearPoint(photos, pin).map((p) => p.id)).toEqual(['nearer', 'near']);
  });
});

describe('onWater — the test that places a photo by itself', () => {
  // Crystal's box with its north-east quarter dry (a cove's far side, a hill of houses), and an
  // island near the south-west. Every point below is inside the box.
  const outline: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-72.15, 43.63],
        [-72.12, 43.63],
        [-72.12, 43.64],
        [-72.135, 43.64],
        [-72.135, 43.65],
        [-72.15, 43.65],
        [-72.15, 43.63],
      ],
      [
        [-72.146, 43.634],
        [-72.144, 43.634],
        [-72.144, 43.636],
        [-72.146, 43.636],
        [-72.146, 43.634],
      ],
    ],
  };

  it('places open water, and nothing the box holds that the water does not', () => {
    expect(onWater({ lat: 43.635, lng: -72.128 }, outline)).toBe(true);
    // The dry quarter: on the lake by the box (assignment), never placed.
    const dry = { lat: 43.645, lng: -72.125 };
    expect(onLake(dry, crystal)).toBe(true);
    expect(onWater(dry, outline)).toBe(false);
    // The island, and the water beside it.
    expect(onWater({ lat: 43.635, lng: -72.145 }, outline)).toBe(false);
    expect(onWater({ lat: 43.6363, lng: -72.145 }, outline)).toBe(false);
  });

  it(`keeps ${PHOTO_PLACE_SHORE_SETBACK_M} m off every shore`, () => {
    // ~33 m and ~67 m north of the south shore.
    expect(onWater({ lat: 43.6303, lng: -72.14 }, outline)).toBe(false);
    expect(onWater({ lat: 43.6306, lng: -72.14 }, outline)).toBe(true);
  });

  it('places nothing without an outline or a coordinate', () => {
    expect(onWater({ lat: 43.635, lng: -72.128 }, undefined)).toBe(false);
    expect(onWater({ lat: 43.635, lng: -72.128 }, null)).toBe(false);
    expect(onWater(undefined, outline)).toBe(false);
  });
});

describe('byTheLake — how far out a photo may have been taken and still go on the map (D746)', () => {
  // One lake, 43.63 to 43.65, with an island in it.
  const island = [
    [-72.15, 43.635],
    [-72.14, 43.635],
    [-72.14, 43.637],
    [-72.15, 43.637],
    [-72.15, 43.635],
  ];
  const lake: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-72.16, 43.63],
        [-72.12, 43.63],
        [-72.12, 43.65],
        [-72.16, 43.65],
        [-72.16, 43.63],
      ],
      island,
    ],
  };
  const M = 1 / 111_195; // a meter of latitude, in degrees
  const south = (m: number) => ({ lat: 43.63 - m * M, lng: -72.13 });
  const onIsland = (m: number) => ({ lat: 43.637 - m * M, lng: -72.145 });

  it('takes the water, the ice by a shore, and the land within the setback of one', () => {
    for (const at of [
      { lat: 43.645, lng: -72.13 },
      south(-20),
      south(20),
      south(49),
      onIsland(20),
    ]) {
      expect(byTheLake(at, lake)).toBe(true);
    }
    expect(byTheLake(south(51), lake)).toBe(false);
    // The middle of an island is as far from the water as anywhere on land.
    expect(byTheLake(onIsland(111), lake)).toBe(false);
  });
});

describe('placeOnLake — where a phone photo sits when it is added', () => {
  const outline: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-72.15, 43.63],
        [-72.12, 43.63],
        [-72.12, 43.65],
        [-72.15, 43.65],
        [-72.15, 43.63],
      ],
    ],
  };
  const water = { lat: 43.64, lng: -72.135 };
  const shore = { lat: 43.6301, lng: -72.135 };
  const home = { lat: 43.7, lng: -72.3 };
  // A track from the launch (on the south shore) out onto the water, one fix per ten minutes.
  const track = [
    { lat: 43.6301, lng: -72.135, timestamp: T0 },
    { lat: 43.64, lng: -72.135, timestamp: T0 + H / 6 },
    { lat: 43.645, lng: -72.13, timestamp: T0 + H / 3 },
  ];

  it('places a photo by its own location on the water', () => {
    expect(placeOnLake({ coord: water }, outline, [])).toEqual({ coord: water, placeOnMap: true });
  });

  it('keeps a location off the water, unplaced', () => {
    expect(placeOnLake({ coord: home }, outline, [])).toEqual({ coord: home, placeOnMap: false });
  });

  it('places an unlocated photo where the track was, on the water', () => {
    const got = placeOnLake({ takenAtMs: T0 + H / 6 }, outline, track);
    expect(got.placeOnMap).toBe(true);
    expect(got.coord?.lat).toBeCloseTo(43.64, 6);
  });

  it('never places a photo at the launch a shutter before the first fix clamps to (D58)', () => {
    expect(placeOnLake({ takenAtMs: T0 - H }, outline, track)).toEqual({ placeOnMap: false });
    expect(onWater(shore, outline)).toBe(false);
  });

  it('never places a photo taken after the track at its last fix, on the water or not', () => {
    // The track ends on the water; a photo from home that evening must not land there (D42).
    expect(onWater(track[2], outline)).toBe(true);
    expect(placeOnLake({ takenAtMs: T0 + 5 * H }, outline, track)).toEqual({ placeOnMap: false });
    const home = { lat: 43.7, lng: -72.3 };
    expect(placeOnLake({ coord: home, takenAtMs: T0 + 5 * H }, outline, track)).toEqual({
      coord: home,
      placeOnMap: false,
    });
  });

  it('prefers the track to a location off the water, and keeps the location when the track fails', () => {
    for (const at of [shore, home]) {
      const got = placeOnLake({ coord: at, takenAtMs: T0 + H / 6 }, outline, track);
      expect(got).toMatchObject({ placeOnMap: true, by: 'track' });
      expect(got.coord?.lat).toBeCloseTo(43.64, 6);
      expect(placeOnLake({ coord: at, takenAtMs: T0 - H }, outline, track)).toEqual({
        coord: at,
        placeOnMap: false,
      });
    }
  });

  it('needs two fixes and an outline', () => {
    expect(placeOnLake({ takenAtMs: T0 }, outline, track.slice(0, 1))).toEqual({
      placeOnMap: false,
    });
    expect(placeOnLake({ coord: water }, undefined, track)).toEqual({
      coord: water,
      placeOnMap: false,
    });
  });
});

describe('trackPositionAt — where the track was at a minute (D478)', () => {
  // Two minutes, 60 m apart, then a stop of ten minutes in one spot, then a lost signal.
  const t0 = T0;
  const track: PassedTrackPoint[] = [
    { lat: 43.64, lng: -72.135, timestamp: t0 },
    { lat: 43.6405, lng: -72.135, timestamp: t0 + 120_000 },
    { lat: 43.64052, lng: -72.135, timestamp: t0 + 720_000 },
    { lat: 43.65, lng: -72.135, timestamp: t0 + 780_000 },
    { lat: 43.6501, lng: -72.135, timestamp: t0 + 780_000 + PHOTO_TRACK_MAX_GAP_MS + 1 },
  ];

  it('interpolates between the two fixes either side', () => {
    const mid = trackPositionAt(t0 + 60_000, track);
    expect(mid?.lat).toBeCloseTo(43.64025, 9);
    expect(mid?.lng).toBeCloseTo(-72.135, 9);
  });

  it('is the fix itself on a fix, whatever lies around it', () => {
    expect(trackPositionAt(t0 + 780_000, track)).toEqual({ lat: 43.65, lng: -72.135 });
    expect(trackPositionAt(t0, track)).toEqual({ lat: 43.64, lng: -72.135 });
  });

  it('places across a stop: minutes between two fixes a few meters apart', () => {
    expect(trackPositionAt(t0 + 400_000, track)).not.toBeNull();
  });

  it('never across a jump the track never saw, nor a silence past the limit', () => {
    // 43.64052 → 43.65 is about a kilometer: a lost signal, not a stop.
    expect(trackPositionAt(t0 + 750_000, track)).toBeNull();
    // Two fixes 11 m apart, but more than fifteen minutes between them.
    expect(trackPositionAt(t0 + 780_000 + 60_000, track)).toBeNull();
  });

  it('never outside the track, never on a track of one fix, never on a time that is not one', () => {
    expect(trackPositionAt(t0 - 1, track)).toBeNull();
    expect(trackPositionAt(t0 + 10 * PHOTO_TRACK_MAX_GAP_MS, track)).toBeNull();
    expect(trackPositionAt(t0, track.slice(0, 1))).toBeNull();
    expect(trackPositionAt(Number.NaN, track)).toBeNull();
  });

  // A track in time order, fixes a few seconds to a few minutes apart and up to ~200 m apart: some
  // gaps inside the limits, some past them.
  const arbTrack = fc
    .array(
      fc.record({
        dt: fc.integer({ min: 1, max: 2 * PHOTO_TRACK_MAX_GAP_MS }),
        dLat: fc.double({ min: -0.002, max: 0.002, noNaN: true }),
        dLng: fc.double({ min: -0.002, max: 0.002, noNaN: true }),
      }),
      { minLength: 1, maxLength: 30 },
    )
    .map((steps) => {
      const out: PassedTrackPoint[] = [{ lat: 43.64, lng: -72.135, timestamp: T0 }];
      for (const s of steps) {
        const prev = out[out.length - 1] as PassedTrackPoint;
        out.push({
          lat: prev.lat + s.dLat,
          lng: prev.lng + s.dLng,
          timestamp: prev.timestamp + s.dt,
        });
      }
      return out;
    });
  const arbTime = (track: PassedTrackPoint[]) => {
    const first = (track[0] as PassedTrackPoint).timestamp;
    const last = (track[track.length - 1] as PassedTrackPoint).timestamp;
    return fc.integer({
      min: first - 3 * PHOTO_TRACK_MAX_GAP_MS,
      max: last + 3 * PHOTO_TRACK_MAX_GAP_MS,
    });
  };

  it('a photo timed outside the track is never placed (property)', () => {
    fc.assert(
      fc.property(
        arbTrack.chain((track) => fc.tuple(fc.constant(track), arbTime(track))),
        ([track, t]) => {
          const first = (track[0] as PassedTrackPoint).timestamp;
          const last = (track[track.length - 1] as PassedTrackPoint).timestamp;
          fc.pre(t < first || t > last);
          return trackPositionAt(t, track) === null;
        },
      ),
    );
  });

  it('a placed point lies between its two bracketing fixes, which are within the limits (property)', () => {
    fc.assert(
      fc.property(
        arbTrack.chain((track) => fc.tuple(fc.constant(track), arbTime(track))),
        ([track, t]) => {
          const got = trackPositionAt(t, track);
          if (got === null) return true;
          const i = track.findIndex(
            (a, k) =>
              k + 1 < track.length &&
              t >= a.timestamp &&
              t <= (track[k + 1] as PassedTrackPoint).timestamp,
          );
          const a = track[i] as PassedTrackPoint;
          const b = track[i + 1] as PassedTrackPoint;
          const eps = 1e-12;
          const between = (v: number, x: number, y: number) =>
            v >= Math.min(x, y) - eps && v <= Math.max(x, y) + eps;
          const onFix = t === a.timestamp || t === b.timestamp;
          return (
            between(got.lat, a.lat, b.lat) &&
            between(got.lng, a.lng, b.lng) &&
            (onFix ||
              (b.timestamp - a.timestamp <= PHOTO_TRACK_MAX_GAP_MS &&
                haversineMeters(a, b) <= PHOTO_TRACK_MAX_SPAN_M))
          );
        },
      ),
    );
  });

  it('a gap past either limit is never interpolated across (property)', () => {
    fc.assert(
      fc.property(
        arbTrack.chain((track) => fc.tuple(fc.constant(track), arbTime(track))),
        ([track, t]) => {
          const i = track.findIndex(
            (a, k) =>
              k + 1 < track.length &&
              t > a.timestamp &&
              t < (track[k + 1] as PassedTrackPoint).timestamp,
          );
          fc.pre(i >= 0);
          const a = track[i] as PassedTrackPoint;
          const b = track[i + 1] as PassedTrackPoint;
          fc.pre(
            b.timestamp - a.timestamp > PHOTO_TRACK_MAX_GAP_MS ||
              haversineMeters(a, b) > PHOTO_TRACK_MAX_SPAN_M,
          );
          return trackPositionAt(t, track) === null;
        },
      ),
    );
  });
});

describe('placeOnLake — which wins (D478, the same rule on both surfaces)', () => {
  const outline: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [-72.15, 43.63],
        [-72.12, 43.63],
        [-72.12, 43.65],
        [-72.15, 43.65],
        [-72.15, 43.63],
      ],
    ],
  };
  const water = { lat: 43.64, lng: -72.135 };
  const home = { lat: 43.7, lng: -72.3 };
  // Out on the water, a fix a minute, ~40 m apart.
  const track: PassedTrackPoint[] = [
    { lat: 43.645, lng: -72.13, timestamp: T0 },
    { lat: 43.6454, lng: -72.13, timestamp: T0 + 60_000 },
  ];

  it('its own location on the water beats the track', () => {
    expect(placeOnLake({ coord: water, takenAtMs: T0 + 30_000 }, outline, track)).toEqual({
      coord: water,
      placeOnMap: true,
    });
  });

  it('the track beats its own location off the water, and says it was the track', () => {
    const got = placeOnLake({ coord: home, takenAtMs: T0 + 30_000 }, outline, track);
    expect(got).toMatchObject({ placeOnMap: true, by: 'track' });
    expect(got.coord?.lat).toBeCloseTo(43.6452, 9);
  });

  it('with no time it can trust, a photo off the water stays unplaced with its location', () => {
    expect(placeOnLake({ coord: home }, outline, track)).toEqual({
      coord: home,
      placeOnMap: false,
    });
  });

  it('a time outside the track never places, wherever the track ends (property)', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer({ min: T0 - 86_400_000, max: T0 - 1 }),
          fc.integer({ min: T0 + 60_001, max: T0 + 86_400_000 }),
        ),
        (t) => placeOnLake({ takenAtMs: t }, outline, track).placeOnMap === false,
      ),
    );
  });
});
