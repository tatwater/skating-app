/**
 * **The narrow's backfill and audit** (Ma213, `geoIndex.narrowBackfill`, `geoIndex.auditNarrow`): what
 * the search over the map's cells left in the data — `prominence` on the shape rows, `capped` and the
 * cells' `source` on the mark queue, the gate's row — counted, cleared page by page and resumably, and
 * counted again at zero; a queue row narrowed so it marks more, never less.
 */

import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  NARROW_PAGE_BYTES,
  NARROW_PAGE_MAX,
  NARROW_QUEUE_PAGE,
  NARROW_SHAPES_PAGE,
  narrowPageSize,
} from './geoIndex';
import { narrowedQueueRow } from './geoWalk';
import type { ShapeSource } from './lib/bodyShapes';
import { syncWaterBodyCells } from './lib/cellIndex';
import { coalesceBoxes, type MarkBox } from './lib/geoMarks';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2027, 0, 15, 12);

beforeEach(() => {
  // Every timer faked: a scheduled page runs only when a test runs it.
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const R = 0.002;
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

/** `n` listed bodies with their shape rows, `scored` of them holding a prominence as before. */
async function seedShapes(t: T, n: number, scored: number): Promise<Id<'waterBodies'>[]> {
  return t.run(async (ctx) => {
    const ids: Id<'waterBodies'>[] = [];
    for (let k = 0; k < n; k++) {
      const lng = -72 + k * 0.01;
      const bbox = { minLng: lng - R, maxLng: lng + R, minLat: 44 - R, maxLat: 44 + R };
      const id = await ctx.db.insert('waterBodies', {
        name: `Pond ${k}`,
        searchText: `pond ${k}`,
        type: 'lakePond',
        source: 'osm',
        polygon: square(lng, 44),
        bbox,
        centroid: { lat: 44, lng },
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
      if (k < scored) {
        const row = await ctx.db
          .query('waterBodyShapes')
          .withIndex('by_body', (q) => q.eq('waterBodyId', id))
          .first();
        await ctx.db.patch((row as Doc<'waterBodyShapes'>)._id, { prominence: k });
      }
      ids.push(id);
    }
    // The listings' own marks and the walk they scheduled, cleared: the queue is the test's.
    for (const q of await ctx.db.query('bodyGeoMarkQueue').collect()) await ctx.db.delete(q._id);
    for (const s of await ctx.db.system.query('_scheduled_functions').collect()) {
      if (s.state.kind === 'pending') await ctx.scheduler.cancel(s._id);
    }
    return ids;
  });
}

const box = (lng: number, w = 0.01): MarkBox => ({
  minLng: lng,
  maxLng: lng + w,
  minLat: 44,
  maxLat: 44 + w,
});
const A = box(-72);
const B = box(-71);

type QueueRow = Omit<Doc<'bodyGeoMarkQueue'>, '_id' | '_creationTime'>;
const row = (over: Partial<QueueRow>): QueueRow => ({
  stage: 'queued',
  at: NOW,
  all: [A],
  namesakes: [],
  pins: [],
  pinCounties: [],
  ...over,
});

/** The queue as the cells' search could leave it, the gate's row, and what each must become. */
async function seedLegacy(t: T) {
  return t.run(async (ctx) => {
    const ids = {
      // Queued with capped boxes: they join `all`.
      queued: await ctx.db.insert('bodyGeoMarkQueue', row({ capped: [B] })),
      // A walk over the map's cells, mid-box on its ladder, with the empty list every fold wrote.
      cells: await ctx.db.insert(
        'bodyGeoMarkQueue',
        row({
          stage: 'active',
          capped: [],
          source: 'cells',
          seenAt: NOW,
          step: { phase: 'boxes', index: 0, z: 13, i: 4, page: 'a cursor' },
          chain: 'old',
          chainUntil: NOW - 1,
        }),
      ),
      // Parked before the index had a source, at its pins: they keep their place.
      parked: await ctx.db.insert(
        'bodyGeoMarkQueue',
        row({
          stage: 'parked',
          capped: [B],
          seenAt: NOW,
          step: { phase: 'pins', index: 1 },
          parkedAt: NOW,
          attempts: 3,
        }),
      ),
      // Already as the narrow leaves it: untouched.
      fresh: await ctx.db.insert('bodyGeoMarkQueue', row({})),
      geo: await ctx.db.insert(
        'bodyGeoMarkQueue',
        row({ stage: 'parked', source: 'geo', step: { phase: 'boxes', index: 0, z: 9 } }),
      ),
    };
    await ctx.db.insert('bodyGeoIndexState', { readyAt: NOW - 86_400_000 });
    return ids;
  });
}

const audit = (t: T, pageSize?: number) =>
  t.action(internal.geoIndex.auditNarrow, pageSize !== undefined ? { pageSize } : {});

/** The run's total line (the last page's), from a spy on `console.log`. */
const totalOf = (log: { mock: { calls: unknown[][] } }) =>
  log.mock.calls
    .map((c) => String(c[0]))
    .filter((l) => /^narrowBackfill( \(dry run\))?: shapesRead/.test(l))
    .at(-1);

describe('the narrow’s backfill and audit', () => {
  test('the audit counts each kind; dry counts and writes nothing; real clears all; again writes nothing', async () => {
    const t = harness();
    await seedShapes(t, 5, 3);
    const ids = await seedLegacy(t);
    const before = await t.run((ctx) => ctx.db.query('bodyGeoMarkQueue').collect());
    const counts = {
      shapesRead: 5,
      prominence: 3,
      queueRead: 5,
      capped: 3,
      cells: 2,
      gate: 1,
    };
    // Paged at two rows: four shape pages (the last empty), three queue pages, one gate page.
    expect(await audit(t, 2)).toEqual({ ...counts, pages: expect.any(Number) });
    expect(await audit(t)).toEqual({ ...counts, pages: 3 });

    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await t.mutation(internal.geoIndex.narrowBackfill, { dryRun: true, pageSize: 2 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(totalOf(log)).toMatch(
      /^narrowBackfill \(dry run\): shapesRead 5, shapesUnset 3, queueRead 5, queueNarrowed 3, gateDeleted 1, pages \d+, bytesRead \d+, bytesWritten \d+, /,
    );
    expect(await audit(t)).toEqual({ ...counts, pages: 3 });
    expect(await t.run((ctx) => ctx.db.query('bodyGeoMarkQueue').collect())).toEqual(before);

    log.mockClear();
    const first = await t.mutation(internal.geoIndex.narrowBackfill, { pageSize: 2 });
    expect(first).toMatchObject({ phase: 'shapes', isDone: false, shapesRead: 2 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(totalOf(log)).toMatch(
      /^narrowBackfill: shapesRead 5, shapesUnset 3, queueRead 5, queueNarrowed 3, gateDeleted 1, pages \d+, /,
    );
    expect(await audit(t)).toEqual({
      shapesRead: 5,
      prominence: 0,
      queueRead: 5,
      capped: 0,
      cells: 0,
      gate: 0,
      pages: 3,
    });
    const after = await t.run(async (ctx) => ({
      queued: await ctx.db.get(ids.queued),
      cells: await ctx.db.get(ids.cells),
      parked: await ctx.db.get(ids.parked),
      fresh: await ctx.db.get(ids.fresh),
      geo: await ctx.db.get(ids.geo),
    }));
    // Queued: its capped box marks every body there now; it has no source until it is folded.
    expect(after.queued).toMatchObject({ all: coalesceBoxes([A, B]) });
    expect(after.queued).not.toHaveProperty('capped');
    expect(after.queued).not.toHaveProperty('source');
    // The cells' walk: onto the geo index, from its first box (the ladders' rungs differ), its lease
    // and stage as they were.
    expect(after.cells).toMatchObject({
      stage: 'active',
      source: 'geo',
      step: { phase: 'boxes', index: 0 },
      chain: 'old',
    });
    expect(after.cells?.step).toEqual({ phase: 'boxes', index: 0 });
    expect(after.cells).not.toHaveProperty('capped');
    // Parked at its pins: they keep their place; its boxes come later, merged.
    expect(after.parked).toMatchObject({
      stage: 'parked',
      source: 'geo',
      step: { phase: 'pins', index: 1 },
      all: coalesceBoxes([A, B]),
      attempts: 3,
    });
    expect(after.fresh).toEqual(before.find((r) => r._id === ids.fresh));
    expect(after.geo).toEqual(before.find((r) => r._id === ids.geo));

    log.mockClear();
    await t.mutation(internal.geoIndex.narrowBackfill, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(totalOf(log)).toMatch(
      /^narrowBackfill: shapesRead 5, shapesUnset 0, queueRead 5, queueNarrowed 0, gateDeleted 0, pages 3, bytesRead \d+, bytesWritten \d+, /,
    );
  });

  test('every page logs the argument that resumes it, before it reads anything', async () => {
    const t = harness();
    await seedShapes(t, 5, 5);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await t.mutation(internal.geoIndex.narrowBackfill, { pageSize: 2 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const pages = log.mock.calls
      .map((c) => String(c[0]))
      .filter((l) => l.startsWith('narrowBackfill: page '));
    // Three shape pages, one queue page (empty), one gate page.
    expect(pages).toHaveLength(5);
    expect(pages[0]).toBe(
      `narrowBackfill: page shapes from the start; resume with '{"pageSize":2}'`,
    );
    const third = JSON.parse(/resume with '(.*)'$/.exec(pages[2] ?? '')?.[1] ?? '') as {
      cursor: string;
      pageSize: number;
      tally: { shapesRead: number; shapesUnset: number; pages: number };
    };
    expect(third).toMatchObject({
      pageSize: 2,
      tally: { shapesRead: 4, shapesUnset: 4, pages: 2 },
    });
    expect(pages[2]).toContain(`page shapes from ${third.cursor};`);
    expect(pages[3]).toMatch(
      /^narrowBackfill: page queue from the start; resume with '\{"phase":"queue",/,
    );
    expect(pages[4]).toMatch(/^narrowBackfill: page gate from the start; /);
  });

  test('a page the backend refuses logs where it stopped and ends the chain; its logged argument resumes it to the same total', async () => {
    const t = harness();
    await seedShapes(t, 3, 3);
    // A queue row whose fold would pass the 8,192-item array cap (boxes too far apart to merge).
    const spread = (from: number, n: number) =>
      Array.from({ length: n }, (_, k) => box(-170 + (from + k) * 0.03, 0.001));
    const big = await t.run((ctx) =>
      ctx.db.insert(
        'bodyGeoMarkQueue',
        row({ all: spread(0, 4_100), capped: spread(4_100, 4_100) }),
      ),
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await t.mutation(internal.geoIndex.narrowBackfill, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const stopped = err.mock.calls
      .map((c) => String(c[0]))
      .filter((l) => l.startsWith('narrowBackfill: stopped at'));
    expect(stopped).toHaveLength(1);
    expect(stopped[0]).toMatch(/^narrowBackfill: stopped at queue from the start \(/);
    // The chain ended there: no total, and the run's last line names the same resume point.
    expect(totalOf(log)).toBeUndefined();
    const resume = /resume with '(.*)'$/.exec(stopped[0] ?? '')?.[1] ?? '';
    const lines = log.mock.calls.map((c) => String(c[0]));
    expect(lines.at(-1)).toContain(`resume with '${resume}'`);
    // The shape rows' page landed; the queue's rolled back.
    expect(await audit(t)).toMatchObject({ prominence: 0, capped: 1 });
    const arg = JSON.parse(resume) as { phase: string; tally: { shapesUnset: number } };
    expect(arg).toMatchObject({ phase: 'queue', tally: { shapesUnset: 3 } });
    // The cause mended, the logged argument resumes the run to the total an unbroken run reads.
    await t.run((ctx) => ctx.db.patch(big, { capped: spread(4_100, 10) }));
    await t.mutation(internal.geoIndex.narrowBackfill, arg as never);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(totalOf(log)).toMatch(
      /^narrowBackfill: shapesRead 3, shapesUnset 3, queueRead 1, queueNarrowed 1, gateDeleted 0, /,
    );
    expect(await audit(t)).toMatchObject({ prominence: 0, capped: 0, cells: 0, gate: 0 });
    expect((await t.run((ctx) => ctx.db.get(big)))?.all).toHaveLength(4_110);
  });

  test('a queue page stops at its byte budget, so a page of heavy rows stays inside a mutation', async () => {
    const t = harness();
    // Each about half a megabyte: eight thousand boxes, too far apart to merge.
    const heavy = Array.from({ length: 8_000 }, (_, k) => box(-170 + k * 0.03, 0.001));
    await t.run(async (ctx) => {
      for (let k = 0; k < 12; k++) {
        await ctx.db.insert('bodyGeoMarkQueue', row({ all: heavy, capped: [] }));
      }
    });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const first = await t.mutation(internal.geoIndex.narrowBackfill, { phase: 'queue' });
    expect(first.isDone).toBe(false);
    expect(first.queueRead).toBeGreaterThanOrEqual(1);
    expect(first.queueRead).toBeLessThan(12);
    // The page's read stops past its budget by at most one row (a document is at most 1 MiB), and
    // each narrowed row is read again by its patch: inside a mutation's 16 MiB however heavy the rows.
    expect(first.maxPageRead).toBeLessThanOrEqual(2 * (NARROW_PAGE_BYTES + 1024 * 1024));
    expect(first.maxPageRead).toBeLessThan(16 * 1024 * 1024);
    expect(first.maxPageWritten).toBeLessThan(NARROW_PAGE_BYTES + 1024 * 1024);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await audit(t)).toMatchObject({ queueRead: 12, capped: 0 });
  });

  test('a page’s size: the phase’s own, or the one asked for within one and the hard max', () => {
    expect(narrowPageSize('shapes', undefined)).toBe(NARROW_SHAPES_PAGE);
    expect(narrowPageSize('queue', undefined)).toBe(NARROW_QUEUE_PAGE);
    expect(narrowPageSize('queue', Number.NaN)).toBe(NARROW_QUEUE_PAGE);
    expect(narrowPageSize('shapes', 2.7)).toBe(2);
    expect(narrowPageSize('shapes', 0)).toBe(1);
    expect(narrowPageSize('shapes', -5)).toBe(1);
    expect(narrowPageSize('shapes', 1e9)).toBe(NARROW_PAGE_MAX);
    expect(narrowPageSize('shapes', Number.POSITIVE_INFINITY)).toBe(NARROW_SHAPES_PAGE);
  });
});

describe('a queue row narrowed', () => {
  const base = row({}) as Doc<'bodyGeoMarkQueue'>;
  test('a row as the narrow leaves it is left alone', () => {
    expect(narrowedQueueRow(base)).toBeNull();
    expect(narrowedQueueRow({ ...base, stage: 'active', source: 'geo' })).toBeNull();
  });
  test('capped boxes join all; an empty list goes; a walk off the cells restarts its boxes only', () => {
    expect(narrowedQueueRow({ ...base, capped: [] })).toEqual({
      all: [A],
      capped: undefined,
      source: undefined,
      step: undefined,
    });
    const boxes = { phase: 'boxes' as const, index: 2, z: 11, i: 3 };
    // Queued or geo, a capped box moves the boxes' order: from the first box again.
    expect(narrowedQueueRow({ ...base, capped: [B], step: boxes })).toEqual({
      all: coalesceBoxes([A, B]),
      capped: undefined,
      source: undefined,
      step: { phase: 'boxes', index: 0 },
    });
    // An empty list moves nothing: the walk keeps its place.
    expect(
      narrowedQueueRow({ ...base, stage: 'active', source: 'geo', capped: [], step: boxes }),
    ).toEqual({ all: [A], capped: undefined, source: 'geo', step: boxes });
    // Off the cells (or no source, on a walk), mid-box: from the first box, on the geo ladder.
    for (const source of ['cells', undefined] as const) {
      expect(narrowedQueueRow({ ...base, stage: 'active', source, step: boxes })).toEqual({
        all: [A],
        capped: undefined,
        source: 'geo',
        step: { phase: 'boxes', index: 0 },
      });
    }
    // At its namesakes or pins: those lists are untouched, so their place keeps.
    const pins = { phase: 'pins' as const, index: 4, page: 'c' };
    expect(narrowedQueueRow({ ...base, stage: 'parked', step: pins })).toEqual({
      all: [A],
      capped: undefined,
      source: 'geo',
      step: pins,
    });
  });
});
