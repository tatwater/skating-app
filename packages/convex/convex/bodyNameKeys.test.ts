/**
 * **The bodies' folded name keys** (B01-7c, D325 amended): the one writer (`syncBodyNameKeys`, called
 * by the library row's writer), what each standing carries, and the dry-by-default backfill — its run
 * row, its owed failures and the pending flag the namesake read fails safe on.
 */

import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import * as nameKeysLib from './lib/bodyNameKeys';
import { nameKeysPending } from './lib/bodyNameKeys';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

afterEach(() => {
  vi.restoreAllMocks();
});

async function body(t: T, over: Partial<Doc<'waterBodies'>> = {}): Promise<Id<'waterBodies'>> {
  const id = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'The Narrows',
      searchText: 'The Narrows',
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [-72, 44],
            [-71.9, 44],
            [-71.9, 44.1],
            [-72, 44],
          ],
        ],
      },
      bbox: { minLat: 44, minLng: -72, maxLat: 44.1, maxLng: -71.9 },
      centroid: { lat: 44.05, lng: -71.95 },
      surfaceAreaSqM: 1e6,
      states: ['VT', 'NH'],
      dedupStatus: 'clean' as const,
      nameClaims: [
        { source: 'gnis' as const, value: 'The Narrows' },
        { source: 'osm' as const, value: 'Narrows Pond' },
      ],
      moderatorAliases: ['Hero’s Narrows'],
      createdAt: Date.now(),
      ...over,
    }),
  );
  await refresh(t, id);
  return id;
}

const refresh = (t: T, waterBodyId: Id<'waterBodies'>) =>
  t.mutation(internal.bodyLibrary.refreshOne, { waterBodyId });

const keysOf = (t: T, waterBodyId: Id<'waterBodies'>) =>
  t.run(async (ctx) =>
    (
      await ctx.db
        .query('bodyNameKeys')
        .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
        .collect()
    )
      .map((r) => `${r.key}|${r.state}`)
      .sort(),
  );

const allKeys = (t: T) => t.run((ctx) => ctx.db.query('bodyNameKeys').collect());

describe('the one writer, through the library row', () => {
  test('a body goes by every name it has, folded as the counts are, in each of its states', async () => {
    const t = harness();
    const id = await body(t);
    expect(await keysOf(t, id)).toEqual([
      'heros narrows|NH',
      'heros narrows|VT',
      'narrows pond|NH',
      'narrows pond|VT',
      'narrows|NH',
      'narrows|VT',
    ]);
  });

  test('keys follow a name, an alias and a state; a refresh that changes nothing writes nothing', async () => {
    const t = harness();
    const id = await body(t);
    const before = (await allKeys(t)).map((r) => r._id).sort();
    await refresh(t, id);
    expect((await allKeys(t)).map((r) => r._id).sort()).toEqual(before);
    await t.run((ctx) =>
      ctx.db.patch(id, { moderatorAliases: [], states: ['VT'], name: 'Narrows Pond' }),
    );
    await refresh(t, id);
    expect(await keysOf(t, id)).toEqual(['narrows pond|VT', 'narrows|VT']);
  });

  test.each([
    ['removed', { removedAt: 1, removalReason: 'other' as const }],
    ['rejected', { source: 'user' as const, reviewStatus: 'rejected' as const }],
    ['merged away', { dedupStatus: 'merged' as const }],
  ])('a body %s carries no keys, and one restored carries them again', async (_how, patch) => {
    const t = harness();
    const id = await body(t);
    expect((await keysOf(t, id)).length).toBe(6);
    await t.run((ctx) => ctx.db.patch(id, patch as Partial<Doc<'waterBodies'>>));
    await refresh(t, id);
    expect(await keysOf(t, id)).toEqual([]);
    await t.run((ctx) =>
      ctx.db.patch(id, {
        removedAt: undefined,
        removalReason: undefined,
        reviewStatus: undefined,
        dedupStatus: 'clean',
      }),
    );
    await refresh(t, id);
    expect((await keysOf(t, id)).length).toBe(6);
  });

  test('a body deleted loses its keys', async () => {
    const t = harness();
    const id = await body(t);
    await t.run((ctx) => ctx.db.delete(id));
    await refresh(t, id);
    expect(await allKeys(t)).toEqual([]);
  });
});

describe('the backfill', () => {
  /** Bodies with library rows and no keys: what the corpus holds before the backfill. */
  async function unkeyed(t: T, n: number) {
    const ids: Id<'waterBodies'>[] = [];
    for (let i = 0; i < n; i++)
      ids.push(await body(t, { name: `Pond ${i}`, nameClaims: [], moderatorAliases: [] }));
    await t.run(async (ctx) => {
      for (const r of await ctx.db.query('bodyNameKeys').collect()) await ctx.db.delete(r._id);
    });
    return ids;
  }

  test('dry by default: counts what it would write, writes nothing, and the keys stay pending', async () => {
    const t = harness();
    await unkeyed(t, 3);
    const out = await t.mutation(internal.corpusTaskJobs.nameKeys, { restart: true });
    expect(out).toMatchObject({ read: 3, inserted: 6, deleted: 0, failed: 0, done: true });
    expect(await allKeys(t)).toEqual([]);
    expect(await t.run((ctx) => nameKeysPending(ctx))).toBe(true);
  });

  test('wet, paged: every body keyed, the run done, the keys trusted; again, it writes nothing', async () => {
    vi.useFakeTimers();
    try {
      const t = harness();
      await unkeyed(t, 5);
      const first = await t.mutation(internal.corpusTaskJobs.nameKeys, {
        restart: true,
        dryRun: false,
        pageCap: 2,
      });
      expect(first.done).toBe(false);
      expect(await t.run((ctx) => nameKeysPending(ctx))).toBe(true);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await allKeys(t)).toHaveLength(10);
      expect(await t.run((ctx) => nameKeysPending(ctx))).toBe(false);
      const ids = (await allKeys(t)).map((r) => r._id).sort();
      const again = await t.mutation(internal.corpusTaskJobs.nameKeys, {
        restart: true,
        dryRun: false,
      });
      expect(again).toMatchObject({ inserted: 0, deleted: 0, done: true });
      expect((await allKeys(t)).map((r) => r._id).sort()).toEqual(ids);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a body it can’t key is owed, the keys stay pending, and a restart pays it', async () => {
    const t = harness();
    const [poisoned] = await unkeyed(t, 2);
    const real = nameKeysLib.syncBodyNameKeys;
    const spy = vi
      .spyOn(nameKeysLib, 'syncBodyNameKeys')
      .mockImplementation(async (ctx, id, src, opts) => {
        if (id === poisoned) throw new Error('poison');
        return real(ctx, id, src, opts);
      });
    const out = await t.mutation(internal.corpusTaskJobs.nameKeys, {
      restart: true,
      dryRun: false,
    });
    expect(out).toMatchObject({ failed: 1, done: true });
    const owed = await t.run((ctx) =>
      ctx.db
        .query('jobFailures')
        .withIndex('by_job_key', (q) => q.eq('job', 'nameKeysBackfill'))
        .collect(),
    );
    expect(owed.map((f) => f.key)).toEqual([poisoned]);
    expect(await t.run((ctx) => nameKeysPending(ctx))).toBe(true);
    spy.mockRestore();
    await t.mutation(internal.corpusTaskJobs.nameKeys, { restart: true, dryRun: false });
    expect(await t.run((ctx) => nameKeysPending(ctx))).toBe(false);
  });

  test('the corpus tasks’ backfill begins it, wet', async () => {
    vi.useFakeTimers();
    try {
      const t = harness();
      await unkeyed(t, 2);
      await t.mutation(internal.corpusTaskJobs.backfill, { restart: true });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await allKeys(t)).toHaveLength(4);
      expect(await t.run((ctx) => nameKeysPending(ctx))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
