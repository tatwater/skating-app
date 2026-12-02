/**
 * **The neighbor index's census**: read-only, paged over the listed bodies, and counting exactly what
 * the search reads — a body the census finds with more than T survivors is one the search stores
 * capped, body by body.
 */

import { NEIGHBOR_TESTED, polygonBBox } from '@skating/core';
import { makeFunctionReference } from 'convex/server';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fillAllGeoCells } from '../test/geoFixtures';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { CENSUS_T, type CensusTally } from './geoCensus';
import type { ShapeSource } from './lib/bodyShapes';
import { syncWaterBodyCells } from './lib/cellIndex';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

/** `geoCensus:run`, by name until the API's codegen names the module. */
const census = makeFunctionReference<
  'action',
  { watch?: Id<'waterBodies'>[]; pageSize?: number; runMs?: number },
  { done: boolean; tally: CensusTally }
>('geoCensus:run');

function rectangle(minLng: number, minLat: number, maxLng: number, maxLat: number): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [minLng, minLat],
        [maxLng, minLat],
        [maxLng, maxLat],
        [minLng, maxLat],
        [minLng, minLat],
      ],
    ],
  };
}

async function seed(t: T, polygons: readonly Polygon[]): Promise<Id<'waterBodies'>[]> {
  return t.run(async (ctx) => {
    const ids: Id<'waterBodies'>[] = [];
    for (const [k, polygon] of polygons.entries()) {
      const bbox = polygonBBox(polygon);
      const id = await ctx.db.insert('waterBodies', {
        name: `Body ${k}`,
        searchText: `Body ${k}`,
        type: 'lakePond',
        source: 'osm',
        polygon,
        bbox,
        centroid: { lat: bbox.minLat, lng: bbox.minLng },
        states: ['VT'],
        dedupStatus: 'clean',
        createdAt: NOW,
        minVisibleZoom: 12,
        displayScore: k,
      });
      await syncWaterBodyCells(ctx, id, {
        bbox,
        minVisibleZoom: 12,
        listed: true,
        shape: (await ctx.db.get(id)) as ShapeSource,
      });
      ids.push(id);
    }
    await fillAllGeoCells(ctx);
    return ids;
  });
}

/** A long lake with `n` ponds along its north shore `gap` meters off, and a few loners. */
function crowdWorld(n: number, gap: number): Polygon[] {
  const lat = 44.2;
  const west = -72.3;
  const ponds = Array.from({ length: n }, (_, k) => {
    const minLat = lat + gap / 111_195;
    const minLng = west + k * 0.0005;
    return rectangle(minLng, minLat, minLng + 0.0002, minLat + 0.0002);
  });
  return [
    rectangle(west - 0.001, lat - 0.005, west + n * 0.0005 + 0.001, lat),
    ...ponds,
    rectangle(-71.5, 44, -71.49, 44.01),
    rectangle(-71.4, 44, -71.39, 44.01),
  ];
}

/** Every body's stored `neighborsCapped`, after the search ran over the geo index. */
async function searchCapped(t: T, ids: readonly Id<'waterBodies'>[]) {
  await t.mutation(internal.geoIndex.setGeoIndexReady, {});
  for (let k = 0; k < 20; k++) {
    const run = await t.action(internal.bodyGeo.computeDue, {});
    expect(run.failed).toBe(0);
    if (run.done) break;
  }
  return t
    .run(async (ctx) => {
      const out: [string, boolean][] = [];
      for (const id of ids) {
        const row = await ctx.db
          .query('bodyGeoFacts')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id))
          .first();
        out.push([id, row?.neighborsCapped ?? false]);
      }
      return out;
    })
    .then((e) => new Map(e));
}

describe('the census', () => {
  test('counts every listed body, pages and hands on, writes nothing, and caps exactly where the search does', async () => {
    const t = harness();
    const ids = await seed(t, crowdWorld(NEIGHBOR_TESTED + 1, 4));
    const before = await t.run(async (ctx) => ({
      facts: (await ctx.db.query('bodyGeoFacts').collect()).length,
      gate: (await ctx.db.query('bodyGeoIndexState').collect()).length,
    }));
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    // Gate closed: the census runs whatever the gate says. Two bodies a page, handing on each page.
    const first = await t.action(census, { watch: ids.slice(0, 25), pageSize: 2, runMs: 0 });
    expect(first.done).toBe(false);
    await t.finishAllScheduledFunctions(() => {});
    const done = info.mock.calls
      .map((c) => String(c[0]))
      .find((l) => l.startsWith('geoCensus: done'));
    info.mockRestore();
    expect(done).toBeDefined();
    const logged = JSON.parse((done as string).slice('geoCensus: done '.length));
    expect(logged.bodies).toBe(ids.length);
    expect(logged.noOutline).toBe(0);
    expect(logged.T).toBe(NEIGHBOR_TESTED);
    // Only the lake has more than 12 (or 24, or T) survivors; none has more than 48.
    expect(logged.capped).toEqual(CENSUS_T.map((cap) => (cap < NEIGHBOR_TESTED + 1 ? 1 : 0)));
    expect(logged.largest[0]).toMatchObject({
      waterBodyId: ids[0],
      survivors: NEIGHBOR_TESTED + 1,
    });
    expect(logged.watch).toHaveLength(25);
    expect(logged.bytes).toBeGreaterThan(0);
    // Ids and counts only: no name, no outline.
    expect(done).not.toMatch(/Body \d|coordinates/);
    // Nothing written by the census itself.
    expect(
      await t.run(async (ctx) => ({
        facts: (await ctx.db.query('bodyGeoFacts').collect()).length,
        gate: (await ctx.db.query('bodyGeoIndexState').collect()).length,
      })),
    ).toEqual(before);

    // Body by body: more than T survivors in the census is capped in the search's stored answer.
    const all = await t.action(census, { watch: ids.slice(0, 25) });
    const rest = await t.action(census, { watch: ids.slice(25) });
    const counted = new Map(
      [...all.tally.watch, ...rest.tally.watch].map((c) => [c.waterBodyId as string, c.survivors]),
    );
    const capped = await searchCapped(t, ids);
    for (const id of ids) expect(capped.get(id)).toBe((counted.get(id) ?? -1) > NEIGHBOR_TESTED);
  });

  test('the census’s capped share is the search’s, body by body, over random worlds', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: NEIGHBOR_TESTED - 2, max: NEIGHBOR_TESTED + 3 }),
        fc.double({ min: 0, max: 40, noNaN: true }),
        async (n, gap) => {
          const t = harness();
          const ids = await seed(t, crowdWorld(n, gap));
          const watch = ids.slice(0, 25);
          const tail = ids.slice(25);
          const a = await t.action(census, { watch });
          const b = await t.action(census, { watch: tail });
          expect(a.tally.bodies).toBe(ids.length);
          const counted = new Map(
            [...a.tally.watch, ...b.tally.watch].map((c) => [c.waterBodyId as string, c.survivors]),
          );
          const capped = await searchCapped(t, ids);
          let cappedCount = 0;
          for (const id of ids) {
            const c = (counted.get(id) ?? -1) > NEIGHBOR_TESTED;
            expect(capped.get(id)).toBe(c);
            if (c) cappedCount++;
          }
          expect(a.tally.capped[CENSUS_T.indexOf(32 as never)]).toBe(cappedCount);
        },
      ),
      { numRuns: 4, seed: 7 },
    );
  }, 300_000);

  test('a watch past its bound is refused', async () => {
    const t = harness();
    const ids = await seed(t, [rectangle(-72, 44, -71.99, 44.01)]);
    await expect(
      t.action(census, { watch: Array.from({ length: 26 }, () => ids[0] as Id<'waterBodies'>) }),
    ).rejects.toThrow(/at most 25/);
  });
});
