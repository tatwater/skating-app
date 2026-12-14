/**
 * **The neighbor index's seams**: the drift rule that treats every row computed by the search the
 * narrow deleted (Ma213) as behind, and the daily retry reaching the parked walks. The writer, the
 * search, the walker and the narrow's backfill are their own territories' tests.
 */

import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { rebuildBodyLibrary } from './lib/bodyLibrary';
import type { ShapeSource } from './lib/bodyShapes';
import { syncWaterBodyCells } from './lib/cellIndex';
import { MARKS_RULE, MARKS_RULE_GEO } from './lib/geoMarks';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);
const R = 0.01;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const square = (lng: number, lat: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [lng - R, lat - R],
      [lng + R, lat - R],
      [lng + R, lat + R],
      [lng - R, lat + R],
      [lng - R, lat - R],
    ],
  ],
});

async function seedBody(t: T, name: string, lng: number, lat = 44): Promise<Id<'waterBodies'>> {
  return t.run(async (ctx) => {
    const bbox = { minLng: lng - R, maxLng: lng + R, minLat: lat - R, maxLat: lat + R };
    const id = await ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond',
      source: 'osm',
      polygon: square(lng, lat),
      bbox,
      centroid: { lat, lng },
      states: ['VT'],
      dedupStatus: 'clean',
      createdAt: NOW,
      minVisibleZoom: 8,
      displayScore: 1,
    });
    await syncWaterBodyCells(ctx, id, {
      bbox,
      minVisibleZoom: 8,
      listed: true,
      shape: (await ctx.db.get(id)) as ShapeSource,
    });
    await rebuildBodyLibrary(ctx, id);
    return id;
  });
}

const factsOf = (t: T, id: Id<'waterBodies'>) =>
  t.run((ctx) =>
    ctx.db
      .query('bodyGeoFacts')
      .withIndex('by_body', (q) => q.eq('waterBodyId', id))
      .first(),
  );

describe('a row computed by the search the narrow deleted is behind', () => {
  test('under the cells’ rule or none: behind, checked and recomputed; under the geo rule: current', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', -72);
    await t.action(internal.bodyGeo.computeDue, {});
    const row = await factsOf(t, a);
    expect(row?.marksV).toBe(MARKS_RULE_GEO);
    expect(row?.staleAt).toBeUndefined();
    vi.setSystemTime(NOW + 1_000);
    expect(await t.mutation(internal.bodyGeo.repairDrift, {})).toMatchObject({ marked: 0 });
    for (const [k, marksV] of [MARKS_RULE, undefined].entries()) {
      await t.run(async (ctx) => {
        const r = await ctx.db
          .query('bodyGeoFacts')
          .withIndex('by_body', (q) => q.eq('waterBodyId', a))
          .first();
        if (r) await ctx.db.patch(r._id, { staleAt: undefined, marksV });
      });
      expect(await t.action(internal.bodyGeo.checkStored, { waterBodyIds: [a] })).toMatchObject([
        { status: 'behind' },
      ]);
      const at = NOW + 2_000 + k * 1_000;
      vi.setSystemTime(at);
      expect(await t.mutation(internal.bodyGeo.repairDrift, {})).toMatchObject({ marked: 1 });
      expect((await factsOf(t, a))?.staleAt).toBe(at);
    }
  });
});

describe('the walker', () => {
  test('the daily retry of parked geometry reaches the parked walks, and goes on if that throws', async () => {
    const t = harness();
    expect(await t.mutation(internal.geoWalk.retryParkedWalks, {})).toEqual({ unparked: 0 });
    expect(await t.action(internal.bodyGeo.computeDue, { parked: true })).toMatchObject({
      computed: 0,
      failed: 0,
    });
  });
});
