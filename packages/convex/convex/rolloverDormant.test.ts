/**
 * **The going-dormant list's writer** (B01-8h-2, V2 (c), D410): one row a page, cut to core's bounds,
 * every page sorted largest first within itself (a dry run's as the July pass's: both walk the corpus),
 * swept by *prune cron records*.
 */

import {
  DORMANT_APPLIED_KEEP_MS,
  DORMANT_DRY_KEEP_MS,
  DORMANT_ENTRY_MAX_BYTES,
  DORMANT_NAME_MAX,
  DORMANT_PAGE_ENTRIES,
  DORMANT_STATES_MAX,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { PRUNE_PAGE_OF, PRUNED_TABLES } from './cronRunJobs';
import { type DormantEntryInput, writeDormantPage } from './lib/rolloverDormant';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const NOW = Date.UTC(2026, 11, 3, 14, 20);

async function seed(t: T, n: number) {
  return t.run(async (ctx) => {
    const runId = await ctx.db.insert('importRuns', {
      kind: 'standing_rollover',
      label: 'standing rollover into 2027 (dry)',
      campaignId: 'standing-rollover-2027-dry',
      deployment: 'test',
      isProd: false,
      status: 'running',
      startedAt: NOW,
      counts: [],
      stages: [],
      failures: [],
      failuresTotal: 0,
    });
    const bodies: Id<'waterBodies'>[] = [];
    for (let i = 0; i < n; i++) {
      bodies.push(
        await ctx.db.insert('waterBodies', {
          name: `Pond ${i}`,
          searchText: `Pond ${i}`,
          type: 'lakePond',
          source: 'osm',
          externalId: `way/${i}`,
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [-72.01, 43.99],
                [-71.99, 43.99],
                [-71.99, 44.01],
                [-72.01, 43.99],
              ],
            ],
          },
          bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
          centroid: { lat: 44, lng: -72 },
          dedupStatus: 'clean',
          createdAt: NOW,
        }),
      );
    }
    return { runId, bodies };
  });
}

const entry = (
  waterBodyId: Id<'waterBodies'>,
  areaSqM: number | null,
  name = 'Pond',
): DormantEntryInput => ({
  waterBodyId,
  name,
  states: ['NH'],
  areaSqM,
  completeHave: 3,
  completeOf: 10,
});

describe('writeDormantPage', () => {
  test("a page is sorted largest first within itself, cut to core's bounds", async () => {
    const t = harness();
    const { runId, bodies } = await seed(t, 3);
    const [a, b, c] = bodies as [Id<'waterBodies'>, Id<'waterBodies'>, Id<'waterBodies'>];
    const id = await t.run((ctx) =>
      writeDormantPage(ctx, {
        runId,
        season: 2027,
        applied: true,
        page: 0,
        entries: [
          entry(a, 10),
          { ...entry(b, null), states: ['NH', 'VT', 'ME', 'MA', 'NY', 'CT', 'RI', 'QC'] },
          entry(c, 5_000, 'x'.repeat(DORMANT_NAME_MAX + 40)),
        ],
        now: NOW,
      }),
    );
    const row = await t.run((ctx) => ctx.db.get(id as Id<'rolloverDormantPages'>));
    expect(row?.entries.map((e) => e.waterBodyId)).toEqual([c, a, b]);
    expect(Array.from(row?.entries[0]?.name ?? '')).toHaveLength(DORMANT_NAME_MAX);
    expect(row?.entries[2]?.states).toHaveLength(DORMANT_STATES_MAX);
    expect(row?.keepUntil).toBe(NOW + DORMANT_APPLIED_KEEP_MS);
  });

  test("a dry run's page is sorted alike, and kept 30 days", async () => {
    const t = harness();
    const { runId, bodies } = await seed(t, 2);
    const [a, b] = bodies as [Id<'waterBodies'>, Id<'waterBodies'>];
    const id = await t.run((ctx) =>
      writeDormantPage(ctx, {
        runId,
        season: 2027,
        applied: false,
        page: 4,
        entries: [entry(a, 10), entry(b, 9_000)],
        now: NOW,
      }),
    );
    const row = await t.run((ctx) => ctx.db.get(id as Id<'rolloverDormantPages'>));
    expect(row?.entries.map((e) => e.waterBodyId)).toEqual([b, a]);
    expect(row?.keepUntil).toBe(NOW + DORMANT_DRY_KEEP_MS);
    expect(row?.page).toBe(4);
  });

  test('writes nothing for an empty page and refuses one past the page size', async () => {
    const t = harness();
    const { runId, bodies } = await seed(t, 1);
    const one = bodies[0] as Id<'waterBodies'>;
    const base = { runId, season: 2027, applied: false, page: 0 };
    expect(await t.run((ctx) => writeDormantPage(ctx, { ...base, entries: [], now: NOW }))).toBe(
      null,
    );
    const tooMany = Array.from({ length: DORMANT_PAGE_ENTRIES + 1 }, () => entry(one, 1));
    await expect(
      t.run((ctx) => writeDormantPage(ctx, { ...base, entries: tooMany, now: NOW })),
    ).rejects.toThrow(/split it/);
    await expect(
      t.run((ctx) =>
        writeDormantPage(ctx, { ...base, page: -1, entries: [entry(one, 1)], now: NOW }),
      ),
    ).rejects.toThrow(/whole number/);
    const rows = await t.run((ctx) => ctx.db.query('rolloverDormantPages').collect());
    expect(rows).toHaveLength(0);
  });

  test('is swept by prune cron records, a few heavy pages a pass', async () => {
    expect(PRUNED_TABLES).toContain('rolloverDormantPages');
    const t = harness();
    const { runId, bodies } = await seed(t, 1);
    const one = bodies[0] as Id<'waterBodies'>;
    const n = (PRUNE_PAGE_OF.rolloverDormantPages ?? 0) + 4;
    // At the entry's worst a page is ~314 KB: 16 of them stay under half a transaction's 16 MiB.
    expect(
      (PRUNE_PAGE_OF.rolloverDormantPages ?? 0) * DORMANT_PAGE_ENTRIES * DORMANT_ENTRY_MAX_BYTES,
    ).toBeLessThan(8 * 2 ** 20);
    await t.run(async (ctx) => {
      for (let page = 0; page < n; page++) {
        await writeDormantPage(ctx, {
          runId,
          season: 2027,
          applied: false,
          page,
          entries: [entry(one, 1)],
          now: NOW - 31 * 86_400_000,
        });
      }
    });
    const first = await t.mutation(internal.cronRunJobs.prune, { table: 'rolloverDormantPages' });
    expect(first).toMatchObject({ deleted: PRUNE_PAGE_OF.rolloverDormantPages, more: true });
    const left = await t.run((ctx) => ctx.db.query('rolloverDormantPages').collect());
    expect(left).toHaveLength(4);
  });
});
