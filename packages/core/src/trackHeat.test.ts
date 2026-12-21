import fc from 'fast-check';
import type { LineString } from 'geojson';
import { describe, expect, it } from 'vitest';
import { haversineMeters } from './geometry';
import { SKATE_TIME_FUTURE_TOLERANCE_MS } from './report';
import { clipPathEnds, PUT_IN_CLIP_M } from './track';
import {
  CLIP_UNRESOLVED_PX,
  clearOf,
  heatIntensityAt,
  heatRadiusMetersAt,
  heatRadiusPxAt,
  heatReachMetersAt,
  heatRespectsClipAt,
  maxSampleSpacingMeters,
  metersPerPixel,
  pathLengthMeters,
  samplePathEvenly,
  TRACK_HEAT,
  TRACK_HEAT_MAX_ZOOM,
  TRACK_HEAT_MIN_ZOOM,
  type TrackHeatSettings,
  trackHeatClock,
  trackHeatPaint,
  trackHeatPoints,
  trackHeatPublishedStart,
  trackHeatWindowEndMs,
  trackHeatWindowMs,
  trackHeatWindowStartMs,
  trackRecencyWeight,
  tracksLayerLine,
} from './trackHeat';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 21, 18);

/** A straight path east along a latitude, one vertex every `stepDeg` of longitude. */
function eastward(n: number, stepDeg = 0.001, lat = 44): LineString {
  return {
    type: 'LineString',
    coordinates: Array.from({ length: n }, (_, i) => [-72.1 + i * stepDeg, lat]),
  };
}

function at(c: readonly number[]) {
  return { lng: c[0] as number, lat: c[1] as number };
}

/** Distance from a point to a segment, on a local flat projection (fine at these sizes). */
function toSegmentMeters(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const k = Math.cos(((a[1] as number) * Math.PI) / 180);
  const ax = (a[0] as number) * k;
  const bx = (b[0] as number) * k;
  const px = (p[0] as number) * k;
  const ay = a[1] as number;
  const by = b[1] as number;
  const py = p[1] as number;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  return Math.hypot(px - qx, py - qy) * 111_320;
}

const coordArb = fc.tuple(
  fc.double({ min: -72.3, max: -71.9, noNaN: true }),
  fc.double({ min: 43.5, max: 44.5, noNaN: true }),
);
const pathArb = fc.array(coordArb, { minLength: 2, maxLength: 30 });

describe('trackRecencyWeight — how much a skate counts by its age', () => {
  it('counts in full for its first two days, nothing from ten days on', () => {
    expect(trackRecencyWeight(NOW, NOW)).toBe(1);
    expect(trackRecencyWeight(NOW - 47 * HOUR, NOW)).toBe(1);
    expect(trackRecencyWeight(NOW - 48 * HOUR, NOW)).toBe(1);
    expect(trackRecencyWeight(NOW - 6 * DAY, NOW)).toBeCloseTo(0.5);
    expect(trackRecencyWeight(NOW - 10 * DAY + 1, NOW)).toBeGreaterThan(0);
    expect(trackRecencyWeight(NOW - 10 * DAY, NOW)).toBe(0);
    expect(trackRecencyWeight(NOW - 400 * DAY, NOW)).toBe(0);
  });

  it('counts a start in the future in full, and a bad time for nothing', () => {
    expect(trackRecencyWeight(NOW + HOUR, NOW)).toBe(1);
    expect(trackRecencyWeight(Number.NaN, NOW)).toBe(0);
    expect(trackRecencyWeight(NOW, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('holds its end weight up to the cutoff when one is set, and takes a sharper fade', () => {
    const floored: TrackHeatSettings = { ...TRACK_HEAT, endWeight: 0.2 };
    expect(trackRecencyWeight(NOW - 10 * DAY + 1, NOW, floored)).toBeCloseTo(0.2);
    expect(trackRecencyWeight(NOW - 10 * DAY, NOW, floored)).toBe(0);
    const sharp: TrackHeatSettings = { ...TRACK_HEAT, fadeExponent: 2 };
    expect(trackRecencyWeight(NOW - 6 * DAY, NOW, sharp)).toBeCloseTo(0.25);
    // A nonsense exponent falls back to linear rather than inverting the fade.
    const bad: TrackHeatSettings = { ...TRACK_HEAT, fadeExponent: -1 };
    expect(trackRecencyWeight(NOW - 6 * DAY, NOW, bad)).toBeCloseTo(0.5);
    // A full-strength span longer than the window is the window.
    const long: TrackHeatSettings = { ...TRACK_HEAT, fullStrengthHours: 1000 };
    expect(trackRecencyWeight(NOW - 9 * DAY, NOW, long)).toBe(1);
    expect(trackRecencyWeight(NOW - 10 * DAY, NOW, long)).toBe(0);
  });

  it('never rises with age, stays in 0–1, and is zero exactly from the window on', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -2 * DAY, max: 30 * DAY }),
        fc.integer({ min: 0, max: 30 * DAY }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0.25, max: 4, noNaN: true }),
        (age, more, endWeight, fadeExponent) => {
          const s: TrackHeatSettings = { ...TRACK_HEAT, endWeight, fadeExponent };
          const younger = trackRecencyWeight(NOW - age, NOW, s);
          const older = trackRecencyWeight(NOW - age - more, NOW, s);
          expect(older).toBeLessThanOrEqual(younger);
          expect(younger).toBeGreaterThanOrEqual(0);
          expect(younger).toBeLessThanOrEqual(1);
          expect(younger === 0).toBe(age >= trackHeatWindowMs(s));
        },
      ),
    );
  });

  it('starts its window ten days back', () => {
    expect(trackHeatWindowStartMs(NOW)).toBe(NOW - 10 * DAY);
  });

  it('weighs on an hourly clock, never ahead of the real one', () => {
    expect(trackHeatClock(NOW + 59 * 60_000)).toBe(NOW);
    expect(trackHeatClock(NOW + HOUR)).toBe(NOW + HOUR);
    expect(trackHeatClock(NOW + 1, { ...TRACK_HEAT, clockMinutes: 0 })).toBe(NOW);
  });

  it('ends its window an hour of clock skew ahead, as a report’s skate time may run', () => {
    expect(trackHeatWindowEndMs(NOW)).toBe(NOW + SKATE_TIME_FUTURE_TOLERANCE_MS);
  });

  it('gives a skate’s start out to its hour, never later than it was', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 4_000_000_000_000 }), (start) => {
        const published = trackHeatPublishedStart(start);
        expect(published).toBeLessThanOrEqual(start);
        expect(start - published).toBeLessThan(HOUR);
        expect(published % HOUR).toBe(0);
      }),
    );
  });
});

describe('tracksLayerLine — the menu line takes its number from the window', () => {
  it('says ten days today, and follows the setting', () => {
    expect(tracksLayerLine()).toBe('Where reports from the last 10 days skated');
    expect(tracksLayerLine({ ...TRACK_HEAT, windowDays: 7 })).toBe(
      'Where reports from the last 7 days skated',
    );
  });
});

describe('samplePathEvenly — points along a path, evenly on the ground', () => {
  it('keeps both ends and steps the spacing between them', () => {
    const path = eastward(11); // ~800 m
    const points = samplePathEvenly(path.coordinates, 25);
    expect(points[0]).toEqual(path.coordinates[0]);
    expect(points.at(-1)).toEqual(path.coordinates.at(-1));
    const length = pathLengthMeters(path.coordinates);
    expect(points.length).toBe(Math.floor(length / 25) + 2);
    for (let i = 1; i < points.length - 1; i++) {
      expect(haversineMeters(at(points[i - 1] ?? []), at(points[i] ?? []))).toBeCloseTo(25, 0);
    }
  });

  it('returns what it can of a degenerate path', () => {
    expect(samplePathEvenly([], 25)).toEqual([]);
    expect(samplePathEvenly([[-72, 44]], 25)).toEqual([[-72, 44]]);
    expect(samplePathEvenly([[Number.NaN, 44]], 25)).toEqual([]);
    expect(
      samplePathEvenly(
        [
          [-72, 44],
          [-72.01, 44],
        ],
        0,
      ),
    ).toEqual([[-72, 44]]);
    // A repeated vertex is a zero-length segment, not a division by zero.
    expect(
      samplePathEvenly(
        [
          [-72, 44],
          [-72, 44],
        ],
        25,
      ),
    ).toEqual([[-72, 44]]);
  });

  it('never puts a point off the path, and never past either end of it', () => {
    fc.assert(
      fc.property(pathArb, fc.double({ min: 5, max: 200, noNaN: true }), (coords, spacing) => {
        const points = samplePathEvenly(coords, spacing);
        expect(points[0]).toEqual(coords[0]);
        for (const p of points) {
          let nearest = Number.POSITIVE_INFINITY;
          for (let i = 1; i < coords.length; i++) {
            nearest = Math.min(
              nearest,
              toSegmentMeters(p, coords[i - 1] as number[], coords[i] as number[]),
            );
          }
          expect(nearest).toBeLessThan(0.5);
        }
      }),
    );
  });

  it('spends one point per spacing of length, give or take the ends', () => {
    fc.assert(
      fc.property(pathArb, fc.double({ min: 5, max: 200, noNaN: true }), (coords, spacing) => {
        const points = samplePathEvenly(coords, spacing);
        const expected = pathLengthMeters(coords) / spacing;
        expect(points.length).toBeGreaterThanOrEqual(Math.floor(expected));
        expect(points.length).toBeLessThanOrEqual(Math.floor(expected) + 2);
      }),
    );
  });

  it('samples a clipped path only on what the clip kept (D58)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 8, max: 80 }), (n) => {
        const path = eastward(n, 0.0007); // ~56 m a step, straight
        const clipped = clipPathEnds(path);
        if (!clipped) return;
        const first = path.coordinates[0] as number[];
        const last = path.coordinates.at(-1) as number[];
        for (const p of samplePathEvenly(clipped.coordinates, 25)) {
          expect(haversineMeters(at(p), at(first))).toBeGreaterThanOrEqual(PUT_IN_CLIP_M - 0.5);
          expect(haversineMeters(at(p), at(last))).toBeGreaterThanOrEqual(PUT_IN_CLIP_M - 0.5);
        }
      }),
    );
  });
});

describe('trackHeatPoints — the heat layer’s points', () => {
  it('weights each skate by its own age at the viewer’s clock, and drops the ones past the window', () => {
    const fc1 = trackHeatPoints(
      [
        { path: eastward(5), startTime: NOW - HOUR, opacity: 0.1 },
        { path: eastward(5, 0.001, 44.01), startTime: NOW - 6 * DAY, opacity: 1 },
        { path: eastward(5, 0.001, 44.02), startTime: NOW - 11 * DAY, opacity: 1 },
      ],
      NOW,
    );
    const weights = new Set(fc1.features.map((f) => f.properties.weight));
    expect([...weights].sort()).toEqual([0.5, 1].sort());
    expect(fc1.features.every((f) => (f.geometry.coordinates[1] as number) < 44.015)).toBe(true);
  });

  it('falls back to the server’s weight for a server that sends no start time', () => {
    const points = trackHeatPoints(
      [
        { path: eastward(3), opacity: 0.4 },
        { path: eastward(3), opacity: Number.NaN },
        { path: eastward(3), opacity: 0 },
      ],
      NOW,
    );
    expect(points.features.length).toBeGreaterThan(0);
    expect(points.features.every((f) => f.properties.weight === 0.4)).toBe(true);
  });

  it('is empty with nothing to draw', () => {
    expect(trackHeatPoints([], NOW).features).toEqual([]);
  });

  it('spreads samples past the budget and weights them up, so the heat per meter holds', () => {
    const tracks = Array.from({ length: 10 }, (_, i) => ({
      path: eastward(40, 0.001, 44 + i * 0.01), // ~3.1 km each
      startTime: NOW,
      opacity: 1,
    }));
    const roomy = trackHeatPoints(tracks, NOW);
    const tight = trackHeatPoints(tracks, NOW, { ...TRACK_HEAT, maxSamples: 800 });
    expect(tight.features.length).toBeLessThan(roomy.features.length);
    expect(tight.features.length).toBeLessThanOrEqual(800);
    const heat = (fcx: typeof roomy) =>
      fcx.features.reduce((sum, f) => sum + f.properties.weight, 0);
    // Total weight is length / nominal spacing either way, give or take the ends of each path.
    expect(heat(tight) / heat(roomy)).toBeGreaterThan(0.9);
    expect(heat(tight) / heat(roomy)).toBeLessThan(1.1);
  });

  it('never spaces samples wider than half the heat radius, budget or not', () => {
    const tracks = [{ path: eastward(200, 0.001), startTime: NOW, opacity: 1 }];
    const starved = trackHeatPoints(tracks, NOW, { ...TRACK_HEAT, maxSamples: 3 });
    const top = Math.max(...starved.features.map((f) => f.properties.weight));
    expect(top).toBeCloseTo(maxSampleSpacingMeters() / TRACK_HEAT.sampleSpacingMeters);
  });
});

describe('the heat on screen — soft at every zoom, and clear of a clipped stretch', () => {
  const zooms = Array.from(
    { length: (TRACK_HEAT_MAX_ZOOM - TRACK_HEAT_MIN_ZOOM) * 4 + 1 },
    (_, i) => TRACK_HEAT_MIN_ZOOM + i / 4,
  );

  it('works out meters per pixel on MapLibre’s 512-pixel tiles', () => {
    expect(metersPerPixel(0, 0)).toBeCloseTo(78_271.5, 0);
    expect(metersPerPixel(1, 60)).toBeCloseTo(78_271.5 / 4, 0);
  });

  it('keeps the spread wider than the sample spacing at every zoom, so a path never beads', () => {
    for (const z of zooms) {
      expect(heatRadiusMetersAt(z)).toBeGreaterThan(maxSampleSpacingMeters());
      expect(heatRadiusPxAt(z)).toBeGreaterThanOrEqual(TRACK_HEAT.minRadiusPx);
    }
  });

  it('holds the ground radius where it is visible, and the pixel floor where it is not', () => {
    expect(heatRadiusMetersAt(18)).toBeCloseTo(TRACK_HEAT.radiusMeters);
    expect(heatRadiusPxAt(4)).toBe(TRACK_HEAT.minRadiusPx);
  });

  it('aims one fresh path at the same density wherever the floor widens it', () => {
    for (const z of zooms) {
      const density =
        (heatIntensityAt(z) * heatRadiusMetersAt(z)) / (3 * TRACK_HEAT.sampleSpacingMeters);
      expect(density).toBeCloseTo(TRACK_HEAT.singlePathDensity);
    }
  });

  it('never reaches over the put-in clip where a clipped stretch could be made out (D58)', () => {
    for (const z of zooms) expect(heatRespectsClipAt(z)).toBe(true);
    // Where the map is close enough to make out a door, the reach is under the clip outright.
    const close = zooms.filter(
      (z) => PUT_IN_CLIP_M / metersPerPixel(z, TRACK_HEAT.referenceLatitude) >= CLIP_UNRESOLVED_PX,
    );
    expect(close.length).toBeGreaterThan(0);
    for (const z of close) expect(heatReachMetersAt(z)).toBeLessThan(PUT_IN_CLIP_M);
  });

  it('holds north of the reference latitude too, where a pixel covers less ground', () => {
    // MapLibre spreads a point over the same pixels at every latitude, so the reach on the ground
    // scales with the pixel's size there: widest at the reference latitude, shorter to the north.
    for (let lat = TRACK_HEAT.referenceLatitude; lat <= 50; lat += 0.5) {
      for (const z of zooms) {
        const scale = metersPerPixel(z, lat) / metersPerPixel(z, TRACK_HEAT.referenceLatitude);
        const reach = heatReachMetersAt(z) * scale;
        const unresolved = PUT_IN_CLIP_M / metersPerPixel(z, lat) < CLIP_UNRESOLVED_PX;
        expect(reach < PUT_IN_CLIP_M || unresolved).toBe(true);
      }
    }
  });

  it('would not hold south of it: the reference latitude is the guard’s southern edge', () => {
    const atFortyFour: TrackHeatSettings = { ...TRACK_HEAT, referenceLatitude: 44 };
    // Stops worked out at 44°N, drawn at 38°N: the same pixels cover about 10% more ground.
    const scale = metersPerPixel(16, 38) / metersPerPixel(16, 44);
    expect(heatReachMetersAt(16, atFortyFour) * scale).toBeGreaterThan(PUT_IN_CLIP_M);
  });

  it('fails the clip check for a spread that would reach over it — the guard is live', () => {
    const wide: TrackHeatSettings = { ...TRACK_HEAT, radiusMeters: 200 };
    expect(zooms.some((z) => !heatRespectsClipAt(z, wide))).toBe(true);
  });
});

describe('trackHeatPaint — one paint for the web and the phone', () => {
  it('ramps the one track color up from clear, with nothing that reads as a verdict', () => {
    const paint = trackHeatPaint('#2fd3f4');
    expect(paint['heatmap-color']).toEqual([
      'interpolate',
      ['linear'],
      ['heatmap-density'],
      0,
      'rgba(47,211,244,0)',
      0.6,
      '#2fd3f4',
      1,
      '#2fd3f4',
    ]);
    expect(paint['heatmap-opacity']).toBe(TRACK_HEAT.opacity);
    const radius = paint['heatmap-radius'] as unknown[];
    expect(radius.slice(0, 3)).toEqual(['interpolate', ['exponential', 2], ['zoom']]);
    expect(radius).toHaveLength(3 + 2 * (TRACK_HEAT_MAX_ZOOM - TRACK_HEAT_MIN_ZOOM + 1));
  });

  it('starts a color it cannot read from clear black', () => {
    expect(clearOf('#abc')).toBe('rgba(170,187,204,0)');
    expect(clearOf('oklch(0.8 0.1 200)')).toBe('rgba(0,0,0,0)');
  });
});
