/**
 * **The registry walk closes its own run** (found on dev, 2026-11-28/29): three walks in a row — after
 * a corpus load, the weekly cron and a press — each ended with `open: 1` after 99 steps, the filter
 * tier's end line its last word and no `cellsBrowse`, and sat open until the next walk closed it
 * `killed`. Dev's corpus pages at 500 bodies (~25,000 bodies, 50 pages a tier): the filter branch's 50
 * batches and 49 of the browse branch's — every batch but the browse tier's last, the one that prunes.
 *
 * The cause: `pruneVacatedCells` deleted a whole tier's vacated cells in **one** mutation, each
 * delete one index range against Convex's 4,096 a function. The browse registry is the large one
 * (0.05° cells with 100 m bands, still holding the cells of bodies shelved since), so that one
 * mutation threw on every walk and the last browse batch never sent its closing step. Paged now,
 * like `pruneVacatedMemberships`.
 *
 * Run against the real recorder (`cronRuns.openRun`, `chainStep`, the dispatcher's merge) under the
 * harness's transaction limits, so the reproduction throws where a deployment would. Mutation-checked:
 * with the one-mutation prune restored, *a walk over a large stale browse registry closes as one run*
 * fails (the run closes `failed` with the index-range error under #201's throw handling; with #201's
 * handling also removed it stays `open: 1`, steps one short, `finishedAt` its start — dev's shape);
 * the membership prune at its old 4,000 fails *a membership prune page of vacated rows fits one
 * function*; the prune's ownership check removed fails both superseded tests; the membership prune's
 * removed fails *a membership prune page that finds a newer walk owning the filter tier stops*.
 */

import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import type { ActionCtx } from './_generated/server';
import * as recurringWork from './lib/recurringWork';
import schema from './schema';
import { CELL_BACKFILL_BATCH, CELL_PRUNE_BATCH, MEMBERSHIP_PRUNE_BATCH } from './weatherArchive';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const JOB = 'reconcile weather cell registry';
/** A Sunday, 05:00 UTC: the weekly walk's time. */
const T0 = Date.UTC(2026, 10, 29, 5, 0, 0);
/** More than one mutation can delete: each delete is an index range, against 4,096 a function. */
const STALE_BROWSE = 5_000;

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers, 1_000);

/** `n` active bodies, one per 0.02° step: a cell of each tier per few bodies. */
async function seedBodies(t: T, n: number): Promise<void> {
  for (let from = 0; from < n; from += 400) {
    await t.run(async (ctx) => {
      for (let i = from; i < Math.min(n, from + 400); i++) {
        const lat = 43 + Math.floor(i / 50) * 0.02;
        const lng = -74 + (i % 50) * 0.02;
        await ctx.db.insert('waterBodies', {
          name: `Body ${i}`,
          searchText: `body ${i}`,
          type: 'lakePond',
          source: 'osm',
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [lng, lat],
                [lng + 0.001, lat],
                [lng + 0.001, lat + 0.001],
                [lng, lat],
              ],
            ],
          },
          bbox: { minLat: lat, minLng: lng, maxLat: lat + 0.001, maxLng: lng + 0.001 },
          centroid: { lat: lat + 0.0005, lng: lng + 0.0005 },
          interiorPoint: { lat: lat + 0.0005, lng: lng + 0.0005 },
          dedupStatus: 'clean',
          createdAt: 0,
        });
      }
    });
  }
}

/** `n` registered cells of `tier` an older walk left behind, which this walk will not see. */
async function seedStaleCells(t: T, tier: 'browse' | 'filter', n: number): Promise<void> {
  for (let from = 0; from < n; from += 4_000) {
    await t.run(async (ctx) => {
      for (let i = from; i < Math.min(n, from + 4_000); i++) {
        await ctx.db.insert('weatherCells', {
          cellKey: `${tier}:stale:${String(i).padStart(6, '0')}`,
          tier,
          lat: 40,
          lng: -70,
          bodyCount: 1,
          runId: 'an older walk',
          updatedAt: 0,
        });
      }
    });
  }
}

async function walkRuns(t: T): Promise<Doc<'cronRuns'>[]> {
  return await t.run((ctx) =>
    ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', JOB))
      .collect(),
  );
}

async function linesOf(t: T, run: Doc<'cronRuns'>): Promise<string[]> {
  const rows = await t.run((ctx) =>
    ctx.db
      .query('runEvents')
      .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', run._id))
      .collect(),
  );
  return rows.map((r) => r.text);
}

async function cellCount(t: T, tier: 'browse' | 'filter'): Promise<number> {
  return (
    await t.run((ctx) =>
      ctx.db
        .query('weatherCells')
        .withIndex('by_tier_key', (q) => q.eq('tier', tier))
        .collect(),
    )
  ).length;
}

/** The walk by each of its entries: the weekly cron, a press, and a corpus load's reconcile. */
const ENTRIES = {
  cron: (t: T) => t.action(internal.cronRuns.tickAction, { job: JOB, trigger: 'cron' }),
  press: (t: T) => t.action(internal.cronRuns.tickAction, { job: JOB, trigger: 'manual' }),
  import: (t: T) =>
    t.action(internal.weatherArchive.maybeSyncWeatherCells, { requestedAt: T0 - 60_000 }),
} as const;

/** The one run the walk opened, closed: no branch open, a real end, `ok`. */
async function expectClosedOk(t: T): Promise<Doc<'cronRuns'>> {
  const runs = (await walkRuns(t)).filter((r) => r.chain !== undefined);
  expect(runs).toHaveLength(1);
  const run = runs[0] as Doc<'cronRuns'>;
  expect(run.chain?.open).toBe(0);
  expect(run.outcome).toBe('ok');
  expect(run.error).toBeUndefined();
  return run;
}

describe('the registry walk closes its own run', () => {
  test('a walk over a large stale browse registry closes as one run, every vacated cell pruned', async () => {
    const t = harness();
    // Two pages a tier: the last batch of each is a continuation, as on dev.
    const bodies = CELL_BACKFILL_BATCH + 1;
    await seedBodies(t, bodies);
    await seedStaleCells(t, 'browse', STALE_BROWSE);
    await seedStaleCells(t, 'filter', 3);

    const started = Date.now();
    vi.setSystemTime(started + 30_000);
    await ENTRIES.import(t);
    await drain(t);

    const run = await expectClosedOk(t);
    // Two batches a tier, each counted once: every branch closed by its own batch.
    expect(run.chain?.steps).toBe(4);
    expect(run.finishedAt).toBeGreaterThan(run.startedAt);
    const browse = await cellCount(t, 'browse');
    const filter = await cellCount(t, 'filter');
    expect(run.counts).toMatchObject({
      scanned: 2 * bodies,
      pruned: STALE_BROWSE + 3,
      cellsBrowse: browse,
      cellsFilter: filter,
      writesFailed: 0,
    });
    const lines = await linesOf(t, run);
    expect(lines).toEqual(
      expect.arrayContaining([
        `Browse: ${browse} cells registered, ${STALE_BROWSE.toLocaleString('en-US')} pruned`,
        `Filter: ${filter} cells registered, 3 pruned`,
      ]),
    );
    // Both tiers marked complete, with their sizes: the debounce's input and the page's registry size.
    const syncs = await t.run((ctx) => ctx.db.query('weatherCellSyncs').collect());
    expect(
      syncs.map((s) => [s.tier, s.cellCount, s.pruned, s.completedAt !== undefined]).sort(),
    ).toEqual([
      ['browse', browse, STALE_BROWSE, true],
      ['filter', filter, 3, true],
    ]);
  }, 120_000);

  test.each([
    ['nothing at all', 0],
    ['one batch', 1],
    ['exactly a batch', CELL_BACKFILL_BATCH],
    ['a batch and one', CELL_BACKFILL_BATCH + 1],
    ['many batches', 3 * CELL_BACKFILL_BATCH + 7],
  ])(
    'a walk over %s closes, by each entry',
    async (_label, bodies) => {
      for (const entry of ['cron', 'press', 'import'] as const) {
        const t = harness();
        await seedBodies(t, bodies);
        vi.setSystemTime(T0);
        await ENTRIES[entry](t);
        await drain(t);
        const run = await expectClosedOk(t);
        const pages = Math.max(1, Math.ceil(bodies / CELL_BACKFILL_BATCH));
        expect(run.chain?.steps, `${entry}: steps`).toBe(2 * pages);
        expect(run.counts?.scanned ?? 0, `${entry}: scanned`).toBe(2 * bodies);
        expect(run.trigger, `${entry}: trigger`).toBe(entry === 'cron' ? 'cron' : 'manual');
        expect(run.finishedAt).toBeGreaterThanOrEqual(run.startedAt);
      }
    },
    120_000,
  );

  test('a prune page that finds a newer walk owning the tier stops, deleting nothing of it', async () => {
    const t = harness();
    await seedStaleCells(t, 'browse', CELL_PRUNE_BATCH + 5);
    await t.run((ctx) =>
      ctx.db.insert('weatherCellSyncs', { tier: 'browse', runId: 'newer', startedAt: T0 }),
    );
    const res = await t.mutation(internal.weatherArchive.pruneVacatedCells, {
      tier: 'browse',
      runId: 'older',
      cursor: null,
    });
    expect(res).toMatchObject({ superseded: true, pruned: 0, kept: 0 });
    expect(await cellCount(t, 'browse')).toBe(CELL_PRUNE_BATCH + 5);
  });

  test('the prune pages: a page at most a batch, the cursor resuming past it', async () => {
    const t = harness();
    await seedStaleCells(t, 'browse', CELL_PRUNE_BATCH + 5);
    await t.run((ctx) =>
      ctx.db.insert('weatherCellSyncs', { tier: 'browse', runId: 'this', startedAt: T0 }),
    );
    // One cell this walk saw, which stays.
    await t.run((ctx) =>
      ctx.db.insert('weatherCells', {
        cellKey: 'browse:zz-seen',
        tier: 'browse',
        lat: 40,
        lng: -70,
        bodyCount: 1,
        runId: 'this',
        updatedAt: 0,
      }),
    );
    const first = await t.mutation(internal.weatherArchive.pruneVacatedCells, {
      tier: 'browse',
      runId: 'this',
      cursor: null,
    });
    expect(first).toMatchObject({ pruned: CELL_PRUNE_BATCH, kept: 0, isDone: false });
    const second = await t.mutation(internal.weatherArchive.pruneVacatedCells, {
      tier: 'browse',
      runId: 'this',
      cursor: first.cursor,
    });
    expect(second).toMatchObject({ pruned: 5, kept: 1, isDone: true });
    expect(await cellCount(t, 'browse')).toBe(1);
  });

  test('a membership prune page of vacated rows fits one function', async () => {
    const t = harness();
    await seedBodies(t, 1);
    const body = await t.run((ctx) => ctx.db.query('waterBodies').first());
    if (body === null) throw new Error('no body');
    for (let from = 0; from < MEMBERSHIP_PRUNE_BATCH + 3; from += 1_000) {
      await t.run(async (ctx) => {
        for (let i = from; i < Math.min(MEMBERSHIP_PRUNE_BATCH + 3, from + 1_000); i++) {
          await ctx.db.insert('bodyWeatherCells', {
            cellKey: `filter:${i}`,
            waterBodyId: body._id,
            isBay: false,
            runId: 'an older walk',
            updatedAt: 0,
          });
        }
      });
    }
    const first = await t.mutation(internal.weatherArchive.pruneVacatedMemberships, {
      runId: 'this',
      cursor: null,
    });
    expect(first).toMatchObject({ pruned: MEMBERSHIP_PRUNE_BATCH, isDone: false });
    const second = await t.mutation(internal.weatherArchive.pruneVacatedMemberships, {
      runId: 'this',
      cursor: first.cursor,
    });
    expect(second).toMatchObject({ pruned: 3, isDone: true });
  });

  test('a membership prune page that finds a newer walk owning the filter tier stops, deleting nothing', async () => {
    const t = harness();
    await seedBodies(t, 1);
    const body = await t.run((ctx) => ctx.db.query('waterBodies').first());
    if (body === null) throw new Error('no body');
    await t.run(async (ctx) => {
      await ctx.db.insert('weatherCellSyncs', { tier: 'filter', runId: 'newer', startedAt: T0 });
      await ctx.db.insert('bodyWeatherCells', {
        cellKey: 'filter:seen-by-newer',
        waterBodyId: body._id,
        isBay: false,
        runId: 'newer',
        updatedAt: 0,
      });
    });
    const res = await t.mutation(internal.weatherArchive.pruneVacatedMemberships, {
      runId: 'older',
      cursor: null,
    });
    expect(res).toMatchObject({ superseded: true, pruned: 0, isDone: true });
    const left = await t.run((ctx) => ctx.db.query('bodyWeatherCells').collect());
    expect(left.map((m) => m.runId)).toEqual(['newer']);
  });

  test('a newer walk that claims the tier before the prune stops this one, its branch closed', async () => {
    const t = harness();
    await seedBodies(t, 3);
    await seedStaleCells(t, 'browse', 2);
    const opened = await t.mutation(internal.cronRuns.openRun, {
      job: JOB,
      startedAt: T0,
      trigger: 'manual',
    });
    const runId = 'runId' in opened ? opened.runId : undefined;
    if (runId === undefined) throw new Error('busy');
    await t.mutation(internal.cronRuns.chainStep, { runId, opened: 1 });
    // The page's writes are stubbed out (nothing of the page lands); the stub claims the tier for a
    // newer walk instead, so the prune's first page finds the tier taken.
    vi.spyOn(recurringWork, 'runItem').mockImplementation((async (ctx: ActionCtx) => {
      await ctx.runMutation(internal.weatherArchive.beginCellSync, {
        tier: 'browse',
        runId: 'newer',
        startedAt: T0 + 1,
      });
      return { ok: true, value: { superseded: false } };
    }) as never);
    const res = await t.action(internal.weatherArchive.backfillWeatherCells, {
      tier: 'browse',
      cronRun: { runId, step: 1 },
    });
    expect(res).toMatchObject({ done: true, superseded: true, pruned: 0 });
    // Nothing of the newer walk's tier deleted, nothing marked complete.
    expect(await cellCount(t, 'browse')).toBe(2);
    const sync = await t.run((ctx) => ctx.db.query('weatherCellSyncs').first());
    expect(sync).toMatchObject({ runId: 'newer' });
    expect(sync?.completedAt).toBeUndefined();
    const run = await t.run((ctx) => ctx.db.get(runId));
    expect(run?.chain?.open).toBe(1); // the head's own branch, still to close
    expect(run?.counts).toMatchObject({ superseded: 1, pruned: 0 });
    expect(await linesOf(t, run as Doc<'cronRuns'>)).toEqual([
      'Browse: a newer walk took over; this one stopped',
    ]);
  });
});
