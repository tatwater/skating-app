import fc from 'fast-check';
import type { LineString, Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { pointInPolygon } from './geometry';
import { SKATE_TIME_FUTURE_TOLERANCE_MS } from './report';
import { PUT_IN_CLIP_M } from './track';
import {
  CLIP_UNRESOLVED_PX,
  cellCounts,
  cellKey,
  cellOfKey,
  cellsOnPath,
  latticeStepMetersAt,
  latticeStepPxAt,
  marksRespectClip,
  metersPerPixel,
  TRACK_BAND_METERS,
  TRACK_LAYER,
  TRACK_LAYER_MAX_ZOOM,
  TRACK_MARKS_BOTTOM_LAYER_ID,
  type TrackLayerSettings,
  type TrackMarkInput,
  trackLatticePoint,
  trackLayerClock,
  trackMarkLayers,
  trackMarkLevels,
  trackMarkStep,
  trackMarks,
  trackPaintReachMeters,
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
    const a = c[Math.max(0, i - 1)] as number[];
    nearest = Math.min(nearest, toSegmentMeters(p, a, c[i] as number[]));
  }
  return nearest;
}

/** A mark's center: the mean of its six corners. */
function centerOf(f: { geometry: Polygon }): [number, number] {
  const ring = f.geometry.coordinates[0]?.slice(0, 6) ?? [];
  let lng = 0;
  let lat = 0;
  for (const c of ring) {
    lng += c[0] as number;
    lat += c[1] as number;
  }
  return [lng / 6, lat / 6];
}

const fresh = (path: LineString): TrackMarkInput => ({ path, startTime: NOW - HOUR, opacity: 1 });
const onLevel = (fcx: ReturnType<typeof trackMarks>, level: number) =>
  fcx.features.filter((f) => f.properties.level === level);
const stepsOf = (fcx: ReturnType<typeof trackMarks>) =>
  new Set(fcx.features.map((f) => f.properties.step));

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
  it('rings any skate at all, fills from two fresh skates’ worth, and saves the top for a corridor', () => {
    expect(trackMarkStep(0)).toBe(0);
    expect(trackMarkStep(0.01)).toBe(1);
    expect(trackMarkStep(1.99)).toBe(1);
    expect(trackMarkStep(2)).toBe(2);
    expect(trackMarkStep(4.99)).toBe(2);
    expect(trackMarkStep(5)).toBe(3);
    expect(trackMarkStep(40)).toBe(3);
  });
});

describe('the lattice — fixed to the ground, each coarser one inside the finer', () => {
  it('puts every coarser point on a finer one, so no mark jumps as the map zooms', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: TRACK_LAYER.latticeStepsMeters.length - 2 }),
        fc.integer({ min: 4_000_000, max: 6_000_000 }),
        fc.integer({ min: -9_000_000, max: -7_000_000 }),
        (level, coarseRow, coarseCol) => {
          // Rows a step apart in latitude terms are far too many here; scale them to the level.
          const row = Math.round(coarseRow / 2 ** (level + 1));
          const col = Math.round(coarseCol / 2 ** (level + 1));
          const odd = ((row % 2) + 2) % 2;
          const coarse = trackLatticePoint(level + 1, row, col);
          const fine = trackLatticePoint(level, 2 * row, 2 * col + odd);
          expect(coarse[0]).toBeCloseTo(fine[0], 9);
          expect(coarse[1]).toBeCloseTo(fine[1], 9);
        },
      ),
    );
  });

  it('gives the same marks for the same skates, whatever order they arrive in', () => {
    fc.assert(
      fc.property(fc.array(lakeArb, { minLength: 1, maxLength: 5 }), (lines) => {
        const tracks = lines.map((l) => fresh(straight(l.lng, l.lat, l.bearing, l.meters)));
        const once = trackMarks(tracks, NOW);
        expect(trackMarks(tracks, NOW)).toEqual(once);
        const key = (f: (typeof once.features)[number]) =>
          `${f.properties.level}:${f.properties.step}:${JSON.stringify(f.geometry.coordinates)}`;
        const reversed = trackMarks([...tracks].reverse(), NOW);
        expect(reversed.features.map(key).sort()).toEqual(once.features.map(key).sort());
      }),
      { numRuns: 25 },
    );
  });
});

describe('trackMarks — the cells skates passed through', () => {
  it('keys a cell as one number and reads it back, anywhere on the map', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -2_000_000, max: 2_000_000 }),
        fc.integer({ min: -2_000_000, max: 2_000_000 }),
        (row, col) => {
          expect(cellOfKey(cellKey(row, col))).toEqual([row, col]);
        },
      ),
    );
  });

  it('counts a skate once in a cell, however often it crossed it', () => {
    fc.assert(
      fc.property(
        lakeArb,
        fc.integer({ min: 2, max: 4 }),
        ({ lng, lat, bearing, meters }, laps) => {
          const out = straight(lng, lat, bearing, meters);
          const loops: LineString = {
            type: 'LineString',
            coordinates: Array.from({ length: laps }, (_, i) =>
              i % 2 === 0 ? out.coordinates : [...out.coordinates].reverse(),
            ).flat(),
          };
          const once = cellCounts([{ coords: out.coordinates, weight: 1 }], 0);
          const many = cellCounts([{ coords: loops.coordinates, weight: 1 }], 0);
          expect([...many.values()].every((v) => v === 1)).toBe(true);
          expect(new Set(many.keys())).toEqual(new Set(once.keys()));
          // Two skates on the same route are two.
          const two = cellCounts(
            [
              { coords: out.coordinates, weight: 1 },
              { coords: out.coordinates, weight: 1 },
            ],
            0,
          );
          expect([...two.values()].every((v) => v === 2)).toBe(true);
        },
      ),
      { numRuns: 40 },
    );
  });

  it('lights only cells the path ran through: one skate is a chain of 16 m cells (D3)', () => {
    fc.assert(
      fc.property(lakeArb, ({ lng, lat, bearing, meters }) => {
        const path = straight(lng, lat, bearing, meters);
        const marks = onLevel(trackMarks([fresh(path)], NOW), 0);
        expect(marks.length).toBeGreaterThan(0);
        const step = latticeStepMetersAt(0, lat);
        expect(step).toBeLessThanOrEqual(TRACK_BAND_METERS + 1e-9);
        for (const f of marks) {
          // A cell's point is never further from a spot in it than the cell's corner.
          expect(toPathMeters(centerOf(f), path)).toBeLessThanOrEqual((step / Math.sqrt(3)) * 1.01);
        }
        // About one cell per step of travel: a chain, never a band of several abreast.
        expect(marks.length).toBeLessThanOrEqual(2 * (meters / step) + 3);
      }),
      { numRuns: 60 },
    );
  });

  it('never draws a mark wider than its step', () => {
    for (const share of TRACK_LAYER.markRadiusShares) {
      // A pointy-top hexagon is √3 × radius across its flats and 2 × radius corner to corner.
      expect(Math.sqrt(3) * share).toBeLessThan(1);
      expect(2 * share).toBeLessThan(1);
    }
  });

  it('lights nothing for a skate ten days old or more, and always shows a lone one younger', () => {
    const path = straight(-72.1, 44.5, 30, 300);
    fc.assert(
      fc.property(fc.integer({ min: 10 * DAY, max: 400 * DAY }), (age) => {
        expect(trackMarks([{ path, startTime: NOW - age, opacity: 1 }], NOW).features).toEqual([]);
      }),
      { numRuns: 30 },
    );
    fc.assert(
      fc.property(fc.integer({ min: -HOUR, max: 10 * DAY - 1 }), (age) => {
        const marks = trackMarks([{ path, startTime: NOW - age, opacity: 0 }], NOW);
        expect(marks.features.length).toBeGreaterThan(0);
        expect(stepsOf(marks)).toEqual(new Set([1]));
      }),
      { numRuns: 30 },
    );
  });

  it('fills a corridor several skates share, and saves the top step for a busy one', () => {
    const path = straight(-72.1, 44.5, 60, 400);
    expect(stepsOf(trackMarks([fresh(path)], NOW))).toEqual(new Set([1]));
    expect(stepsOf(trackMarks([fresh(path), fresh(path)], NOW))).toEqual(new Set([2]));
    expect(
      stepsOf(
        trackMarks(
          Array.from({ length: 5 }, () => fresh(path)),
          NOW,
        ),
      ),
    ).toEqual(new Set([3]));
  });

  it('falls back to the server’s weight without a start, and skips a bad vertex', () => {
    const path = straight(-72.1, 44.5, 0, 200);
    expect(trackMarks([{ path, opacity: 0.5 }], NOW).features.length).toBeGreaterThan(0);
    expect(trackMarks([{ path, opacity: Number.NaN }], NOW).features).toEqual([]);
    const broken: LineString = {
      type: 'LineString',
      coordinates: [
        ...path.coordinates.slice(0, 3),
        [Number.NaN, 44.5],
        ...path.coordinates.slice(3),
      ],
    };
    expect(cellsOnPath(broken.coordinates, 0).size).toBeGreaterThan(0);
    expect(trackMarks([], NOW).features).toEqual([]);
  });
});

describe('trackMarks — wholly on the water', () => {
  const lat = 44.5;
  const k = Math.cos((lat * Math.PI) / 180);
  const box = (cx: number, cy: number, halfM: number) => {
    const dx = halfM / (111_320 * k);
    const dy = halfM / 111_320;
    return [
      [cx - dx, cy - dy],
      [cx + dx, cy - dy],
      [cx + dx, cy + dy],
      [cx - dx, cy + dy],
      [cx - dx, cy - dy],
    ];
  };
  // A lake 300 m on a side with a 10 m island near its middle; the path runs out across the east shore.
  const water: Polygon = {
    type: 'Polygon',
    coordinates: [box(-72.1, lat, 150), box(-72.1 + 40 / (111_320 * k), lat, 5).reverse()],
  };
  const path = straight(-72.1, lat, 90, 400);

  it('draws a mark only where every point of it is on the water', () => {
    const everywhere = onLevel(trackMarks([fresh(path)], NOW), 0);
    const wet = onLevel(trackMarks([fresh(path)], NOW, { water }), 0);
    expect(wet.length).toBeGreaterThan(0);
    expect(wet.length).toBeLessThan(everywhere.length);
    for (const f of wet) {
      // Corners, center, and the edges' midpoints: nothing on land, nothing on the island.
      const ring = f.geometry.coordinates[0] as number[][];
      for (let i = 0; i < 6; i++) {
        const a = ring[i] as number[];
        const b = ring[i + 1] as number[];
        const [ax, ay] = a as [number, number];
        const [bx, by] = b as [number, number];
        for (const t of [0, 0.25, 0.5, 0.75]) {
          const p = { lng: ax + (bx - ax) * t, lat: ay + (by - ay) * t };
          expect(pointInPolygon(p, water)).toBe(true);
        }
      }
    }
  });

  it('drops a mark the island sits inside, even with every corner on the water', () => {
    const lake: Polygon = { type: 'Polygon', coordinates: [box(-72.1, lat, 150)] };
    const open = onLevel(trackMarks([fresh(path)], NOW, { water: lake }), 0);
    const target = open[Math.floor(open.length / 2)];
    if (!target) throw new Error('no marks');
    const [cx, cy] = centerOf(target);
    // A 1 m islet inside that one mark, off its center and clear of its corners.
    const islet: Polygon = {
      type: 'Polygon',
      coordinates: [box(-72.1, lat, 150), box(cx + 2 / (111_320 * k), cy, 0.5).reverse()],
    };
    expect(pointInPolygon({ lng: cx, lat: cy }, islet)).toBe(true);
    const around = onLevel(trackMarks([fresh(path)], NOW, { water: islet }), 0);
    expect(around).toHaveLength(open.length - 1);
    expect(around).not.toContainEqual(target);
  });
});

describe('the lattices on screen', () => {
  const levels = trackMarkLevels();

  it('runs coarsest to finest, each taking over where the last leaves off, the finest on in', () => {
    expect(levels.map((l) => l.level)).toEqual([4, 3, 2, 1, 0]);
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i]?.minzoom).toBe(levels[i - 1]?.maxzoom);
    }
    expect(levels.at(-1)?.maxzoom).toBe(TRACK_LAYER_MAX_ZOOM);
  });

  it('keeps the marks 8 to 16 px apart wherever a coarser lattice draws', () => {
    for (const l of levels.slice(0, -1)) {
      expect(latticeStepPxAt(l.level, l.minzoom)).toBeCloseTo(TRACK_LAYER.minMarkSpacingPx, 1);
      expect(latticeStepPxAt(l.level, l.maxzoom)).toBeCloseTo(2 * TRACK_LAYER.minMarkSpacingPx, 1);
    }
  });

  it('puts the 16 m lattice in from about zoom 14.7 at Mascoma’s latitude', () => {
    const finest = levels.at(-1);
    // 8 px apart there; the step is set at 38°N, so at 43.6°N it is a little finer and comes in
    // a tenth of a zoom later than a step set at 16 m there would.
    expect(finest?.minzoom).toBeGreaterThan(14.8);
    expect(finest?.minzoom).toBeLessThan(15);
    expect(latticeStepMetersAt(0, 43.6)).toBeCloseTo(14.7, 1);
    expect(metersPerPixel(0, 0)).toBeCloseTo(78_271.5, 0);
  });

  it('stays inside the put-in clip wherever a clipped stretch could be made out (D58)', () => {
    for (let lat = TRACK_LAYER.referenceLatitude; lat <= 50; lat += 0.5) {
      for (const l of levels) expect(marksRespectClip(l, lat)).toBe(true);
    }
    // Every lattice but the coarsest is under the clip outright.
    for (const l of levels.slice(1)) {
      expect(trackPaintReachMeters(l.level)).toBeLessThan(PUT_IN_CLIP_M);
    }
    const coarsest = levels[0];
    if (!coarsest) throw new Error('no levels');
    expect(
      PUT_IN_CLIP_M / metersPerPixel(coarsest.maxzoom, TRACK_LAYER.referenceLatitude),
    ).toBeLessThan(CLIP_UNRESOLVED_PX);
  });

  it('fails the clip check for marks that would reach over it — the guard is live', () => {
    const wide: TrackLayerSettings = { ...TRACK_LAYER, minMarkSpacingPx: 30 };
    expect(trackMarkLevels(wide).some((l) => !marksRespectClip(l, 38, wide))).toBe(true);
  });
});

describe('trackMarkLayers — one set of layers for the web and the phone', () => {
  const layers = trackMarkLayers('#2fd3f4');

  it('gives each lattice a fill for the filled steps and a hairline ring for the lowest', () => {
    expect(layers).toHaveLength(2 * TRACK_LAYER.latticeStepsMeters.length);
    expect(layers[0]?.id).toBe(TRACK_MARKS_BOTTOM_LAYER_ID);
    const fill = layers.find((l) => l.id === 'track-marks-0-fill');
    const ring = layers.find((l) => l.id === 'track-marks-0-ring');
    expect(fill?.type).toBe('fill');
    expect(fill?.filter).toEqual(['all', ['==', ['get', 'level'], 0], ['>=', ['get', 'step'], 2]]);
    expect(fill?.paint['fill-color']).toBe('#2fd3f4');
    expect(fill?.paint['fill-opacity']).toEqual(['match', ['get', 'step'], 2, 0.9, 1]);
    expect(ring?.type).toBe('line');
    expect(ring?.filter).toEqual(['all', ['==', ['get', 'level'], 0], ['==', ['get', 'step'], 1]]);
    expect(ring?.paint['line-width']).toBe(1.2);
    expect(ring?.paint['line-offset']).toBe(-0.6);
    expect(ring?.maxzoom).toBe(TRACK_LAYER_MAX_ZOOM);
  });

  it('winds each mark counterclockwise, so the ring’s inset falls inside it', () => {
    const marks = trackMarks([fresh(straight(-72.1, 44.5, 45, 200))], NOW);
    for (const f of marks.features) {
      const ring = f.geometry.coordinates[0] as number[][];
      let area = 0;
      for (let i = 0; i < ring.length - 1; i++) {
        const a = ring[i] as number[];
        const b = ring[i + 1] as number[];
        area += (a[0] as number) * (b[1] as number) - (b[0] as number) * (a[1] as number);
      }
      expect(area).toBeGreaterThan(0);
      expect(ring[0]).toEqual(ring.at(-1));
    }
  });
});
