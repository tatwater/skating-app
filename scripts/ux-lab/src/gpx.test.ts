import { planGpxImport } from '@skating/core';
import { describe, expect, it } from 'vitest';
import {
  gpxOf,
  insideOutline,
  instantIn,
  type LngLat,
  metersOf,
  type Outline,
  planSkate,
  type SkatePlan,
} from './gpx';

/** A lake about 3 km by 2 km with a bay cut out of its east side and an island. */
const LAKE: Outline = {
  type: 'Polygon',
  coordinates: [
    [
      [-73.0, 44.0],
      [-72.962, 44.0],
      [-72.962, 44.007],
      [-72.978, 44.009],
      [-72.962, 44.011],
      [-72.962, 44.018],
      [-73.0, 44.018],
      [-73.0, 44.0],
    ],
    [
      [-72.99, 44.008],
      [-72.985, 44.008],
      [-72.985, 44.011],
      [-72.99, 44.011],
      [-72.99, 44.008],
    ],
  ],
};
const PLAN: SkatePlan = {
  outline: LAKE,
  startMs: Date.UTC(2026, 11, 27, 18, 5),
  meters: 8000,
  secondsPerKm: 300,
  seed: 3,
};

describe('planSkate', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('stays on the water, off the island (seed %i)', (seed) => {
    const points = planSkate({ ...PLAN, seed });
    expect(points.every((p) => insideOutline([p.lng, p.lat], LAKE))).toBe(true);
  });

  it('goes about as far, and about as fast, as asked', () => {
    const points = planSkate(PLAN);
    expect(metersOf(points)).toBeGreaterThan(7400);
    expect(metersOf(points)).toBeLessThan(9200);
    const seconds = ((points.at(-1)?.t ?? 0) - (points[0]?.t ?? 0)) / 1000;
    expect(seconds).toBeGreaterThan(2100);
    expect(seconds).toBeLessThan(2900);
  });

  it('puts in where it is told, and draws the same track from the same seed', () => {
    const near: LngLat = [-72.97, 44.015];
    const [first] = planSkate({ ...PLAN, near });
    expect(Math.hypot((first?.lng ?? 0) - near[0], (first?.lat ?? 0) - near[1])).toBeLessThan(
      0.004,
    );
    expect(planSkate({ ...PLAN, near })).toEqual(planSkate({ ...PLAN, near }));
  });

  it('keeps recording through a pause, or leaves a gap and a new segment', () => {
    const without = planSkate(PLAN);
    const still = planSkate({ ...PLAN, pauseSeconds: 600 });
    expect(still.length).toBeGreaterThan(without.length + 500);
    expect(still.at(-1)?.segment).toBe(0);
    const gap = planSkate({ ...PLAN, pauseSeconds: 600, autoPause: true });
    expect(gap.at(-1)?.segment).toBe(1);
    const waits = gap.slice(1).map((p, i) => p.t - (gap[i]?.t ?? 0));
    expect(Math.max(...waits)).toBeGreaterThanOrEqual(600_000);
  });

  it('refuses water too small to hold a track', () => {
    const puddle: Outline = {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [-73, 44],
            [-72.9998, 44],
            [-72.9998, 44.0002],
            [-73, 44.0002],
            [-73, 44],
          ],
        ],
      ],
    };
    expect(() => planSkate({ ...PLAN, outline: puddle })).toThrow(/not enough open water/);
  });
});

it('writes a file the app reads whole', () => {
  const points = planSkate({ ...PLAN, pauseSeconds: 300, autoPause: true });
  const xml = gpxOf(points, 'Skate <1>');
  const plan = planGpxImport(xml, 'r');
  if (!plan.ok) throw new Error(plan.message);
  expect(plan.startTime).toBe(points[0]?.t);
  expect(plan.endTime).toBe(points.at(-1)?.t);
  expect(xml).not.toContain('<1>');
});

it('reads a wall clock in its zone, summer and winter', () => {
  expect(instantIn('2026-12-27', '13:05', 'America/New_York')).toBe(Date.UTC(2026, 11, 27, 18, 5));
  expect(instantIn('2026-07-01', '13:05', 'America/New_York')).toBe(Date.UTC(2026, 6, 1, 17, 5));
  expect(() => instantIn('soon', '13:05', 'America/New_York')).toThrow(/Give the date/);
});
