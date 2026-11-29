/**
 * **A task ranks by its body's score at every moment** (B01-7b, D332; the governor's finding on dev:
 * after n7-4's load and its backfill, 499 open tasks sorted by the lowered scores for ~3 hours).
 *
 * Two halves: the import carries the stored richness term instead of resetting the score to area +
 * boost (`rescoreKeepingRichness`), so a campaign never lowers a score it can't read; and every
 * writer of a score keeps its open tasks' `rankKey` true in the same transaction (`rankFollowsScore`:
 * the backfill, the standing transitions). Held to the harness's transaction limits at a full page.
 */

import { displayScore, RICHNESS_TOTAL_CAP } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { describe, expect, test } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { bodyTaskDrift } from './lib/corpusTaskRepair';
import { rescoreKeepingRichness } from './lib/scoring';
import schema from './schema';
import { BACKFILL_CELLS_MAX_PAGE } from './waterBodies';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const square = (x: number, y = 0): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, y],
      [x + 0.01, y],
      [x + 0.01, y + 0.01],
      [x, y + 0.01],
      [x, y],
    ],
  ],
});

const NAMES = [
  { source: 'nhd' as const, value: 'The Basin' },
  { source: 'osm' as const, value: 'Lake Auburn' },
];
const CLASSES = [
  { source: 'nhd' as const, value: 'wetland' as const, token: 'nhd:fcode=46600' },
  { source: 'osm' as const, value: 'lakePond' as const, token: 'osm:water=pond' },
];

function record(i: number, area = 1_000_000) {
  const x = (i % 20) * 0.05;
  const y = Math.floor(i / 20) * 0.05;
  return {
    source: 'osm' as const,
    states: ['VT'],
    externalId: `way/${i}`,
    osmId: `way/${i}`,
    name: 'The Basin',
    type: 'lakePond' as const,
    polygon: square(x, y),
    bbox: { minLat: y, minLng: x, maxLat: y + 0.01, maxLng: x + 0.01 },
    centroid: { lat: y + 0.005, lng: x + 0.005 },
    surfaceAreaSqM: area,
    // Every reason the writer files a reason task for, so each body holds the most open tasks.
    reviewReasons: [
      'duplicate-candidate',
      'same-source-duplicate',
      'bay-without-parent',
      'class-conflict',
      'name-conflict',
    ] as Doc<'waterBodies'>['reviewReasons'],
    nameClaims: NAMES,
    classClaims: CLASSES,
  };
}

const load = (t: T, recs: ReturnType<typeof record>[]) =>
  t.mutation(internal.waterBodies.importCanonical, { bodies: recs, campaignId: 'c1' });

async function bodies(t: T): Promise<Doc<'waterBodies'>[]> {
  return t.run((ctx) => ctx.db.query('waterBodies').collect());
}

async function putInOn(t: T, id: Id<'waterBodies'>) {
  await t.run((ctx) =>
    ctx.db.insert('putIns', {
      waterBodyId: id,
      coord: { lat: 0, lng: 0 },
      source: 'official' as const,
      status: 'visible' as const,
      createdAt: Date.now(),
    }),
  );
}

async function backfillAll(t: T) {
  let cursor: string | undefined;
  for (;;) {
    const page = await t.mutation(internal.waterBodies.backfillCells, {
      ...(cursor !== undefined ? { cursor } : {}),
    });
    if (page.isDone) return;
    cursor = page.cursor;
  }
}

/** Every open task's drift, as the repair's dry run reads it. */
async function drift(t: T): Promise<string[]> {
  return t.run(async (ctx) => {
    const out: string[] = [];
    for (const b of await ctx.db.query('waterBodies').collect()) {
      for (const k of await bodyTaskDrift(ctx, b._id)) out.push(`${b.externalId}: ${k}`);
    }
    return out;
  });
}

describe('rescoreKeepingRichness', () => {
  const base = { surfaceAreaSqM: 1_000_000, curatedBoost: undefined };
  test('keeps a stored score exactly when the outline’s area is unchanged', () => {
    expect(
      rescoreKeepingRichness(
        { ...base, displayScore: 0.6789 },
        {
          surfaceAreaSqM: 1_000_000,
          active: true,
        },
      ).displayScore,
    ).toBe(0.6789);
  });

  test('carries the richness term onto a new area; none when the score sits at or under its base', () => {
    const plain = rescoreKeepingRichness(base, { surfaceAreaSqM: 1_000_000, active: true });
    const rich = plain.displayScore + 0.2;
    const grown = rescoreKeepingRichness(
      { ...base, displayScore: rich },
      { surfaceAreaSqM: 2_000_000, active: true },
    );
    const grownPlain = rescoreKeepingRichness(base, { surfaceAreaSqM: 2_000_000, active: true });
    expect(grown.displayScore - grownPlain.displayScore).toBeCloseTo(0.2, 12);
    const under = rescoreKeepingRichness(
      { ...base, displayScore: plain.displayScore - 0.1 },
      { surfaceAreaSqM: 2_000_000, active: true },
    );
    expect(under.displayScore).toBe(grownPlain.displayScore);
  });
});

describe('rescoreKeepingRichness, as a property (fast-check)', () => {
  const area = fc.oneof(fc.constant(undefined), fc.double({ min: 1, max: 5e9, noNaN: true }));
  const boost = fc.oneof(fc.constant(undefined), fc.double({ min: 0, max: 1, noNaN: true }));
  const richness = fc.double({ min: 0, max: RICHNESS_TOTAL_CAP, noNaN: true });
  /** The score the backfill would store: area term + boost + the richness it read. */
  const full = (surfaceAreaSqM: number | undefined, curatedBoost: number | undefined, r: number) =>
    displayScore({ surfaceAreaSqM, curatedBoost }) + r;

  test('the import lands where the backfill would, the richness unchanged — exactly, for the same area', () => {
    fc.assert(
      fc.property(area, area, boost, richness, (before, after, curatedBoost, r) => {
        const stored = full(before, curatedBoost, r);
        const got = rescoreKeepingRichness(
          { displayScore: stored, surfaceAreaSqM: before, curatedBoost },
          { surfaceAreaSqM: after, active: true },
        ).displayScore;
        if (after === before) expect(got).toBe(stored);
        else expect(got).toBeCloseTo(full(after, curatedBoost, r), 12);
      }),
    );
  });

  test('never lowers a score but by the area term it read: a grown or unchanged outline never falls', () => {
    fc.assert(
      fc.property(area, area, boost, richness, (before, after, curatedBoost, r) => {
        const stored = full(before, curatedBoost, r);
        const got = rescoreKeepingRichness(
          { displayScore: stored, surfaceAreaSqM: before, curatedBoost },
          { surfaceAreaSqM: after, active: true },
        ).displayScore;
        const areaMoved =
          displayScore({ surfaceAreaSqM: after }) - displayScore({ surfaceAreaSqM: before });
        expect(got - stored).toBeGreaterThanOrEqual(areaMoved - 1e-12);
      }),
    );
  });
});

describe('the import, the backfill and the tasks’ rank', () => {
  test('import → backfill → re-import: the score is never lowered, and no task ranks by an old one', async () => {
    const t = harness();
    await load(t, [record(0)]);
    const [body] = await bodies(t);
    if (body === undefined) throw new Error('fixture');
    await putInOn(t, body._id);
    await backfillAll(t);
    const restored = (await bodies(t))[0]?.displayScore ?? 0;
    expect(restored).toBeGreaterThan(body.displayScore ?? 0);
    expect(await drift(t)).toEqual([]);
    // The next campaign, same outline: the restored score stands (it used to fall to area + boost).
    await load(t, [record(0)]);
    expect((await bodies(t))[0]?.displayScore).toBe(restored);
    expect(await drift(t)).toEqual([]);
    // A new outline: the richness rides onto the new area, and the tasks follow in the same write.
    await load(t, [record(0, 1_500_000)]);
    expect((await bodies(t))[0]?.displayScore ?? 0).toBeGreaterThan(restored);
    expect(await drift(t)).toEqual([]);
    // Every open task ranks by the stored score.
    const score = (await bodies(t))[0]?.displayScore ?? 0;
    const open = await t.run((ctx) =>
      ctx.db
        .query('corpusTasks')
        .filter((q) => q.eq(q.field('status'), 'open'))
        .collect(),
    );
    expect(open.length).toBeGreaterThan(0);
    for (const task of open) expect(task.rankKey).toBe(-score);
  });

  test('a full backfill page, every body holding the most open tasks and every score moving, fits one transaction', async () => {
    const t = harness();
    const n = BACKFILL_CELLS_MAX_PAGE;
    for (let i = 0; i < n; i += 25) {
      await load(
        t,
        Array.from({ length: Math.min(25, n - i) }, (_, k) => record(i + k)),
      );
    }
    for (const b of await bodies(t)) await putInOn(t, b._id);
    const page = await t.mutation(internal.waterBodies.backfillCells, { batchSize: n });
    expect(page).toMatchObject({ reindexed: n, rescored: n, isDone: true });
    expect(await drift(t)).toEqual([]);
  }, 120_000);

  test('its largest page, every body also in the most pairs, fits one transaction — a larger ask is clamped', async () => {
    // Called directly (as a hand loop does), `backfillCells` pages at most its maximum; each body
    // here holds every reason task and five pairs (a group of six, `DEDUP_GROUP_CAP`), the heaviest
    // re-rank. Refused on index ranges between 200 and 250 such bodies (measured): 100 is 2×.
    const t = harness();
    const n = 2 * BACKFILL_CELLS_MAX_PAGE + 6 - ((2 * BACKFILL_CELLS_MAX_PAGE) % 6);
    const group = 6;
    const withPartners = (i: number) => {
      const g = Math.floor(i / group) * group;
      const partners = Array.from({ length: group }, (_, k) => g + k).filter(
        (j) => j !== i && j < n,
      );
      return { ...record(i), duplicateOf: partners.map((j) => ({ osmId: `way/${j}` })) };
    };
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i += 24) {
        await load(
          t,
          Array.from({ length: Math.min(24, n - i) }, (_, k) => withPartners(i + k)),
        );
      }
    }
    const pairs = await t.run(async (ctx) =>
      (await ctx.db.query('corpusTasks').collect()).filter(
        (x) => x.kind === 'pair' && x.status === 'open',
      ),
    );
    expect(pairs.length).toBe((n / group) * 15);
    for (const b of await bodies(t)) await putInOn(t, b._id);
    // Asked for 500 (the old ceiling, refused here before the clamp), given its largest page.
    const page = await t.mutation(internal.waterBodies.backfillCells, { batchSize: 500 });
    expect(page).toMatchObject({ reindexed: BACKFILL_CELLS_MAX_PAGE, isDone: false });
    expect(page.rescored).toBe(page.reindexed);
    expect((await t.mutation(internal.waterBodies.backfillCells, {})).reindexed).toBe(
      BACKFILL_CELLS_MAX_PAGE,
    );
  }, 300_000);

  test('rankDrift names a body whose task ranks by an old score; repairOne puts it right', async () => {
    const t = harness();
    await load(t, [record(0), record(1)]);
    const [a] = await bodies(t);
    if (a === undefined) throw new Error('fixture');
    expect(await t.query(internal.corpusTaskJobs.rankDrift, {})).toMatchObject({
      stale: [],
      isDone: true,
    });
    // As n7-4 left 499: a task ranked by a score its body has since left.
    await t.run(async (ctx) => {
      const task = await ctx.db
        .query('corpusTasks')
        .withIndex('by_body_status', (q) => q.eq('waterBodyId', a._id).eq('status', 'open'))
        .first();
      if (task) await ctx.db.patch(task._id, { rankKey: task.rankKey + 0.25 });
    });
    const found = await t.query(internal.corpusTaskJobs.rankDrift, {});
    expect(found.stale).toEqual([a._id]);
    await t.mutation(internal.corpusTaskJobs.repairOne, { waterBodyId: a._id });
    expect((await t.query(internal.corpusTaskJobs.rankDrift, {})).stale).toEqual([]);
  });
});
