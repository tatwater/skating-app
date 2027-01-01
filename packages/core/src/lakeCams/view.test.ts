import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { bearingDegrees, destinationPoint, haversineMeters } from '../geometry';
import { MAX_VIEW_WIDTH_DEG, MIN_VIEW_WIDTH_DEG } from './settings';
import {
  groupBySpot,
  normalizeBearing,
  normalizeWidth,
  viewWedgePath,
  viewWedgeRing,
} from './view';

const PIN = { lat: 44.28, lng: -73.98 };
const at = (meters: number, id: string, bearing = 90) => ({
  id,
  pin: destinationPoint(PIN, bearing, meters),
});
const ids = (groups: { id: string }[][]) => groups.map((g) => g.map((c) => c.id));

it('a direction is stored in [0, 360) and a width within its bounds', () => {
  expect(normalizeBearing(-90)).toBe(270);
  expect(normalizeBearing(720)).toBe(0);
  expect(normalizeBearing(Number.NaN)).toBeNull();
  expect(normalizeWidth(1)).toBe(MIN_VIEW_WIDTH_DEG);
  expect(normalizeWidth(999)).toBe(MAX_VIEW_WIDTH_DEG);
  expect(normalizeWidth(Infinity)).toBeNull();
  fc.assert(
    fc.property(fc.double({ noNaN: true, noDefaultInfinity: true }), (deg) => {
      const bearing = normalizeBearing(deg) as number;
      expect(bearing >= 0 && bearing < 360 && !Object.is(bearing, -0)).toBe(true);
    }),
  );
});

describe('the wedge', () => {
  it('is a closed ring from the pin, as long as asked, across the width around the direction', () => {
    const ring = viewWedgeRing(PIN, { bearingDeg: 90, widthDeg: 60 }, 400);
    expect(ring[0]).toEqual([PIN.lng, PIN.lat]);
    expect(ring.at(-1)).toEqual(ring[0]);
    const edge = ring.slice(1, -1).map(([lng, lat]) => ({ lat, lng }));
    for (const p of edge) expect(haversineMeters(PIN, p)).toBeCloseTo(400, 0);
    expect(bearingDegrees(PIN, edge[0] as typeof PIN)).toBeCloseTo(60, 3);
    expect(bearingDegrees(PIN, edge.at(-1) as typeof PIN)).toBeCloseTo(120, 3);
  });
  it('is a whole circle at full width', () => {
    const ring = viewWedgeRing(PIN, { bearingDeg: 0, widthDeg: 360 });
    expect(ring).not.toContainEqual([PIN.lng, PIN.lat]);
    expect(ring.at(-1)).toEqual(ring[0]);
  });
  it('draws the same shape in SVG, north up', () => {
    const path = viewWedgePath({ bearingDeg: 0, widthDeg: 10 }, 10);
    expect(path).toBe('M 0 0 L -0.87 -9.96 L 0.00 -10.00 L 0.87 -9.96 Z');
    expect(viewWedgePath({ bearingDeg: 0, widthDeg: 360 }, 10)).not.toContain('0 0 L');
  });
});

describe('groupBySpot', () => {
  it('puts cameras on one spot together, nearness carrying along a dock', () => {
    const [a, b, c, far] = [at(0, 'a'), at(25, 'b'), at(50, 'c'), at(200, 'far')];
    expect(ids(groupBySpot([a, far, c, b]))).toEqual([['a', 'c', 'b'], ['far']]);
    expect(groupBySpot([])).toEqual([]);
  });
  it('keeps every camera once, and the same groups in any order', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(400), { maxLength: 12 }), (spots) => {
        const cams = spots.map((m, i) => at(m, String(i)));
        const sets = (list: typeof cams) =>
          ids(groupBySpot(list))
            .map((g) => g.sort().join())
            .sort();
        expect(groupBySpot(cams).flat()).toHaveLength(cams.length);
        expect(sets([...cams].reverse())).toEqual(sets(cams));
      }),
    );
  });
});
