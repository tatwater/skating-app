/**
 * **Marks by place** (D364): a boundary change marks only the bodies it can reach, a body's candidate
 * change only the bodies whose neighbor search can read it, and the walker that drains them is paged,
 * idempotent, resumable and held by one run. The property at the end is the proof that matters: after
 * any sequence of boundary changes, body edits, score changes, listing changes, merges, unmerges and
 * pins, draining the marks and recomputing gives every listed body exactly the facts a from-scratch
 * recompute gives it.
 */

import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { WALK_CELL_ROWS, WALK_COLUMNS } from './bodyGeo';
import { markGeoStale, PLACES_RULE, paddedBox, refreshPinnedFacts } from './lib/bodyGeo';
import { rebuildBodyLibrary } from './lib/bodyLibrary';
import { type ShapeSource, syncWaterBodyShape } from './lib/bodyShapes';
import { syncWaterBodyCells } from './lib/cellIndex';
import {
  candidateMarks,
  cellRegion,
  coalesceBoxes,
  type MarkBox,
  neighborPad,
  SCAN_CELL_TAKE,
} from './lib/geoMarks';
import { noteAdminAreasChanged } from './lib/geoStale';
import { isListed } from './lib/listing';
import schema from './schema';
import { bodyShapesCoveringBox } from './waterBodies';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);
let clock = NOW;
/** Time moves on before every write, as it does between real transactions. */
const tick = () => {
  clock += 1_000;
  vi.setSystemTime(clock);
};

beforeEach(() => {
  // Every timer faked: a scheduled run (the walker's chain) runs only when a test walks it, so a test
  // that drives the walker a page at a time sees exactly the pages it asked for.
  vi.useFakeTimers();
  clock = NOW;
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

function ellipse(cx: number, cy: number, rx: number, ry: number, n = 24): Polygon {
  const ring: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    ring.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  ring.push(ring[0] as number[]);
  return { type: 'Polygon', coordinates: [ring] };
}
const boxOf = (cx: number, cy: number, rx: number, ry: number) => ({
  minLng: cx - rx,
  maxLng: cx + rx,
  minLat: cy - ry,
  maxLat: cy + ry,
});
function rect(x0: number, y0: number, x1: number, y1: number): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0],
      ],
    ],
  };
}

/** A listed body, indexed and in the library, as the import leaves one. */
async function seedBody(
  t: T,
  name: string,
  at: [number, number],
  r: number,
  opts: { score?: number; zoom?: number } = {},
): Promise<Id<'waterBodies'>> {
  tick();
  return t.run(async (ctx) => {
    const bbox = boxOf(at[0], at[1], r, r);
    const zoom = opts.zoom ?? 12;
    const id = await ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond',
      source: 'osm',
      polygon: ellipse(at[0], at[1], r, r),
      bbox,
      centroid: { lat: at[1], lng: at[0] },
      states: ['VT'],
      dedupStatus: 'clean',
      createdAt: NOW,
      minVisibleZoom: zoom,
      displayScore: opts.score ?? 1,
    });
    await syncWaterBodyCells(ctx, id, {
      bbox,
      minVisibleZoom: zoom,
      listed: true,
      shape: (await ctx.db.get(id)) as ShapeSource,
    });
    await rebuildBodyLibrary(ctx, id);
    return id;
  });
}

type AreaArg = {
  externalId: string;
  name: string;
  fullName?: string;
  level: 'town' | 'county' | 'state';
  state: string;
  polygon: Polygon;
  bbox: { minLat: number; minLng: number; maxLat: number; maxLng: number };
  centroid: { lat: number; lng: number };
};
function area(
  externalId: string,
  name: string,
  level: 'town' | 'county' | 'state',
  [x0, y0, x1, y1]: [number, number, number, number],
  fullName?: string,
): AreaArg {
  return {
    externalId,
    name,
    ...(fullName !== undefined ? { fullName } : {}),
    level,
    state: 'VT',
    polygon: rect(x0, y0, x1, y1),
    bbox: { minLng: x0, minLat: y0, maxLng: x1, maxLat: y1 },
    centroid: { lat: (y0 + y1) / 2, lng: (x0 + x1) / 2 },
  };
}
async function loadAreas(t: T, areas: AreaArg[]) {
  tick();
  await t.mutation(internal.adminAreas.importCanonical, { areas });
}

const facts = (t: T, id: Id<'waterBodies'>) =>
  t.run((ctx) =>
    ctx.db
      .query('bodyGeoFacts')
      .withIndex('by_body', (q) => q.eq('waterBodyId', id))
      .first(),
  );
const queueRows = (t: T) => t.run((ctx) => ctx.db.query('bodyGeoMarkQueue').collect());

/** Run the walker's chain to its end (and any fan-outs), without computing anything. */
async function walk(t: T) {
  tick();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

/** Everything drained: the marks walked, every stale body computed, again until nothing moves. */
async function drainAll(t: T): Promise<void> {
  for (let i = 0; i < 40; i++) {
    await walk(t);
    tick();
    await t.action(internal.bodyGeo.computeDue, {});
    await walk(t);
    const [stale, queued] = await t.run(async (ctx) => [
      await ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_parked_stale', (q) => q.eq('parkedAt', undefined).gt('staleAt', 0))
        .first(),
      await ctx.db.query('bodyGeoMarkQueue').first(),
    ]);
    if (stale === null && queued === null) return;
  }
  throw new Error('the work never drained');
}

/** Which of `ids` are marked stale now. */
async function staleOf(t: T, ids: Id<'waterBodies'>[]): Promise<Id<'waterBodies'>[]> {
  const out: Id<'waterBodies'>[] = [];
  for (const id of ids) if ((await facts(t, id))?.staleAt !== undefined) out.push(id);
  return out;
}

// ── The pure rules ───────────────────────────────────────────────────────────────────────────

describe('the pure rules', () => {
  const boxArb = fc
    .record({
      x: fc.double({ min: -73, max: -71, noNaN: true }),
      y: fc.double({ min: 43, max: 45, noNaN: true }),
      w: fc.double({ min: 0, max: 0.3, noNaN: true }),
      h: fc.double({ min: 0, max: 0.3, noNaN: true }),
      skip: fc.constantFrom<Id<'waterBodies'> | undefined>(
        undefined,
        'a' as Id<'waterBodies'>,
        'b' as Id<'waterBodies'>,
      ),
    })
    .map(
      ({ x, y, w, h, skip }): MarkBox => ({
        minLng: x,
        minLat: y,
        maxLng: x + w,
        maxLat: y + h,
        ...(skip !== undefined ? { skip } : {}),
      }),
    );

  test('coalescing never loses ground, and keeps a skip only where every part shared it', () => {
    fc.assert(
      fc.property(fc.array(boxArb, { maxLength: 40 }), (boxes) => {
        const out = coalesceBoxes(boxes);
        expect(out.length).toBeLessThanOrEqual(boxes.length);
        for (const b of boxes) {
          const holder = out.find(
            (o) =>
              o.minLat <= b.minLat &&
              o.minLng <= b.minLng &&
              o.maxLat >= b.maxLat &&
              o.maxLng >= b.maxLng &&
              (o.skip === undefined || o.skip === b.skip),
          );
          expect(holder).toBeDefined();
        }
      }),
    );
    // Identical boxes fold to one; boxes apart stay apart.
    const a: MarkBox = { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 };
    expect(coalesceBoxes([a, { ...a }, { ...a }])).toHaveLength(1);
    expect(coalesceBoxes([a, { minLat: 5, minLng: 5, maxLat: 6, maxLng: 6 }])).toHaveLength(2);
  });

  test('the neighbor pad is the search’s own: a body meets a padded region iff its padded box meets it', () => {
    fc.assert(
      fc.property(boxArb, (b) => {
        expect(neighborPad(b)).toEqual(paddedBox(b));
      }),
    );
  });

  test('the scan’s take: a cell of SCAN_CELL_TAKE rows reads whole, one more truncates', async () => {
    for (const [rows, truncated] of [
      [SCAN_CELL_TAKE, false],
      [SCAN_CELL_TAKE + 1, true],
    ] as const) {
      const t = harness();
      // Tiny ponds in one finest cell, none of whose boxes meets the box read: the hydration keeps
      // none, so only the scan can say `truncated`.
      for (let k = 0; k < rows; k++)
        await seedBody(t, `P${k}`, [-72.001 + k * 0.0001, 44.001], 0.00001);
      const got = await t.run((ctx) =>
        bodyShapesCoveringBox(
          ctx,
          { minLng: -71.9999, maxLng: -71.9998, minLat: 44.0001, maxLat: 44.0002 },
          {
            limit: 13,
          },
        ),
      );
      expect(got.truncated).toBe(truncated);
    }
  });

  test('candidateMarks: each change marks what it can reach and nothing when nothing changed', () => {
    const id = 'x' as Id<'waterBodies'>;
    const cell = { z: 14, x: 4000, y: 6100 };
    const other = { z: 13, x: 2000, y: 3050 };
    const shape = {
      name: 'X',
      prominence: 1,
      bbox: cellRegion(cell),
      stamp: 's1',
      vertexCount: 4,
      ring: [],
    };
    const side = (over: Partial<typeof shape> = {}, cells = [cell], zoom: number | null = 12) => ({
      cells,
      minVisibleZoom: zoom,
      shape: { ...shape, ...over },
    });
    const none = { cells: [], minVisibleZoom: null, shape: null };
    // Nothing moved.
    expect(candidateMarks(id, side(), side())).toEqual({ all: [], capped: [], self: false });
    // A rename alone: nothing here (the shape writer marks the holders).
    expect(candidateMarks(id, side(), side({ name: 'Y' }))).toEqual({
      all: [],
      capped: [],
      self: false,
    });
    // Prominence: capped searches around its box.
    const p = candidateMarks(id, side(), side({ prominence: 2 }));
    expect(p.all).toEqual([]);
    expect(p.capped).toEqual([{ ...neighborPad(shape.bbox), skip: id }]);
    // Its outline: every search around both boxes.
    expect(candidateMarks(id, side(), side({ stamp: 's2' })).all).toHaveLength(2);
    // Its zoom, its cells: capped searches around every cell, old and new.
    expect(candidateMarks(id, side(), side({}, [cell], 13)).capped).toHaveLength(2);
    expect(candidateMarks(id, side(), side({}, [other])).capped).toEqual([
      { ...neighborPad(cellRegion(cell)), skip: id },
      { ...neighborPad(cellRegion(other)), skip: id },
    ]);
    // Listed and unlisted: every search around its box, capped around its cells, itself when back.
    expect(candidateMarks(id, none, side())).toMatchObject({ self: true });
    expect(candidateMarks(id, none, side()).all).toHaveLength(1);
    expect(candidateMarks(id, side(), none)).toMatchObject({ self: false, all: [] });
    expect(candidateMarks(id, side(), none).capped).toHaveLength(1);
    // Unlisted with no shape row (before the backfill): every search around its cells.
    expect(candidateMarks(id, { ...side(), shape: null }, none).all).toEqual([
      { ...neighborPad(cellRegion(cell)), skip: id },
    ]);
    // Listed with no shape row before (the backfill not there yet): its old outline and prominence
    // are unknown, so every search around its old cells and its box.
    expect(candidateMarks(id, { ...side(), shape: null }, side()).all).toEqual([
      { ...neighborPad(cellRegion(cell)), skip: id },
      { ...neighborPad(shape.bbox), skip: id },
    ]);
    expect(candidateMarks(id, none, none)).toEqual({ all: [], capped: [], self: false });
  });
});

// ── A boundary change (A) ────────────────────────────────────────────────────────────────────

describe('a boundary change marks only the bodies it can reach', () => {
  /** Two towns far apart, a county, a pond in each town and one between. */
  async function world(t: T) {
    await loadAreas(t, [
      area('tiger/50001', 'Addison County', 'county', [-72.2, 43.9, -71.9, 44.2]),
      area('tiger/5000100001', 'Bristol', 'town', [-72.1, 44.0, -72.0, 44.1], 'Bristol town'),
      area('tiger/5000300002', 'Bristol', 'town', [-71.1, 45.0, -71.0, 45.1], 'Bristol city'),
      area('tiger/5000100003', 'Lincoln', 'town', [-72.0, 44.0, -71.9, 44.1], 'Lincoln town'),
    ]);
    const near = await seedBody(t, 'Near', [-72.05, 44.05], 0.005);
    const far = await seedBody(t, 'Far', [-71.05, 45.05], 0.005);
    const lincoln = await seedBody(t, 'Lincoln Pond', [-71.95, 44.05], 0.005);
    const away = await seedBody(t, 'Away', [-70.5, 43.5], 0.005);
    await drainAll(t);
    return { near, far, lincoln, away, all: [near, far, lincoln, away] };
  }

  test('a town redrawn marks the bodies near it, old and new, and no one else', async () => {
    const t = harness();
    const w = await world(t);
    await loadAreas(t, [
      area('tiger/5000100003', 'Lincoln', 'town', [-72.0, 44.0, -71.92, 44.1], 'Lincoln town'),
    ]);
    // Queued, not yet walked: no body marked by the write itself.
    expect(await staleOf(t, w.all)).toEqual([]);
    expect(await queueRows(t)).toHaveLength(1);
    await walk(t);
    // Near sits in the next town — its box doesn't reach Lincoln's padded box.
    expect(await staleOf(t, w.all)).toEqual([w.lincoln]);
    expect(await queueRows(t)).toEqual([]);
  });

  test('a town renamed reaches its namesakes’ bodies, however far (B01-3l)', async () => {
    const t = harness();
    const w = await world(t);
    // Bristol (the town) gains a full name that changes its kind: Bristol (the city), far north,
    // is told apart by kind — so the far pond's facts read this change too.
    await loadAreas(t, [
      area('tiger/5000100001', 'Bristol', 'town', [-72.1, 44.0, -72.0, 44.1], 'Bristol village'),
    ]);
    await walk(t);
    expect((await staleOf(t, w.all)).sort()).toEqual([w.near, w.far].sort());
  });

  test('a county renamed marks its towns’ bodies; a state marks nothing; an unchanged load queues nothing', async () => {
    const t = harness();
    const w = await world(t);
    await loadAreas(t, [
      area('tiger/50001', 'Addison County', 'county', [-72.2, 43.9, -71.9, 44.2]),
      area('tiger/5000100001', 'Bristol', 'town', [-72.1, 44.0, -72.0, 44.1], 'Bristol town'),
    ]);
    expect(await queueRows(t)).toEqual([]);
    await loadAreas(t, [area('tiger/50', 'Vermont', 'state', [-73.5, 42.7, -71.4, 45.1])]);
    expect(await queueRows(t)).toEqual([]);
    await loadAreas(t, [area('tiger/50001', 'Addison Co.', 'county', [-72.2, 43.9, -71.9, 44.2])]);
    await walk(t);
    expect((await staleOf(t, w.all)).sort()).toEqual([w.near, w.lincoln].sort());
  });

  test('a deleted town marks the bodies it held; a body pinning a town far away is marked by it', async () => {
    const t = harness();
    const w = await world(t);
    // Away pins Lincoln, a long way off.
    tick();
    await t.run(async (ctx) => {
      await ctx.db.patch(w.away, { moderatorTownKeys: ['tiger/5000100003'] });
      await refreshPinnedFacts(ctx, w.away, ['tiger/5000100003']);
    });
    expect((await facts(t, w.away))?.pinnedTowns?.map((p) => p.key)).toEqual(['tiger/5000100003']);
    tick();
    await t.mutation(internal.adminAreas.deleteByExternalIds, {
      externalIds: ['tiger/5000100003'],
    });
    await walk(t);
    expect((await staleOf(t, w.all)).sort()).toEqual([w.lincoln, w.away].sort());
    await drainAll(t);
    expect((await facts(t, w.away))?.pinnedMissing).toEqual(['tiger/5000100003']);
    expect((await facts(t, w.lincoln))?.towns).toEqual([]);
  });

  test('a rule bump still reaches every body: the drift holds every row to PLACES_RULE', async () => {
    const t = harness();
    const w = await world(t);
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('bodyGeoFacts').collect()) {
        await ctx.db.patch(row._id, { placesRule: PLACES_RULE - 1 });
      }
    });
    tick();
    expect(await t.mutation(internal.bodyGeo.repairDrift, {})).toMatchObject({ marked: 4 });
    expect((await staleOf(t, w.all)).length).toBe(4);
  });

  test('the check holds a listed row to marks by place, and the global mark to an unlisted or older row', async () => {
    const t = harness();
    const w = await world(t);
    const check = async (id: Id<'waterBodies'>) =>
      (await t.action(internal.bodyGeo.checkStored, { waterBodyIds: [id] }))[0]?.status;
    tick();
    await t.run((ctx) => noteAdminAreasChanged(ctx));
    // A listed row computed by place-marking rules: the global mark alone leaves it `same`.
    expect(await check(w.near)).toBe('same');
    // A row from before D364 is still held to it.
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_body', (q) => q.eq('waterBodyId', w.near))
        .first();
      if (row) await ctx.db.patch(row._id, { marksV: undefined });
    });
    expect(await check(w.near)).toBe('behind');
    // So is an unlisted body's: no cell index reaches it.
    tick();
    await t.run(async (ctx) => {
      await ctx.db.patch(w.away, { reviewStatus: 'rejected' });
      const body = (await ctx.db.get(w.away)) as Doc<'waterBodies'>;
      await syncWaterBodyCells(ctx, w.away, {
        bbox: body.bbox,
        minVisibleZoom: body.minVisibleZoom ?? 12,
        listed: false,
        shape: body,
      });
    });
    expect(await check(w.away)).toBe('behind');
  });
});

// ── A body's candidate change (B) ────────────────────────────────────────────────────────────

describe('a body’s candidate change marks the searches that can read it', () => {
  /**
   * A hub lake ringed by fourteen touching ponds — more than its search tests, so the hub is capped
   * and tests the twelve most prominent; each pond's own search is not. One pond far away.
   */
  async function crowd(t: T) {
    const hub = await seedBody(t, 'Hub', [-72, 44], 0.01, { score: 100, zoom: 10 });
    const ponds: Id<'waterBodies'>[] = [];
    for (let k = 0; k < 14; k++) {
      const a = (2 * Math.PI * k) / 14;
      ponds.push(
        await seedBody(
          t,
          `Pond ${k}`,
          [-72 + 0.0111 * Math.cos(a), 44 + 0.0111 * Math.sin(a)],
          0.0012,
          {
            score: 10 + k,
          },
        ),
      );
    }
    const lone = await seedBody(t, 'Lone', [-71, 45], 0.002);
    await drainAll(t);
    return { hub, ponds, lone };
  }

  test('the crowd is what it says: the hub capped, testing the twelve most prominent', async () => {
    const t = harness();
    const c = await crowd(t);
    const hub = await facts(t, c.hub);
    expect(hub?.neighborsCapped).toBe(true);
    // Twelve tested and touching, of the fourteen (which twelve: a tile keeps thirteen by cell rank).
    expect(hub?.neighbors).toHaveLength(12);
    expect(hub?.neighbors?.every((n) => c.ponds.includes(n.waterBodyId))).toBe(true);
    expect((await facts(t, c.ponds[0] as Id<'waterBodies'>))?.neighborsCapped).toBe(false);
  });

  test('a score that moves a pond into the hub’s twelve marks the hub — and no uncapped search', async () => {
    const t = harness();
    const c = await crowd(t);
    const p0 = c.ponds[0] as Id<'waterBodies'>;
    tick();
    await t.run(async (ctx) => {
      await ctx.db.patch(p0, { displayScore: 1_000 });
      const body = (await ctx.db.get(p0)) as Doc<'waterBodies'>;
      await syncWaterBodyCells(ctx, p0, {
        bbox: body.bbox,
        minVisibleZoom: body.minVisibleZoom ?? 12,
        listed: true,
        shape: body,
      });
    });
    await walk(t);
    expect(await staleOf(t, [c.hub, ...c.ponds, c.lone])).toEqual([c.hub]);
    await drainAll(t);
    expect((await facts(t, c.hub))?.neighbors?.map((n) => n.waterBodyId)).toContain(p0);
  });

  test('an import that rewrites every body as it was queues nothing', async () => {
    const t = harness();
    const c = await crowd(t);
    tick();
    await t.run(async (ctx) => {
      for (const id of [c.hub, ...c.ponds, c.lone]) {
        const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
        await syncWaterBodyCells(ctx, id, {
          bbox: body.bbox,
          minVisibleZoom: body.minVisibleZoom ?? 12,
          listed: isListed(body),
          shape: body,
        });
      }
    });
    expect(await queueRows(t)).toEqual([]);
    expect(await staleOf(t, [c.hub, ...c.ponds, c.lone])).toEqual([]);
  });

  test('a rename reaches every body holding the renamed one, capped or not', async () => {
    const t = harness();
    const c = await crowd(t);
    const p5 = c.ponds[5] as Id<'waterBodies'>;
    tick();
    await t.run(async (ctx) => {
      const body = (await ctx.db.get(p5)) as Doc<'waterBodies'>;
      await ctx.db.patch(p5, { name: 'Renamed' });
      await syncWaterBodyShape(ctx, p5, { ...body, name: 'Renamed' });
    });
    // The holders are marked in the write itself; nothing queued.
    const holders = await t.run(async (ctx) =>
      (
        await ctx.db
          .query('bodyGeoLinks')
          .withIndex('by_neighbor', (q) => q.eq('neighborId', p5))
          .collect()
      ).map((l) => l.waterBodyId),
    );
    expect(holders).toContain(c.hub);
    expect((await staleOf(t, [c.hub, ...c.ponds])).sort()).toEqual([...holders].sort());
    await drainAll(t);
    const held = (await facts(t, c.hub))?.neighbors?.find((n) => n.waterBodyId === p5);
    expect(held?.name).toBe('Renamed');
  });

  test('a neighbor renamed while a computation held its old name: the answer is kept stale', async () => {
    const t = harness();
    const c = await crowd(t);
    const hub = (await facts(t, c.hub)) as Doc<'bodyGeoFacts'>;
    const held = hub.neighbors?.[0] as NonNullable<Doc<'bodyGeoFacts'>['neighbors']>[number];
    // The hub's computation read the neighbor; the neighbor is renamed before its answer is stored.
    tick();
    await t.run(async (ctx) => {
      const body = (await ctx.db.get(held.waterBodyId)) as Doc<'waterBodies'>;
      await ctx.db.patch(body._id, { name: 'Renamed Meanwhile' });
      await syncWaterBodyShape(ctx, body._id, { ...body, name: 'Renamed Meanwhile' });
      // As if the hub held no link yet: the rename's holder mark cannot find it.
      const row = await ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_body', (q) => q.eq('waterBodyId', c.hub))
        .first();
      if (row) await ctx.db.patch(row._id, { staleAt: undefined });
    });
    tick();
    await t.mutation(internal.bodyGeo.store, {
      waterBodyId: c.hub,
      stamp: hub.stamp as string,
      staleAt: null,
      neighbors: (hub.neighbors ?? []).map((n) => ({ ...n, stamp: n.stamp as string })),
      neighborsCapped: true,
      towns: hub.towns ?? [],
      counties: hub.counties ?? [],
      states: hub.states ?? [],
      areasAt: hub.areasAt ?? 0,
    });
    expect((await facts(t, c.hub))?.staleAt).toBe(clock);
    await drainAll(t);
    expect(
      (await facts(t, c.hub))?.neighbors?.find((n) => n.waterBodyId === held.waterBodyId)?.name,
    ).toBe('Renamed Meanwhile');
  });

  test('an unlisted pond leaves every search; a relisted one comes back and is itself recomputed', async () => {
    const t = harness();
    const c = await crowd(t);
    const p7 = c.ponds[7] as Id<'waterBodies'>;
    const setListed = (listed: boolean) =>
      t.run(async (ctx) => {
        await ctx.db.patch(p7, { reviewStatus: listed ? undefined : 'rejected' });
        const body = (await ctx.db.get(p7)) as Doc<'waterBodies'>;
        await syncWaterBodyCells(ctx, p7, {
          bbox: body.bbox,
          minVisibleZoom: body.minVisibleZoom ?? 12,
          listed,
          shape: body,
        });
      });
    tick();
    await setListed(false);
    await drainAll(t);
    expect((await facts(t, c.hub))?.neighbors?.map((n) => n.waterBodyId)).not.toContain(p7);
    tick();
    await setListed(true);
    expect((await facts(t, p7))?.staleAt).toBe(clock);
    await drainAll(t);
    expect((await facts(t, c.hub))?.neighbors?.map((n) => n.waterBodyId)).toContain(p7);
  });

  test('an outline grown to touch a pond the capped hub never tests marks that pond', async () => {
    const t = harness();
    const c = await crowd(t);
    // Q sits between two ring ponds, ~40 m off the hub's shore; less prominent by rank (zoom 13), so
    // the hub's tiles fill with the ring before reaching it. Q's own search tests the hub.
    const a = Math.PI / 14;
    const q = await seedBody(
      t,
      'Q',
      [-72 + 0.0108 * Math.cos(a), 44 + 0.0108 * Math.sin(a)],
      0.0003,
      {
        zoom: 13,
      },
    );
    await drainAll(t);
    expect((await facts(t, q))?.neighbors).toEqual([]);
    // The hub redrawn wider, as the import writes an outline: patched, re-celled, marked.
    tick();
    await t.run(async (ctx) => {
      await ctx.db.patch(c.hub, {
        polygon: ellipse(-72, 44, 0.0105, 0.0105),
        bbox: boxOf(-72, 44, 0.0105, 0.0105),
      });
      const body = (await ctx.db.get(c.hub)) as Doc<'waterBodies'>;
      await syncWaterBodyCells(ctx, c.hub, {
        bbox: body.bbox,
        minVisibleZoom: body.minVisibleZoom ?? 12,
        listed: true,
        shape: body,
      });
      await markGeoStale(ctx, [c.hub]);
    });
    await drainAll(t);
    expect((await facts(t, q))?.neighbors?.map((n) => n.waterBodyId)).toEqual([c.hub]);
    expect((await facts(t, c.hub))?.neighbors?.map((n) => n.waterBodyId)).not.toContain(q);
  });

  test('two touching ponds: one unlisted leaves the other’s answer, listed again comes back', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', [-72, 44], 0.001);
    const b = await seedBody(t, 'B', [-72 + 0.0021, 44], 0.001);
    await drainAll(t);
    expect((await facts(t, a))?.neighbors?.map((n) => n.waterBodyId)).toEqual([b]);
    const setListed = (listed: boolean) =>
      t.run(async (ctx) => {
        await ctx.db.patch(b, { reviewStatus: listed ? undefined : 'rejected' });
        const body = (await ctx.db.get(b)) as Doc<'waterBodies'>;
        await syncWaterBodyCells(ctx, b, {
          bbox: body.bbox,
          minVisibleZoom: body.minVisibleZoom ?? 12,
          listed,
          shape: body,
        });
      });
    tick();
    await setListed(false);
    await drainAll(t);
    expect((await facts(t, a))?.neighbors).toEqual([]);
    tick();
    await setListed(true);
    await drainAll(t);
    expect((await facts(t, a))?.neighbors?.map((n) => n.waterBodyId)).toEqual([b]);
  });

  /**
   * A finest cell holding fifteen rows — one more than a scan takes, so it truncates and a body in it
   * is capped: thirteen far-off ponds drawn from zoom 14 (ranked first), the watcher Y and its touching
   * neighbor N drawn from zoom 15 (dormant). The scan takes fourteen and the probe one more, all
   * fifteen — Y sees N. One more row ranked ahead of them and the probe stops before N.
   */
  async function crowdedCell(t: T) {
    const y = await seedBody(t, 'Y', [-72.0005, 44.0005], 0.00005, { zoom: 15 });
    const n = await seedBody(t, 'N', [-72.00035, 44.0005], 0.00005, { zoom: 15 });
    for (let k = 0; k < 13; k++) {
      await seedBody(t, `Far ${k}`, [-71.995 + k * 0.0008, 44.01], 0.00001, { zoom: 14 });
    }
    return { y, n };
  }

  test('a body listed again into a crowded cell, ranked ahead, cuts a capped search short', async () => {
    const t = harness();
    const { y, n } = await crowdedCell(t);
    const x = await seedBody(t, 'X', [-71.985, 44.002], 0.00001, { zoom: 14 });
    const setListed = (listed: boolean) =>
      t.run(async (ctx) => {
        await ctx.db.patch(x, { reviewStatus: listed ? undefined : 'rejected' });
        const body = (await ctx.db.get(x)) as Doc<'waterBodies'>;
        await syncWaterBodyCells(ctx, x, {
          bbox: body.bbox,
          minVisibleZoom: 14,
          listed,
          shape: body,
        });
      });
    tick();
    await setListed(false);
    await drainAll(t);
    expect(await facts(t, y)).toMatchObject({ neighborsCapped: true });
    expect((await facts(t, y))?.neighbors?.map((m) => m.waterBodyId)).toEqual([n]);
    tick();
    await setListed(true);
    await walk(t);
    expect((await facts(t, y))?.staleAt).toBeDefined();
    await drainAll(t);
    expect((await facts(t, y))?.neighbors).toEqual([]);
  });

  test('a body’s zoom moved ahead in a crowded cell cuts a capped search short', async () => {
    const t = harness();
    const { y, n } = await crowdedCell(t);
    // X ranked behind N (zoom 16, dormant): the cell's sixteenth row, never read.
    const x = await seedBody(t, 'X', [-71.985, 44.002], 0.00001, { zoom: 16 });
    await drainAll(t);
    expect((await facts(t, y))?.neighbors?.map((m) => m.waterBodyId)).toEqual([n]);
    tick();
    await t.run(async (ctx) => {
      await ctx.db.patch(x, { minVisibleZoom: 14 });
      const body = (await ctx.db.get(x)) as Doc<'waterBodies'>;
      await syncWaterBodyCells(ctx, x, {
        bbox: body.bbox,
        minVisibleZoom: 14,
        listed: true,
        shape: body,
      });
    });
    await walk(t);
    expect((await facts(t, y))?.staleAt).toBeDefined();
    await drainAll(t);
    expect((await facts(t, y))?.neighbors).toEqual([]);
  });

  test('a body’s own zoom moved in a crowded cell marks its own capped search: it reads its own rows', async () => {
    const t = harness();
    // Y drawn from zoom 16 is the crowded cell's last row, and the probe reads N; drawn from zoom 14 its
    // own row is read first (it is the oldest), and the probe stops at X, before N.
    const y = await seedBody(t, 'Y', [-72.0005, 44.0005], 0.00005, { zoom: 16 });
    for (let k = 0; k < 13; k++) {
      await seedBody(t, `Far ${k}`, [-71.995 + k * 0.0008, 44.01], 0.00001, { zoom: 14 });
    }
    await seedBody(t, 'X', [-71.985, 44.002], 0.00001, { zoom: 15 });
    const n = await seedBody(t, 'N', [-72.00035, 44.0005], 0.00005, { zoom: 15 });
    await drainAll(t);
    expect(await facts(t, y)).toMatchObject({ neighborsCapped: true });
    expect((await facts(t, y))?.neighbors?.map((m) => m.waterBodyId)).toEqual([n]);
    tick();
    await t.run(async (ctx) => {
      await ctx.db.patch(y, { minVisibleZoom: 14 });
      const body = (await ctx.db.get(y)) as Doc<'waterBodies'>;
      await syncWaterBodyCells(ctx, y, {
        bbox: body.bbox,
        minVisibleZoom: 14,
        listed: true,
        shape: body,
      });
    });
    // Marked by its own write: the walker's boxes skip it.
    expect((await facts(t, y))?.staleAt).toBe(clock);
    await drainAll(t);
    expect((await facts(t, y))?.neighbors).toEqual([]);
  });

  test('a capped mark moves the mark of a row being recomputed, which may come back capped', async () => {
    const t = harness();
    const c = await crowd(t);
    const p0 = c.ponds[0] as Id<'waterBodies'>;
    // p0 is stored uncapped and stale: a computation that read the old ranks may yet store it capped,
    // and only a mark past the one it read keeps that answer stale.
    tick();
    await t.run((ctx) => markGeoStale(ctx, [p0]));
    const markedAt = (await facts(t, p0))?.staleAt as number;
    tick();
    await t.run(async (ctx) => {
      await ctx.db.patch(c.hub, { displayScore: 500 });
      const body = (await ctx.db.get(c.hub)) as Doc<'waterBodies'>;
      await syncWaterBodyCells(ctx, c.hub, {
        bbox: body.bbox,
        minVisibleZoom: body.minVisibleZoom ?? 10,
        listed: true,
        shape: body,
      });
    });
    await walk(t);
    expect((await facts(t, p0))?.staleAt).toBeGreaterThan(markedAt);
    // An uncapped row not being recomputed is left alone.
    expect(await staleOf(t, c.ponds.slice(1))).toEqual([]);
  });

  test('a cell tipped past the scan’s take marks the uncapped searches reading it', async () => {
    const t = harness();
    // A small pond whose search reads one finest cell holding SCAN_CELL_TAKE rows: uncapped.
    // (The finest cell holding the watcher spans about −72.0044…−71.9824 by 43.9895…44.0115.)
    const watcher = await seedBody(t, 'Watcher', [-72.0005, 44.0005], 0.00005, { zoom: 14 });
    for (let k = 0; k < SCAN_CELL_TAKE - 1; k++) {
      await seedBody(t, `Crowd ${k}`, [-71.995 + k * 0.0008, 44.01], 0.00001, { zoom: 14 });
    }
    await drainAll(t);
    expect((await facts(t, watcher))?.neighborsCapped).toBe(false);
    // One more in the same cell, far from the watcher's box: the cell now truncates every scan of it.
    await seedBody(t, 'Tipper', [-71.984, 44.011], 0.00001, { zoom: 14 });
    await walk(t);
    expect((await facts(t, watcher))?.staleAt).toBeDefined();
    await drainAll(t);
    expect((await facts(t, watcher))?.neighborsCapped).toBe(true);
  });
});

// ── The walker ───────────────────────────────────────────────────────────────────────────────

describe('the walker', () => {
  const big = (n: number): AreaArg =>
    // Eleven degrees wide: more cell columns at the finest rung than one page reads.
    area(
      `tiger/500010${String(n).padStart(4, '0')}`,
      `Big ${n}`,
      'town',
      [-77.5, 43.5, -66.5, 44.5],
    );

  test('a box past one page walks in pages, resumes where it stood, and re-walking marks nothing', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', [-71.6, 44.4], 0.005);
    const b = await seedBody(t, 'B', [-72.4, 43.6], 0.005);
    await drainAll(t);
    await loadAreas(t, [big(1)]);
    // Page by page: the box covers far more cells than one page reads.
    let pages = 0;
    for (;;) {
      tick();
      const r = await t.mutation(internal.bodyGeo.drainMarks, { chain: 'test' });
      pages++;
      if (r.state === 'idle') break;
      expect(pages).toBeLessThan(200);
    }
    expect(pages).toBeGreaterThan(3);
    expect((await staleOf(t, [a, b])).sort()).toEqual([a, b].sort());
    expect(WALK_COLUMNS).toBeGreaterThan(0);
  });

  test('a walk rewound to its start marks nothing it already marked (idempotent), and resumes', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', [-71.6, 44.4], 0.005);
    const b = await seedBody(t, 'B', [-72.4, 43.6], 0.005);
    await drainAll(t);
    await loadAreas(t, [big(3)]);
    let marked = 0;
    let rewound = false;
    for (let k = 0; k < 400; k++) {
      tick();
      const r = await t.mutation(internal.bodyGeo.drainMarks, { chain: 'test' });
      marked += r.marked;
      if (r.state === 'idle') break;
      const [row] = await queueRows(t);
      // Halfway through the boxes, as if the walk's place were lost: back to the first cell.
      if (!rewound && row?.step?.phase === 'boxes' && (row.step.i ?? 0) > 0 && marked > 0) {
        rewound = true;
        await t.run((ctx) => ctx.db.patch(row._id, { step: { phase: 'boxes', index: 0 } }));
      }
    }
    expect(rewound).toBe(true);
    expect(marked).toBe(2);
    expect((await staleOf(t, [a, b])).sort()).toEqual([a, b].sort());
  });

  test('one run holds the walk: a second stops; a lapsed lease is taken over', async () => {
    const t = harness();
    await seedBody(t, 'A', [-71.6, 44.4], 0.005);
    await drainAll(t);
    await loadAreas(t, [big(2)]);
    tick();
    expect(await t.mutation(internal.bodyGeo.drainMarks, { chain: 'one' })).toMatchObject({
      state: 'folded',
    });
    expect(await t.mutation(internal.bodyGeo.drainMarks, { chain: 'two' })).toMatchObject({
      state: 'held',
    });
    // 'one' dies; past its lease, 'two' walks on.
    clock += 10 * 60_000;
    vi.setSystemTime(clock);
    expect(await t.mutation(internal.bodyGeo.drainMarks, { chain: 'two' })).toMatchObject({
      state: 'walking',
    });
    expect(await t.mutation(internal.bodyGeo.drainMarks, { chain: 'one' })).toMatchObject({
      state: 'held',
    });
    // The drift repair kicks a walk no run holds.
    clock += 10 * 60_000;
    vi.setSystemTime(clock);
    expect(await t.mutation(internal.bodyGeo.repairDrift, {})).toMatchObject({ marksKicked: true });
    await walk(t);
    expect(await queueRows(t)).toEqual([]);
  });

  test('many queued changes fold into one walk, walked by one run, each body marked once', async () => {
    const t = harness();
    const a = await seedBody(t, 'A', [-72.05, 44.05], 0.005);
    await drainAll(t);
    for (let k = 0; k < 5; k++) {
      await loadAreas(t, [
        area(`tiger/50001000${k}0`, `T${k}`, 'town', [-72.1, 44.0, -72.0, 44.1]),
      ]);
    }
    expect(await queueRows(t)).toHaveLength(5);
    tick();
    // Folded, each name's towns read, each key's pins, and the one merged box walked: one execution.
    expect(await t.mutation(internal.bodyGeo.drainMarks, { chain: 'c' })).toEqual({
      state: 'walked',
      marked: 1,
    });
    expect(await queueRows(t)).toEqual([]);
    expect((await facts(t, a))?.staleAt).toBeDefined();
  });

  test('a column holding more rows than one read is paged on its own', async () => {
    const t = harness();
    const watched = await seedBody(t, 'Watched', [-72.0001, 44.0001], 0.00002, { zoom: 14 });
    await drainAll(t);
    // Cell rows beyond one read, in the watched body's cell (rows alone: the walker finds bodies by them).
    const cell = await t.run(
      async (ctx) =>
        (await ctx.db
          .query('waterBodyCells')
          .withIndex('by_body', (q) => q.eq('waterBodyId', watched))
          .first()) as Doc<'waterBodyCells'>,
    );
    await t.run(async (ctx) => {
      for (let k = 0; k < WALK_CELL_ROWS + 5; k++) {
        await ctx.db.insert('waterBodyCells', {
          waterBodyId: watched,
          z: cell.z,
          x: cell.x,
          y: cell.y,
          minVisibleZoom: 14,
        });
      }
    });
    tick();
    await t.run((ctx) =>
      ctx.db.insert('bodyGeoMarkQueue', {
        stage: 'queued',
        at: clock,
        all: [{ ...cellRegion(cell) }],
        capped: [],
        namesakes: [],
        pins: [],
        pinCounties: [],
      }),
    );
    for (let k = 0; k < 50; k++) {
      const r = await t.mutation(internal.bodyGeo.drainMarks, { chain: 'p' });
      if (r.state === 'idle') break;
    }
    expect((await facts(t, watched))?.staleAt).toBeGreaterThanOrEqual(clock);
  });
});

// ── The backfill ─────────────────────────────────────────────────────────────────────────────

describe('the backfill of rows from before D364', () => {
  test('dry, it counts; real, it marks the capped rows and indexes the pins; again, it does nothing', async () => {
    const t = harness();
    const hub = await seedBody(t, 'Hub', [-72, 44], 0.01, { score: 100, zoom: 10 });
    for (let k = 0; k < 14; k++) {
      const a = (2 * Math.PI * k) / 14;
      await seedBody(
        t,
        `Pond ${k}`,
        [-72 + 0.0111 * Math.cos(a), 44 + 0.0111 * Math.sin(a)],
        0.0012,
        {
          score: 10 + k,
        },
      );
    }
    await drainAll(t);
    // As a row from before D364: no `marksV`, no pin rows.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('bodyGeoFacts').collect()) {
        await ctx.db.patch(row._id, {
          marksV: undefined,
          ...(row.waterBodyId === hub
            ? { pinnedTowns: [], pinnedMissing: ['tiger/5000199999'] }
            : {}),
        });
      }
    });
    tick();
    const dry = await t.mutation(internal.bodyGeo.backfillGeoMarks, { dryRun: true });
    expect(dry).toMatchObject({
      examined: 15,
      capped: 1,
      marked: 1,
      stamped: 14,
      pinned: 1,
      pinRows: 1,
    });
    expect((await facts(t, hub))?.staleAt).toBeUndefined();
    tick();
    const real = await t.mutation(internal.bodyGeo.backfillGeoMarks, { pageSize: 4 });
    expect(real.isDone).toBe(false);
    await walk(t);
    expect((await facts(t, hub))?.staleAt).toBeDefined();
    const pins = await t.run((ctx) => ctx.db.query('bodyGeoPins').collect());
    expect(pins.map((p) => [p.waterBodyId, p.key])).toEqual([[hub, 'tiger/5000199999']]);
    tick();
    expect(await t.mutation(internal.bodyGeo.backfillGeoMarks, {})).toMatchObject({
      marked: 0,
      stamped: 0,
      pinRows: 0,
    });
    // A stamped row is held to marks by place, no longer to the global mark: a boundary change far
    // away leaves the ponds alone at the drift.
    await drainAll(t);
    await t.run((ctx) => noteAdminAreasChanged(ctx));
    tick();
    expect(await t.mutation(internal.bodyGeo.repairDrift, {})).toMatchObject({ marked: 0 });
  });
});

// ── The proof: drained marks equal a recompute from scratch ──────────────────────────────────

/** What a body's facts say, as the check compares them (and its pinned half). */
async function snapshot(t: T): Promise<Record<string, string>> {
  return t.run(async (ctx) => {
    const out: Record<string, string> = {};
    for (const row of await ctx.db.query('bodyGeoFacts').collect()) {
      const body = await ctx.db.get(row.waterBodyId);
      // Listed bodies: an unlisted body is reached by no cell index, so no neighbor's change marks it
      // (as before D364); it is recomputed when listed again.
      if (body === null || !isListed(body)) continue;
      out[row.waterBodyId] = JSON.stringify({
        neighbors: (row.neighbors ?? []).map((n) => [n.waterBodyId, n.name, n.stamp]),
        capped: row.neighborsCapped ?? false,
        towns: row.townEntries ?? [],
        counties: row.counties ?? [],
        states: row.states ?? [],
        pinned: row.pinnedTowns ?? [],
        missing: row.pinnedMissing ?? [],
      });
    }
    return out;
  });
}

const TOWNS: [string, string, [number, number, number, number], string][] = [
  ['tiger/5000100001', 'Bristol', [-72.1, 43.95, -72.0, 44.05], 'Bristol town'],
  ['tiger/5000100002', 'Lincoln', [-72.0, 43.95, -71.9, 44.05], 'Lincoln town'],
  ['tiger/5000100003', 'Starksboro', [-72.1, 44.05, -71.9, 44.15], 'Starksboro town'],
  ['tiger/5000300004', 'Bristol', [-71.1, 44.95, -71.0, 45.05], 'Bristol city'],
];

type Op =
  | { k: 'score'; body: number; score: number; zoom: number }
  | { k: 'rename'; body: number }
  | { k: 'listing'; body: number }
  | { k: 'merge'; body: number; into: number }
  | { k: 'redraw'; body: number }
  | { k: 'pin'; body: number; town: number }
  | { k: 'townMove'; town: number; dx: number }
  | { k: 'townName'; town: number; full: string }
  | { k: 'townDelete'; town: number }
  | { k: 'countyName' };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({
    k: fc.constant('score' as const),
    body: fc.nat(17),
    score: fc.integer({ min: 0, max: 200 }),
    zoom: fc.integer({ min: 9, max: 14 }),
  }),
  fc.record({ k: fc.constant('rename' as const), body: fc.nat(17) }),
  fc.record({ k: fc.constant('listing' as const), body: fc.nat(17) }),
  fc.record({ k: fc.constant('merge' as const), body: fc.nat(17), into: fc.nat(17) }),
  fc.record({ k: fc.constant('redraw' as const), body: fc.nat(17) }),
  fc.record({ k: fc.constant('pin' as const), body: fc.nat(17), town: fc.nat(3) }),
  fc.record({
    k: fc.constant('townMove' as const),
    town: fc.nat(3),
    dx: fc.constantFrom(-0.02, 0.02),
  }),
  fc.record({
    k: fc.constant('townName' as const),
    town: fc.nat(3),
    full: fc.constantFrom('Bristol town', 'Bristol city', 'Bristol village', 'Lincoln town'),
  }),
  fc.record({ k: fc.constant('townDelete' as const), town: fc.nat(3) }),
  fc.record({ k: fc.constant('countyName' as const) }),
);

async function applyOp(t: T, ids: Id<'waterBodies'>[], op: Op): Promise<void> {
  tick();
  const resync = (ctx: Parameters<Parameters<T['run']>[0]>[0], id: Id<'waterBodies'>) =>
    ctx.db.get(id).then((b) =>
      b === null
        ? undefined
        : syncWaterBodyCells(ctx, id, {
            bbox: b.bbox,
            minVisibleZoom: b.minVisibleZoom ?? 12,
            listed: isListed(b),
            shape: b,
          }),
    );
  switch (op.k) {
    case 'score': {
      const id = ids[op.body % ids.length] as Id<'waterBodies'>;
      await t.run(async (ctx) => {
        await ctx.db.patch(id, { displayScore: op.score, minVisibleZoom: op.zoom });
        await resync(ctx, id);
      });
      return;
    }
    case 'rename': {
      const id = ids[op.body % ids.length] as Id<'waterBodies'>;
      await t.run(async (ctx) => {
        const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
        const name = `${body.name}′`;
        await ctx.db.patch(id, { name });
        if (isListed(body)) await syncWaterBodyShape(ctx, id, { ...body, name });
      });
      return;
    }
    case 'listing': {
      const id = ids[op.body % ids.length] as Id<'waterBodies'>;
      await t.run(async (ctx) => {
        const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
        if (body.dedupStatus === 'merged') return;
        await ctx.db.patch(id, {
          reviewStatus: body.reviewStatus === 'rejected' ? undefined : 'rejected',
        });
        await resync(ctx, id);
      });
      return;
    }
    case 'merge': {
      // Merged as the merge leaves it (unlisted, marked); merged again means unmerged.
      const id = ids[op.body % ids.length] as Id<'waterBodies'>;
      const into = ids[op.into % ids.length] as Id<'waterBodies'>;
      if (id === into) return;
      await t.run(async (ctx) => {
        const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
        if (body.dedupStatus === 'merged') {
          await ctx.db.patch(id, { dedupStatus: 'clean', mergedIntoId: undefined });
        } else {
          await ctx.db.patch(id, { dedupStatus: 'merged', mergedIntoId: into });
        }
        await resync(ctx, id);
        await rebuildBodyLibrary(ctx, id);
        await markGeoStale(ctx, [id]);
      });
      return;
    }
    case 'redraw': {
      // An outline moved east a little, as the import writes one: patched, re-celled, marked.
      const id = ids[op.body % ids.length] as Id<'waterBodies'>;
      await t.run(async (ctx) => {
        const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
        const r = (body.bbox.maxLng - body.bbox.minLng) / 2;
        const cx = body.centroid.lng + r * 0.5;
        const cy = body.centroid.lat;
        await ctx.db.patch(id, {
          polygon: ellipse(cx, cy, r, r),
          bbox: boxOf(cx, cy, r, r),
          centroid: { lat: cy, lng: cx },
        });
        await resync(ctx, id);
        await markGeoStale(ctx, [id]);
      });
      return;
    }
    case 'pin': {
      const id = ids[op.body % ids.length] as Id<'waterBodies'>;
      const key = (TOWNS[op.town] as (typeof TOWNS)[number])[0];
      await t.run(async (ctx) => {
        await ctx.db.patch(id, { moderatorTownKeys: [key] });
        await refreshPinnedFacts(ctx, id, [key]);
      });
      return;
    }
    case 'townMove': {
      const [ext, name, [x0, y0, x1, y1], full] = TOWNS[op.town] as (typeof TOWNS)[number];
      await loadAreas(t, [area(ext, name, 'town', [x0 + op.dx, y0, x1 + op.dx, y1], full)]);
      return;
    }
    case 'townName': {
      const [ext, name, box] = TOWNS[op.town] as (typeof TOWNS)[number];
      await loadAreas(t, [area(ext, name, 'town', box, op.full)]);
      return;
    }
    case 'townDelete': {
      const ext = (TOWNS[op.town] as (typeof TOWNS)[number])[0];
      await t.mutation(internal.adminAreas.deleteByExternalIds, { externalIds: [ext] });
      return;
    }
    case 'countyName':
      await loadAreas(t, [
        area('tiger/50001', 'Addison Co.', 'county', [-72.2, 43.9, -71.8, 44.2]),
      ]);
      return;
  }
}

describe('the proof: drained marks equal a recompute from scratch', () => {
  test('over any sequence of changes, every listed body’s facts are a fresh recompute’s', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 1, maxLength: 5 }), async (ops) => {
        const t = harness();
        await loadAreas(t, [
          area('tiger/50001', 'Addison County', 'county', [-72.2, 43.9, -71.8, 44.2]),
          ...TOWNS.map(([ext, name, box, full]) => area(ext, name, 'town', box, full)),
        ]);
        // A capped hub ringed by fourteen ponds across two towns, two lone ponds, one far away.
        const ids: Id<'waterBodies'>[] = [];
        ids.push(await seedBody(t, 'Hub', [-72, 44.05], 0.01, { score: 100, zoom: 10 }));
        for (let k = 0; k < 14; k++) {
          const a = (2 * Math.PI * k) / 14;
          ids.push(
            await seedBody(
              t,
              `Pond ${k}`,
              [-72 + 0.0111 * Math.cos(a), 44.05 + 0.0111 * Math.sin(a)],
              0.0012,
              { score: 10 + k },
            ),
          );
        }
        ids.push(await seedBody(t, 'West', [-72.05, 44.0], 0.003));
        ids.push(await seedBody(t, 'North', [-71.05, 45.0], 0.003));
        ids.push(await seedBody(t, 'East', [-71.95, 44.0], 0.003));
        await drainAll(t);
        for (const op of ops) await applyOp(t, ids, op);
        await drainAll(t);
        const drained = await snapshot(t);
        // From scratch: every body marked and recomputed.
        tick();
        await t.mutation(internal.bodyGeo.seedAll, {});
        await drainAll(t);
        expect(drained).toEqual(await snapshot(t));
      }),
      { numRuns: 25 },
    );
  }, 600_000);
});
