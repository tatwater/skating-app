import fc from 'fast-check';
import type { LineString, Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { pointInPolygon } from './geometry';
import { SKATE_TIME_FUTURE_TOLERANCE_MS } from './report';
import { PUT_IN_CLIP_M } from './track';
import {
  captureMeters,
  latticeSpacingMetersAt,
  latticeSpacingPxAt,
  markRadiusPxAt,
  marksRespectClip,
  metersPerPixel,
  TRACK_BAND_HALF_WIDTH_M,
  TRACK_LAYER,
  TRACK_LAYER_MAX_ZOOM,
  TRACK_MARKS_BOTTOM_LAYER_ID,
  type TrackLayerSettings,
  type TrackMarkInput,
  trackLayerClock,
  trackMarkFilter,
  trackMarkLevels,
  trackMarkPaint,
  trackMarkStep,
  trackMarks,
  trackPaintReachMetersAt,
  trackPublishedStart,
  trackRecencyWeight,
  tracksLayerLine,
  trackWindowEndMs,
  trackWindowMs,
  trackWindowStartMs,
} from './trackLayer';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 21, 18);

/** A straight path from a point, `meters` long on a bearing, as `n` segments. */
function straight(lng: number, lat: number, bearingDeg: number, meters: number, n = 8): LineString {
  const k = Math.cos((lat * Math.PI) / 180);
  const dx = (Math.sin((bearingDeg * Math.PI) / 180) * meters) / (111_320 * k);
  const dy = (Math.cos((bearingDeg * Math.PI) / 180) * meters) / 111_320;
  return {
    type: 'LineString',
    coordinates: Array.from({ length: n + 1 }, (_, i) => [lng + (dx * i) / n, lat + (dy * i) / n]),
  };
}

/** Distance from a point to a segment on the ground, on a local flat projection. */
function toSegmentMeters(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const k = Math.cos(((a[1] as number) * Math.PI) / 180);
  const [px, py, ax, ay, bx, by] = [p[0], p[1], a[0], a[1], b[0], b[1]].map((v, i) =>
    i % 2 === 0 ? (v as number) * k * 111_320 : (v as number) * 111_320,
  ) as [number, number, number, number, number, number];
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function toPathMeters(p: readonly number[], path: LineString): number {
  let nearest = Number.POSITIVE_INFINITY;
  const c = path.coordinates;
  for (let i = 0; i < c.length; i++) {
    nearest = Math.min(
      nearest,
      toSegmentMeters(p, c[Math.max(0, i - 1)] as number[], c[i] as number[]),
    );
  }
  return nearest;
}

const fresh = (path: LineString): TrackMarkInput => ({ path, startTime: NOW - HOUR, opacity: 1 });
const onLevel = (fcx: ReturnType<typeof trackMarks>, level: number) =>
  fcx.features.filter((f) => f.properties.level === level);
const keyOf = (f: { geometry: { coordinates: number[] } }) =>
  f.geometry.coordinates.map((v) => v.toFixed(7)).join(',');

const lakeArb = fc.record({
  lng: fc.double({ min: -75, max: -69, noNaN: true }),
  lat: fc.double({ min: 38, max: 49, noNaN: true }),
  bearing: fc.double({ min: 0, max: 360, noNaN: true }),
  meters: fc.double({ min: 20, max: 1500, noNaN: true }),
});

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
    const floored: TrackLayerSettings = { ...TRACK_LAYER, endWeight: 0.2 };
    expect(trackRecencyWeight(NOW - 10 * DAY + 1, NOW, floored)).toBeCloseTo(0.2);
    expect(trackRecencyWeight(NOW - 10 * DAY, NOW, floored)).toBe(0);
    const sharp: TrackLayerSettings = { ...TRACK_LAYER, fadeExponent: 2 };
    expect(trackRecencyWeight(NOW - 6 * DAY, NOW, sharp)).toBeCloseTo(0.25);
    // A nonsense exponent falls back to linear rather than inverting the fade.
    const bad: TrackLayerSettings = { ...TRACK_LAYER, fadeExponent: -1 };
    expect(trackRecencyWeight(NOW - 6 * DAY, NOW, bad)).toBeCloseTo(0.5);
    // A full-strength span longer than the window is the window.
    const long: TrackLayerSettings = { ...TRACK_LAYER, fullStrengthHours: 1000 };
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
          const s: TrackLayerSettings = { ...TRACK_LAYER, endWeight, fadeExponent };
          const younger = trackRecencyWeight(NOW - age, NOW, s);
          const older = trackRecencyWeight(NOW - age - more, NOW, s);
          expect(older).toBeLessThanOrEqual(younger);
          expect(younger).toBeGreaterThanOrEqual(0);
          expect(younger).toBeLessThanOrEqual(1);
          expect(younger === 0).toBe(age >= trackWindowMs(s));
        },
      ),
    );
  });

  it('starts its window ten days back', () => {
    expect(trackWindowStartMs(NOW)).toBe(NOW - 10 * DAY);
  });

  it('weighs on an hourly clock, never ahead of the real one', () => {
    expect(trackLayerClock(NOW + 59 * 60_000)).toBe(NOW);
    expect(trackLayerClock(NOW + HOUR)).toBe(NOW + HOUR);
    expect(trackLayerClock(NOW + 1, { ...TRACK_LAYER, clockMinutes: 0 })).toBe(NOW);
  });

  it('ends its window an hour of clock skew ahead, as a report’s skate time may run', () => {
    expect(trackWindowEndMs(NOW)).toBe(NOW + SKATE_TIME_FUTURE_TOLERANCE_MS);
  });

  it('gives a skate’s start out to its hour, never later than it was', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 4_000_000_000_000 }), (start) => {
        const published = trackPublishedStart(start);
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
    expect(tracksLayerLine({ ...TRACK_LAYER, windowDays: 7 })).toBe(
      'Where reports from the last 7 days skated',
    );
  });
});

describe('trackMarkStep — three hard steps', () => {
  it('lights any skate at all, a fresh one alone one step up, several fresh ones the top', () => {
    expect(trackMarkStep(0)).toBe(0);
    expect(trackMarkStep(0.01)).toBe(1);
    expect(trackMarkStep(0.74)).toBe(1);
    expect(trackMarkStep(1)).toBe(2);
    expect(trackMarkStep(2)).toBe(3);
    expect(trackMarkStep(40)).toBe(3);
  });
});

describe('trackMarks — the lattice points skates passed', () => {
  it('lights only points a skate passed within the capture distance of, on every lattice', () => {
    fc.assert(
      fc.property(lakeArb, ({ lng, lat, bearing, meters }) => {
        const path = straight(lng, lat, bearing, meters);
        const marks = trackMarks([fresh(path)], NOW);
        expect(marks.features.length).toBeGreaterThan(0);
        for (const f of marks.features) {
          const d = toPathMeters(f.geometry.coordinates, path);
          expect(d).toBeLessThanOrEqual(captureMeters(f.properties.level) * 1.01 + 0.05);
        }
      }),
      { numRuns: 60 },
    );
  });

  it('leaves no gap along a path: every stretch of it has a lit point within the capture', () => {
    fc.assert(
      fc.property(lakeArb, ({ lng, lat, bearing, meters }) => {
        const path = straight(lng, lat, bearing, meters, 1);
        const marks = onLevel(trackMarks([fresh(path)], NOW), 0);
        const [ax, ay] = path.coordinates[0] as [number, number];
        const [bx, by] = path.coordinates[1] as [number, number];
        for (let i = 0; i <= 20; i++) {
          const p = [ax + ((bx - ax) * i) / 20, ay + ((by - ay) * i) / 20];
          const nearest = Math.min(
            ...marks.map((f) => toSegmentMeters(f.geometry.coordinates, p, p)),
          );
          expect(nearest).toBeLessThanOrEqual(captureMeters(0) * 1.01);
        }
      }),
      { numRuns: 40 },
    );
  });

  it('counts a skate once wherever it passed, however often: two skates outweigh one out and back', () => {
    const out = straight(-72.1, 44.5, 90, 400);
    const outAndBack: LineString = {
      type: 'LineString',
      coordinates: [...out.coordinates, ...[...out.coordinates].reverse()],
    };
    const once = trackMarks([fresh(out)], NOW);
    const twice = trackMarks([fresh(outAndBack)], NOW);
    expect(twice.features.map((f) => f.properties.step)).toEqual(
      once.features.map((f) => f.properties.step),
    );
    expect(new Set(once.features.map((f) => f.properties.step))).toEqual(new Set([2]));
    const two = trackMarks([fresh(out), fresh(out)], NOW);
    expect(new Set(two.features.map((f) => f.properties.step))).toEqual(new Set([3]));
  });

  it('always shows a lake’s one skate, however near the end of its window', () => {
    const path = straight(-72.1, 44.5, 30, 300);
    const late = trackMarks([{ path, startTime: NOW - 10 * DAY + HOUR, opacity: 0 }], NOW);
    expect(late.features.length).toBeGreaterThan(0);
    expect(new Set(late.features.map((f) => f.properties.step))).toEqual(new Set([1]));
    expect(trackMarks([{ path, startTime: NOW - 10 * DAY, opacity: 1 }], NOW).features).toEqual([]);
  });

  it('weighs a skate at the viewer’s clock, and falls back to the server’s weight without a start', () => {
    const path = straight(-72.1, 44.5, 0, 200);
    expect(trackMarks([{ path, startTime: NOW - 11 * DAY, opacity: 1 }], NOW).features).toEqual([]);
    const old = trackMarks([{ path, opacity: 0.5 }], NOW);
    expect(new Set(old.features.map((f) => f.properties.step))).toEqual(new Set([1]));
    expect(trackMarks([{ path, opacity: Number.NaN }], NOW).features).toEqual([]);
  });

  it('holds the lattice still: another skate adds marks and never moves one', () => {
    const a = straight(-72.1, 44.5, 45, 500);
    const b = straight(-72.098, 44.5, 135, 500);
    const alone = new Set(trackMarks([fresh(a)], NOW).features.map(keyOf));
    const both = new Set(trackMarks([fresh(a), fresh(b)], NOW).features.map(keyOf));
    for (const k of alone) expect(both.has(k)).toBe(true);
    expect(both.size).toBeGreaterThan(alone.size);
  });

  it('draws nothing off the water', () => {
    // A square lake 300 m on a side; the path runs from its middle out across the east shore.
    const lat = 44.5;
    const k = Math.cos((lat * Math.PI) / 180);
    const half = 150 / 111_320;
    const water: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [-72.1 - half / k, lat - half],
          [-72.1 + half / k, lat - half],
          [-72.1 + half / k, lat + half],
          [-72.1 - half / k, lat + half],
          [-72.1 - half / k, lat - half],
        ],
      ],
    };
    const path = straight(-72.1, lat, 90, 400);
    const everywhere = trackMarks([fresh(path)], NOW);
    const wet = trackMarks([fresh(path)], NOW, { water });
    expect(wet.features.length).toBeGreaterThan(0);
    expect(wet.features.length).toBeLessThan(everywhere.features.length);
    for (const f of wet.features) {
      const [lng, la] = f.geometry.coordinates as [number, number];
      expect(pointInPolygon({ lng, lat: la }, water)).toBe(true);
    }
  });

  it('skips a bad vertex rather than drawing across it, and draws a square lattice when asked', () => {
    const path = straight(-72.1, 44.5, 90, 200);
    const broken: LineString = {
      type: 'LineString',
      coordinates: [
        ...path.coordinates.slice(0, 3),
        [Number.NaN, 44.5],
        ...path.coordinates.slice(3),
      ],
    };
    expect(trackMarks([fresh(broken)], NOW).features.length).toBeGreaterThan(0);
    const square: TrackLayerSettings = { ...TRACK_LAYER, latticeShape: 'square' };
    const marks = trackMarks([fresh(path)], NOW, { settings: square });
    expect(marks.features.length).toBeGreaterThan(0);
    for (const f of marks.features) {
      expect(toPathMeters(f.geometry.coordinates, path)).toBeLessThanOrEqual(
        captureMeters(f.properties.level) * 1.01 + 0.05,
      );
    }
    expect(trackMarks([], NOW).features).toEqual([]);
  });
});

describe('the founder’s band: one skate never paints wider than about 16 m (D3, D486)', () => {
  const finest = trackMarkLevels().at(-1);

  it('holds on the finest lattice at every zoom it draws, at every latitude from 38°N', () => {
    expect(finest?.level).toBe(0);
    for (let lat = TRACK_LAYER.referenceLatitude; lat <= 50; lat += 0.5) {
      for (let z = finest?.minzoom ?? 0; z <= TRACK_LAYER_MAX_ZOOM; z += 0.25) {
        expect(trackPaintReachMetersAt(0, z, lat)).toBeLessThanOrEqual(
          TRACK_BAND_HALF_WIDTH_M + 1e-9,
        );
      }
    }
  });

  it('is what a real skate draws: no finest mark sits further than the capture from its path', () => {
    const path = straight(-72.1, 44.5, 17, 800);
    for (const f of onLevel(trackMarks([fresh(path)], NOW), 0)) {
      expect(toPathMeters(f.geometry.coordinates, path)).toBeLessThanOrEqual(
        captureMeters(0) + 0.05,
      );
    }
  });

  it('fails for a capture that would paint wider — the check is live', () => {
    const wide: TrackLayerSettings = { ...TRACK_LAYER, captureRatio: 1 };
    expect(trackPaintReachMetersAt(0, finest?.minzoom ?? 0, 38, wide)).toBeGreaterThan(
      TRACK_BAND_HALF_WIDTH_M,
    );
  });
});

describe('the lattices on screen', () => {
  const levels = trackMarkLevels();

  it('runs coarsest to finest, each taking over where the last leaves off, the finest on in', () => {
    expect(levels.map((l) => l.level)).toEqual([5, 4, 3, 2, 1, 0]);
    expect(levels[0]?.id).toBe(TRACK_MARKS_BOTTOM_LAYER_ID);
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i]?.minzoom).toBeCloseTo(levels[i - 1]?.maxzoom ?? Number.NaN, 9);
    }
    expect(levels.at(-1)?.maxzoom).toBe(TRACK_LAYER_MAX_ZOOM);
  });

  it('keeps the marks some 8 to 16 px apart wherever a lattice draws', () => {
    for (const l of levels.slice(0, -1)) {
      expect(latticeSpacingPxAt(l.level, l.minzoom)).toBeCloseTo(TRACK_LAYER.minMarkSpacingPx);
      expect(latticeSpacingPxAt(l.level, l.maxzoom)).toBeCloseTo(2 * TRACK_LAYER.minMarkSpacingPx);
    }
  });

  it('never lets two marks touch, and grows them with their step', () => {
    for (const l of levels) {
      for (const z of [l.minzoom, Math.min(l.maxzoom, 22)]) {
        const spacing = Math.min(latticeSpacingPxAt(l.level, z), TRACK_LAYER.maxMarkSpacingPx);
        expect(2 * markRadiusPxAt(l.level, 3, z)).toBeLessThan(spacing);
        expect(markRadiusPxAt(l.level, 1, z)).toBeLessThan(markRadiusPxAt(l.level, 2, z));
        expect(markRadiusPxAt(l.level, 2, z)).toBeLessThan(markRadiusPxAt(l.level, 3, z));
      }
    }
  });

  it('shrinks a lattice’s ground spacing to the north, never past the reference', () => {
    expect(latticeSpacingMetersAt(0, TRACK_LAYER.referenceLatitude)).toBeCloseTo(8);
    expect(latticeSpacingMetersAt(0, 44)).toBeLessThan(8);
    expect(metersPerPixel(0, 0)).toBeCloseTo(78_271.5, 0);
  });

  it('stays inside the put-in clip wherever a clipped stretch could be made out (D58)', () => {
    for (let lat = TRACK_LAYER.referenceLatitude; lat <= 50; lat += 0.5) {
      for (const l of levels) expect(marksRespectClip(l, lat)).toBe(true);
    }
    // The finest lattices, where a door could be made out, are under the clip outright.
    for (const l of levels.slice(-3)) {
      expect(
        trackPaintReachMetersAt(l.level, l.maxzoom === TRACK_LAYER_MAX_ZOOM ? 22 : l.maxzoom),
      ).toBeLessThan(PUT_IN_CLIP_M);
    }
  });

  it('fails the clip check for marks that would reach over it — the guard is live', () => {
    const wide: TrackLayerSettings = { ...TRACK_LAYER, captureRatio: 3 };
    expect(trackMarkLevels(wide).some((l) => !marksRespectClip(l, 38, wide))).toBe(true);
  });
});

describe('trackMarkPaint — one paint for the web and the phone', () => {
  const levels = trackMarkLevels();

  it('draws every step in the one track color, its size by step and zoom', () => {
    const finest = levels.at(-1);
    if (!finest) throw new Error('no levels');
    const paint = trackMarkPaint('#2fd3f4', finest);
    expect(paint['circle-color']).toBe('#2fd3f4');
    expect(paint['circle-opacity']).toBe(TRACK_LAYER.opacity);
    const radius = paint['circle-radius'] as unknown[];
    expect(radius.slice(0, 3)).toEqual(['interpolate', ['exponential', 2], ['zoom']]);
    const stops = radius.slice(3);
    // The finest grows until its marks are `maxMarkSpacingPx` apart, then holds to the last zoom.
    expect(stops).toHaveLength(6);
    expect(stops[4]).toBe(TRACK_LAYER_MAX_ZOOM);
    expect(stops[3]).toEqual(stops[5]);
    expect((stops[1] as unknown[]).slice(0, 2)).toEqual(['match', ['get', 'step']]);
    for (let i = 2; i < stops.length; i += 2) {
      expect(stops[i] as number).toBeGreaterThan(stops[i - 2] as number);
    }
  });

  it('gives a coarser lattice two stops, one at each end of its range', () => {
    const coarsest = levels[0];
    if (!coarsest) throw new Error('no levels');
    const radius = trackMarkPaint('#2fd3f4', coarsest)['circle-radius'] as unknown[];
    expect(radius.slice(3)).toHaveLength(4);
    expect(trackMarkFilter(coarsest)).toEqual(['==', ['get', 'level'], coarsest.level]);
  });
});
