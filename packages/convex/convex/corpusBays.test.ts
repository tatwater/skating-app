/**
 * **The Orphan bays lane** (B01-7b, D321, D322, D323) through its real functions: the measure job
 * (`corpusTaskJobs:measureBay`, `measureBays`) and the sync's scheduling of it, the rows and items,
 * `bayParents`, and the four writes — each one transaction, the capabilities then the rule, every
 * refusal before the first audit row — with their undos through `api.undo.run`: the fold's unmerge
 * removing the child (or leaving it, counted, when it was edited or removed since), *Not a bay*'s
 * class put back, and the task reopened by the engine's one reopen.
 */

import {
  bayOutlineFingerprint,
  decidedBySentence,
  polygonBBox,
  primaryReviewReason,
  REVIEW_REASONS,
  type ReviewReason,
  representativePoint,
  surfaceAreaSqM,
  type WaterBodyClass,
} from '@skating/core';
import { convexTest } from 'convex-test';
import type { MultiPolygon, Polygon } from 'geojson';
import { describe, expect, test } from 'vitest';
import { patchBody } from '../test/bodyFixtures';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { drawnNow } from './corpusDrawn.testing';
import { MEASURE_PAGE } from './corpusTaskJobs';
import { BAY_CANDIDATE_READ } from './lib/bayHolders';
import { rebuildBodyLibrary } from './lib/bodyLibrary';
import { refreshBodyNames } from './lib/bodyNames';
import type { ShapeSource } from './lib/bodyShapes';
import { syncWaterBodyCells } from './lib/cellIndex';
import { classMovedRefusal, corpusCan, TASK_REFRESHED } from './lib/corpusRules';
import {
  alreadyClassed,
  BAY_NOT_MEASURED,
  BESIDE_NOT_INSIDE,
  belowFloor,
  DOESNT_TOUCH,
  EXISTING_BAY_GONE,
  NOT_A_BAY_PICK,
  NOT_ITS_BAY,
  NOTHING_HOLDS_IT,
  PARENT_IS_A_BAY,
  PARENT_IS_ITSELF,
  PARENT_MERGED,
  PARENT_NOT_ON_MAP,
  PARENT_SMALLER,
  STILL_A_BAY,
} from './lib/corpusRules/bays';
import {
  NO_SUCH_TASK,
  planBodyTasks,
  syncBodyTasks,
  TASK_LEFT,
  taskKeyOf,
} from './lib/corpusTasks';
import { itemOf, rowOf, taskRowOf } from './lib/corpusTaskViews';
import { CorpusReader } from './lib/corpusViews/shared';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

// ── Geometry: a lake, a bay straddling its east shore, and the water around ─────────────────────────

function box(minLng: number, minLat: number, maxLng: number, maxLat: number): Polygon {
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

/** The lake: about 1.6 × 2.2 km. */
const LAKE = box(-72, 44, -71.98, 44.02);
/** Half inside the lake's east shore. */
const BAY = box(-71.985, 44.005, -71.975, 44.01);
/** A marsh along the bay's east edge: touching, holding none of it. */
const MARSH = box(-71.975, 44.004, -71.972, 44.011);
/** A pond a few hundred meters off, holding none of it. */
const POND = box(-71.972, 44.0, -71.97, 44.002);
/** A lake far away: never a candidate. */
const FAR_LAKE = box(-71.5, 44.5, -71.48, 44.52);

const NOTIF_PREFS = {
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
};

async function seedUser(t: T, subject: string, role: Doc<'profiles'>['role'] = 'moderator') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

/**
 * A body as the import stores it: its outline's box, area and points; on the map (cells); its
 * library row and its short list of names; and its tasks filed by the writer.
 */
async function seedBody(
  t: T,
  name: string,
  polygon: Polygon | MultiPolygon,
  opts: {
    type?: WaterBodyClass;
    reasons?: ReviewReason[];
    score?: number;
    extra?: Partial<Doc<'waterBodies'>>;
  } = {},
): Promise<Id<'waterBodies'>> {
  const reasons = opts.reasons ?? [];
  const point = representativePoint(polygon);
  const bbox = polygonBBox(polygon);
  const id = await t.run(async (ctx) => {
    const id = await ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: opts.type ?? 'lakePond',
      source: 'osm',
      externalId: `way/${name.length}${Math.round(bbox.minLat * 1e4)}${Math.round(-bbox.minLng * 1e4)}`,
      osmId: `way/${name.length}${Math.round(bbox.minLat * 1e4)}${Math.round(-bbox.minLng * 1e4)}`,
      polygon,
      bbox,
      centroid: point,
      representativePoint: point,
      interiorPoint: point,
      surfaceAreaSqM: surfaceAreaSqM(polygon),
      dedupStatus: 'clean',
      createdAt: Date.now(),
      displayScore: opts.score ?? 0.5,
      minVisibleZoom: 8,
      nameClaims: [{ source: 'osm', value: name }],
      reviewReasons:
        reasons.length > 0 ? REVIEW_REASONS.filter((r) => reasons.includes(r)) : undefined,
      reviewReason: primaryReviewReason(reasons),
      ...opts.extra,
    });
    await syncWaterBodyCells(ctx, id, {
      bbox,
      minVisibleZoom: 8,
      listed: true,
      shape: (await ctx.db.get(id)) as ShapeSource,
    });
    await rebuildBodyLibrary(ctx, id);
    await refreshBodyNames(ctx, id);
    await syncBodyTasks(ctx, id);
    return id;
  });
  return id;
}

/** The orphan bay, its lake and the water around it. */
async function scene(t: T) {
  const lake = await seedBody(t, 'Newfound Lake', LAKE, { score: 0.9 });
  const marsh = await seedBody(t, 'Hebron Marsh', MARSH, { type: 'wetland', score: 0.3 });
  const pond = await seedBody(t, 'Mud Pond', POND, { score: 0.2 });
  const far = await seedBody(t, 'Far Lake', FAR_LAKE, { score: 0.8 });
  const bay = await seedBody(t, 'Hebron Bay', BAY, {
    type: 'bay',
    reasons: ['bay-without-parent'],
    score: 0.4,
    extra: {
      moderatorAliases: ['Hebron Cove'],
      nameClaims: [
        { source: 'osm', value: 'Hebron Bay' },
        { source: 'nhd', value: 'Hebron Inlet' },
      ],
      gnisId: '1459987',
    },
  });
  return { lake, marsh, pond, far, bay };
}

const measure = (t: T, waterBodyId: Id<'waterBodies'>, force?: boolean) =>
  t.mutation(internal.corpusTaskJobs.measureBay, {
    waterBodyId,
    ...(force !== undefined ? { force } : {}),
  });

const bayTask = (t: T, bodyId: Id<'waterBodies'>) =>
  t.run(async (ctx) => {
    const tasks = await ctx.db
      .query('corpusTasks')
      .withIndex('by_key', (q) => q.eq('key', taskKeyOf('bay-without-parent', bodyId)))
      .collect();
    const task = tasks.sort((a, b) => b._creationTime - a._creationTime)[0];
    if (!task) throw new Error('no orphan bay task');
    return task;
  });

const get = <T2 extends 'waterBodies' | 'waterBodySubAreas' | 'bodyLandmarks' | 'corpusTasks'>(
  t: T,
  id: Id<T2>,
) => t.run((ctx) => ctx.db.get(id));

/** How many fixes the drift repair would make on the body: none, when its tasks match its facts. */
const planBodyTasksOf = async (ctx: Parameters<typeof planBodyTasks>[0], id: Id<'waterBodies'>) => {
  const plan = await planBodyTasks(ctx, id);
  return plan.leave.length + plan.refresh.length + plan.file.length + plan.filePairs.length;
};

const auditCount = (t: T) =>
  t.run(async (ctx) => (await ctx.db.query('moderationActions').collect()).length);

const scheduledMeasures = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query('_scheduled_functions').collect()).filter((f) =>
      f.name.includes('measureBay'),
    ),
  );

/** A report filed on a body, at a point inside the part of the bay the lake holds. */
const seedReport = (t: T, waterBodyId: Id<'waterBodies'>, authorId: Id<'profiles'>) =>
  t.run((ctx) =>
    ctx.db.insert('reports', {
      authorId,
      waterBodyId,
      point: { lat: 44.0075, lng: -71.982 },
      skateEndTime: Date.now() - 1_800_000,
      reportTime: Date.now(),
      source: 'native' as const,
      iceTypes: [{ type: 'black_ice' as const }],
      surfaceTags: [],
      photoIds: [],
      moderationStatus: 'visible' as const,
      hazardIdsCreated: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );

/** The fold a merge row records (`metadata.fold`). */
async function foldOfRow(t: T, actionId: Id<'moderationActions'>) {
  const row = await t.run((ctx) => ctx.db.get(actionId));
  if (row === null) throw new Error('no merge row');
  return (row.metadata as { fold: { as: string; childId: string; taskId: string } }).fold;
}

/** What the unmerge of `actionId` left, by its own row. */
async function unmergeLeftOf(t: T, actionId: Id<'moderationActions'>) {
  const rows = await t.run((ctx) =>
    ctx.db
      .query('moderationActions')
      .withIndex('by_undoes', (q) => q.eq('undoesActionId', actionId))
      .collect(),
  );
  const own = rows.find((r) => r.action === 'unmerge_waterbody');
  if (own === undefined) throw new Error('no unmerge row');
  return (own.metadata as { left: { count: number; byKind: Record<string, number> } }).left;
}

// ── The measure ─────────────────────────────────────────────────────────────────────────────────────

describe('the measure (corpusTaskJobs:measureBay)', () => {
  test('an orphan bay files in notRecorded, and the sync schedules its measure', async () => {
    const t = harness();
    const { bay } = await scene(t);
    expect(await bayTask(t, bay)).toMatchObject({
      lane: 'orphanBays',
      facet: 'notRecorded',
      status: 'open',
    });
    const queued = await scheduledMeasures(t);
    expect(queued.map((f) => f.args[0])).toContainEqual({ waterBodyId: bay });
  });

  test('Partly inside: the holders by share, the lake first, stored against the outline', async () => {
    const t = harness();
    const { bay, lake, marsh, pond, far } = await scene(t);
    expect(await measure(t, bay)).toMatchObject({ measured: true, holders: 3, capped: false });
    const stored = (await get(t, bay)) as Doc<'waterBodies'>;
    expect(stored.bayHoldersFor).toBe(bayOutlineFingerprint(stored));
    const holders = stored.bayHolders ?? [];
    expect(holders.map((h) => h.waterBodyId)).toEqual([lake, marsh, pond]);
    expect(holders[0]?.share).toBeGreaterThan(0.45);
    expect(holders[0]?.share).toBeLessThan(0.55);
    expect(holders[0]?.offMeters).toBeUndefined();
    // Touching, then a few hundred meters off; the far lake is never read.
    expect(holders[1]).toMatchObject({ share: 0 });
    expect(holders[1]?.offMeters).toBeLessThanOrEqual(5);
    expect(holders[2]?.offMeters).toBeGreaterThan(100);
    expect(holders.some((h) => h.waterBodyId === far)).toBe(false);
    expect(await bayTask(t, bay)).toMatchObject({ facet: 'partlyInside' });
  });

  test('Outside everything: measured, and no body holds any of it', async () => {
    const t = harness();
    await seedBody(t, 'Mud Pond', POND);
    const bay = await seedBody(t, 'Lonely Bay', box(-71.975, 44.004, -71.973, 44.006), {
      type: 'bay',
      reasons: ['bay-without-parent'],
    });
    await measure(t, bay);
    const stored = (await get(t, bay)) as Doc<'waterBodies'>;
    expect(stored.bayHolders?.[0]).toMatchObject({ share: 0 });
    expect(await bayTask(t, bay)).toMatchObject({ facet: 'outsideEverything' });
  });

  test('nothing within reach: measured, no holder at all', async () => {
    const t = harness();
    const bay = await seedBody(t, 'Lonely Bay', BAY, {
      type: 'bay',
      reasons: ['bay-without-parent'],
    });
    await measure(t, bay);
    expect(((await get(t, bay)) as Doc<'waterBodies'>).bayHolders).toEqual([]);
    expect(await bayTask(t, bay)).toMatchObject({ facet: 'outsideEverything' });
  });

  test('a bay measured against its outline is skipped; a moved outline reads notRecorded and is measured again', async () => {
    (globalThis as { __shapeAuditOff?: boolean }).__shapeAuditOff = true; // a bare fixture write of a body's outline (D359)
    const t = harness();
    const { bay } = await scene(t);
    await measure(t, bay);
    expect(await measure(t, bay)).toEqual({ measured: false, why: 'current' });
    // A campaign redraws the bay wholly inside the lake: the sync re-files it notRecorded and
    // schedules the measure, which then reads it whole.
    const inside = box(-71.99, 44.005, -71.985, 44.01);
    await t.run(async (ctx) => {
      await patchBody(ctx, bay, {
        polygon: inside,
        bbox: polygonBBox(inside),
        surfaceAreaSqM: surfaceAreaSqM(inside),
      });
      await syncBodyTasks(ctx, bay);
    });
    expect(await bayTask(t, bay)).toMatchObject({ facet: 'notRecorded' });
    const before = (await scheduledMeasures(t)).length;
    expect(before).toBeGreaterThanOrEqual(2);
    expect(await measure(t, bay)).toMatchObject({ measured: true });
    const holders = ((await get(t, bay)) as Doc<'waterBodies'>).bayHolders ?? [];
    expect(holders[0]?.share).toBe(1);
    // `force` re-measures one already current.
    expect(await measure(t, bay, true)).toMatchObject({ measured: true });
  });

  test('skips a body gone, merged, removed, or no longer an orphan bay', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    expect(await measure(t, lake)).toEqual({ measured: false, why: 'notOrphan' });
    await t.run((ctx) => patchBody(ctx, bay, { removedAt: Date.now() }));
    expect(await measure(t, bay)).toEqual({ measured: false, why: 'gone' });
    await t.run((ctx) => ctx.db.delete(bay));
    expect(await measure(t, bay)).toEqual({ measured: false, why: 'gone' });
  });

  test('the candidates are bounded: at most twelve by prominence, the rest counted as capped', async () => {
    const t = harness();
    const bay = await seedBody(t, 'Crowded Bay', BAY, {
      type: 'bay',
      reasons: ['bay-without-parent'],
    });
    // Fourteen ponds around the bay, each within its reach.
    for (let i = 0; i < 14; i++) {
      const lng = -71.99 + (i % 7) * 0.004;
      const lat = i < 7 ? 43.998 : 44.012;
      await seedBody(t, `Pond ${i}`, box(lng, lat, lng + 0.001, lat + 0.001), {
        score: 0.1 + i / 100,
      });
    }
    expect(BAY_CANDIDATE_READ).toBe(14);
    expect(await measure(t, bay)).toMatchObject({ measured: true, candidates: 12, capped: true });
  });

  test('measureBays schedules every open orphan bay a few a minute, a page a pass', async () => {
    const t = harness();
    const bays: Id<'waterBodies'>[] = [];
    for (let i = 0; i < 3; i++) {
      bays.push(
        await seedBody(t, `Bay ${i}`, box(-71.985 + i * 0.05, 44.005, -71.975 + i * 0.05, 44.01), {
          type: 'bay',
          reasons: ['bay-without-parent'],
        }),
      );
    }
    const before = (await scheduledMeasures(t)).length;
    expect(await t.mutation(internal.corpusTaskJobs.measureBays, { pageCap: 2 })).toEqual({
      scheduled: 2,
      done: false,
    });
    expect(await t.mutation(internal.corpusTaskJobs.measureBays, { pageCap: 2 })).toEqual({
      scheduled: 1,
      done: true,
    });
    // Done stays done until restarted.
    expect(await t.mutation(internal.corpusTaskJobs.measureBays, {})).toEqual({
      scheduled: 0,
      done: true,
    });
    const after = await scheduledMeasures(t);
    const forced = after.slice(before).filter((f) => f.name.endsWith(':measureBay'));
    expect(forced.map((f) => (f.args[0] as { waterBodyId: string }).waterBodyId).sort()).toEqual(
      [...bays].sort(),
    );
    expect(forced.every((f) => (f.args[0] as { force?: boolean }).force === true)).toBe(true);
    expect(
      await t.mutation(internal.corpusTaskJobs.measureBays, { restart: true, force: false }),
    ).toEqual({ scheduled: 3, done: true });
    expect(MEASURE_PAGE).toBe(10);
  });
});

// ── The rows and items ──────────────────────────────────────────────────────────────────────────────

describe('the rows and items', () => {
  test('not measured: no holder, measured false; then the best holder by its library name', async () => {
    const t = harness();
    const { bay, lake, marsh, pond, far } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const taskId = (await bayTask(t, bay))._id;
    const reader = async (ctx: Parameters<Parameters<T['run']>[0]>[0]) => ({
      r: new CorpusReader(ctx, (await ctx.db.get(mod.id)) as Doc<'profiles'>),
      task: (await ctx.db.get(taskId)) as Doc<'corpusTasks'>,
    });
    const readRow = () =>
      t.run(async (ctx) => {
        const { r, task } = await reader(ctx);
        return rowOf(r, task);
      });
    const readItem = () =>
      t.run(async (ctx) => {
        const { r, task } = await reader(ctx);
        return itemOf(r, task);
      });
    expect(await readRow()).toMatchObject({
      lane: 'orphanBays',
      heldMostBy: null,
      measured: false,
    });
    expect(await readItem()).toMatchObject({ holders: null, measured: false });
    await measure(t, bay);
    const row = await readRow();
    expect(row).toMatchObject({
      lane: 'orphanBays',
      measured: true,
      heldMostBy: { id: lake, name: 'Newfound Lake', offMeters: null },
    });
    const item = await readItem();
    expect(item).toMatchObject({ lane: 'orphanBays', measured: true });
    if (item?.lane !== 'orphanBays') throw new Error('not a bay item');
    expect(item.holders?.map((h) => h.id)).toEqual([lake, marsh, pond]);
    expect(item.holders?.[2]?.name).toBe('Mud Pond');
    expect(item.outlineAcres).toBeCloseTo(surfaceAreaSqM(BAY) / 4046.8564224, 3);
    // A stored list longer than the measure keeps (drift): the item still names three.
    const stored = (await get(t, bay)) as Doc<'waterBodies'>;
    await t.run((ctx) =>
      ctx.db.patch(bay, {
        bayHolders: [...(stored.bayHolders ?? []), { waterBodyId: far, share: 0, offMeters: 900 }],
      }),
    );
    const capped = await readItem();
    if (capped?.lane !== 'orphanBays') throw new Error('not a bay item');
    expect(capped.holders?.map((h) => h.id)).toEqual([lake, marsh, pond]);
  });
});

// ── bayParents ──────────────────────────────────────────────────────────────────────────────────────

describe('bayParents', () => {
  test('each candidate by prominence, with its share, its clip and each verb answered as the write would', async () => {
    const t = harness();
    const { bay, lake, marsh, pond } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const task = await bayTask(t, bay);
    const view = await mod.as.query(api.corpusBays.bayParents, { taskId: task._id });
    expect(view.capped).toBe(false);
    expect(view.candidates.map((c) => c.id)).toEqual([lake, marsh, pond]);
    const [l, m, p] = view.candidates;
    expect(l).toMatchObject({
      name: 'Newfound Lake',
      touching: true,
      suggested: true,
      smallerThanBay: false,
      isBay: false,
      makeBay: null,
      bayToLandmark: null,
      existingBay: null,
      foldIntoBay: null,
      reportsMoving: { count: 0, capped: false },
    });
    expect((l?.keepsAcres ?? 0) + (l?.dropsAcres ?? 0)).toBeCloseTo(
      surfaceAreaSqM(BAY) / 4046.8564224,
      3,
    );
    expect(m).toMatchObject({
      touching: true,
      share: 0,
      suggested: false,
      makeBay: PARENT_SMALLER,
    });
    expect(p).toMatchObject({ touching: false, share: 0, smallerThanBay: true });
    expect(p?.makeBay).toBe(PARENT_SMALLER);
  });

  test('a candidate holding too little is refused by the floor; one that is a bay, by its class', async () => {
    const t = harness();
    // A big lake holding a sliver of the bay, and a bay-classed body holding most of it.
    const sliver = await seedBody(t, 'Sliver Lake', box(-72.05, 43.99, -71.984, 44.02), {
      score: 0.9,
    });
    const other = await seedBody(t, 'Other Bay', box(-71.984, 44.0, -71.95, 44.03), {
      type: 'bay',
      score: 0.8,
    });
    const bay = await seedBody(t, 'Hebron Bay', BAY, {
      type: 'bay',
      reasons: ['bay-without-parent'],
    });
    const mod = await seedUser(t, 'mod');
    const view = await mod.as.query(api.corpusBays.bayParents, {
      taskId: (await bayTask(t, bay))._id,
    });
    const s = view.candidates.find((c) => c.id === sliver);
    expect(s?.share).toBeGreaterThan(0);
    expect(s?.makeBay).toBe(belowFloor(s?.share ?? 0));
    expect(view.candidates.find((c) => c.id === other)).toMatchObject({
      isBay: true,
      makeBay: PARENT_IS_A_BAY,
      bayToLandmark: PARENT_IS_A_BAY,
    });
  });

  test('a lake already holding the bay by name offers the fold into it (D323), and makeBay refuses the twin', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const { subAreaId } = await mod.as.mutation(api.subAreas.create, {
      waterBodyId: lake,
      name: 'Hebron Inlet',
      polygon: box(-71.99, 44.004, -71.98, 44.011),
    });
    const view = await mod.as.query(api.corpusBays.bayParents, {
      taskId: (await bayTask(t, bay))._id,
    });
    const l = view.candidates.find((c) => c.id === lake);
    expect(l?.existingBay).toEqual({ id: subAreaId, name: 'Hebron Inlet' });
    expect(l?.foldIntoBay).toBeNull();
    expect(l?.makeBay).toBe('This lake already has a sub-area called "Hebron Inlet"');
  });

  test('a lake holding a bay of another name over the orphan offers the fold too', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const { subAreaId } = await mod.as.mutation(api.subAreas.create, {
      waterBodyId: lake,
      name: 'East Arm',
      polygon: box(-71.99, 44.004, -71.98, 44.011),
    });
    const view = await mod.as.query(api.corpusBays.bayParents, {
      taskId: (await bayTask(t, bay))._id,
    });
    expect(view.candidates.find((c) => c.id === lake)?.existingBay).toEqual({
      id: subAreaId,
      name: 'East Arm',
    });
  });

  test('every verb refused for a viewer without the capability, and on a decided task, in the write’s words', async () => {
    const t = harness();
    const { bay } = await scene(t);
    const member = await seedUser(t, 'member', 'member');
    const taskId = (await bayTask(t, bay))._id;
    await expect(member.as.query(api.corpusBays.bayParents, { taskId })).rejects.toThrow(
      /Requires/,
    );
    const mod = await seedUser(t, 'mod');
    await t.run((ctx) =>
      ctx.db.patch(taskId, { status: 'left', leftBecause: 'notAsserted', leftAt: Date.now() }),
    );
    const view = await mod.as.query(api.corpusBays.bayParents, { taskId });
    expect(view.candidates[0]).toMatchObject({
      makeBay: TASK_LEFT.notAsserted,
      bayToLandmark: TASK_LEFT.notAsserted,
    });
  });

  test('another lane’s task, or a bay gone, reads no candidates', async () => {
    const t = harness();
    const { bay } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const named = await seedBody(t, 'Named', box(-70, 44, -69.99, 44.01), {
      reasons: ['name-conflict'],
    });
    const nameTask = await t.run(async (ctx) =>
      ctx.db
        .query('corpusTasks')
        .withIndex('by_key', (q) => q.eq('key', taskKeyOf('name-conflict', named)))
        .first(),
    );
    expect(
      await mod.as.query(api.corpusBays.bayParents, {
        taskId: (nameTask as Doc<'corpusTasks'>)._id,
      }),
    ).toEqual({ candidates: [], capped: false });
    const taskId = (await bayTask(t, bay))._id;
    await t.run((ctx) => ctx.db.delete(bay));
    expect(await mod.as.query(api.corpusBays.bayParents, { taskId })).toEqual({
      candidates: [],
      capped: false,
    });
  });
});

// ── The writes ──────────────────────────────────────────────────────────────────────────────────────

describe('makeBay', () => {
  test('the bay made on the lake, clipped, carrying its names; the orphan merged in; the task decided', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const reportId = await seedReport(t, bay, mod.id);
    const taskId = (await bayTask(t, bay))._id;
    const result = await mod.as.mutation(api.corpusBays.makeBay, { taskId, parentId: lake });
    expect(result).toMatchObject({ taskId, undoable: true });
    const mergeRow = await t.run((ctx) => ctx.db.get(result.actionId));
    expect(mergeRow).toMatchObject({ action: 'merge_waterbody', targetId: bay });
    const fold = await foldOfRow(t, result.actionId);
    expect(fold).toMatchObject({ as: 'bay', taskId });
    const child = (await get(
      t,
      fold.childId as Id<'waterBodySubAreas'>,
    )) as Doc<'waterBodySubAreas'>;
    expect(child).toMatchObject({
      waterBodyId: lake,
      name: 'Hebron Bay',
      aliases: ['Hebron Cove', 'Hebron Inlet'],
    });
    // Clipped to the lake: about half the orphan.
    expect(child.surfaceAreaSqM / surfaceAreaSqM(BAY)).toBeGreaterThan(0.45);
    expect(child.surfaceAreaSqM / surfaceAreaSqM(BAY)).toBeLessThan(0.55);
    expect((await get(t, bay)) as Doc<'waterBodies'>).toMatchObject({
      dedupStatus: 'merged',
      mergedIntoId: lake,
    });
    expect(await get(t, taskId)).toMatchObject({
      status: 'decided',
      decision: 'made_bay',
      decisionActionId: result.actionId,
      decidedByUserId: mod.id,
    });
    expect(await t.run((ctx) => ctx.db.get(reportId))).toMatchObject({ waterBodyId: lake });
    const createRow = await t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .withIndex('by_target', (q) =>
          q.eq('targetType', 'waterBodySubArea').eq('targetId', child._id),
        )
        .first(),
    );
    expect(createRow).toMatchObject({ action: 'create_sub_area' });
    expect(createRow?.metadata).toMatchObject({ via: 'fold', taskId, foldOf: bay });
  });

  test('every refusal comes before the first audit row', async () => {
    const t = harness();
    const { bay, lake, marsh } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const member = await seedUser(t, 'member', 'member');
    const taskId = (await bayTask(t, bay))._id;
    const rows = await auditCount(t);
    const refused = async (
      who: typeof mod,
      args: { taskId: Id<'corpusTasks'>; parentId: Id<'waterBodies'> },
      words: string | RegExp,
    ) => {
      await expect(who.as.mutation(api.corpusBays.makeBay, args)).rejects.toThrow(words);
      expect(await auditCount(t)).toBe(rows);
    };
    await refused(member, { taskId, parentId: lake }, 'Requires moderator role');
    await refused(mod, { taskId, parentId: bay }, PARENT_IS_ITSELF);
    await refused(mod, { taskId, parentId: marsh }, PARENT_SMALLER);
    // A parent removed, or merged away.
    await t.run((ctx) => patchBody(ctx, marsh, { removedAt: Date.now() }));
    const pond = await seedBody(t, 'Huge Lake', box(-72.2, 43.9, -71.984, 44.2));
    await t.run((ctx) => ctx.db.patch(pond, { mergedIntoId: lake, dedupStatus: 'merged' }));
    const r2 = await auditCount(t);
    await expect(
      mod.as.mutation(api.corpusBays.makeBay, { taskId, parentId: pond }),
    ).rejects.toThrow(PARENT_MERGED);
    expect(await auditCount(t)).toBe(r2);
  });

  test('a bad task id and a task in another lane are refused, capability first', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const member = await seedUser(t, 'member', 'member');
    const taskId = (await bayTask(t, bay))._id;
    await t.run((ctx) => ctx.db.delete(taskId));
    await expect(
      member.as.mutation(api.corpusBays.makeBay, { taskId, parentId: lake }),
    ).rejects.toThrow('Requires moderator role');
    await expect(
      mod.as.mutation(api.corpusBays.makeBay, { taskId, parentId: lake }),
    ).rejects.toThrow(NO_SUCH_TASK);
  });

  test('undone by the unmerge: the child removed, the orphan back, the task reopened', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const reportId = await seedReport(t, bay, mod.id);
    const taskId = (await bayTask(t, bay))._id;
    const { actionId } = await mod.as.mutation(api.corpusBays.makeBay, { taskId, parentId: lake });
    const childId = (await foldOfRow(t, actionId)).childId as Id<'waterBodySubAreas'>;
    await mod.as.mutation(api.undo.run, { actionId, reason: 'Wrong lake' });
    expect(await get(t, childId)).toMatchObject({ removedAt: expect.any(Number) });
    const restored = (await get(t, bay)) as Doc<'waterBodies'>;
    expect(restored.mergedIntoId).toBeUndefined();
    expect(restored.dedupStatus).toBe('clean');
    expect(await t.run((ctx) => ctx.db.get(reportId))).toMatchObject({ waterBodyId: bay });
    // The same task reopened by the engine's one reopen (GR7), never a twin beside it.
    const reopened = (await get(t, taskId)) as Doc<'corpusTasks'>;
    expect(reopened.status).toBe('open');
    expect(reopened.decision).toBeUndefined();
    const onKey = await t.run((ctx) =>
      ctx.db
        .query('corpusTasks')
        .withIndex('by_key', (q) => q.eq('key', reopened.key))
        .collect(),
    );
    expect(onKey.map((task) => task._id)).toEqual([taskId]);
    expect((await unmergeLeftOf(t, actionId)).count).toBe(0);
  });

  test('a child renamed since is left, and counted on the unmerge’s row', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const taskId = (await bayTask(t, bay))._id;
    const { actionId } = await mod.as.mutation(api.corpusBays.makeBay, { taskId, parentId: lake });
    const childId = (await foldOfRow(t, actionId)).childId as Id<'waterBodySubAreas'>;
    await mod.as.mutation(api.subAreas.rename, { subAreaId: childId, name: 'Hebron Harbor' });
    await mod.as.mutation(api.undo.run, { actionId, reason: 'Wrong lake' });
    const child = (await get(t, childId)) as Doc<'waterBodySubAreas'>;
    expect(child.name).toBe('Hebron Harbor');
    expect(child.removedAt).toBeUndefined();
    expect(((await get(t, bay)) as Doc<'waterBodies'>).mergedIntoId).toBeUndefined();
    expect((await unmergeLeftOf(t, actionId)).byKind.waterBodySubAreas).toBe(1);
  });

  test('a child removed since leaves nothing to remove, and is counted', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const taskId = (await bayTask(t, bay))._id;
    const { actionId } = await mod.as.mutation(api.corpusBays.makeBay, { taskId, parentId: lake });
    const childId = (await foldOfRow(t, actionId)).childId as Id<'waterBodySubAreas'>;
    await mod.as.mutation(api.subAreas.remove, { subAreaId: childId });
    await mod.as.mutation(api.undo.run, { actionId, reason: 'Wrong lake' });
    expect(((await get(t, bay)) as Doc<'waterBodies'>).mergedIntoId).toBeUndefined();
    expect(await get(t, taskId)).toMatchObject({ status: 'open' });
  });
});

describe('bayToLandmark', () => {
  test('a bay-kind landmark inside the lake, carrying the names and ids; undone with the merge', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const taskId = (await bayTask(t, bay))._id;
    const { actionId } = await mod.as.mutation(api.corpusBays.bayToLandmark, {
      taskId,
      parentId: lake,
    });
    const fold = await foldOfRow(t, actionId);
    expect(fold.as).toBe('landmark');
    const landmark = (await get(t, fold.childId as Id<'bodyLandmarks'>)) as Doc<'bodyLandmarks'>;
    const stored = (await get(t, bay)) as Doc<'waterBodies'>;
    expect(landmark).toMatchObject({
      waterBodyId: lake,
      name: 'Hebron Bay',
      kind: 'bay',
      source: 'moderator',
      externalIds: [`osm:${stored.osmId}`, 'gnis:1459987'],
    });
    expect(landmark.aliases).toEqual(expect.arrayContaining(['Hebron Cove', 'Hebron Inlet']));
    // Inside the lake, never on the far half of the bay.
    expect(landmark.point.lng).toBeLessThan(-71.98);
    expect(await get(t, taskId)).toMatchObject({ status: 'decided', decision: 'made_landmark' });
    await mod.as.mutation(api.undo.run, { actionId, reason: 'Not a landmark' });
    expect(await get(t, fold.childId as Id<'bodyLandmarks'>)).toMatchObject({
      removedAt: expect.any(Number),
    });
    expect(await get(t, taskId)).toMatchObject({ status: 'open' });
  });

  test('refused where the lake already has a landmark of the name nearby, before any row', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    await mod.as.mutation(api.landmarks.create, {
      waterBodyId: lake,
      name: 'Hebron Bay',
      kind: 'bay',
      point: { lat: 44.0075, lng: -71.9825 },
    });
    const rows = await auditCount(t);
    const taskId = (await bayTask(t, bay))._id;
    await expect(
      mod.as.mutation(api.corpusBays.bayToLandmark, { taskId, parentId: lake }),
    ).rejects.toThrow();
    expect(await auditCount(t)).toBe(rows);
  });
});

describe('notABay', () => {
  test('the class set through setClassImpl, the reason settled on the outline, undone with the class', async () => {
    const t = harness();
    const { bay } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const taskId = (await bayTask(t, bay))._id;
    await expect(
      mod.as.mutation(
        api.corpusBays.notABay,
        await drawnNow(t, { shown: 'bay', taskId, bodyClass: 'bay' }),
      ),
    ).rejects.toThrow(STILL_A_BAY);
    const { actionId } = await mod.as.mutation(
      api.corpusBays.notABay,
      await drawnNow(t, {
        shown: 'bay',
        taskId,
        bodyClass: 'wetland',
      }),
    );
    const stored = (await get(t, bay)) as Doc<'waterBodies'>;
    expect(stored.type).toBe('wetland');
    expect(stored.reviewReasons ?? []).not.toContain('bay-without-parent');
    expect(stored.reviewSettled).toEqual([
      expect.objectContaining({
        reason: 'bay-without-parent',
        evidence: `outline:${bayOutlineFingerprint(stored)}`,
        actionId,
      }),
    ]);
    expect(await get(t, taskId)).toMatchObject({ status: 'decided', decision: 'reclassed' });
    await mod.as.mutation(api.undo.run, { actionId });
    const back = (await get(t, bay)) as Doc<'waterBodies'>;
    expect(back.type).toBe('bay');
    expect(back.reviewReasons).toContain('bay-without-parent');
    expect(await get(t, taskId)).toMatchObject({ status: 'open' });
  });

  test('a Body console reclass off bay settles the task in that person’s name; its undo reopens it (Co39)', async () => {
    const t = harness();
    const { bay } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const taskId = (await bayTask(t, bay))._id;
    const drawn = await drawnNow(t, {
      shown: 'bay' as const,
      taskId,
      bodyClass: 'lakePond' as const,
    });
    await mod.as.mutation(api.waterBodies.setClass, { waterBodyId: bay, bodyClass: 'wetland' });
    const setRow = await t.run(async (ctx) =>
      (await ctx.db.query('moderationActions').collect()).find((r) => r.action === 'set_class'),
    );
    expect(await get(t, taskId)).toMatchObject({
      status: 'decided',
      decision: 'reclassed_elsewhere',
      decidedByUserId: mod.id,
      decisionActionId: setRow?._id,
    });
    const stored = (await get(t, bay)) as Doc<'waterBodies'>;
    expect(stored.reviewReasons ?? []).not.toContain('bay-without-parent');
    expect(stored.reviewSettled?.map((s) => s.reason)).toEqual(['bay-without-parent']);
    // A pick drawn before it is told who answered it, not that it's classed as a bay.
    const rows = await auditCount(t);
    await expect(mod.as.mutation(api.corpusBays.notABay, drawn)).rejects.toThrow(
      decidedBySentence('mod', 'orphanBays', 'reclassed_elsewhere'),
    );
    expect(await auditCount(t)).toBe(rows);
    expect(decidedBySentence('mod', 'orphanBays', 'reclassed_elsewhere')).toBe(
      'Decided by mod · reclassed elsewhere',
    );
    await mod.as.mutation(api.undo.run, { actionId: setRow?._id as Id<'moderationActions'> });
    expect(((await get(t, bay)) as Doc<'waterBodies'>).type).toBe('bay');
    expect(((await get(t, bay)) as Doc<'waterBodies'>).reviewReasons).toContain(
      'bay-without-parent',
    );
    expect(await get(t, taskId)).toMatchObject({ status: 'open' });
  });

  test('a fresh reclass back to bay asks it again; Unclassified never answers it (Co39)', async () => {
    const t = harness();
    const { bay } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const taskId = (await bayTask(t, bay))._id;
    await mod.as.mutation(api.waterBodies.setClass, { waterBodyId: bay, bodyClass: 'wetland' });
    expect(await get(t, taskId)).toMatchObject({ status: 'decided' });
    // Not an undo: a second write, which the first's undo can no longer reach.
    await mod.as.mutation(api.waterBodies.setClass, { waterBodyId: bay, bodyClass: 'bay' });
    const back = (await get(t, bay)) as Doc<'waterBodies'>;
    expect(back.reviewReasons).toContain('bay-without-parent');
    expect(back.reviewSettled ?? []).toEqual([]);
    expect(await get(t, taskId)).toMatchObject({ status: 'open' });
    expect((await get(t, taskId))?.decision).toBeUndefined();
    // A class that says nothing of what it is leaves the question open.
    await mod.as.mutation(api.waterBodies.setClass, {
      waterBodyId: bay,
      bodyClass: 'unclassified',
    });
    expect(await get(t, taskId)).toMatchObject({ status: 'open' });
    expect(await t.run((ctx) => planBodyTasksOf(ctx, bay))).toEqual(0);
  });

  test('a reclass to bay leaves it open; a pick drawn before it refuses, and the newer class stands', async () => {
    const t = harness();
    const { bay } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const taskId = (await bayTask(t, bay))._id;
    // The import's unnamed orphan: still asked, classed Unclassified (`masterList.ts`).
    await t.run((ctx) => patchBody(ctx, bay, { type: 'unclassified' }));
    const drawn = await drawnNow(t, {
      shown: 'unclassified' as const,
      taskId,
      bodyClass: 'lakePond' as const,
    });
    await mod.as.mutation(api.waterBodies.setClass, { waterBodyId: bay, bodyClass: 'bay' });
    expect(await get(t, taskId)).toMatchObject({ status: 'open' });
    const rows = await auditCount(t);
    await expect(mod.as.mutation(api.corpusBays.notABay, drawn)).rejects.toThrow(
      classMovedRefusal('bay'),
    );
    expect(((await get(t, bay)) as Doc<'waterBodies'>).type).toBe('bay');
    expect(await auditCount(t)).toBe(rows);
    expect(await get(t, taskId)).toMatchObject({ status: 'open' });
  });

  test('Not a bay’s argument is refused in words that fit the class the body has (Co39)', async () => {
    const t = harness();
    const { bay } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const taskId = (await bayTask(t, bay))._id;
    await t.run((ctx) => patchBody(ctx, bay, { type: 'unclassified' }));
    const ask = async (bodyClass: WaterBodyClass) =>
      mod.as.mutation(
        api.corpusBays.notABay,
        await drawnNow(t, { shown: 'unclassified' as const, taskId, bodyClass }),
      );
    await expect(ask('unclassified')).rejects.toThrow(alreadyClassed('unclassified'));
    await expect(ask('bay')).rejects.toThrow(NOT_A_BAY_PICK);
    expect(alreadyClassed('unclassified')).not.toContain('a bay now');
    await ask('lakePond');
    expect(await get(t, taskId)).toMatchObject({ status: 'decided', decision: 'reclassed' });
  });

  test('a task refreshed since its lever was drawn refuses, writing nothing (Co40)', async () => {
    const t = harness();
    const { bay } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const taskId = (await bayTask(t, bay))._id;
    const drawn = await drawnNow(t, {
      shown: 'bay' as const,
      taskId,
      bodyClass: 'lakePond' as const,
    });
    // A campaign moved its outline (the evidence a settle records), its class the same.
    await t.run(async (ctx) => {
      const b = (await ctx.db.get(bay)) as Doc<'waterBodies'>;
      await patchBody(ctx, bay, { surfaceAreaSqM: (b.surfaceAreaSqM ?? 0) + 5_000 });
    });
    const rows = await auditCount(t);
    await expect(mod.as.mutation(api.corpusBays.notABay, drawn)).rejects.toThrow(TASK_REFRESHED);
    expect(await auditCount(t)).toBe(rows);
    expect(await get(t, taskId)).toMatchObject({ status: 'open' });
    // Drawn again, it lands.
    await mod.as.mutation(
      api.corpusBays.notABay,
      await drawnNow(t, { shown: 'bay' as const, taskId, bodyClass: 'lakePond' as const }),
    );
    expect(await get(t, taskId)).toMatchObject({ status: 'decided' });
  });
});

describe('foldIntoBay (D323)', () => {
  test('merged into the lake holding the bay it already is; decided folded; undone with no child to remove', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const { subAreaId } = await mod.as.mutation(api.subAreas.create, {
      waterBodyId: lake,
      name: 'Hebron Bay',
      polygon: box(-71.99, 44.004, -71.98, 44.011),
    });
    const taskId = (await bayTask(t, bay))._id;
    await measure(t, bay);
    const can = await t.run(async (ctx) =>
      corpusCan(
        ctx,
        (await ctx.db.get(mod.id)) as Doc<'profiles'>,
        (await ctx.db.get(taskId)) as Doc<'corpusTasks'>,
        await ctx.db.get(bay),
      ),
    );
    // The suggested lake holds a bay of its name: the fold is drawn and open.
    expect(can.foldIntoBay).toBeNull();
    const { actionId } = await mod.as.mutation(api.corpusBays.foldIntoBay, { taskId, subAreaId });
    expect(((await get(t, bay)) as Doc<'waterBodies'>).mergedIntoId).toBe(lake);
    expect(await get(t, taskId)).toMatchObject({ status: 'decided', decision: 'folded' });
    expect(await foldOfRow(t, actionId)).toEqual({
      as: 'existingBay',
      childId: subAreaId,
      taskId,
    });
    await mod.as.mutation(api.undo.run, { actionId, reason: 'Not the same bay' });
    expect(((await get(t, bay)) as Doc<'waterBodies'>).mergedIntoId).toBeUndefined();
    expect(((await get(t, subAreaId)) as Doc<'waterBodySubAreas'>).removedAt).toBeUndefined();
    expect(await get(t, taskId)).toMatchObject({ status: 'open' });
  });

  test('refused for a bay that isn’t the orphan’s, or is gone, before any row', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const { subAreaId: west } = await mod.as.mutation(api.subAreas.create, {
      waterBodyId: lake,
      name: 'West Arm',
      polygon: box(-72, 44.0, -71.995, 44.02),
    });
    const taskId = (await bayTask(t, bay))._id;
    const rows = await auditCount(t);
    await expect(
      mod.as.mutation(api.corpusBays.foldIntoBay, { taskId, subAreaId: west }),
    ).rejects.toThrow(NOT_ITS_BAY);
    await mod.as.mutation(api.subAreas.remove, { subAreaId: west });
    const after = await auditCount(t);
    await expect(
      mod.as.mutation(api.corpusBays.foldIntoBay, { taskId, subAreaId: west }),
    ).rejects.toThrow(EXISTING_BAY_GONE);
    expect(await auditCount(t)).toBe(after);
    expect(after).toBe(rows + 1);
  });
});

// ── The rule against the write ──────────────────────────────────────────────────────────────────────

describe('the rule against the write: can answers what the write refuses', () => {
  test('makeBay and bayToLandmark for the suggested lake, notABay always, for moderators and admins', async () => {
    for (const role of ['moderator', 'admin'] as const) {
      const t = harness();
      const { bay, lake } = await scene(t);
      const viewer = await seedUser(t, role, role);
      const taskId = (await bayTask(t, bay))._id;
      const canNow = () =>
        t.run(async (ctx) =>
          corpusCan(
            ctx,
            (await ctx.db.get(viewer.id)) as Doc<'profiles'>,
            (await ctx.db.get(taskId)) as Doc<'corpusTasks'>,
            await ctx.db.get(bay),
          ),
        );
      // Not measured: both folds refused in the rule's words; the write measures the lake itself.
      expect(await canNow()).toEqual({
        makeBay: BAY_NOT_MEASURED,
        bayToLandmark: BAY_NOT_MEASURED,
        notABay: null,
      });
      await measure(t, bay);
      expect(await canNow()).toEqual({ makeBay: null, bayToLandmark: null, notABay: null });
      const result = await viewer.as.mutation(api.corpusBays.makeBay, { taskId, parentId: lake });
      expect(result.taskId).toBe(taskId);
      // Decided: every verb reads the lock (the fold too: a lock draws every verb), and the write
      // refuses in its words.
      const can = await canNow();
      const lock = can.makeBay as string;
      expect(lock).toMatch(/^Decided by /);
      expect(can).toEqual({
        makeBay: lock,
        bayToLandmark: lock,
        notABay: lock,
        foldIntoBay: lock,
      });
      await expect(
        viewer.as.mutation(api.corpusBays.bayToLandmark, { taskId, parentId: lake }),
      ).rejects.toThrow(lock);
      await expect(
        viewer.as.mutation(
          api.corpusBays.notABay,
          await drawnNow(t, { shown: 'bay', taskId, bodyClass: 'wetland' }),
        ),
      ).rejects.toThrow(lock);
    }
  });

  test('a best holder holding none of it: both folds refused, the same words as the write', async () => {
    const t = harness();
    const pond = await seedBody(t, 'Mud Pond', POND);
    const bay = await seedBody(t, 'Lonely Bay', box(-71.976, 44.004, -71.972, 44.008), {
      type: 'bay',
      reasons: ['bay-without-parent'],
    });
    await measure(t, bay);
    const mod = await seedUser(t, 'mod');
    const taskId = (await bayTask(t, bay))._id;
    const can = await t.run(async (ctx) =>
      corpusCan(
        ctx,
        (await ctx.db.get(mod.id)) as Doc<'profiles'>,
        (await ctx.db.get(taskId)) as Doc<'corpusTasks'>,
        await ctx.db.get(bay),
      ),
    );
    expect(can).toEqual({
      makeBay: NOTHING_HOLDS_IT,
      bayToLandmark: NOTHING_HOLDS_IT,
      notABay: null,
    });
    // The write, named that pond, refuses by its size and the floor alike.
    await expect(
      mod.as.mutation(api.corpusBays.makeBay, { taskId, parentId: pond }),
    ).rejects.toThrow(PARENT_SMALLER);
  });

  test('a suggested lake off the map since it was measured: every fold refused, as the write refuses it', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    // A bay of the orphan's name on the lake, so the fold into it is drawn (the names meet).
    const { subAreaId } = await mod.as.mutation(api.subAreas.create, {
      waterBodyId: lake,
      name: 'Hebron Bay',
      polygon: box(-71.99, 44.004, -71.98, 44.011),
    });
    await measure(t, bay);
    const taskId = (await bayTask(t, bay))._id;
    await t.run(async (ctx) => {
      await patchBody(ctx, lake, { removedAt: Date.now(), removalReason: 'landowner_request' });
      await rebuildBodyLibrary(ctx, lake);
    });
    const can = await t.run(async (ctx) =>
      corpusCan(
        ctx,
        (await ctx.db.get(mod.id)) as Doc<'profiles'>,
        (await ctx.db.get(taskId)) as Doc<'corpusTasks'>,
        await ctx.db.get(bay),
      ),
    );
    expect(can.makeBay).toBe(PARENT_NOT_ON_MAP);
    await expect(
      mod.as.mutation(api.corpusBays.makeBay, { taskId, parentId: lake }),
    ).rejects.toThrow(PARENT_NOT_ON_MAP);
    // The row's fold says so too, never offered where the write refuses (CI's seed -2140185236).
    expect(can.foldIntoBay).toBe(PARENT_NOT_ON_MAP);
    await expect(
      mod.as.mutation(api.corpusBays.foldIntoBay, { taskId, subAreaId }),
    ).rejects.toThrow(PARENT_NOT_ON_MAP);
  });
});

describe('the edges', () => {
  test('a landmark child moved since is left, and counted as a landmark', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const taskId = (await bayTask(t, bay))._id;
    const { actionId } = await mod.as.mutation(api.corpusBays.bayToLandmark, {
      taskId,
      parentId: lake,
    });
    const childId = (await foldOfRow(t, actionId)).childId as Id<'bodyLandmarks'>;
    await mod.as.mutation(api.landmarks.update, {
      landmarkId: childId,
      point: { lat: 44.012, lng: -71.99 },
    });
    await mod.as.mutation(api.undo.run, { actionId, reason: 'Wrong lake' });
    expect(((await get(t, childId)) as Doc<'bodyLandmarks'>).removedAt).toBeUndefined();
    expect((await unmergeLeftOf(t, actionId)).byKind).toMatchObject({ bodyLandmarks: 1 });
  });

  test('the suggested lake merged away since it was measured: the folds refused as merged', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    await measure(t, bay);
    const mod = await seedUser(t, 'mod');
    const taskId = (await bayTask(t, bay))._id;
    // A merge drops the lake's library row.
    await t.run(async (ctx) => {
      await ctx.db.patch(lake, { dedupStatus: 'merged' });
      await rebuildBodyLibrary(ctx, lake);
    });
    const can = await t.run(async (ctx) =>
      corpusCan(
        ctx,
        (await ctx.db.get(mod.id)) as Doc<'profiles'>,
        (await ctx.db.get(taskId)) as Doc<'corpusTasks'>,
        await ctx.db.get(bay),
      ),
    );
    expect(can).toMatchObject({ makeBay: PARENT_MERGED, bayToLandmark: PARENT_MERGED });
    await expect(
      mod.as.mutation(api.corpusBays.makeBay, { taskId, parentId: lake }),
    ).rejects.toThrow(PARENT_MERGED);
  });

  test('the suggested lake holding too little: the folds refused by the floor, as the write is', async () => {
    const t = harness();
    const sliver = await seedBody(t, 'Sliver Lake', box(-72.05, 43.99, -71.984, 44.02));
    const bay = await seedBody(t, 'Hebron Bay', BAY, {
      type: 'bay',
      reasons: ['bay-without-parent'],
    });
    await measure(t, bay);
    const mod = await seedUser(t, 'mod');
    const taskId = (await bayTask(t, bay))._id;
    const can = await t.run(async (ctx) =>
      corpusCan(
        ctx,
        (await ctx.db.get(mod.id)) as Doc<'profiles'>,
        (await ctx.db.get(taskId)) as Doc<'corpusTasks'>,
        await ctx.db.get(bay),
      ),
    );
    const share = ((await get(t, bay)) as Doc<'waterBodies'>).bayHolders?.[0]?.share ?? 0;
    expect(share).toBeGreaterThan(0);
    expect(can.makeBay).toBe(belowFloor(share));
    await expect(
      mod.as.mutation(api.corpusBays.makeBay, { taskId, parentId: sliver }),
    ).rejects.toThrow(belowFloor(share));
  });

  test('the lake already holding a bay of the name: makeBay refuses the twin before any row', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    await mod.as.mutation(api.subAreas.create, {
      waterBodyId: lake,
      name: 'Hebron Bay',
      polygon: box(-71.99, 44.004, -71.98, 44.011),
    });
    const rows = await auditCount(t);
    await expect(
      mod.as.mutation(api.corpusBays.makeBay, {
        taskId: (await bayTask(t, bay))._id,
        parentId: lake,
      }),
    ).rejects.toThrow('This lake already has a sub-area called "Hebron Bay"');
    expect(await auditCount(t)).toBe(rows);
  });

  test('an unmerge still running on the lake refuses every fold into it, in the merge’s words', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const { subAreaId } = await mod.as.mutation(api.subAreas.create, {
      waterBodyId: lake,
      name: 'Hebron Bay',
      polygon: box(-71.99, 44.004, -71.98, 44.011),
    });
    const running = await t.run((ctx) =>
      ctx.db.insert('moderationActions', {
        action: 'unmerge_waterbody',
        targetType: 'waterbody',
        targetId: lake,
        reason: 'r',
        createdAt: Date.now(),
      } as never),
    );
    await t.run((ctx) => ctx.db.patch(lake, { unmergeActionId: running }));
    const taskId = (await bayTask(t, bay))._id;
    await expect(
      mod.as.mutation(api.corpusBays.foldIntoBay, { taskId, subAreaId }),
    ).rejects.toThrow('This body is still being unmerged. Merge it once that finishes.');
    await expect(
      mod.as.mutation(api.corpusBays.bayToLandmark, { taskId, parentId: lake }),
    ).rejects.toThrow('This body is still being unmerged. Merge it once that finishes.');
  });

  test('a fold into a lake that holds none of the orphan is refused', async () => {
    const t = harness();
    const { bay } = await scene(t);
    const mod = await seedUser(t, 'mod');
    const other = await seedBody(t, 'Other Lake', box(-71.9, 44.0, -71.85, 44.05));
    const { subAreaId } = await mod.as.mutation(api.subAreas.create, {
      waterBodyId: other,
      name: 'Hebron Bay',
      polygon: box(-71.9, 44.0, -71.89, 44.01),
    });
    await expect(
      mod.as.mutation(api.corpusBays.foldIntoBay, {
        taskId: (await bayTask(t, bay))._id,
        subAreaId,
      }),
    ).rejects.toThrow(NOTHING_HOLDS_IT);
  });
});

describe('the floor’s words', () => {
  test('floored, as every share figure is: just under the floor never reads as the floor', () => {
    // Rounded, 24.6 % read "Only 25%… at least 25%".
    expect(belowFloor(0.246)).toBe(
      'Only 24% of the bay lies inside it, and a bay keeps at least 25% inside its lake.',
    );
  });
});

describe('the lane end to end, through its public functions (B01-7b integration)', () => {
  /** The backfill done, as a deployment holds it, so the reads aren't `pending`. */
  const ready = (t: T) =>
    t.run((ctx) =>
      ctx.db.insert('corpusTaskJobRuns', {
        job: 'backfill',
        phase: 'reason:name-conflict',
        cursor: null,
        done: true,
        startedAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );

  test('an orphan filed → measured → listed → Make a bay of its lake → undone: the same task, open again', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    await ready(t);
    const taskId = (await bayTask(t, bay))._id;
    // Filed not recorded, its measure scheduled by the sync (which may already have run here).
    expect((await scheduledMeasures(t)).map((f) => f.args[0])).toContainEqual({ waterBodyId: bay });
    await measure(t, bay, true);
    const listed = await mod.as.query(api.corpusTasks.listPage, { lane: 'orphanBays' });
    const row = listed.rows[0] as Extract<(typeof listed.rows)[number], { lane: 'orphanBays' }>;
    expect(row).toMatchObject({ facet: 'partlyInside', heldMostBy: { id: lake }, measured: true });
    const { item } = await mod.as.query(api.corpusTasks.item, { ref: taskId });
    expect(item?.can).toMatchObject({ makeBay: null, bayToLandmark: null, notABay: null });
    // Who could hold it: the lake suggested, and both folds open for it.
    const parents = await mod.as.query(api.corpusBays.bayParents, { taskId });
    const suggested = parents.candidates.find((c) => c.suggested);
    expect(suggested).toMatchObject({ id: lake, makeBay: null, bayToLandmark: null });

    const made = await mod.as.mutation(api.corpusBays.makeBay, { taskId, parentId: lake });
    expect(made).toMatchObject({ taskId, undoable: true });
    expect((await mod.as.query(api.corpusTasks.listPage, { lane: 'orphanBays' })).rows).toEqual([]);
    const childId = (await foldOfRow(t, made.actionId)).childId as Id<'waterBodySubAreas'>;
    expect(await get(t, childId)).toMatchObject({ waterBodyId: lake, name: 'Hebron Bay' });

    await mod.as.mutation(api.undo.run, { actionId: made.actionId, reason: 'Wrong lake' });
    expect(await get(t, childId)).toMatchObject({ removedAt: expect.any(Number) });
    const back = await mod.as.query(api.corpusTasks.listPage, { lane: 'orphanBays' });
    expect(back.rows.map(taskRowOf).map((r) => r.taskId)).toEqual([taskId]);
    expect((await mod.as.query(api.corpusTasks.item, { ref: taskId })).item?.decided).toBeNull();
  });

  test('the fold (D323) offered where the lake holds a bay over the orphan, taken, undone', async () => {
    const t = harness();
    const { bay, lake } = await scene(t);
    const mod = await seedUser(t, 'mod');
    await ready(t);
    // A bay of another name over the orphan: found by overlap, which only bayParents reads.
    const { subAreaId } = await mod.as.mutation(api.subAreas.create, {
      waterBodyId: lake,
      name: 'East Arm',
      polygon: box(-71.99, 44.004, -71.98, 44.011),
    });
    const taskId = (await bayTask(t, bay))._id;
    await measure(t, bay);
    const parents = await mod.as.query(api.corpusBays.bayParents, { taskId });
    expect(parents.candidates.find((c) => c.id === lake)).toMatchObject({
      existingBay: { id: subAreaId, name: 'East Arm' },
      foldIntoBay: null,
    });
    // The row's `can` asks only the name half (the rung's hint), so it doesn't hold the fold here —
    // and the write, which asks the whole rule as bayParents does, takes it all the same.
    const { item } = await mod.as.query(api.corpusTasks.item, { ref: taskId });
    expect(item?.can).not.toHaveProperty('foldIntoBay');
    const folded = await mod.as.mutation(api.corpusBays.foldIntoBay, { taskId, subAreaId });
    expect(await get(t, taskId)).toMatchObject({ status: 'decided', decision: 'folded' });
    expect(((await get(t, bay)) as Doc<'waterBodies'>).mergedIntoId).toBe(lake);

    await mod.as.mutation(api.undo.run, { actionId: folded.actionId, reason: 'Not that arm' });
    expect(((await get(t, bay)) as Doc<'waterBodies'>).mergedIntoId).toBeUndefined();
    // The bay folded into was the lake's before, and stays.
    expect(await get(t, subAreaId)).not.toHaveProperty('removedAt');
    const back = await mod.as.query(api.corpusTasks.listPage, { lane: 'orphanBays' });
    expect(back.rows.map(taskRowOf).map((r) => r.taskId)).toEqual([taskId]);
  });
});

describe('an orphan that only touches its lake (D329)', () => {
  /** A bay ~16 m off the lake's east shore (touching), and one ~80 m off (near, not touching). */
  const TOUCHING = box(-71.9798, 44.006, -71.9765, 44.008);
  const NEAR = box(-71.979, 44.012, -71.9755, 44.014);

  test('measured: no share, the lake touching; Demote offered on the lake, Make a bay refused in words', async () => {
    const t = harness();
    const lake = await seedBody(t, 'Wequaquet Lake', LAKE, { score: 0.9 });
    const bay = await seedBody(t, 'Snows Cove', TOUCHING, {
      type: 'bay',
      reasons: ['bay-without-parent'],
    });
    const mod = await seedUser(t, 'mod');
    await measure(t, bay, true);
    const stored = (await get(t, bay)) as Doc<'waterBodies'>;
    expect(stored.bayHolders?.[0]).toMatchObject({ waterBodyId: lake, share: 0 });
    expect(stored.bayHolders?.[0]?.offMeters).toBeGreaterThan(5);
    expect(stored.bayHolders?.[0]?.offMeters).toBeLessThanOrEqual(30);
    const taskId = (await bayTask(t, bay))._id;
    expect(await bayTask(t, bay)).toMatchObject({ facet: 'outsideEverything' });

    // The row's answer: the lake it touches reaches it.
    const { item } = await mod.as.query(api.corpusTasks.item, { ref: taskId });
    expect(item?.can).toMatchObject({ makeBay: BESIDE_NOT_INSIDE, bayToLandmark: null });
    if (item?.lane !== 'orphanBays') throw new Error('not a bay item');
    expect(item.heldMostBy).toMatchObject({ id: lake, share: 0, touching: true });

    // bayParents answers the lake the same way, and suggests it for the landmark.
    const parents = await mod.as.query(api.corpusBays.bayParents, { taskId });
    expect(parents.candidates.find((c) => c.id === lake)).toMatchObject({
      touching: true,
      share: 0,
      suggested: true,
      makeBay: BESIDE_NOT_INSIDE,
      bayToLandmark: null,
    });
    await expect(
      mod.as.mutation(api.corpusBays.makeBay, { taskId, parentId: lake }),
    ).rejects.toThrow(BESIDE_NOT_INSIDE);

    // Demote: a bay-kind landmark on the lake's shore nearest the bay, the orphan merged in.
    const { actionId } = await mod.as.mutation(api.corpusBays.bayToLandmark, {
      taskId,
      parentId: lake,
    });
    const childId = (await foldOfRow(t, actionId)).childId as Id<'bodyLandmarks'>;
    const landmark = (await get(t, childId)) as Doc<'bodyLandmarks'>;
    expect(landmark).toMatchObject({ waterBodyId: lake, kind: 'bay', name: 'Snows Cove' });
    expect(landmark.point.lng).toBeCloseTo(-71.98, 6);
    expect(landmark.point.lat).toBeGreaterThan(44.006);
    expect(landmark.point.lat).toBeLessThan(44.008);
    expect(await get(t, taskId)).toMatchObject({ status: 'decided', decision: 'made_landmark' });

    // Undone as every fold is: the landmark removed, the orphan back, the task reopened.
    await mod.as.mutation(api.undo.run, { actionId, reason: 'Not that lake' });
    expect(await get(t, childId)).toMatchObject({ removedAt: expect.any(Number) });
    expect(((await get(t, bay)) as Doc<'waterBodies'>).mergedIntoId).toBeUndefined();
    expect(await get(t, taskId)).toMatchObject({ status: 'open' });
  });

  test('a lake near but not touching: neither fold, each in its words; a lake far off is never read', async () => {
    const t = harness();
    const lake = await seedBody(t, 'Wequaquet Lake', LAKE, { score: 0.9 });
    const far = await seedBody(t, 'Far Lake', FAR_LAKE, { score: 0.8 });
    const bay = await seedBody(t, 'Snows Cove', NEAR, {
      type: 'bay',
      reasons: ['bay-without-parent'],
    });
    const mod = await seedUser(t, 'mod');
    await measure(t, bay, true);
    const stored = (await get(t, bay)) as Doc<'waterBodies'>;
    expect(stored.bayHolders?.[0]?.offMeters).toBeGreaterThan(30);
    const taskId = (await bayTask(t, bay))._id;
    const { item } = await mod.as.query(api.corpusTasks.item, { ref: taskId });
    expect(item?.can).toMatchObject({ makeBay: NOTHING_HOLDS_IT, bayToLandmark: NOTHING_HOLDS_IT });
    const parents = await mod.as.query(api.corpusBays.bayParents, { taskId });
    expect(parents.candidates.find((c) => c.id === lake)).toMatchObject({
      touching: false,
      suggested: false,
      makeBay: belowFloor(0),
      bayToLandmark: DOESNT_TOUCH,
    });
    expect(parents.candidates.some((c) => c.id === far)).toBe(false);
    await expect(
      mod.as.mutation(api.corpusBays.bayToLandmark, { taskId, parentId: lake }),
    ).rejects.toThrow(DOESNT_TOUCH);
  });
});
