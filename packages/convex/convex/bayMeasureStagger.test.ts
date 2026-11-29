/**
 * **One batch's orphan bays are measured one after another, not all at once** (B01-7b, the
 * governor's ruling on `scheduleBayMeasure`'s burst): an import batch filing many orphan bays used
 * to start every bay's measure at `runAfter(0)` together, each retrying on the others' count rows.
 * Within a transaction each next measure starts `BAY_MEASURE_STAGGER_MS` after the last, and a bay
 * is scheduled once however many of its tasks ask.
 */

import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import { BAY_MEASURE_STAGGER_MS } from './lib/corpusTasks';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);

afterEach(() => {
  vi.useRealTimers();
});

const square = (x: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, 0],
      [x + 0.01, 0],
      [x + 0.01, 0.01],
      [x, 0.01],
      [x, 0],
    ],
  ],
});

const bay = (i: number) => ({
  source: 'osm' as const,
  states: ['NH'],
  externalId: `way/${i}`,
  osmId: `way/${i}`,
  name: `Example Bay ${i}`,
  type: 'bay' as const,
  polygon: square(i),
  bbox: { minLat: 0, minLng: i, maxLat: 0.01, maxLng: i + 0.01 },
  centroid: { lat: 0.005, lng: i + 0.005 },
  surfaceAreaSqM: 1_000_000,
  reviewReasons: ['bay-without-parent' as const],
});

describe('scheduleBayMeasure', () => {
  test('a batch of five orphan bays schedules five measures, staggered, none twice', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 10, 28, 12) });
    const t = harness();
    const start = Date.now();
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [0, 1, 2, 3, 4].map(bay),
    });
    const measures = (
      await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())
    ).filter((f) => f.name.includes('measureBay') && !f.name.includes('measureBays'));
    expect(measures).toHaveLength(5);
    const offsets = measures.map((f) => f.scheduledTime - start).sort((a, b) => a - b);
    expect(offsets).toEqual([0, 1, 2, 3, 4].map((k) => k * BAY_MEASURE_STAGGER_MS));
    const bays = measures.map((f) => (f.args[0] as { waterBodyId: string }).waterBodyId);
    expect(new Set(bays).size).toBe(5);
  });
});
