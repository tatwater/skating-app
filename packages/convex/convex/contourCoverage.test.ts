/**
 * The contour coverage refresh (D370): the catalog lookup, the listing, the add and the clear, the
 * search record, the one reader rule — and the refresh's invariant, on the real mutations, under
 * every crash point a generated run can have.
 */

import {
  CONTOUR_CATALOG_LOOKUP_MAX,
  CONTOUR_COVERAGE_PAGE,
  CONTOUR_COVERAGE_WRITE_MAX,
  type CoverageRef,
  coverageRefKey,
  inBatches,
  planCoverageRefresh,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { lookUpCatalogs } from './contourCoverage';
import { hasContoursFor } from './lib/bodyLibrary';
import { coverageRefOf } from './lib/contourCoverage';
import { richnessFor } from './lib/scoring';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
type RunCtx = Parameters<Parameters<T['run']>[0]>[0];

const NOW = Date.UTC(2026, 10, 30, 12);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const SQUARE = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [-72.01, 43.99],
      [-72.01, 44.01],
      [-71.99, 44.01],
      [-71.99, 43.99],
      [-72.01, 43.99],
    ],
  ],
};

async function seedBody(
  t: T,
  over: Partial<Doc<'waterBodies'>> & Pick<Doc<'waterBodies'>, 'source' | 'externalId'>,
): Promise<Id<'waterBodies'>> {
  return (await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Pond',
      searchText: 'Pond',
      type: 'lakePond' as const,
      polygon: SQUARE,
      bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
      centroid: { lat: 44.0, lng: -72.0 },
      states: ['NH'],
      dedupStatus: 'clean' as const,
      createdAt: NOW,
      ...over,
    }),
  )) as Id<'waterBodies'>;
}

const rows = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.query('bathymetryCoverage').collect()).map((r) => ({
      source: r.source,
      externalId: r.externalId,
    })),
  );

/** The same transaction, its metrics reading every budget spent. */
function starved(ctx: RunCtx): RunCtx {
  const spent = { used: 0, remaining: 0 };
  const low = {
    bytesRead: spent,
    bytesWritten: spent,
    databaseQueries: spent,
    documentsRead: spent,
    documentsWritten: spent,
    functionsScheduled: spent,
    scheduledFunctionArgsBytes: spent,
  };
  return { ...ctx, meta: { ...ctx.meta, getTransactionMetrics: async () => low } } as RunCtx;
}

describe('the catalog lookup', () => {
  test('names each id’s catalog — none, one, or two — and a merged-away body still counts', async () => {
    const t = harness();
    await seedBody(t, { source: 'osm', externalId: 'way/1' });
    await seedBody(t, { source: 'nhd', externalId: '103455946' });
    // The same id in two catalogs: the tiles draw for both (`contourBodyKey` ignores the catalog).
    const survivor = await seedBody(t, { source: 'osm', externalId: 'shared-guid' });
    await seedBody(t, {
      source: '3dhp',
      externalId: 'shared-guid',
      dedupStatus: 'merged',
      mergedIntoId: survivor,
    });
    const out = await t.query(internal.contourCoverage.catalogs, {
      externalIds: ['way/1', '103455946', 'shared-guid', 'way/404'],
    });
    expect(out).toEqual({
      found: [
        { externalId: 'way/1', catalogs: [{ source: 'osm', mergedAway: false }] },
        { externalId: '103455946', catalogs: [{ source: 'nhd', mergedAway: false }] },
        {
          externalId: 'shared-guid',
          catalogs: [
            { source: 'osm', mergedAway: false },
            { source: '3dhp', mergedAway: true },
          ],
        },
        { externalId: 'way/404', catalogs: [] },
      ],
      rest: [],
    });
  });

  test(`takes ${CONTOUR_CATALOG_LOOKUP_MAX} ids and refuses one more`, async () => {
    const t = harness();
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `way/${i}`);
    const at = await t.query(internal.contourCoverage.catalogs, {
      externalIds: ids(CONTOUR_CATALOG_LOOKUP_MAX),
    });
    expect(at.found).toHaveLength(CONTOUR_CATALOG_LOOKUP_MAX);
    await expect(
      t.query(internal.contourCoverage.catalogs, {
        externalIds: ids(CONTOUR_CATALOG_LOOKUP_MAX + 1),
      }),
    ).rejects.toThrow(/at most 50 ids \(got 51\)/);
  });

  test('reads the first id however little is left, and hands the rest back', async () => {
    const t = harness();
    await seedBody(t, { source: 'osm', externalId: 'way/1' });
    const out = await t.run((ctx) => lookUpCatalogs(starved(ctx), ['way/1', 'way/2', 'way/3']));
    expect(out).toEqual({
      found: [{ externalId: 'way/1', catalogs: [{ source: 'osm', mergedAway: false }] }],
      rest: ['way/2', 'way/3'],
    });
  });

  test('stops before the read limit on outline-heavy bodies, and the rest comes back', async () => {
    // Bodies near the largest a document allows: fifty of them are far past one query's 16 MiB, so
    // the lookup must stop on its own measure rather than fail (the harness enforces the limits).
    const t = harness();
    const ring = (k: number) => {
      const pts = Array.from({ length: 8_000 }, (_, i) => {
        const a = (2 * Math.PI * i) / 8_000;
        return [-72 + 0.01 * k + 0.001 * Math.cos(a), 44 + 0.001 * Math.sin(a)];
      });
      return [...pts, pts[0] as number[]];
    };
    const heavy = {
      type: 'MultiPolygon' as const,
      coordinates: Array.from({ length: 4 }, (_, k) => [ring(k)]),
    };
    const ids = Array.from({ length: CONTOUR_CATALOG_LOOKUP_MAX }, (_, i) => `way/${i}`);
    for (const externalId of ids) await seedBody(t, { source: 'osm', externalId, polygon: heavy });
    let pending = ids;
    const seen: string[] = [];
    let calls = 0;
    while (pending.length > 0) {
      const out = await t.query(internal.contourCoverage.catalogs, { externalIds: pending });
      calls++;
      expect(out.found.length).toBeGreaterThan(0);
      seen.push(...out.found.map((f) => f.externalId));
      pending = out.rest;
    }
    expect(calls).toBeGreaterThan(1);
    expect(seen).toEqual(ids);
  });
});

describe('the coverage listing', () => {
  test('pages through every row', async () => {
    const t = harness();
    const n = CONTOUR_COVERAGE_PAGE + 287;
    await t.run(async (ctx) => {
      for (let i = 0; i < n; i++) {
        await ctx.db.insert('bathymetryCoverage', { source: 'osm', externalId: `way/${i}` });
      }
    });
    const got: CoverageRef[] = [];
    let cursor: string | null = null;
    let pages = 0;
    for (;;) {
      const p: { rows: CoverageRef[]; isDone: boolean; continueCursor: string } = await t.query(
        internal.contourCoverage.page,
        { cursor },
      );
      got.push(...p.rows);
      pages++;
      if (p.isDone) break;
      cursor = p.continueCursor;
    }
    expect(pages).toBe(2);
    expect(new Set(got.map(coverageRefKey)).size).toBe(n);
  });
});

describe('the coverage writes', () => {
  test(`an add takes ${CONTOUR_COVERAGE_WRITE_MAX} rows and refuses one more, or a blank id`, async () => {
    const t = harness();
    const batch = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ source: 'osm' as const, externalId: `way/${i}` }));
    expect(
      await t.mutation(internal.contourCoverage.add, { rows: batch(CONTOUR_COVERAGE_WRITE_MAX) }),
    ).toEqual({ inserted: CONTOUR_COVERAGE_WRITE_MAX, already: 0 });
    await expect(
      t.mutation(internal.contourCoverage.add, { rows: batch(CONTOUR_COVERAGE_WRITE_MAX + 1) }),
    ).rejects.toThrow(/at most 400 rows \(got 401\)/);
    await expect(
      t.mutation(internal.contourCoverage.clear, { rows: batch(CONTOUR_COVERAGE_WRITE_MAX + 1) }),
    ).rejects.toThrow(/at most 400 rows/);
    for (const externalId of ['', ' way/1', 'way/1 ']) {
      await expect(
        t.mutation(internal.contourCoverage.add, { rows: [{ source: 'osm', externalId }] }),
      ).rejects.toThrow(/not blank and without surrounding spaces/);
    }
    expect(await rows(t)).toHaveLength(CONTOUR_COVERAGE_WRITE_MAX);
  });

  test('a pair is one row: a repeat in one batch or a retried batch adds nothing', async () => {
    const t = harness();
    const pair = { source: 'nhd' as const, externalId: '103455946' };
    expect(
      await t.mutation(internal.contourCoverage.add, {
        rows: [pair, pair, { ...pair, source: 'osm' }],
      }),
    ).toEqual({ inserted: 2, already: 1 });
    expect(await t.mutation(internal.contourCoverage.add, { rows: [pair] })).toEqual({
      inserted: 0,
      already: 1,
    });
    expect(await rows(t)).toEqual([pair, { ...pair, source: 'osm' }]);
  });

  test('a clear deletes each pair’s rows, strays included, and counts them', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      // A stray second row for one pair (written before `add` probed): both go.
      await ctx.db.insert('bathymetryCoverage', { source: 'osm', externalId: '103455946' });
      await ctx.db.insert('bathymetryCoverage', { source: 'osm', externalId: '103455946' });
      await ctx.db.insert('bathymetryCoverage', { source: 'nhd', externalId: '103455946' });
    });
    expect(
      await t.mutation(internal.contourCoverage.clear, {
        rows: [
          { source: 'osm', externalId: '103455946' },
          { source: 'osm', externalId: 'way/404' },
        ],
      }),
    ).toEqual({ cleared: 2 });
    expect(await rows(t)).toEqual([{ source: 'nhd', externalId: '103455946' }]);
  });
});

describe('the one reader rule', () => {
  test('a body reads its own (catalog, id) pair: an NHD or 3DHP lake by its own row, never another catalog’s', async () => {
    const t = harness();
    const nhd = await seedBody(t, { source: 'nhd', externalId: '103455946' });
    const threeDhp = await seedBody(t, { source: '3dhp', externalId: 'guid-1' });
    const user = await seedBody(t, { source: 'user', externalId: undefined });
    const read = (id: Id<'waterBodies'>) =>
      t.run(async (ctx) => {
        const body = (await ctx.db.get(id)) as Doc<'waterBodies'>;
        return {
          console: await hasContoursFor(ctx, body),
          ranking: (await richnessFor(ctx, body)).hasContours,
        };
      });
    // The old loader's filing: every row under `osm`. Neither lake reads it.
    await t.mutation(internal.contourCoverage.add, {
      rows: [
        { source: 'osm', externalId: '103455946' },
        { source: 'osm', externalId: 'guid-1' },
      ],
    });
    expect(await read(nhd)).toEqual({ console: false, ranking: false });
    expect(await read(threeDhp)).toEqual({ console: false, ranking: false });
    await t.mutation(internal.contourCoverage.add, {
      rows: [
        { source: 'nhd', externalId: '103455946' },
        { source: '3dhp', externalId: 'guid-1' },
      ],
    });
    expect(await read(nhd)).toEqual({ console: true, ranking: true });
    expect(await read(threeDhp)).toEqual({ console: true, ranking: true });
    expect(await read(user)).toEqual({ console: false, ranking: false });
    expect(coverageRefOf({ source: 'user', externalId: undefined })).toBeNull();
    expect(coverageRefOf({ source: 'osm', externalId: undefined })).toBeNull();
  });
});

describe('the refresh, on the real writes (D370)', () => {
  /** A small universe of lakes, each in the catalogs it is drawn in. */
  const LAKES: CoverageRef[] = [
    { source: 'osm', externalId: 'way/1' },
    { source: 'osm', externalId: 'way/2' },
    { source: 'nhd', externalId: '103455946' },
    { source: 'osm', externalId: '103455946' },
    { source: '3dhp', externalId: 'guid-1' },
    { source: 'nhd', externalId: 'guid-1' },
  ];
  const subset = fc.subarray(LAKES);

  test('at every write and any crash, a lake covered before and after reads covered, nothing doubles, and a re-run converges', async () => {
    await fc.assert(
      fc.asyncProperty(
        subset,
        subset,
        fc.integer({ min: 1, max: 3 }),
        fc.nat(),
        async (before, wanted, size, crashAt) => {
          const t = harness();
          const bodies = new Map<string, Id<'waterBodies'>>();
          for (const lake of LAKES) bodies.set(coverageRefKey(lake), await seedBody(t, lake));
          if (before.length > 0) await t.mutation(internal.contourCoverage.add, { rows: before });
          const want = new Set(wanted.map(coverageRefKey));
          const had = new Set(before.map(coverageRefKey));

          /** Every reader, at this instant. */
          const check = async () => {
            const table = await rows(t);
            const keys = table.map(coverageRefKey);
            expect(new Set(keys).size).toBe(keys.length);
            for (const lake of LAKES) {
              const key = coverageRefKey(lake);
              const covered = await t.run(async (ctx) =>
                hasContoursFor(
                  ctx,
                  (await ctx.db.get(bodies.get(key) as Id<'waterBodies'>)) as Doc<'waterBodies'>,
                ),
              );
              if (had.has(key) && want.has(key)) expect(covered).toBe(true);
              if (!had.has(key) && !want.has(key)) expect(covered).toBe(false);
            }
          };
          /** The loader's writes for a refresh from the table as it stands. */
          const writes = async () => {
            const plan = planCoverageRefresh(await rows(t), wanted);
            return [
              ...inBatches(plan.insert, size).map(
                (b) => () => t.mutation(internal.contourCoverage.add, { rows: b }),
              ),
              ...inBatches(plan.clear, size).map(
                (b) => () => t.mutation(internal.contourCoverage.clear, { rows: b }),
              ),
            ];
          };
          const first = await writes();
          for (const write of first.slice(0, crashAt % (first.length + 1))) {
            await write();
            await check();
          }
          for (const write of await writes()) {
            await write();
            await check();
          }
          expect(new Set((await rows(t)).map(coverageRefKey))).toEqual(want);
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe('the search record', () => {
  test('a capture day is a real date, not in the future and not before 2000', async () => {
    const t = harness();
    for (const [day, why] of [
      ['2026-12-01', /in the future/],
      ['1999-12-31', /before 2000-01-01/],
      ['2026-02-30', /not a date/],
      ['2026-8-1', /not a date/],
    ] as const) {
      await expect(
        t.mutation(internal.contourCoverage.recordSearches, {
          searched: [{ label: 'NH GRANIT lake contours', states: ['NH'], day }],
        }),
      ).rejects.toThrow(why);
    }
    // Today (UTC) is the latest a dataset can have been captured.
    expect(
      await t.mutation(internal.contourCoverage.recordSearches, {
        searched: [{ label: 'NH GRANIT lake contours', states: ['NH'], day: '2026-11-30' }],
      }),
    ).toEqual({ recorded: 1, already: 0 });
  });

  test('is kept as the day’s UTC midnight, and a re-run records nothing twice', async () => {
    const t = harness();
    const searched = [
      { label: 'NH GRANIT lake contours', states: ['NH'], day: '2026-08-01' },
      { label: 'VT ANR lake soundings', states: ['VT', 'NY'], day: '2026-08-01' },
    ];
    expect(await t.mutation(internal.contourCoverage.recordSearches, { searched })).toEqual({
      recorded: 3,
      already: 0,
    });
    expect(await t.mutation(internal.contourCoverage.recordSearches, { searched })).toEqual({
      recorded: 0,
      already: 3,
    });
    const stored = await t.run((ctx) => ctx.db.query('bathymetrySearches').collect());
    expect(stored.map((r) => [r.label, r.state, r.searchedAt])).toEqual([
      ['NH GRANIT lake contours', 'NH', Date.UTC(2026, 7, 1)],
      ['VT ANR lake soundings', 'VT', Date.UTC(2026, 7, 1)],
      ['VT ANR lake soundings', 'NY', Date.UTC(2026, 7, 1)],
    ]);
    // Another dataset on the same day and state is its own row.
    expect(
      await t.mutation(internal.contourCoverage.recordSearches, {
        searched: [{ label: 'Another', states: ['NH'], day: '2026-08-01' }],
      }),
    ).toEqual({ recorded: 1, already: 0 });
  });
});
