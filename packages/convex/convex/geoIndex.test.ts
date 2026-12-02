/**
 * **The neighbor index's seams**: the gate that switches the search onto `waterBodyGeoCells`, the drift
 * rule that treats every row computed before the switch as behind, the walker's old path forwarding to
 * its new module, and the daily retry reaching the parked walks. The writer, the search and the walker
 * are their own territories' tests.
 */

import { geoCellsFor } from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fillAllGeoCells, fillGeoCells } from '../test/geoFixtures';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { rebuildBodyLibrary } from './lib/bodyLibrary';
import type { ShapeSource } from './lib/bodyShapes';
import { syncWaterBodyCells } from './lib/cellIndex';
import { geoIndexReady } from './lib/geoCells';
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

const ready = (t: T) => t.run((ctx) => geoIndexReady(ctx));
const factsOf = (t: T, id: Id<'waterBodies'>) =>
  t.run((ctx) =>
    ctx.db
      .query('bodyGeoFacts')
      .withIndex('by_body', (q) => q.eq('waterBodyId', id))
      .first(),
  );

describe('the geo index gate', () => {
  test('is closed until set, set once, and can be closed again', async () => {
    const t = harness();
    expect(await ready(t)).toBe(false);
    expect(await t.mutation(internal.geoIndex.setGeoIndexReady, {})).toEqual({ readyAt: NOW });
    expect(await ready(t)).toBe(true);
    // Idempotent: a second switch keeps the first moment.
    vi.setSystemTime(NOW + 1_000);
    expect(await t.mutation(internal.geoIndex.setGeoIndexReady, {})).toEqual({ readyAt: NOW });
    expect(await t.mutation(internal.geoIndex.setGeoIndexReady, { ready: false })).toEqual({
      readyAt: null,
    });
    expect(await ready(t)).toBe(false);
    // A row with no moment reads closed, and the switch fills it.
    const again = await t.mutation(internal.geoIndex.setGeoIndexReady, {});
    expect(again.readyAt).toBeGreaterThanOrEqual(NOW + 1_000);
    expect(await t.run((ctx) => ctx.db.query('bodyGeoIndexState').collect())).toHaveLength(1);
  });

  test('folds a second gate row (never written so) into one', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      await ctx.db.insert('bodyGeoIndexState', { readyAt: NOW - 5 });
      await ctx.db.insert('bodyGeoIndexState', {});
    });
    expect(await t.mutation(internal.geoIndex.setGeoIndexReady, {})).toEqual({ readyAt: NOW - 5 });
    expect(await t.run((ctx) => ctx.db.query('bodyGeoIndexState').collect())).toHaveLength(1);
  });
});

describe('the switch reaches every row through the drift repair', () => {
  test('a row computed over the map cells is behind once the gate is set, never before', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', -72);
    await t.action(internal.bodyGeo.computeDue, {});
    const row = await factsOf(t, a);
    expect(row?.marksV).toBe(MARKS_RULE);
    expect(row?.staleAt).toBeUndefined();
    // Gate closed: nothing behind.
    vi.setSystemTime(NOW + 1_000);
    expect(await t.mutation(internal.bodyGeo.repairDrift, {})).toMatchObject({ marked: 0 });
    // Gate open: the row computed under the old rule is behind.
    await t.mutation(internal.geoIndex.setGeoIndexReady, {});
    vi.setSystemTime(NOW + 2_000);
    expect(await t.mutation(internal.bodyGeo.repairDrift, {})).toMatchObject({ marked: 1 });
    expect((await factsOf(t, a))?.staleAt).toBe(NOW + 2_000);
    // A row stored under the geo rule is not.
    await t.run(async (ctx) => {
      const r = await ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_body', (q) => q.eq('waterBodyId', a))
        .first();
      if (r) await ctx.db.patch(r._id, { staleAt: undefined, marksV: MARKS_RULE_GEO });
    });
    vi.setSystemTime(NOW + 3_000);
    expect(await t.mutation(internal.bodyGeo.repairDrift, {})).toMatchObject({ marked: 0 });
  });
});

describe('the walker moved', () => {
  test('the old path forwards to the new one', async () => {
    const t = harness();
    expect(await t.mutation(internal.bodyGeo.drainMarks, {})).toBeNull();
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect(scheduled.map((s) => s.name)).toContain('geoWalk:drainMarks');
  });

  test('the daily retry of parked geometry reaches the parked walks, and goes on if that throws', async () => {
    const t = harness();
    expect(await t.mutation(internal.geoWalk.retryParkedWalks, {})).toEqual({ unparked: 0 });
    expect(await t.action(internal.bodyGeo.computeDue, { parked: true })).toMatchObject({
      computed: 0,
      failed: 0,
    });
  });
});

describe('the test fixture for geo rows (until the writer is filled)', () => {
  test('writes what the writer will, once, and removes an unlisted body’s', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', -72);
    const rows = () =>
      t.run((ctx) =>
        ctx.db
          .query('waterBodyGeoCells')
          .withIndex('by_body', (q) => q.eq('waterBodyId', a))
          .collect(),
      );
    await t.run((ctx) => fillAllGeoCells(ctx));
    const first = await rows();
    const body = await t.run((ctx) => ctx.db.get(a));
    expect(first.map((r) => [r.z, r.x, r.y])).toEqual(
      geoCellsFor(body?.bbox as never).map((c) => [c.z, c.x, c.y]),
    );
    expect(first.every((r) => r.bbox.minLat === body?.bbox.minLat)).toBe(true);
    await t.run((ctx) => fillGeoCells(ctx, a));
    expect((await rows()).map((r) => r._id)).toEqual(first.map((r) => r._id));
    await t.run(async (ctx) => {
      await ctx.db.patch(a, { dedupStatus: 'merged' });
      await fillGeoCells(ctx, a);
    });
    expect(await rows()).toHaveLength(0);
  });
});
