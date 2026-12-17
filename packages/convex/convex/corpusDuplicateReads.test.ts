/**
 * **The Duplicates lane's reads** (B01-7b, GR5): rows and items for each shape — a pair, a solo
 * candidate, a *Catalog twice* — `can` equal to the rule, a partner gone, a drawing's pair absent; a
 * row's B read from the partner's library row (no catalog tag, no town), the item's from both bodies;
 * and a list page at `MAX_PAGE` whose partner is a large lake, inside the harness's limits.
 */

import { bayOutlineFingerprint } from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { drawnNow } from './corpusDrawn.testing';
import { pairKeyOf } from './lib/corpusTaskKinds/pairs';
import { syncBodyTasks, TASK_LEFT } from './lib/corpusTasks';
import { MAX_PAGE, taskRowOf } from './lib/corpusTaskViews';
import { MERGE_TOO_BIG, RETARGET_CAP } from './lib/mergeLoad';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
type BodyId = Id<'waterBodies'>;
const NOW = Date.UTC(2026, 10, 28, 12);

/** A square ring at `x` with `n` vertices a side: a large lake's outline is many. */
function ring(x: number, n = 1): Polygon {
  const pts: number[][] = [];
  const side = 0.01;
  for (let i = 0; i < n; i++) pts.push([x + (side * i) / n, 44]);
  for (let i = 0; i < n; i++) pts.push([x + side, 44 + (side * i) / n]);
  for (let i = 0; i < n; i++) pts.push([x + side - (side * i) / n, 44 + side]);
  for (let i = 0; i < n; i++) pts.push([x, 44 + side - (side * i) / n]);
  pts.push([x, 44]);
  return { type: 'Polygon', coordinates: [pts] };
}

async function moderator(t: T) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'user_mod',
      displayName: 'Mod Test-Person',
      username: 'mod',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: {
        activityDetected: true,
        bountyRequest: true,
        hazardConfirmation: true,
        bountyAnswered: true,
        reportRated: true,
        reportCommented: true,
        contentFlagResolved: true,
        favoriteReport: true,
        nearbyReportDigest: false,
        greatReportNearby: false,
        moderatorDecision: false,
        supportEmailReceived: false,
      },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'moderator',
      status: 'active' as const,
      createdAt: NOW,
    }),
  );
  return { id, as: t.withIdentity({ subject: 'user_mod' }) };
}

let nextX = -72;
async function body(t: T, extra: Partial<Doc<'waterBodies'>> = {}, vertices = 1): Promise<BodyId> {
  const x = nextX;
  nextX += 0.02;
  // Past one ring's cap (8,192 points), a large outline is several rings: a MultiPolygon.
  const polygon =
    vertices <= 2_000
      ? ring(x, vertices)
      : {
          type: 'MultiPolygon' as const,
          coordinates: Array.from(
            { length: Math.ceil(vertices / 2_000) },
            (_, k) => ring(x + k * 0.001, 2_000).coordinates,
          ),
        };
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Moore Reservoir',
      searchText: 'Moore Reservoir',
      type: 'reservoir',
      source: 'osm',
      externalId: `way/${Math.round((x + 100) * 1000)}`,
      polygon,
      bbox: { minLat: 44, minLng: x, maxLat: 44.01, maxLng: x + 0.01 },
      centroid: { lat: 44.005, lng: x + 0.005 },
      surfaceAreaSqM: 12_350_000,
      states: ['NH'],
      dedupStatus: 'clean',
      createdAt: NOW,
      displayScore: 0.5,
      ...extra,
      ...(extra.reviewReasons ? { reviewReason: extra.reviewReasons[0] } : {}),
    }),
  );
}

async function flagPair(t: T, a: BodyId, b: BodyId, iou?: number) {
  await t.run(async (ctx) => {
    await ctx.db.patch(a, {
      dedupStatus: 'near_certain',
      duplicateCandidateIds: [b],
      dedupEvidence: [{ otherId: b, reason: 'catalog-id', ...(iou !== undefined ? { iou } : {}) }],
    });
    await syncBodyTasks(ctx, a);
  });
}

/** The backfill done and the library built, as a deployment holds them. */
async function ready(t: T) {
  await t.run((ctx) =>
    ctx.db.insert('corpusTaskJobRuns', {
      job: 'backfill',
      phase: 'reason:name-conflict',
      cursor: null,
      done: true,
      startedAt: NOW,
      updatedAt: NOW,
    }),
  );
  for (let i = 0; i < 20; i++) {
    const queued = await t.run((ctx) => ctx.db.query('bodyLibraryQueue').first());
    if (queued === null) break;
    await t.mutation(internal.bodyLibrary.drainQueue, {});
  }
}

async function refreshLibrary(t: T, ids: BodyId[]) {
  const { queueLibraryRefresh } = await import('./lib/bodyLibrary');
  await t.run((ctx) => queueLibraryRefresh(ctx, ids, NOW));
}

describe('a pair’s row and item', () => {
  test('a row reads B from its library row; the item reads both bodies', async () => {
    const t = harness();
    const mod = await moderator(t);
    const a0 = await body(t, { name: 'Moore Reservoir', source: 'osm', externalId: 'way/41925' });
    const b0 = await body(t, {
      name: 'Moore Reservoir',
      source: 'nhd',
      externalId: '3290011',
      states: ['VT', 'NH'],
      surfaceAreaSqM: 12_430_000,
    });
    const [a, b] = a0 < b0 ? [a0, b0] : [b0, a0];
    await flagPair(t, a, b, 0.91);
    await refreshLibrary(t, [a, b]);
    await ready(t);
    const page = await mod.as.query(api.corpusTasks.listPage, { lane: 'duplicates' });
    expect(page.rows).toHaveLength(1);
    const row = page.rows[0] as Extract<(typeof page.rows)[number], { lane: 'duplicates' }>;
    expect(row).toMatchObject({
      lane: 'duplicates',
      shape: 'pair',
      overlap: 0.91,
      facet: 'nearCertain',
    });
    expect(row.a).toMatchObject({
      id: a,
      source: expect.any(String),
      externalId: expect.any(String),
    });
    // B from the library row: no catalog tag, its states for a place.
    expect(row.b).toMatchObject({ id: b, source: null, externalId: null, name: 'Moore Reservoir' });
    expect(row.can).toEqual({ keepA: null, keepB: null, notDuplicates: null });

    const { item } = await mod.as.query(api.corpusTasks.item, { ref: `body:${b}` });
    const it = item as Extract<NonNullable<typeof item>, { lane: 'duplicates' }>;
    expect(it.taskId).toBe(row.taskId);
    expect(it.b?.source).not.toBeNull();
    expect(it.why.reason).toBe('catalog-id');
    expect(it.why.words).toContain('91 %');
    expect(it.sideBySide.map((s) => s.field)).toEqual([
      'name',
      'source',
      'externalId',
      'place',
      'states',
      'cls',
      'acres',
      'outline',
    ]);
    expect(it.sideBySide.find((s) => s.field === 'states')).toMatchObject({ differs: true });
    expect(it.differs).toContain('states');
    expect(it.keptEitherWay[0]).toContain('Both states');
    expect(it.attachedB).toMatchObject({ reports: 0, capped: false });
    expect(it.absorbed).toBeNull();
  });

  test('a partner removed since: the row still draws, every verb says why', async () => {
    const t = harness();
    const mod = await moderator(t);
    const a = await body(t);
    const b = await body(t);
    await flagPair(t, a, b);
    const [task] = await t.run((ctx) => ctx.db.query('corpusTasks').collect());
    // Removed behind the writer's back: the task is still open, and the rung answers it.
    await t.run((ctx) => ctx.db.patch(b, { removedAt: NOW }));
    await ready(t);
    const { item } = await mod.as.query(api.corpusTasks.item, {
      ref: (task as Doc<'corpusTasks'>)._id,
    });
    expect(item?.can).toEqual({
      keepA: TASK_LEFT.removed,
      keepB: TASK_LEFT.removed,
      notDuplicates: TASK_LEFT.removed,
    });
  });

  test('a drawing’s pair in review files no task, so no row', async () => {
    const t = harness();
    const mod = await moderator(t);
    const lake = await body(t);
    const drawn = await body(t, { source: 'user', reviewStatus: 'pending' });
    await flagPair(t, drawn, lake);
    await ready(t);
    expect((await mod.as.query(api.corpusTasks.listPage, { lane: 'duplicates' })).rows).toEqual([]);
    expect(pairKeyOf(drawn, lake)).toContain('dup:');
  });
});

describe('solo and Catalog twice', () => {
  test.each([
    ['duplicate-candidate', 'solo', 'suspected'],
    ['same-source-duplicate', 'sameSource', 'catalogTwice'],
  ] as const)('%s reads as %s, Looks right alone', async (reason, shape, facet) => {
    const t = harness();
    const mod = await moderator(t);
    const a = await body(t, {
      reviewReasons: [reason],
      absorbedFeatures: [{ source: 'nhd', externalId: '99', areaSqM: 40_468.564224 }],
    });
    await t.run((ctx) => syncBodyTasks(ctx, a));
    await ready(t);
    const page = await mod.as.query(api.corpusTasks.listPage, { lane: 'duplicates' });
    const row = page.rows[0] as Extract<(typeof page.rows)[number], { lane: 'duplicates' }>;
    expect(row).toMatchObject({ shape, facet, b: null, overlap: null, differs: [] });
    expect(row.can).toEqual({ looksRight: null });
    const { item } = await mod.as.query(api.corpusTasks.item, { ref: `body:${a}` });
    const it = item as Extract<NonNullable<typeof item>, { lane: 'duplicates' }>;
    expect(it.absorbed).toEqual(
      shape === 'sameSource' ? [{ source: 'nhd', externalId: '99', acres: 10 }] : null,
    );
    expect(it.sideBySide).toEqual([]);
  });
});

describe('a list page at MAX_PAGE (GR5)', () => {
  test('a page of pairs whose partner is a large lake reads inside the harness’s limits', async () => {
    const t = harness();
    const mod = await moderator(t);
    // A large lake (three rings of 8,001 points, ~0.9 MiB) flagged against MAX_PAGE small ponds, and
    // each pair a row: the rows read the lake's library row, never its outline.
    // The ponds first, so the lake is every pair's greater id: the partner, B — what GR5 bounds. (A
    // large lake as the lesser id, A, is the next case.)
    const ponds: BodyId[] = [];
    for (let i = 0; i < MAX_PAGE; i++) ponds.push(await body(t, { name: `Pond ${i}` }));
    const lake = await body(t, { name: 'Large Lake', surfaceAreaSqM: 1.1e9 }, 6_000);
    expect(ponds.every((p) => p < lake)).toBe(true);
    await t.run(async (ctx) => {
      for (const p of ponds) {
        await ctx.db.patch(p, {
          dedupStatus: 'suspected_duplicate',
          duplicateCandidateIds: [lake],
          dedupEvidence: [{ otherId: lake, reason: 'import-overlap', iou: 0.01 }],
        });
      }
    });
    for (const p of ponds) await t.run((ctx) => syncBodyTasks(ctx, p));
    await refreshLibrary(t, [lake, ...ponds]);
    await ready(t);
    const page = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'duplicates',
      pageSize: MAX_PAGE,
    });
    expect(page.rows).toHaveLength(MAX_PAGE);
  }, 120_000);

  test('a page of pairs whose A is one large lake reads the lake once, inside the limits', async () => {
    const t = harness();
    const mod = await moderator(t);
    // The lake first, so it is every pair's lesser id: each row's A, the task's own body. The frame
    // reads a row's body (and its geometry facts) once a request, not once a row.
    const lake = await body(t, { name: 'Large Lake', surfaceAreaSqM: 1.1e9 }, 6_000);
    const ponds: BodyId[] = [];
    for (let i = 0; i < MAX_PAGE; i++) ponds.push(await body(t, { name: `Pond ${i}` }));
    expect(ponds.every((p) => lake < p)).toBe(true);
    await t.run(async (ctx) => {
      for (const p of ponds) {
        await ctx.db.patch(p, {
          dedupStatus: 'suspected_duplicate',
          duplicateCandidateIds: [lake],
          dedupEvidence: [{ otherId: lake, reason: 'import-overlap', iou: 0.01 }],
        });
      }
    });
    for (const p of ponds) await t.run((ctx) => syncBodyTasks(ctx, p));
    await refreshLibrary(t, [lake, ...ponds]);
    await ready(t);
    const page = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'duplicates',
      pageSize: MAX_PAGE,
    });
    expect(page.rows).toHaveLength(MAX_PAGE);
    expect(page.rows.map(taskRowOf).every((r) => r.body.id === lake)).toBe(true);
  }, 120_000);

  test('a Chord re-fits page across many large lakes reads each lake’s library row, never its outline', async () => {
    const t = harness();
    const mod = await moderator(t);
    // Twenty-four large lakes (~0.8 MB each, ~20 MB together: past a query's 16 MiB), each with one chord bay
    // under review: a re-fit row reads its lake's library row and geometry facts (B01-7c), and the
    // lake's outline only for the item.
    const LAKES = 24;
    const lakes: BodyId[] = [];
    for (let i = 0; i < LAKES; i++) {
      lakes.push(await body(t, { name: `Large Lake ${i}`, surfaceAreaSqM: 1.1e9 }, 10_000));
    }
    const { syncSubAreaTask } = await import('./lib/corpusTasks');
    // One transaction a lake: each is near 1 MiB, and the setup must not be what passes 16 MiB.
    for (const [i, lake] of lakes.entries()) {
      await t.run(async (ctx) => {
        const at = await ctx.db.get(lake);
        if (at === null) return;
        const x = at.bbox.minLng;
        const sq = {
          type: 'Polygon' as const,
          coordinates: [
            [
              [x + 0.001, 44.001],
              [x + 0.002, 44.001],
              [x + 0.002, 44.002],
              [x + 0.001, 44.002],
              [x + 0.001, 44.001],
            ],
          ],
        };
        const bay = await ctx.db.insert('waterBodySubAreas', {
          waterBodyId: lake,
          name: `Bay ${i}`,
          searchText: `bay ${i}`,
          polygon: sq,
          bbox: { minLat: 44.001, minLng: x + 0.001, maxLat: 44.002, maxLng: x + 0.002 },
          centroid: { lat: 44.0015, lng: x + 0.0015 },
          surfaceAreaSqM: 10_000,
          displayScore: 1,
          minVisibleZoom: 12,
          mouth: {
            a: { lat: 44.001, lng: x + 0.001 },
            b: { lat: 44.001, lng: x + 0.002 },
            side: { lat: 44.0015, lng: x + 0.0015 },
            sagittaM: 0,
          },
          mouthReview: { outcome: 'kept', note: 'The shoreline moved.' },
          createdByUserId: mod.id,
          createdAt: NOW,
          updatedAt: NOW,
        });
        await syncSubAreaTask(ctx, bay);
      });
    }
    await refreshLibrary(t, lakes);
    await ready(t);
    const page = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'chordRefits',
      pageSize: MAX_PAGE,
    });
    expect(page.rows).toHaveLength(LAKES);
    const rows = page.rows.map(taskRowOf);
    expect(new Set(rows.map((r) => r.body.id)).size).toBe(LAKES);
    // The lake as its library row says it: the name, the class and the acres, all in hand.
    expect(rows.every((r) => r.body.name.startsWith('Large Lake') && r.body.acres !== null)).toBe(
      true,
    );
    expect(rows.every((r) => r.can.takeRefit !== undefined || r.can.keepAsIs !== undefined)).toBe(
      true,
    );
  }, 180_000);

  test('an Orphan bays page whose every bay one large lake holds reads the lake’s rows, never its outline', async () => {
    const t = harness();
    const mod = await moderator(t);
    // The bays' rows and their rungs read the best holder's library row and its names list — never
    // the holder's outline — so a page of bays one large lake holds stays light (B01-7b review).
    const lake = await body(t, { name: 'Large Lake', surfaceAreaSqM: 1.1e9 }, 6_000);
    const bays: BodyId[] = [];
    for (let i = 0; i < MAX_PAGE; i++) {
      bays.push(
        await body(t, {
          name: `Bay ${i}`,
          type: 'bay',
          surfaceAreaSqM: 40_000,
          reviewReasons: ['bay-without-parent'],
        }),
      );
    }
    await t.run(async (ctx) => {
      for (const id of bays) {
        const bay = await ctx.db.get(id);
        if (bay === null) continue;
        await ctx.db.patch(id, {
          bayHolders: [{ waterBodyId: lake, share: 0.6 }],
          bayHoldersFor: bayOutlineFingerprint(bay) ?? undefined,
        });
        await syncBodyTasks(ctx, id);
      }
    });
    await refreshLibrary(t, [lake, ...bays]);
    await ready(t);
    const page = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'orphanBays',
      pageSize: MAX_PAGE,
    });
    expect(page.rows).toHaveLength(MAX_PAGE);
    expect(
      page.rows.every(
        (r) => r.lane === 'orphanBays' && r.heldMostBy?.id === lake && r.can.makeBay === null,
      ),
    ).toBe(true);
  }, 120_000);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the lane end to end, through its public functions (B01-7b integration)', () => {
  test('a pair filed → listed → opened → Keep A → undone: the same task is back in the list, open', async () => {
    const t = harness();
    const mod = await moderator(t);
    const a0 = await body(t, { name: 'Moore Reservoir', source: 'osm', externalId: 'way/41925' });
    const b0 = await body(t, { name: 'Moore Reservoir', source: 'nhd', externalId: '3290011' });
    const [a, b] = a0 < b0 ? [a0, b0] : [b0, a0];
    await flagPair(t, a, b, 0.905);
    await refreshLibrary(t, [a, b]);
    await ready(t);

    // Listed: one pair row, its overlap as flagged.
    const listed = await mod.as.query(api.corpusTasks.listPage, { lane: 'duplicates' });
    expect(listed.rows).toHaveLength(1);
    const row = listed.rows[0] as Extract<(typeof listed.rows)[number], { lane: 'duplicates' }>;
    expect(row).toMatchObject({ shape: 'pair', overlap: 0.905, b: { id: b, source: null } });

    // Opened from B's side, the same task; Why floors the overlap as the row's legend does.
    const opened = await mod.as.query(api.corpusTasks.item, { ref: `body:${b}` });
    const it = opened.item as Extract<NonNullable<typeof opened.item>, { lane: 'duplicates' }>;
    expect(it.taskId).toBe(row.taskId);
    expect(it.why.words).toContain('overlap 90 %');
    expect(it.can).toEqual({ keepA: null, keepB: null, notDuplicates: null });

    // Keep A: B merged into A, the task decided by the merge's own row.
    const kept = await mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: row.taskId,
        verb: 'keepA',
      }),
    );
    expect(kept).toMatchObject({ taskId: row.taskId, undoable: true });
    expect((await mod.as.query(api.corpusTasks.listPage, { lane: 'duplicates' })).rows).toEqual([]);
    const decided = await mod.as.query(api.corpusTasks.item, { ref: row.taskId });
    expect(decided.item?.decided).toMatchObject({ decision: 'merged', actionId: kept.actionId });

    // Undone: the unmerge runs (paged, scheduled), and the very task reopens — no twin.
    vi.useFakeTimers();
    await mod.as.mutation(api.undo.run, { actionId: kept.actionId, reason: 'Two waters' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.useRealTimers();
    await refreshLibrary(t, [a, b]);
    await ready(t);
    const back = await mod.as.query(api.corpusTasks.listPage, { lane: 'duplicates' });
    expect(back.rows.map(taskRowOf).map((r) => r.taskId)).toEqual([row.taskId]);
    const reopened = await mod.as.query(api.corpusTasks.item, { ref: row.taskId });
    expect(reopened.item).toMatchObject({ decided: null, can: { keepA: null } });
    const pairs = await t.run((ctx) => ctx.db.query('corpusTasks').collect());
    expect(pairs.filter((x) => x.kind === 'pair')).toHaveLength(1);
  }, 60_000);
});

describe('a merge too heavy for one transaction (the founder’s ruling, B01-7b)', () => {
  test('the item weighs each merge: the heavy one is the write’s sentence, never a button', async () => {
    const t = harness();
    const mod = await moderator(t);
    const a0 = await body(t);
    const b0 = await body(t);
    const [a, b] = a0 < b0 ? [a0, b0] : [b0, a0];
    await flagPair(t, a, b);
    // B carries more asks than one merge re-targets: merging B away (Keep A) is past one transaction;
    // merging A into B (Keep B) is not.
    await t.run(async (ctx) => {
      for (let i = 0; i <= RETARGET_CAP; i++) {
        await ctx.db.insert('waterBodyRequests', {
          kind: 'activate',
          status: 'declined',
          requesterId: mod.id,
          coord: { lat: 44.005, lng: -72 },
          waterBodyId: b,
          createdAt: NOW,
        });
      }
    });
    await ready(t);
    const listed = await mod.as.query(api.corpusTasks.listPage, { lane: 'duplicates' });
    // A row stays a few small reads: the weight is the item's and the write's.
    expect(listed.rows[0]?.can).toEqual({ keepA: null, keepB: null, notDuplicates: null });
    const { item } = await mod.as.query(api.corpusTasks.item, { ref: `body:${a}` });
    expect(item?.can).toEqual({ keepA: MERGE_TOO_BIG, keepB: null, notDuplicates: null });
    await expect(
      mod.as.mutation(
        api.corpusDuplicates.decideDuplicate,
        await drawnNow(t, {
          taskId: taskRowOf(listed.rows[0])?.taskId as Id<'corpusTasks'>,
          verb: 'keepA',
        }),
      ),
    ).rejects.toThrow(MERGE_TOO_BIG);
  }, 120_000);
});
