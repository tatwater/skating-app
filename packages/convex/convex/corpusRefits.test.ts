/**
 * **The Chord re-fits lane's server** (B01-7c, D324): the side table every re-derivation writes
 * (GR20), the bay's own sync and its hooks (GR17, GR18), a kept-as-drawn bay held against its lake's
 * stamp (GR21), the settle's four takes and their undos (GR22, GR30), a redraw deciding the re-fit and
 * its undo reopening it (GR24), the reads (GR25), and the backfill and repair.
 *
 * The lake is a 1° square at Champlain's latitude; its bay a corner cut by a chord across the
 * south-east corner (the D215 suite's), and the shore moves by re-importing the lake with its east
 * shore elsewhere: 0.2° out holds the re-fit back (it would more than double the bay; the drawing
 * still fits), 0.1° in re-fits it unseen (the drawing no longer fits), an islet at the mouth's end
 * leaves the mouth stale.
 */

import {
  CORPUS_TASK_FACETS,
  NOTIFICATION_PREF_DEFAULTS,
  REFIT_RING_MAX_POINTS,
  refitFiguresOf,
  subAreaRef,
} from '@skating/core';
import { convexTest } from 'convex-test';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { readSnapshot } from './lib/audit';
import { outlineStamp } from './lib/bodyGeo';
import { corpusCan } from './lib/corpusRules';
import {
  BAY_ANSWERED,
  BAY_REMOVED,
  NO_REFIT_RECORDED,
  REFIT_NOT_OFFERED,
} from './lib/corpusRules/refits';
import { bayTaskDrift, laneCountDrift } from './lib/corpusTaskRepair';
import {
  currentRefitRow,
  leaveBodyTasks,
  planBodyTasks,
  planSubAreaTask,
  refitTaskKeyOf,
  syncBodyTasks,
  TASK_LEFT,
} from './lib/corpusTasks';
import { taskLaneItemOf, taskRowOf } from './lib/corpusTaskViews';
import { HOLDS_SCAN } from './lib/corpusViews/refits';
import { inboxBatch } from './lib/inboxItems';
import { mergeLoadOf, refitRowCost } from './lib/mergeLoad';
import { REFIT_ASKED_AGAIN, REFIT_SHORE_MOVED, REFIT_UNDO_OF_UNDO } from './lib/undoHandlersCorpus';
import schema from './schema';
import { putBackRefitRow, reclipSubAreasToParent } from './subAreas';
import { UNMERGE_ROW_STEPS } from './unmerge';
import type { MergeChangeSet, MergeRowAfter } from './waterBodies';

const modules = import.meta.glob('./**/*.*s');

/** The re-stamp is a scheduled chain: fake timers from before the first schedule (as `subAreas.test.ts`). */
function harness() {
  vi.useFakeTimers();
  return convexTest(schema, modules);
}
type T = ReturnType<typeof harness>;

afterEach(() => {
  vi.useRealTimers();
});

function rect(minLng: number, minLat: number, maxLng: number, maxLat: number): Polygon {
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

/** The south-east corner, cut by a chord; the click just inside the mouth line. */
const CORNER = {
  a: { lat: 44.2, lng: -72.5 },
  b: { lat: 44.0, lng: -72.7 },
  side: { lat: 44.05, lng: -72.64 },
  sagittaM: 0,
};

/** The lake's outline with its east shore at `maxLng`. */
const lakeAt = (maxLng: number) => rect(-73.5, 44.0, maxLng, 45.0);
/** The shore 0.2° out: the re-fit would more than double the corner, which still fits — held back. */
const HELD_BACK = -72.3;
/** 0.1° in: three quarters of the corner is land, so the re-fit is applied, unseen. */
const APPLIED = -72.6;

async function person(t: T, subject: string, role: 'member' | 'moderator' | 'admin') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Test-Person`,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

/** Re-run the ETL upsert for the lake with a refined outline, as campaign `campaignId`. */
function reimport(t: T, polygon: Polygon, campaignId = 'campaign-2026-10-12', osm = 'way/1') {
  const ring = polygon.coordinates[0] ?? [];
  const lngs = ring.map((p) => p[0] as number);
  const lats = ring.map((p) => p[1] as number);
  return t.mutation(internal.waterBodies.importCanonical, {
    campaignId,
    bodies: [
      {
        source: 'osm' as const,
        states: ['VT'],
        externalId: osm,
        osmId: osm,
        name: osm === 'way/1' ? 'Lake Champlain' : 'Inland Sea',
        type: 'lakePond' as const,
        polygon,
        bbox: {
          minLat: Math.min(...lats),
          minLng: Math.min(...lngs),
          maxLat: Math.max(...lats),
          maxLng: Math.max(...lngs),
        },
        centroid: { lat: 44.5, lng: -73.0 },
        surfaceAreaSqM: 7.8e9 + Math.max(...lngs),
      },
    ],
  });
}

/** The lake and its corner bay, drawn by chord by a moderator. */
async function cornerBay() {
  const t = harness();
  const mod = await person(t, 'mod', 'moderator');
  const admin = await person(t, 'admin', 'admin');
  const member = await person(t, 'member', 'member');
  await reimport(t, lakeAt(-72.5), 'campaign-base');
  const lake = (await t.run((ctx) =>
    ctx.db
      .query('waterBodies')
      .withIndex('by_external_id', (q) => q.eq('source', 'osm').eq('externalId', 'way/1'))
      .first(),
  )) as Doc<'waterBodies'>;
  const { subAreaId: bay } = await mod.as.mutation(api.subAreas.createFromChord, {
    waterBodyId: lake._id,
    name: 'Corner Bay',
    mouth: CORNER,
  });
  const drawn = (await t.run((ctx) => ctx.db.get(bay))) as Doc<'waterBodySubAreas'>;
  return { t, mod, admin, member, lake: lake._id, bay, drawn };
}

const bayOf = (t: T, id: Id<'waterBodySubAreas'>) =>
  t.run(async (ctx) => (await ctx.db.get(id)) as Doc<'waterBodySubAreas'>);
const sideRowOf = (t: T, id: Id<'waterBodySubAreas'>) =>
  t.run((ctx) =>
    ctx.db
      .query('subAreaRefits')
      .withIndex('by_sub_area', (q) => q.eq('subAreaId', id))
      .collect(),
  );
const refitTasks = (t: T, id: Id<'waterBodySubAreas'>) =>
  t.run((ctx) =>
    ctx.db
      .query('corpusTasks')
      .withIndex('by_key', (q) => q.eq('key', refitTaskKeyOf(id)))
      .collect(),
  );
const openRefit = async (t: T, id: Id<'waterBodySubAreas'>) =>
  (await refitTasks(t, id)).filter((x) => x.status === 'open');
const count = (t: T, key: string) =>
  t.run(
    async (ctx) =>
      (
        await ctx.db
          .query('corpusTaskCounts')
          .withIndex('by_key', (q) => q.eq('key', key))
          .first()
      )?.count ?? 0,
  );

/** Every count row equal to its tally, and the bay's sync with nothing left to do. */
async function settledState(t: T, bay: Id<'waterBodySubAreas'>) {
  expect(await t.run((ctx) => laneCountDrift(ctx, 'chordRefits'))).toEqual([]);
  expect(await t.run((ctx) => bayTaskDrift(ctx, bay))).toEqual([]);
}

const asPolygon = (g: unknown) => g as Polygon | MultiPolygon;

describe('the side table: what each re-derivation didn’t keep (GR20)', () => {
  test('a held-back re-fit records the re-fit, the drawn side, the figures, the mouth’s move and the old shore', async () => {
    const { t, bay, drawn } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const after = await bayOf(t, bay);
    expect(after.mouthReview?.outcome).toBe('kept');
    const [row, ...more] = await sideRowOf(t, bay);
    expect(more).toEqual([]);
    expect(row).toMatchObject({
      outcome: 'kept',
      cause: 'campaign',
      campaignId: 'campaign-2026-10-12',
      drawnSide: CORNER.side,
    });
    expect(row?.settledAt).toBeUndefined();
    // The outline kept is the drawing; the re-fit is the one not kept, more than half again as big.
    expect(after.polygon).toEqual(drawn.polygon);
    const notKept = asPolygon(row?.notKept);
    // The figures are core's own measures of the two outlines.
    const figures = refitFiguresOf(asPolygon(drawn.polygon), notKept);
    expect(row?.areaRatio).toBeCloseTo(figures.areaRatio as number, 9);
    expect(row?.overlap).toBeCloseTo(figures.overlap as number, 9);
    expect(row?.areaRatio).toBeGreaterThan(1.5);
    // The east end re-snapped onto the moved east shore, 0.2° east of where it was drawn.
    expect(row?.mouthMoved?.end).toBe('a');
    expect(row?.mouthMoved?.bearingDeg).toBeCloseTo(90, 0);
    expect(row?.mouthMoved?.meters).toBeGreaterThan(15_000);
    // The old shore near the bay: the lake's old south-east corner, inside the grown window.
    const shore = row?.shoreBefore as unknown as MultiPolygon;
    expect(shore.type).toBe('MultiPolygon');
    expect(shore.coordinates[0]?.[0]?.some(([x, y]) => x === -72.5 && y === 44.0)).toBe(true);
  });

  test('a second held-back review before the first is answered keeps the drawing’s own side', async () => {
    const { t, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    // The first review moved the mouth's side to its re-fit's water.
    expect((await bayOf(t, bay)).mouth?.side).not.toEqual(CORNER.side);
    await reimport(t, lakeAt(-72.25), 'campaign-2026-11-01');
    expect((await bayOf(t, bay)).mouthReview?.outcome).toBe('kept');
    const [row, ...more] = await sideRowOf(t, bay);
    expect(more).toEqual([]);
    expect(row).toMatchObject({ outcome: 'kept', campaignId: 'campaign-2026-11-01' });
    // Not the first re-fit's side, read off the bay: the one the drawing had.
    expect(row?.drawnSide).toEqual(CORNER.side);
  });

  test('a second held-back review whose side and words match the first still records its own re-fit', async () => {
    const { t, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const first = await bayOf(t, bay);
    const [before] = await sideRowOf(t, bay);
    // The same shore with a small island inside the re-fit's water, away from the mouth: the side and
    // the review's words come out as before, the re-fit doesn't (Greptile, PR #200).
    const island: Polygon = {
      type: 'Polygon',
      coordinates: [
        lakeAt(HELD_BACK).coordinates[0] as Position[],
        [
          [-72.34, 44.03],
          [-72.34, 44.035],
          [-72.33, 44.035],
          [-72.33, 44.03],
          [-72.34, 44.03],
        ],
      ],
    };
    await reimport(t, island, 'campaign-2026-11-01');
    const second = await bayOf(t, bay);
    expect(second.mouthReview).toEqual(first.mouthReview);
    expect(second.mouth?.side).toEqual(first.mouth?.side);
    const [row, ...more] = await sideRowOf(t, bay);
    expect(more).toEqual([]);
    // The re-fit on offer is the one this shore gives — around the island — never the first's.
    expect(row?.notKept).not.toEqual(before?.notKept);
    expect(JSON.stringify(row?.notKept)).toContain('[-72.34,44.03]');
    expect(row).toMatchObject({ outcome: 'kept', campaignId: 'campaign-2026-11-01' });
    expect(row?.drawnSide).toEqual(CORNER.side);
  });

  test('a re-fit applied unseen records the drawing it replaced', async () => {
    const { t, bay, drawn } = await cornerBay();
    await reimport(t, lakeAt(APPLIED));
    const [row] = await sideRowOf(t, bay);
    expect((await bayOf(t, bay)).mouthReview?.outcome).toBe('refitted');
    expect(row).toMatchObject({ outcome: 'refitted', cause: 'campaign' });
    expect(row?.notKept).toEqual(drawn.polygon);
    expect(row?.drawnSide).toBeUndefined();
    expect(row?.areaRatio).toBeLessThan(0.6);
  });

  test('a stale mouth records no re-fit, only the cause and the old shore', async () => {
    const t = harness();
    const mod = await person(t, 'mod', 'moderator');
    await reimport(t, lakeAt(-72.5), 'campaign-base');
    const lake = (await t.run((ctx) => ctx.db.query('waterBodies').first())) as Doc<'waterBodies'>;
    const west = { ...CORNER, a: { lat: 44.2, lng: -73.5 }, b: { lat: 44.0, lng: -73.3 } };
    const { subAreaId: bay } = await mod.as.mutation(api.subAreas.createFromChord, {
      waterBodyId: lake._id,
      name: 'West Bay',
      mouth: { ...west, side: { lat: 44.01, lng: -73.49 } },
    });
    // An islet right at `a`, and the west shore moved off it: the mouth no longer derives.
    await reimport(t, {
      type: 'Polygon',
      coordinates: [
        rect(-73.52, 44.02, -72.5, 45.0).coordinates[0] as number[][],
        rect(-73.502, 44.198, -73.498, 44.202).coordinates[0] as number[][],
      ],
    });
    expect((await bayOf(t, bay)).mouthStale).toMatch(/no longer fits/);
    const [row] = await sideRowOf(t, bay);
    expect(row).toMatchObject({ outcome: 'stale', cause: 'campaign' });
    expect(row?.notKept).toBeUndefined();
    expect(row?.areaRatio).toBeUndefined();
    expect(row?.mouthMoved).toBeUndefined();
    expect(row?.shoreBefore).toBeDefined();
    const [task] = await openRefit(t, bay);
    expect(task?.facet).toBe('appliedUnseen');
  });

  test('a bay restored after its lake moved records the restore, with no old shore', async () => {
    const { t, mod, bay } = await cornerBay();
    await mod.as.mutation(api.subAreas.remove, { subAreaId: bay });
    await reimport(t, lakeAt(HELD_BACK));
    expect(await sideRowOf(t, bay)).toEqual([]);
    await mod.as.mutation(api.subAreas.restore, { subAreaId: bay });
    const [row] = await sideRowOf(t, bay);
    expect(row).toMatchObject({ outcome: 'kept', cause: 'restore' });
    expect(row?.shoreBefore).toBeUndefined();
    expect(row?.campaignId).toBeUndefined();
    expect(await openRefit(t, bay)).toHaveLength(1);
  });

  test('a merge that moves the bay onto another shore records the merge', async () => {
    const { t, mod, lake, bay } = await cornerBay();
    // A second lake whose south-east corner sits 0.2° further east: the corner re-fits big.
    await reimport(t, rect(-73.5, 44.0, HELD_BACK, 45.0), 'campaign-base', 'way/2');
    const survivor = (await t.run((ctx) =>
      ctx.db
        .query('waterBodies')
        .withIndex('by_external_id', (q) => q.eq('source', 'osm').eq('externalId', 'way/2'))
        .first(),
    )) as Doc<'waterBodies'>;
    await mod.as.mutation(api.waterBodies.merge, { survivorId: survivor._id, loserId: lake });
    const [row] = await sideRowOf(t, bay);
    expect(row).toMatchObject({ outcome: 'kept', cause: 'merge', waterBodyId: survivor._id });
    expect(row?.shoreBefore).toBeUndefined();
  });

  test('the next review replaces the row; a mouth save marks it answered and decides the task', async () => {
    const { t, mod, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const [first] = await sideRowOf(t, bay);
    // The shore back where the bay was drawn: no jump now, so the kept outline is re-fitted after all.
    await reimport(t, lakeAt(-72.5), 'campaign-2026-11-01');
    const rows = await sideRowOf(t, bay);
    expect(rows).toHaveLength(1);
    expect(rows[0]?._id).toBe(first?._id);
    expect(rows[0]).toMatchObject({ outcome: 'refitted', campaignId: 'campaign-2026-11-01' });
    const [task] = await openRefit(t, bay);
    expect(task?.facet).toBe('appliedUnseen');
    const current = await bayOf(t, bay);
    await mod.as.mutation(api.subAreas.updateChord, {
      subAreaId: bay,
      mouth: current.mouth as typeof CORNER,
    });
    expect((await sideRowOf(t, bay))[0]?.settledAt).toBeTypeOf('number');
    const [decided] = await refitTasks(t, bay);
    expect(decided).toMatchObject({
      status: 'decided',
      decision: 'redrawn',
      decidedByUserId: mod.id,
    });
    await settledState(t, bay);
  });
});

describe('the bay’s own sync and its hooks (GR17, GR18)', () => {
  test('filed on a review, under its lake, ranked by the review’s age; refreshed on the next', async () => {
    const { t, lake, bay } = await cornerBay();
    expect(await refitTasks(t, bay)).toEqual([]);
    await reimport(t, lakeAt(HELD_BACK));
    const [task] = await openRefit(t, bay);
    const [row] = await sideRowOf(t, bay);
    expect(task).toMatchObject({
      kind: 'refit',
      lane: 'chordRefits',
      facet: 'heldBack',
      waterBodyId: lake,
      subjectId: bay,
      rankKey: row?.at,
      searchText: 'Corner Bay',
    });
    expect(await count(t, 'open:chordRefits')).toBe(1);
    expect(await count(t, 'open:chordRefits:heldBack')).toBe(1);
    await reimport(t, lakeAt(-72.5), 'campaign-2026-11-01');
    const after = await openRefit(t, bay);
    expect(after.map((x) => [x._id, x.facet])).toEqual([[task?._id, 'appliedUnseen']]);
    expect(await count(t, 'open:chordRefits:heldBack')).toBe(0);
    expect(await count(t, 'open:chordRefits:appliedUnseen')).toBe(1);
    await settledState(t, bay);
  });

  test('never left by its lake’s own sync, nor by the lake leaving its own tasks', async () => {
    const { t, lake, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    await t.run((ctx) => syncBodyTasks(ctx, lake));
    const plan = await t.run((ctx) => planBodyTasks(ctx, lake));
    expect([...plan.leave, ...plan.refresh].map((x) => x.task.kind)).not.toContain('refit');
    await t.run((ctx) => leaveBodyTasks(ctx, lake, 'removed'));
    expect(await openRefit(t, bay)).toHaveLength(1);
  });

  test('left with the bay’s delist and filed anew on its restore', async () => {
    const { t, mod, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const [first] = await openRefit(t, bay);
    await mod.as.mutation(api.subAreas.remove, { subAreaId: bay });
    expect((await refitTasks(t, bay)).map((x) => [x.status, x.leftBecause])).toEqual([
      ['left', 'removed'],
    ]);
    expect(await count(t, 'open:chordRefits')).toBe(0);
    await mod.as.mutation(api.subAreas.restore, { subAreaId: bay });
    const open = await openRefit(t, bay);
    expect(open).toHaveLength(1);
    expect(open[0]?._id).not.toBe(first?._id);
    await settledState(t, bay);
  });

  test('left with its lake’s removal and filed anew on the lake’s restore', async () => {
    const { t, admin, lake, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    await admin.as.mutation(api.waterBodies.remove, { waterBodyId: lake, reason: 'junk' });
    expect((await refitTasks(t, bay)).map((x) => [x.status, x.leftBecause])).toEqual([
      ['left', 'removed'],
    ]);
    await admin.as.mutation(api.waterBodies.restore, { waterBodyId: lake });
    expect(await openRefit(t, bay)).toHaveLength(1);
    await settledState(t, bay);
  });

  test('re-homed by a merge (the same task, its key unchanged), and back by its unmerge', async () => {
    const { t, mod, lake, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const [task] = await openRefit(t, bay);
    // A survivor with the same shore as the lake has now: the merge re-derives nothing new.
    await reimport(t, lakeAt(HELD_BACK), 'campaign-base', 'way/2');
    const survivor = (await t.run((ctx) =>
      ctx.db
        .query('waterBodies')
        .withIndex('by_external_id', (q) => q.eq('source', 'osm').eq('externalId', 'way/2'))
        .first(),
    )) as Doc<'waterBodies'>;
    const merged = await mod.as.mutation(api.waterBodies.merge, {
      survivorId: survivor._id,
      loserId: lake,
    });
    const [moved] = await openRefit(t, bay);
    expect(moved?._id).toBe(task?._id);
    expect(moved?.waterBodyId).toBe(survivor._id);
    expect(moved?.key).toBe(refitTaskKeyOf(bay));
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await mod.as.mutation(api.undo.run, { actionId: merged.actionId, reason: 'Not the same' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const [back] = await openRefit(t, bay);
    expect(back?._id).toBe(task?._id);
    expect(back?.waterBodyId).toBe(lake);
    await settledState(t, bay);
  });
});

describe('a bay kept as drawn holds until its lake’s shore moves again (GR21)', () => {
  test('held through a re-clip against the same shore; asked again when the shore moves', async () => {
    const { t, mod, lake, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const [task] = await openRefit(t, bay);
    await mod.as.mutation(api.corpusRefits.settleRefit, {
      taskId: task?._id as Id<'corpusTasks'>,
      take: 'drawn',
    });
    const kept = await bayOf(t, bay);
    const lakeNow = (await t.run((ctx) => ctx.db.get(lake))) as Doc<'waterBodies'>;
    expect(kept.refitSettled?.parentStamp).toBe(outlineStamp(lakeNow));
    // The drawn side is back; the review and its task are answered.
    expect(kept.mouth?.side).toEqual(CORNER.side);
    expect(kept.mouthReview).toBeUndefined();
    // A merge into this lake re-clips every bay of it against the same shore: nothing asked again.
    await t.run(async (ctx) => {
      await reclipSubAreasToParent(ctx, lake, lakeNow, mod.id, { kind: 'merge' });
    });
    expect((await bayOf(t, bay)).mouthReview).toBeUndefined();
    expect(await openRefit(t, bay)).toEqual([]);
    // A campaign that moves the shore asks again — a new task, the decided one kept.
    await reimport(t, lakeAt(-72.25), 'campaign-2026-12-01');
    const again = await bayOf(t, bay);
    expect(again.mouthReview?.outcome).toBe('kept');
    expect(again.refitSettled).toBeUndefined();
    const all = await refitTasks(t, bay);
    expect(all.map((x) => x.status).sort()).toEqual(['decided', 'open']);
    await settledState(t, bay);
  });
});

describe('settleRefit: what each review offers (GR22) and each take’s undo (GR30)', () => {
  async function heldBack() {
    const w = await cornerBay();
    await reimport(w.t, lakeAt(HELD_BACK));
    const [task] = await openRefit(w.t, w.bay);
    const [row] = await sideRowOf(w.t, w.bay);
    return { ...w, taskId: task?._id as Id<'corpusTasks'>, row: row as Doc<'subAreaRefits'> };
  }

  test('take the re-fit ↔ undo: the outline, mouth, review and side row back, the task reopened', async () => {
    const { t, mod, bay, taskId, row, drawn } = await heldBack();
    const before = await bayOf(t, bay);
    const result = await mod.as.mutation(api.corpusRefits.settleRefit, { taskId, take: 'refit' });
    expect(result).toMatchObject({ taskId, undoable: true });
    const after = await bayOf(t, bay);
    expect(after.polygon).toEqual(row.notKept);
    expect(after.mouthReview).toBeUndefined();
    expect(after.mouth).toEqual(before.mouth);
    expect((await sideRowOf(t, bay))[0]?.settledAt).toBeTypeOf('number');
    const decided = await t.run((ctx) => ctx.db.get(taskId));
    expect(decided).toMatchObject({
      status: 'decided',
      decision: 'refit_taken',
      decisionActionId: result.actionId,
    });
    expect(await count(t, 'open:chordRefits')).toBe(0);
    await mod.as.mutation(api.undo.run, { actionId: result.actionId });
    const back = await bayOf(t, bay);
    expect(back.polygon).toEqual(drawn.polygon);
    expect(back.mouth).toEqual(before.mouth);
    expect(back.mouthReview).toEqual(before.mouthReview);
    expect((await sideRowOf(t, bay))[0]?.settledAt).toBeUndefined();
    const reopened = await t.run((ctx) => ctx.db.get(taskId));
    expect(reopened).toMatchObject({ status: 'open', facet: 'heldBack' });
    expect(reopened?.decision).toBeUndefined();
    expect(await count(t, 'open:chordRefits')).toBe(1);
    await settledState(t, bay);
    // The undo's own row is not undone in turn.
    const undoRow = await t.run(
      async (ctx) =>
        (
          await ctx.db
            .query('moderationActions')
            .withIndex('by_target', (q) =>
              q.eq('targetType', 'waterBodySubArea').eq('targetId', bay),
            )
            .order('desc')
            .first()
        )?._id,
    );
    await expect(
      mod.as.mutation(api.undo.run, { actionId: undoRow as Id<'moderationActions'> }),
    ).rejects.toThrow();
    void REFIT_UNDO_OF_UNDO;
  });

  test('keep as drawn ↔ undo: the drawn side and the settle stamp go back with the review', async () => {
    const { t, mod, bay, taskId } = await heldBack();
    const before = await bayOf(t, bay);
    const { actionId } = await mod.as.mutation(api.corpusRefits.settleRefit, {
      taskId,
      take: 'drawn',
    });
    expect((await t.run((ctx) => ctx.db.get(taskId)))?.decision).toBe('kept_as_drawn');
    expect((await bayOf(t, bay)).refitSettled?.actionId).toBe(actionId);
    await mod.as.mutation(api.undo.run, { actionId });
    const back = await bayOf(t, bay);
    expect(back.mouth).toEqual(before.mouth);
    expect(back.mouthReview).toEqual(before.mouthReview);
    expect(back.refitSettled).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(taskId)))?.status).toBe('open');
    await settledState(t, bay);
  });

  test('a re-fit applied unseen is confirmed only; its drawing is never offered back (D10)', async () => {
    const { t, mod, lake, bay } = await cornerBay();
    await reimport(t, lakeAt(APPLIED));
    const [task] = await openRefit(t, bay);
    const taskId = task?._id as Id<'corpusTasks'>;
    const can = await t.run(async (ctx) =>
      corpusCan(
        ctx,
        (await ctx.db.get(mod.id)) as Doc<'profiles'>,
        (await ctx.db.get(taskId)) as Doc<'corpusTasks'>,
        await ctx.db.get(lake),
      ),
    );
    expect(can).toEqual({ keepRefit: null });
    await expect(
      mod.as.mutation(api.corpusRefits.settleRefit, { taskId, take: 'drawn' }),
    ).rejects.toThrow(REFIT_NOT_OFFERED.keepAsDrawn);
    const before = await bayOf(t, bay);
    const { actionId } = await mod.as.mutation(api.corpusRefits.settleRefit, {
      taskId,
      take: 'refit',
    });
    const after = await bayOf(t, bay);
    expect(after.polygon).toEqual(before.polygon);
    expect(after.mouthReview).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(taskId)))?.decision).toBe('refit_taken');
    await mod.as.mutation(api.undo.run, { actionId });
    expect((await bayOf(t, bay)).mouthReview?.outcome).toBe('refitted');
    await settledState(t, bay);
  });

  test('a stale mouth keeps its trimmed outline by dropping the mouth ↔ undo puts the mouth back', async () => {
    const t = harness();
    const mod = await person(t, 'mod', 'moderator');
    await reimport(t, lakeAt(-72.5), 'campaign-base');
    const lake = (await t.run((ctx) => ctx.db.query('waterBodies').first())) as Doc<'waterBodies'>;
    const mouth = {
      a: { lat: 44.2, lng: -73.5 },
      b: { lat: 44.0, lng: -73.3 },
      side: { lat: 44.01, lng: -73.49 },
      sagittaM: 0,
    };
    const { subAreaId: bay } = await mod.as.mutation(api.subAreas.createFromChord, {
      waterBodyId: lake._id,
      name: 'West Bay',
      mouth,
    });
    await reimport(t, {
      type: 'Polygon',
      coordinates: [
        rect(-73.52, 44.02, -72.5, 45.0).coordinates[0] as number[][],
        rect(-73.502, 44.198, -73.498, 44.202).coordinates[0] as number[][],
      ],
    });
    const [task] = await openRefit(t, bay);
    const taskId = task?._id as Id<'corpusTasks'>;
    await expect(
      mod.as.mutation(api.corpusRefits.settleRefit, { taskId, take: 'refit' }),
    ).rejects.toThrow(REFIT_NOT_OFFERED.takeRefit);
    const { actionId } = await mod.as.mutation(api.corpusRefits.settleRefit, {
      taskId,
      take: 'reclip',
    });
    const after = await bayOf(t, bay);
    expect(after.mouth).toBeUndefined();
    expect(after.mouthStale).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(taskId)))?.decision).toBe('reclip_kept');
    await mod.as.mutation(api.undo.run, { actionId });
    const back = await bayOf(t, bay);
    expect(back.mouth).toEqual(mouth);
    expect(back.mouthStale).toMatch(/no longer fits/);
    expect((await t.run((ctx) => ctx.db.get(taskId)))?.status).toBe('open');
    await settledState(t, bay);
  });

  test('a review with no side row offers *Keep as it is*, which clears it', async () => {
    const { t, mod, bay } = await cornerBay();
    await t.run(async (ctx) => {
      await ctx.db.patch(bay, {
        mouthReview: { outcome: 'kept', note: 'from before the side table' },
      });
    });
    await t.mutation(internal.corpusTaskJobs.syncBayOne, { subAreaId: bay });
    const [task] = await openRefit(t, bay);
    const taskId = task?._id as Id<'corpusTasks'>;
    await expect(
      mod.as.mutation(api.corpusRefits.settleRefit, { taskId, take: 'refit' }),
    ).rejects.toThrow(REFIT_NOT_OFFERED.takeRefit);
    await mod.as.mutation(api.corpusRefits.settleRefit, { taskId, take: 'asIs' });
    expect((await bayOf(t, bay)).mouthReview).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(taskId)))?.decision).toBe('kept_as_drawn');
    await settledState(t, bay);
  });

  test('a held-back review whose side row lost its re-fit can’t take it', async () => {
    const { t, mod, taskId, row } = await heldBack();
    await t.run((ctx) => ctx.db.patch(row._id, { notKept: undefined }));
    await expect(
      mod.as.mutation(api.corpusRefits.settleRefit, { taskId, take: 'refit' }),
    ).rejects.toThrow(NO_REFIT_RECORDED);
  });

  test('overtaken: the bay delisted, redrawn or settled since; a member refused first', async () => {
    const { mod, member, bay, taskId } = await heldBack();
    await expect(
      member.as.mutation(api.corpusRefits.settleRefit, { taskId, take: 'drawn' }),
    ).rejects.toThrow(/requires moderator/i);
    // Settled in another tab: the lock says who.
    await mod.as.mutation(api.corpusRefits.settleRefit, { taskId, take: 'drawn' });
    await expect(
      mod.as.mutation(api.corpusRefits.settleRefit, { taskId, take: 'refit' }),
    ).rejects.toThrow(/Decided by mod Test-Person · kept as drawn/);
    // A bay delisted since: its task left with it.
    const w = await heldBack();
    await w.mod.as.mutation(api.subAreas.remove, { subAreaId: w.bay });
    await expect(
      w.mod.as.mutation(api.corpusRefits.settleRefit, { taskId: w.taskId, take: 'drawn' }),
    ).rejects.toThrow(TASK_LEFT.removed);
    void bay;
  });

  test('the rung answers a bay whose question was answered or delisted under an open task', async () => {
    const { t, mod, lake, bay, taskId } = await heldBack();
    const canNow = () =>
      t.run(async (ctx) =>
        corpusCan(
          ctx,
          (await ctx.db.get(mod.id)) as Doc<'profiles'>,
          (await ctx.db.get(taskId)) as Doc<'corpusTasks'>,
          await ctx.db.get(lake),
        ),
      );
    expect(await canNow()).toEqual({ takeRefit: null, keepAsDrawn: null });
    // Drift a hook didn't write: the review cleared under an open task.
    await t.run((ctx) => ctx.db.patch(bay, { mouthReview: undefined }));
    expect(new Set(Object.values(await canNow()))).toEqual(new Set([BAY_ANSWERED]));
    await t.run((ctx) => ctx.db.patch(bay, { removedAt: Date.now() }));
    expect(new Set(Object.values(await canNow()))).toEqual(new Set([BAY_REMOVED]));
  });

  test('an undo refused once a later review asks, or once the lake’s shore moved quietly', async () => {
    const { t, mod, bay, taskId } = await heldBack();
    const { actionId } = await mod.as.mutation(api.corpusRefits.settleRefit, {
      taskId,
      take: 'refit',
    });
    // The shore moves 0.05° further out: the re-fit (now the bay) is followed quietly, no review.
    await reimport(t, lakeAt(-72.25), 'campaign-2026-12-01');
    expect((await bayOf(t, bay)).mouthReview).toBeUndefined();
    await expect(mod.as.mutation(api.undo.run, { actionId })).rejects.toThrow(REFIT_SHORE_MOVED);
    const w = await heldBack();
    const drawn = await w.mod.as.mutation(api.corpusRefits.settleRefit, {
      taskId: w.taskId,
      take: 'drawn',
    });
    await reimport(w.t, lakeAt(-72.2), 'campaign-2026-12-01');
    expect((await bayOf(w.t, w.bay)).mouthReview?.outcome).toBe('kept');
    await expect(w.mod.as.mutation(api.undo.run, { actionId: drawn.actionId })).rejects.toThrow(
      REFIT_ASKED_AGAIN,
    );
  });

  test('the rule versus the write: each verb, each review, moderator and admin', async () => {
    for (const [shore, offered] of [
      [HELD_BACK, ['takeRefit', 'keepAsDrawn']],
      [APPLIED, ['keepRefit']],
    ] as const) {
      for (const role of ['moderator', 'admin'] as const) {
        for (const take of ['refit', 'drawn', 'reclip', 'asIs'] as const) {
          const w = await cornerBay();
          const who = role === 'admin' ? w.admin : w.mod;
          await reimport(w.t, lakeAt(shore));
          const [task] = await openRefit(w.t, w.bay);
          const taskId = task?._id as Id<'corpusTasks'>;
          const can = await w.t.run(async (ctx) =>
            corpusCan(
              ctx,
              (await ctx.db.get(who.id)) as Doc<'profiles'>,
              (await ctx.db.get(taskId)) as Doc<'corpusTasks'>,
              await ctx.db.get(w.lake),
            ),
          );
          expect(Object.keys(can).sort()).toEqual([...offered].sort());
          const verb =
            take === 'refit'
              ? shore === APPLIED
                ? 'keepRefit'
                : 'takeRefit'
              : take === 'drawn'
                ? 'keepAsDrawn'
                : take === 'reclip'
                  ? 'keepReclip'
                  : 'keepAsIs';
          const write = who.as.mutation(api.corpusRefits.settleRefit, { taskId, take });
          if ((offered as readonly string[]).includes(verb)) {
            expect(can[verb]).toBeNull();
            await expect(write).resolves.toMatchObject({ taskId });
          } else {
            await expect(write).rejects.toThrow(
              REFIT_NOT_OFFERED[verb as keyof typeof REFIT_NOT_OFFERED],
            );
          }
        }
      }
    }
  }, 120_000);
});

describe('end to end through the lane: list → item → take → undo (B01-7c integration)', () => {
  test('a held-back re-fit is listed, opens by its bay, is taken, and its undo reopens the same task', async () => {
    const { t, mod, bay, drawn } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    // The list: one row in Re-fit held back, its sentence the board's, both chords drawn.
    const page = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'chordRefits',
      tab: 'heldBack',
    });
    const row = taskRowOf(page.rows[0]);
    if (row?.lane !== 'chordRefits') throw new Error('expected a re-fit row');
    expect(row.bay.id).toBe(bay);
    expect(row.chords.refit).not.toBeNull();
    // The item, opened by the bay's ref (the Body console's and the audit feed's way in).
    const { item } = await mod.as.query(api.corpusTasks.item, { ref: subAreaRef(bay) });
    const it = taskLaneItemOf(item);
    if (it?.lane !== 'chordRefits') throw new Error('expected a re-fit item');
    expect(it.taskId).toBe(row.taskId);
    expect(it.can).toEqual({ takeRefit: null, keepAsDrawn: null });
    expect(it.holds.drawn).not.toBeNull();
    // Take the re-fit: decided, gone from the open list, in the decided tab with its words.
    const taken = await mod.as.mutation(api.corpusRefits.settleRefit, {
      taskId: it.taskId,
      take: 'refit',
    });
    expect(
      (await mod.as.query(api.corpusTasks.listPage, { lane: 'chordRefits' })).rows,
    ).toHaveLength(0);
    const decidedTab = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'chordRefits',
      tab: 'decided',
    });
    expect(taskRowOf(decidedTab.rows[0])?.decided).toMatchObject({ decision: 'refit_taken' });
    // Undo: the same task, open again, its bay as drawn, the item offering both again.
    await mod.as.mutation(api.undo.run, { actionId: taken.actionId });
    const again = await mod.as.query(api.corpusTasks.listPage, { lane: 'chordRefits' });
    expect(again.rows.map((r) => taskRowOf(r)?.taskId)).toEqual([it.taskId]);
    expect((await bayOf(t, bay)).polygon).toEqual(drawn.polygon);
    const reopened = taskLaneItemOf(
      (await mod.as.query(api.corpusTasks.item, { ref: it.taskId })).item,
    );
    expect(reopened?.can).toEqual({ takeRefit: null, keepAsDrawn: null });
    await settledState(t, bay);
  });
});

describe('a Body console redraw decides the re-fit (GR24)', () => {
  test('a free-drawn redraw decides it `redrawn`; its undo puts the question back and reopens the task', async () => {
    const { t, mod, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const [task] = await openRefit(t, bay);
    const before = await bayOf(t, bay);
    const redrawnId = await mod.as.mutation(api.subAreas.redraw, {
      subAreaId: bay,
      polygon: rect(-72.62, 44.0, -72.5, 44.1),
    });
    expect(redrawnId).toBe(bay);
    const redrawRow = await t.run(
      async (ctx) =>
        (
          await ctx.db
            .query('moderationActions')
            .withIndex('by_target', (q) =>
              q.eq('targetType', 'waterBodySubArea').eq('targetId', bay),
            )
            .order('desc')
            .first()
        )?._id as Id<'moderationActions'>,
    );
    const decided = await t.run((ctx) => ctx.db.get(task?._id as Id<'corpusTasks'>));
    expect(decided).toMatchObject({
      status: 'decided',
      decision: 'redrawn',
      decisionActionId: redrawRow,
    });
    expect((await bayOf(t, bay)).mouth).toBeUndefined();
    await mod.as.mutation(api.undo.run, { actionId: redrawRow });
    const back = await bayOf(t, bay);
    expect(back.mouthReview).toEqual(before.mouthReview);
    expect(back.mouth).toEqual(before.mouth);
    const reopened = await openRefit(t, bay);
    expect(reopened.map((x) => x._id)).toEqual([task?._id]);
    expect((await sideRowOf(t, bay))[0]?.settledAt).toBeUndefined();
    await settledState(t, bay);
  });

  test('a redraw of a bay asking nothing decides nothing', async () => {
    const { t, mod, bay } = await cornerBay();
    await mod.as.mutation(api.subAreas.redraw, {
      subAreaId: bay,
      polygon: rect(-72.62, 44.0, -72.5, 44.1),
    });
    expect(await refitTasks(t, bay)).toEqual([]);
  });
});

describe('the reads (GR25)', () => {
  test('a held-back row: both outlines simplified, the chord as drawn, the figures and the age', async () => {
    const { t, mod, bay, drawn } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const [row] = await sideRowOf(t, bay);
    const page = await mod.as.query(api.corpusTasks.listPage, { lane: 'chordRefits' });
    const r = taskRowOf(page.rows[0]);
    if (r?.lane !== 'chordRefits') throw new Error('expected a re-fit row');
    expect(r).toMatchObject({
      bay: { id: bay, name: 'Corner Bay' },
      lake: 'Lake Champlain',
      outcome: 'kept',
      facet: 'heldBack',
      areaRatio: row?.areaRatio,
      overlap: row?.overlap,
      cause: { kind: 'campaign', at: row?.at, campaignId: 'campaign-2026-10-12' },
      since: row?.at,
    });
    expect(r.drawn?.[0]).toEqual((drawn.polygon as Polygon).coordinates[0]);
    expect(r.refit?.[0]?.length).toBeLessThanOrEqual(REFIT_RING_MAX_POINTS);
    expect(r.chords.drawn).toEqual([CORNER.a, CORNER.b]);
    // The re-snapped ends are the side row's, so the row draws both chords without the lake.
    expect(row?.refitMouth).toBeDefined();
    expect(r.chords.refit).toEqual([row?.refitMouth?.a, row?.refitMouth?.b]);
    expect(r.chords.refit?.[0]?.lng).toBeCloseTo(HELD_BACK, 6);
    expect(r.can).toEqual({ takeRefit: null, keepAsDrawn: null });
    // The tab's facet filters it in, the other out.
    for (const facet of CORPUS_TASK_FACETS.chordRefits) {
      const tab = await mod.as.query(api.corpusTasks.listPage, { lane: 'chordRefits', tab: facet });
      expect(tab.rows).toHaveLength(facet === 'heldBack' ? 1 : 0);
    }
  });

  test('a held-back item: both outlines whole, the old shore, the mouth’s move and re-snapped chord, who drew it, what each holds', async () => {
    const { t, mod, bay, drawn } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const [row] = await sideRowOf(t, bay);
    const lake = (await t.run((ctx) => ctx.db.query('waterBodies').first())) as Doc<'waterBodies'>;
    // Fifty-five landmarks inside the corner and three outside it, past the item's cap.
    await t.run(async (ctx) => {
      for (let i = 0; i < 58; i++) {
        const inside = i < 55;
        await ctx.db.insert('bodyLandmarks', {
          waterBodyId: lake._id,
          kind: 'point',
          name: `Mark ${i}`,
          point: inside ? { lat: 44.02, lng: -72.52 - i * 1e-4 } : { lat: 44.9, lng: -73.4 },
          source: 'moderator',
          externalIds: [],
          aliases: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      }
    });
    const { item } = await mod.as.query(api.corpusTasks.item, { ref: subAreaRef(bay) });
    const it = taskLaneItemOf(item);
    if (it?.lane !== 'chordRefits') throw new Error('expected a re-fit item');
    expect(it.drawnOutline).toEqual((drawn.polygon as Polygon).coordinates);
    expect(it.refitOutline?.[0]?.length).toBe(
      (row?.notKept as unknown as Polygon | undefined)?.coordinates[0]?.length,
    );
    expect(it.shoreBefore?.length).toBeGreaterThan(0);
    expect(it.mouthMoved).toEqual(row?.mouthMoved);
    // The east end re-snapped onto the moved shore.
    expect(it.chords.refit?.[0]?.lng).toBeCloseTo(HELD_BACK, 6);
    expect(it.drew).toMatchObject({ by: { userId: mod.id } });
    // With their photo.
    await t.run((ctx) => ctx.db.patch(mod.id, { profileImageUrl: 'https://img.test/mod' }));
    const again = taskLaneItemOf(
      (await mod.as.query(api.corpusTasks.item, { ref: subAreaRef(bay) })).item,
    );
    expect(again?.lane === 'chordRefits' && again.drew?.by?.profileImageUrl).toBe(
      'https://img.test/mod',
    );
    const drawnHolds = it.holds.drawn;
    if (drawnHolds === null) throw new Error('expected the drawing’s holds');
    expect(drawnHolds.landmarks).toEqual({ count: 50, capped: true });
    expect(it.holds.refit?.landmarks).toEqual({ count: 50, capped: true });
    expect(drawnHolds.acres).toBeGreaterThan(0);
    expect(it.holds.refit?.acres).toBeGreaterThan(drawnHolds.acres * 1.5);
    expect(drawnHolds.reports).toEqual({ count: 0, capped: false });
    expect(HOLDS_SCAN).toBeGreaterThan(50);
  });

  test('an applied row and a stale row; a review with no side row reads every figure as not recorded', async () => {
    const { t, mod, bay, drawn } = await cornerBay();
    await reimport(t, lakeAt(APPLIED));
    const page = await mod.as.query(api.corpusTasks.listPage, { lane: 'chordRefits' });
    const r = taskRowOf(page.rows[0]);
    if (r?.lane !== 'chordRefits') throw new Error('expected a re-fit row');
    expect(r.outcome).toBe('refitted');
    expect(r.drawn?.[0]).toEqual((drawn.polygon as Polygon).coordinates[0]);
    // The re-fit is the bay now.
    const now = await bayOf(t, bay);
    expect(r.refit?.[0]).toEqual((now.polygon as Polygon).coordinates[0]);
    // A review the side table never saw.
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query('subAreaRefits')
        .withIndex('by_sub_area', (q) => q.eq('subAreaId', bay))
        .first();
      if (row) await ctx.db.delete(row._id);
    });
    const { item } = await mod.as.query(api.corpusTasks.item, { ref: subAreaRef(bay) });
    const it = taskLaneItemOf(item);
    if (it?.lane !== 'chordRefits') throw new Error('expected a re-fit item');
    expect(it).toMatchObject({
      areaRatio: null,
      overlap: null,
      cause: null,
      mouthMoved: null,
      shoreBefore: null,
      drawn: null,
      drawnOutline: null,
    });
    expect(it.chords.refit).toBeNull();
    expect(it.refitOutline).not.toBeNull();
    // The drawing was never recorded: its holds are absent, never zero acres.
    expect(it.holds.drawn).toBeNull();
    expect(it.holds.refit?.acres).toBeGreaterThan(0);
    expect(it.can).toEqual({ keepAsIs: null });
  });

  test('a decided item draws the outlines the answer replaced, and the lock', async () => {
    const { t, mod, bay, drawn } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const [task] = await openRefit(t, bay);
    const [row] = await sideRowOf(t, bay);
    await mod.as.mutation(api.corpusRefits.settleRefit, {
      taskId: task?._id as Id<'corpusTasks'>,
      take: 'refit',
    });
    const { item } = await mod.as.query(api.corpusTasks.item, { ref: subAreaRef(bay) });
    const it = taskLaneItemOf(item);
    if (it?.lane !== 'chordRefits') throw new Error('expected a re-fit item');
    expect(it.outcome).toBe('kept');
    expect(it.drawnOutline).toEqual((drawn.polygon as Polygon).coordinates);
    expect(it.refitOutline).toEqual((row?.notKept as unknown as Polygon | undefined)?.coordinates);
    expect(it.decided).toMatchObject({ decision: 'refit_taken', byMe: true });
    expect(Object.values(it.can).every((x) => typeof x === 'string')).toBe(true);
  });

  test('a decided item keeps its own review once a later one replaced the side row', async () => {
    const { t, mod, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const [task] = await openRefit(t, bay);
    const taskId = task?._id as Id<'corpusTasks'>;
    await mod.as.mutation(api.corpusRefits.settleRefit, { taskId, take: 'drawn' });
    // A day later the shore moves in: the kept drawing no longer fits, a re-fit is applied — a new
    // review, whose side row replaces the settled one.
    vi.advanceTimersByTime(86_400_000);
    await reimport(t, lakeAt(APPLIED), 'campaign-2026-11-01');
    expect((await sideRowOf(t, bay))[0]?.outcome).toBe('refitted');
    const { item } = await mod.as.query(api.corpusTasks.item, { ref: taskId });
    const it = taskLaneItemOf(item);
    if (it?.lane !== 'chordRefits') throw new Error('expected a re-fit item');
    // The decided task was a held-back review: never redrawn as the later review's.
    expect(it.outcome).toBe('kept');
    expect(it.cause).toBeNull();
    expect(it.refitOutline).toBeNull();
    expect(it.drawnOutline).not.toBeNull();
  });

  test('a bay’s ref opens its newest decision, however many it has', async () => {
    const { t, mod, bay } = await cornerBay();
    // Six decided re-fits on the bay's key, the newest decided last; a seventh would be the open one.
    const ids = await t.run(async (ctx) => {
      const lake = (await ctx.db.get(bay))?.waterBodyId as Id<'waterBodies'>;
      const out: Id<'corpusTasks'>[] = [];
      for (let i = 0; i < 6; i++) {
        out.push(
          await ctx.db.insert('corpusTasks', {
            key: refitTaskKeyOf(bay),
            kind: 'refit',
            lane: 'chordRefits',
            facet: 'heldBack',
            rankKey: i,
            searchText: 'corner bay',
            status: 'decided',
            filedAt: 1_000 + i,
            waterBodyId: lake,
            subjectId: bay,
            refreshedAt: 1_000 + i,
            decidedAt: 2_000 + i,
            decidedByUserId: mod.id,
            decision: 'kept_as_drawn',
          }),
        );
      }
      return out;
    });
    const { item } = await mod.as.query(api.corpusTasks.item, { ref: subAreaRef(bay) });
    const it = taskLaneItemOf(item);
    expect(it?.taskId).toBe(ids[5]);
  });
});

describe('the backfill and the repair', () => {
  test('the backfill’s re-fit phases file a review written before the hooks', async () => {
    const { t, bay } = await cornerBay();
    await t.run((ctx) => ctx.db.patch(bay, { mouthReview: { outcome: 'kept', note: 'old' } }));
    expect(await refitTasks(t, bay)).toEqual([]);
    await t.mutation(internal.corpusTaskJobs.backfill, { restart: true });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await openRefit(t, bay)).toHaveLength(1);
    await settledState(t, bay);
  });

  test('the backfill walks a stale mouth by its lower-bounded index, never every bay', async () => {
    const { t, bay } = await cornerBay();
    await t.run((ctx) => ctx.db.patch(bay, { mouthStale: 'The shoreline moved, and …' }));
    await t.mutation(internal.corpusTaskJobs.backfill, { restart: true });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await openRefit(t, bay)).map((x) => x.facet)).toEqual(['appliedUnseen']);
  });

  test('the repair finds a re-fit open with no question (dry), then leaves it; and recounts the lane', async () => {
    const { t, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    await t.run((ctx) => ctx.db.patch(bay, { mouthReview: undefined }));
    expect(await t.run((ctx) => bayTaskDrift(ctx, bay))).toEqual(['task_without_question']);
    const dry = await t.mutation(internal.corpusTaskJobs.repair, { dryRun: true });
    expect(dry.drift.task_without_question).toBe(1);
    expect(await openRefit(t, bay)).toHaveLength(1);
    await t.mutation(internal.corpusTaskJobs.repair, {});
    expect(await openRefit(t, bay)).toEqual([]);
    // A count row knocked off its tally is put back by the repair's count check.
    await t.run(async (ctx) => {
      await ctx.db.insert('corpusTaskCounts', { key: 'open:chordRefits:heldBack', count: 3 });
    });
    await t.mutation(internal.corpusTaskJobs.repair, {});
    expect(await t.run((ctx) => laneCountDrift(ctx, 'chordRefits'))).toEqual([]);
  });

  test('the repair’s lap finds a review with no task; a re-homed lake is fixed by the bay’s plan', async () => {
    const { t, bay } = await cornerBay();
    await t.run((ctx) => ctx.db.patch(bay, { mouthReview: { outcome: 'refitted', note: 'old' } }));
    expect(await t.run((ctx) => bayTaskDrift(ctx, bay))).toEqual(['question_without_task']);
    for (let pass = 0; pass < 12 && (await openRefit(t, bay)).length === 0; pass++) {
      await t.mutation(internal.corpusTaskJobs.repair, {});
    }
    expect(await openRefit(t, bay)).toHaveLength(1);
    const plan = await t.run((ctx) => planSubAreaTask(ctx, bay));
    expect(plan).toEqual({ leave: [], refresh: null, file: null });
  });
});

describe('a bay’s rename (GR17: a re-fit is found by its bay’s names)', () => {
  test('a bay under review renamed: its task’s search text follows; a bay asking nothing reads nothing', async () => {
    const { t, mod, bay } = await cornerBay();
    await mod.as.mutation(api.subAreas.rename, { subAreaId: bay, name: 'Hollow Cove' });
    expect(await refitTasks(t, bay)).toEqual([]);
    await reimport(t, lakeAt(HELD_BACK));
    await mod.as.mutation(api.subAreas.rename, { subAreaId: bay, name: 'Echo Cove' });
    const [task] = await openRefit(t, bay);
    expect(task?.searchText).toBe('Echo Cove');
    await settledState(t, bay);
  });
});

describe('the side row through a merge and its unmerge, and a review asked again', () => {
  /** The second lake (`way/2`) with its east shore at `maxLng`, the merges' survivor. */
  async function survivorAt(t: T, maxLng: number) {
    await reimport(t, lakeAt(maxLng), 'campaign-base', 'way/2');
    return (await t.run((ctx) =>
      ctx.db
        .query('waterBodies')
        .withIndex('by_external_id', (q) => q.eq('source', 'osm').eq('externalId', 'way/2'))
        .first(),
    )) as Doc<'waterBodies'>;
  }
  const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

  test('an unmerge puts back the side row its merge replaced', async () => {
    const { t, mod, lake, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const [before] = await sideRowOf(t, bay);
    expect(before).toMatchObject({ outcome: 'kept', cause: 'campaign', waterBodyId: lake });
    // A survivor whose shore is further out again: the merge asks `kept` against it.
    const survivor = await survivorAt(t, -72.25);
    const merged = await mod.as.mutation(api.waterBodies.merge, {
      survivorId: survivor._id,
      loserId: lake,
    });
    await drain(t);
    expect((await sideRowOf(t, bay))[0]).toMatchObject({
      cause: 'merge',
      waterBodyId: survivor._id,
    });
    await mod.as.mutation(api.undo.run, { actionId: merged.actionId, reason: 'Not the same' });
    await drain(t);
    const back = await bayOf(t, bay);
    expect(back.waterBodyId).toBe(lake);
    expect(back.mouthReview?.outcome).toBe('kept');
    const rows = await sideRowOf(t, bay);
    expect(rows).toHaveLength(1);
    const { _id: _a, _creationTime: _b, ...wanted } = before as Doc<'subAreaRefits'>;
    const { _id: _c, _creationTime: _d, ...got } = rows[0] as Doc<'subAreaRefits'>;
    expect(got).toEqual(wanted);
    // The review the unmerge put back reads as its own again: *Take the re-fit* offered.
    const read = await t.run((ctx) => currentRefitRow(ctx, back));
    expect(read?._id).toBe(rows[0]?._id);
    await settledState(t, bay);
  });

  test('a review written since on a field the merge didn’t touch keeps its own row through the unmerge', async () => {
    const { t, mod, lake, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const survivor = await survivorAt(t, -72.25);
    const merged = await mod.as.mutation(api.waterBodies.merge, {
      survivorId: survivor._id,
      loserId: lake,
    });
    await drain(t);
    // A campaign on the survivor leaves the mouth stale: an islet at its south end, the south shore
    // moved off it. The outline and the mouth stay as the merge left them.
    const stale: Polygon = {
      type: 'Polygon',
      coordinates: [
        rect(-73.5, 43.98, -72.25, 45.0).coordinates[0] as Position[],
        rect(-72.702, 43.998, -72.698, 44.002).coordinates[0] as Position[],
      ],
    };
    await reimport(t, stale, 'campaign-2026-11-01', 'way/2');
    const asked = await bayOf(t, bay);
    expect(asked.mouthStale).toBeDefined();
    const [own] = await sideRowOf(t, bay);
    expect(own).toMatchObject({ outcome: 'stale', cause: 'campaign' });
    await mod.as.mutation(api.undo.run, { actionId: merged.actionId, reason: 'Not the same' });
    await drain(t);
    const back = await bayOf(t, bay);
    expect(back.waterBodyId).toBe(lake);
    expect(back.mouthStale).toBe(asked.mouthStale);
    // The stale question keeps the row it was asked with, never the held-back one from before the merge.
    const rows = await sideRowOf(t, bay);
    expect(rows).toHaveLength(1);
    expect(rows[0]?._id).toBe(own?._id);
    expect(rows[0]).toMatchObject({ outcome: 'stale', cause: 'campaign' });
  });

  test('a merge asking a survivor’s own bay the same question keeps its record (no merge row to undo)', async () => {
    const { t, mod, lake, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const [own] = await sideRowOf(t, bay);
    // A loser beside it: the lake survives, its shore unchanged, and its bay is re-clipped against it.
    await reimport(t, rect(-73.5, 44.0, -72.6, 45.0), 'campaign-base', 'way/2');
    const loser = (await t.run((ctx) =>
      ctx.db
        .query('waterBodies')
        .withIndex('by_external_id', (q) => q.eq('source', 'osm').eq('externalId', 'way/2'))
        .first(),
    )) as Doc<'waterBodies'>;
    await mod.as.mutation(api.waterBodies.merge, { survivorId: lake, loserId: loser._id });
    await drain(t);
    const rows = await sideRowOf(t, bay);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual(own);
  });

  test('the put-back inserts a row the bay lost and deletes a twin', async () => {
    const { t, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const [own] = (await sideRowOf(t, bay)) as Doc<'subAreaRefits'>[];
    const { _id, _creationTime, ...fields } = own as Doc<'subAreaRefits'>;
    await t.run(async (ctx) => {
      await ctx.db.delete(_id);
      await putBackRefitRow(ctx, bay, fields);
    });
    expect((await sideRowOf(t, bay)).map(({ _id: _a, _creationTime: _b, ...f }) => f)).toEqual([
      fields,
    ]);
    await t.run(async (ctx) => {
      await ctx.db.insert('subAreaRefits', { ...fields, at: fields.at + 1 });
      await putBackRefitRow(ctx, bay, { ...fields, outcome: 'refitted' });
    });
    const after = await sideRowOf(t, bay);
    expect(after).toHaveLength(1);
    expect(after[0]?.outcome).toBe('refitted');
    await t.run((ctx) => putBackRefitRow(ctx, bay, null));
    expect(await sideRowOf(t, bay)).toEqual([]);
  });

  test('a bay put back with its row costs no more than the unmerge page reserves for it', async () => {
    const { t, mod, lake, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const survivor = await survivorAt(t, -72.25);
    const merged = await mod.as.mutation(api.waterBodies.merge, {
      survivorId: survivor._id,
      loserId: lake,
    });
    await drain(t);
    const cs = (await t.run((ctx) =>
      readSnapshot<MergeChangeSet>(ctx, merged.actionId),
    )) as MergeChangeSet;
    const S = UNMERGE_ROW_STEPS;
    const after = (cs.rowsAfter ?? []).find((r) => r.id === bay) as MergeRowAfter;
    const refitRow = S.refitRowBeforeOf(cs, after);
    expect(refitRow?.row).toMatchObject({ cause: 'campaign', waterBodyId: lake });
    const axes = [
      'bytesRead',
      'documentsRead',
      'databaseQueries',
      'documentsWritten',
      'bytesWritten',
    ] as const;
    const spent = await t.run(async (ctx) => {
      const at = async () => {
        const m = await ctx.meta.getTransactionMetrics();
        return axes.map((k) => m[k].used);
      };
      let used: number[] = [];
      await inboxBatch(ctx, async () => {
        const before = await at();
        expect(await S.fieldsBack(ctx, after, S.beforeOf(cs, after), refitRow)).toBe(true);
        used = (await at()).map((n, i) => n - (before[i] as number));
      });
      return used;
    });
    for (const [i, k] of axes.entries()) {
      expect(spent[i], k).toBeLessThanOrEqual(S.BAY_REFIT_ROW_COST[k]);
    }
    expect((await sideRowOf(t, bay))[0]).toMatchObject({ cause: 'campaign', waterBodyId: lake });
  });

  test('the merge’s weight estimate charges a chord bay’s side row at the row’s own size', async () => {
    const { t, lake, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const survivor = await survivorAt(t, -72.25);
    const weigh = () =>
      t.run(async (ctx) => {
        const loser = (await ctx.db.get(lake)) as Doc<'waterBodies'>;
        return (await mergeLoadOf(ctx, loser, survivor)).cost;
      });
    const [row] = (await sideRowOf(t, bay)) as Doc<'subAreaRefits'>[];
    const withRow = await weigh();
    await t.run((ctx) => ctx.db.delete((row as Doc<'subAreaRefits'>)._id));
    const without = await weigh();
    const charged = refitRowCost(row as unknown as Record<string, unknown>);
    expect(withRow.bytesRead - without.bytesRead).toBe(charged.bytesRead);
    expect(withRow.bytesWritten - without.bytesWritten).toBe(charged.bytesWritten);
    expect(charged.bytesRead).toBeGreaterThan(0);
  });

  test('a row left by an undone merge never reads as a later review of the same outcome', async () => {
    const { t, mod, lake, bay } = await cornerBay();
    // Applied unseen on the lake: a `refitted` review, its row the campaign's.
    await reimport(t, lakeAt(APPLIED));
    const [own] = await sideRowOf(t, bay);
    // A survivor 0.05° further in: the merge re-fits the bay again and writes its own `refitted` row.
    const survivor = await survivorAt(t, -72.65);
    const first = await mod.as.mutation(api.waterBodies.merge, {
      survivorId: survivor._id,
      loserId: lake,
    });
    await drain(t);
    expect((await sideRowOf(t, bay))[0]).toMatchObject({ outcome: 'refitted', cause: 'merge' });
    await mod.as.mutation(api.undo.run, { actionId: first.actionId, reason: 'Not the same' });
    await drain(t);
    // The survivor's shore moves to the lake's, so a second merge carries the bay over and asks
    // nothing new: the bay's review is still the campaign's.
    await reimport(t, lakeAt(APPLIED), 'campaign-2026-11-01', 'way/2');
    await mod.as.mutation(api.waterBodies.merge, { survivorId: survivor._id, loserId: lake });
    await drain(t);
    const now = await bayOf(t, bay);
    expect(now).toMatchObject({ waterBodyId: survivor._id, mouthReview: { outcome: 'refitted' } });
    // The undone merge's figures never stand for it: the row is the campaign's own.
    const [row] = await sideRowOf(t, bay);
    expect(row).toMatchObject({ cause: 'campaign', campaignId: own?.campaignId, at: own?.at });
    const read = await t.run((ctx) => currentRefitRow(ctx, now));
    expect(read?.cause).not.toBe('merge');
    await settledState(t, bay);
  });

  test('a review asked again whose only change is nested (the old shore) rewrites its row', async () => {
    const { t, bay } = await cornerBay();
    await reimport(t, lakeAt(HELD_BACK));
    const [before] = await sideRowOf(t, bay);
    // The same campaign sent again with a small island near the bay, outside its re-fit's water: the
    // re-fit, its figures, the mouth's move and the campaign are as before; the shore it moved from is
    // the held-back one now, not the drawn one.
    const island: Polygon = {
      type: 'Polygon',
      coordinates: [
        lakeAt(HELD_BACK).coordinates[0] as Position[],
        [
          [-72.9, 44.4],
          [-72.9, 44.405],
          [-72.89, 44.405],
          [-72.89, 44.4],
          [-72.9, 44.4],
        ],
      ],
    };
    await reimport(t, island);
    const [row, ...more] = await sideRowOf(t, bay);
    expect(more).toEqual([]);
    expect(row).toMatchObject({
      outcome: 'kept',
      campaignId: before?.campaignId,
      areaRatio: before?.areaRatio,
      overlap: before?.overlap,
      notKept: before?.notKept,
    });
    expect(row?.shoreBefore).not.toEqual(before?.shoreBefore);
    expect(JSON.stringify(row?.shoreBefore)).toContain(`[${HELD_BACK},`);
  });
});
