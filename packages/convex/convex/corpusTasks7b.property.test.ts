/**
 * **The one writer across both 7b lanes, under random histories** (B01-7b, D320–D323, D329). The
 * pair property (`corpusPairs.property.test.ts`) drives the Duplicates lane alone over three catalog
 * records; this one drives what it leaves out, in one small world where the lanes meet: an orphan
 * bay half inside a lake, a second touching its shore, a pond the lake can be paired with, and a
 * skater's drawing over the lake. The steps:
 *
 * - the four bay verbs (*Make a bay*, *Demote to landmark*, *Not a bay*, *Fold into …*) and their
 *   undos, an existing bay drawn on the lake, the fold's child renamed after (the unmerge leaves it);
 * - campaigns re-sending each body with its reason asserted or dropped and `duplicateOf` naming the
 *   partner, nothing, a body merged away (the folded bay), the body itself, or the touching bay;
 * - the reconciliation's flag; the drawing's one-sided flag, its real approve and reject, and their
 *   undo (back to review); *Keep A* / *Keep B* / *Not duplicates* / *Looks right* and their undos;
 * - remove and restore.
 *
 * After every step: at most one open task per key; no open task on a body merged away or removed
 * (either side of a pair); every live pair has its one task and a body's `duplicate-candidate` its
 * one solo task otherwise; a live orphan bay its one task; an undo that succeeds reopens the task its
 * decision decided rather than filing a twin; every count row equals its tally; the repair finds
 * nothing. `CORPUS_PROPERTY_RUNS` scales the runs.
 */

import {
  polygonBBox,
  primaryReviewReason,
  REVIEW_REASONS,
  type ReviewReason,
  representativePoint,
  surfaceAreaSqM,
  type WaterBodyClass,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { drawnNow } from './corpusDrawn.testing';
import { rebuildBodyLibrary } from './lib/bodyLibrary';
import { refreshBodyNames } from './lib/bodyNames';
import type { ShapeSource } from './lib/bodyShapes';
import { syncWaterBodyCells } from './lib/cellIndex';
import {
  drawingInReview,
  drawingRejected,
  goneBecause,
  pairKeyOf,
} from './lib/corpusTaskKinds/pairs';
import { bodyTaskDrift, CORPUS_TASK_LANES_6A, laneCountDrift } from './lib/corpusTaskRepair';
import { countKeysOf, syncBodyTasks } from './lib/corpusTasks';
import schema from './schema';
import { restoreRefusal } from './waterBodies';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const RUNS = Math.max(1, Number(process.env.CORPUS_PROPERTY_RUNS ?? 1));

afterEach(() => {
  vi.useRealTimers();
});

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

/** The catalog bodies, by index: the lake, the pond, the bay inside, the bay touching. */
const BODIES: {
  osm: string;
  name: string;
  polygon: Polygon;
  type: WaterBodyClass;
  score: number;
  reason: ReviewReason;
}[] = [
  {
    osm: 'way/1001',
    name: 'Newfound Lake',
    polygon: box(-72, 44, -71.98, 44.02),
    type: 'lakePond',
    score: 0.9,
    reason: 'duplicate-candidate',
  },
  {
    osm: 'way/1002',
    name: 'Mud Pond',
    polygon: box(-71.972, 44.0, -71.97, 44.002),
    type: 'lakePond',
    score: 0.2,
    reason: 'duplicate-candidate',
  },
  {
    osm: 'way/1003',
    name: 'Hebron Bay',
    polygon: box(-71.985, 44.005, -71.975, 44.01),
    type: 'bay',
    score: 0.4,
    reason: 'bay-without-parent',
  },
  {
    osm: 'way/1004',
    name: 'Snows Cove',
    polygon: box(-71.9798, 44.015, -71.9765, 44.017),
    type: 'bay',
    score: 0.3,
    reason: 'bay-without-parent',
  },
];
const LAKE = 0;
const POND = 1;
/** An existing bay drawn on the lake over the orphan (D323's target). */
const EXISTING = box(-71.99, 44.004, -71.98, 44.011);

/** What a campaign's `duplicateOf` names for body `i`. */
function partnersOf(i: number, variant: number): { osmId: string }[] | undefined {
  const other = i === LAKE ? POND : LAKE;
  switch (variant) {
    case 0:
      return undefined;
    case 1:
      return [];
    case 2:
      return [{ osmId: BODIES[other]?.osm as string }];
    case 3:
      return [{ osmId: BODIES[2]?.osm as string }]; // the orphan bay: merged away once folded
    case 4:
      return [{ osmId: BODIES[i]?.osm as string }]; // itself
    case 5:
      return [{ osmId: 'way/9999' }]; // resolves to nothing
    default:
      return [{ osmId: BODIES[3]?.osm as string }];
  }
}

type Ev =
  | { k: 'campaign'; b: number; on: boolean; partners: number }
  | { k: 'reconcile' }
  | { k: 'drawnFlag' }
  | { k: 'review'; approved: boolean }
  | { k: 'decideDup'; i: number; verb: number }
  | { k: 'bayVerb'; i: number; verb: number }
  | { k: 'existingBay' }
  | { k: 'renameChild' }
  | { k: 'undo'; i: number }
  | { k: 'remove'; b: number }
  | { k: 'restore'; b: number };

const ev: fc.Arbitrary<Ev> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      k: fc.constant('campaign' as const),
      b: fc.nat(3),
      on: fc.boolean(),
      partners: fc.nat(6),
    }),
  },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('reconcile' as const) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('drawnFlag' as const) }) },
  {
    weight: 1,
    arbitrary: fc.record({ k: fc.constant('review' as const), approved: fc.boolean() }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ k: fc.constant('decideDup' as const), i: fc.nat(5), verb: fc.nat(3) }),
  },
  {
    weight: 4,
    arbitrary: fc.record({ k: fc.constant('bayVerb' as const), i: fc.nat(3), verb: fc.nat(3) }),
  },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('existingBay' as const) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('renameChild' as const) }) },
  { weight: 4, arbitrary: fc.record({ k: fc.constant('undo' as const), i: fc.nat(7) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('remove' as const), b: fc.nat(4) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('restore' as const), b: fc.nat(4) }) },
);

type Decision = { actionId: Id<'moderationActions'>; taskId: Id<'corpusTasks'> | null };
type World = {
  t: T;
  mod: ReturnType<T['withIdentity']>;
  admin: ReturnType<T['withIdentity']>;
  ids: Id<'waterBodies'>[];
  drawn: Id<'waterBodies'>;
  existing: Id<'waterBodySubAreas'> | null;
  decisions: Decision[];
};

async function person(t: T, subject: string, role: 'moderator' | 'admin') {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Test-Person`,
      username: subject,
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
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return t.withIdentity({ subject });
}

/** Run the step's scheduled work (the measure, the cascade's jobs) to rest. */
async function settle<V>(t: T, fn: () => Promise<V>): Promise<V> {
  vi.useFakeTimers();
  try {
    const out = await fn();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    return out;
  } finally {
    vi.useRealTimers();
  }
}

async function world(): Promise<World> {
  const t = harness();
  const mod = await person(t, 'user_mod', 'moderator');
  const admin = await person(t, 'user_admin', 'admin');
  const ids: Id<'waterBodies'>[] = [];
  for (const b of BODIES) {
    const point = representativePoint(b.polygon);
    const bbox = polygonBBox(b.polygon);
    const reasons: ReviewReason[] = b.reason === 'bay-without-parent' ? [b.reason] : [];
    ids.push(
      await settle(t, () =>
        t.run(async (ctx) => {
          const id = await ctx.db.insert('waterBodies', {
            name: b.name,
            searchText: b.name,
            type: b.type,
            source: 'osm',
            externalId: b.osm,
            osmId: b.osm,
            states: ['NH'],
            polygon: b.polygon,
            bbox,
            centroid: point,
            representativePoint: point,
            interiorPoint: point,
            surfaceAreaSqM: surfaceAreaSqM(b.polygon),
            dedupStatus: 'clean',
            createdAt: Date.now(),
            displayScore: b.score,
            minVisibleZoom: 8,
            nameClaims: [{ source: 'osm', value: b.name }],
            reviewReasons:
              reasons.length > 0 ? REVIEW_REASONS.filter((r) => reasons.includes(r)) : undefined,
            reviewReason: primaryReviewReason(reasons),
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
        }),
      ),
    );
  }
  const drawnPolygon = box(-71.995, 44.012, -71.99, 44.016);
  const drawn = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Drawn Pond',
      searchText: 'Drawn Pond',
      type: 'lakePond',
      source: 'user',
      reviewStatus: 'pending',
      polygon: drawnPolygon,
      bbox: polygonBBox(drawnPolygon),
      centroid: representativePoint(drawnPolygon),
      surfaceAreaSqM: surfaceAreaSqM(drawnPolygon),
      dedupStatus: 'clean',
      createdAt: Date.now(),
    }),
  );
  return { t, mod, admin, ids, drawn, existing: null, decisions: [] };
}

function record(i: number, on: boolean, partners: number) {
  const b = BODIES[i] as (typeof BODIES)[number];
  const duplicateOf = partnersOf(i, partners);
  return {
    source: 'osm' as const,
    states: ['NH'],
    externalId: b.osm,
    osmId: b.osm,
    name: b.name,
    type: b.type,
    polygon: b.polygon,
    bbox: polygonBBox(b.polygon),
    centroid: representativePoint(b.polygon),
    surfaceAreaSqM: surfaceAreaSqM(b.polygon),
    ...(on ? { reviewReasons: [b.reason] } : {}),
    ...(duplicateOf !== undefined ? { duplicateOf } : {}),
  };
}

/** A step a person may be refused: the refusal is the rule working, not a hole. */
async function attempt<V>(fn: () => Promise<V>): Promise<V | null> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ConvexError) return null;
    throw e;
  }
}

const openIn = (t: T, lane: 'duplicates' | 'orphanBays') =>
  t.run((ctx) =>
    ctx.db
      .query('corpusTasks')
      .withIndex('by_status_lane_rank', (q) => q.eq('status', 'open').eq('lane', lane))
      .collect(),
  );

/** The newest fold child that is a sub-area, from the merge rows' records. */
async function newestChild(t: T): Promise<Id<'waterBodySubAreas'> | null> {
  return t.run(async (ctx) => {
    const rows = await ctx.db.query('moderationActions').order('desc').collect();
    for (const row of rows) {
      const fold = (row.metadata as { fold?: { as: string; childId: string } } | undefined)?.fold;
      if (row.action === 'merge_waterbody' && fold?.as === 'bay') {
        return fold.childId as Id<'waterBodySubAreas'>;
      }
    }
    return null;
  });
}

/** What an undo that succeeded must leave: the decided task reopened, never a twin beside it. */
async function twinAfterUndo(t: T, d: Decision): Promise<string | null> {
  if (d.taskId === null) return null;
  return t.run(async (ctx) => {
    const task = await ctx.db.get(d.taskId as Id<'corpusTasks'>);
    if (task === null) return `task ${d.taskId} gone after its undo`;
    const open = await ctx.db
      .query('corpusTasks')
      .withIndex('by_key', (q) => q.eq('key', task.key))
      .collect();
    const twin = open.find((x) => x.status === 'open' && x._id !== task._id);
    return twin !== undefined && task.status !== 'open'
      ? `${task.key}: undo left ${task._id} ${task.status} beside open twin ${twin._id}`
      : null;
  });
}

/** The tasks of the decisions still standing — not undone, decided — other than `d`'s. */
async function standingDecided(
  t: T,
  decisions: readonly Decision[],
  d: Decision,
): Promise<Id<'corpusTasks'>[]> {
  return t.run(async (ctx) => {
    const out: Id<'corpusTasks'>[] = [];
    for (const other of decisions) {
      if (other.taskId === null || other.taskId === d.taskId || other.actionId === d.actionId)
        continue;
      const undone = await ctx.db
        .query('moderationActions')
        .withIndex('by_undoes', (q) => q.eq('undoesActionId', other.actionId))
        .first();
      if (undone !== null) continue;
      const task = await ctx.db.get(other.taskId as Id<'corpusTasks'>);
      if (task?.status === 'decided' && task.decisionActionId === other.actionId)
        out.push(task._id);
    }
    return out;
  });
}

async function apply(w: World, e: Ev): Promise<string | null> {
  const { t } = w;
  switch (e.k) {
    case 'campaign':
      await settle(t, () =>
        t.mutation(internal.waterBodies.importCanonical, {
          bodies: [record(e.b, e.on, e.partners)],
        }),
      );
      return null;
    case 'reconcile':
      await settle(t, () =>
        t.mutation(internal.waterBodies.importReconciliation, {
          duplicateGroups: [[w.ids[LAKE] as Id<'waterBodies'>, w.ids[POND] as Id<'waterBodies'>]],
        }),
      );
      return null;
    case 'drawnFlag': {
      // D36's one-sided flag: the drawing lists the lake, the lake lists nothing.
      const lake = w.ids[LAKE] as Id<'waterBodies'>;
      await settle(t, () =>
        t.run(async (ctx) => {
          const [d, l] = [await ctx.db.get(w.drawn), await ctx.db.get(lake)];
          if (!d || !l || d.dedupStatus === 'merged' || goneBecause(l) !== null) return;
          await ctx.db.patch(w.drawn, {
            dedupStatus: 'suspected_duplicate',
            duplicateCandidateIds: [lake],
            dedupEvidence: [{ otherId: lake, reason: 'create-overlap', iou: 0.6 }],
          });
          await syncBodyTasks(ctx, w.drawn);
        }),
      );
      return null;
    }
    case 'review': {
      const done = await settle(t, () =>
        attempt(() =>
          e.approved
            ? w.mod.mutation(api.waterBodies.approve, { waterBodyId: w.drawn })
            : w.mod.mutation(api.waterBodies.reject, { waterBodyId: w.drawn, reason: 'junk' }),
        ),
      );
      const actionId = (done as { actionId?: Id<'moderationActions'> } | null)?.actionId;
      if (actionId) w.decisions.push({ actionId, taskId: null });
      return null;
    }
    case 'decideDup': {
      const open = await openIn(t, 'duplicates');
      const task = open[e.i % Math.max(1, open.length)];
      if (!task) return null;
      const verbs = (
        task.kind === 'pair'
          ? ['keepA', 'keepB', 'notDuplicates', 'notDuplicates']
          : ['looksRight', 'looksRight', 'looksRight', 'looksRight']
      ) as ('keepA' | 'keepB' | 'notDuplicates' | 'looksRight')[];
      const verb = verbs[e.verb] ?? 'looksRight';
      const done = await settle(t, () =>
        attempt(async () =>
          w.mod.mutation(
            api.corpusDuplicates.decideDuplicate,
            await drawnNow(t, { taskId: task._id, verb }),
          ),
        ),
      );
      if (done) w.decisions.push({ actionId: done.actionId, taskId: task._id });
      return null;
    }
    case 'bayVerb': {
      const open = await openIn(t, 'orphanBays');
      const task = open[e.i % Math.max(1, open.length)];
      if (!task) return null;
      const lake = w.ids[LAKE] as Id<'waterBodies'>;
      const taskId = task._id;
      const existing = w.existing;
      const done = await settle(t, () =>
        attempt(async () => {
          switch (e.verb) {
            case 0:
              return w.admin.mutation(api.corpusBays.makeBay, { taskId, parentId: lake });
            case 1:
              return w.admin.mutation(api.corpusBays.bayToLandmark, { taskId, parentId: lake });
            case 2:
              return w.admin.mutation(
                api.corpusBays.notABay,
                await drawnNow(t, {
                  shown: 'bay',
                  taskId,
                  bodyClass: 'wetland',
                }),
              );
            default:
              if (existing === null) return Promise.resolve(null);
              return w.admin.mutation(api.corpusBays.foldIntoBay, {
                taskId,
                subAreaId: existing,
              });
          }
        }),
      );
      if (done) w.decisions.push({ actionId: done.actionId, taskId });
      return null;
    }
    case 'existingBay': {
      if (w.existing !== null) return null;
      const made = await settle(t, () =>
        attempt(() =>
          w.admin.mutation(api.subAreas.create, {
            waterBodyId: w.ids[LAKE] as Id<'waterBodies'>,
            name: 'Hebron Bay',
            polygon: EXISTING,
          }),
        ),
      );
      if (made) w.existing = made.subAreaId;
      return null;
    }
    case 'renameChild': {
      const child = await newestChild(t);
      if (child === null) return null;
      const done = await settle(t, () =>
        attempt(() =>
          w.admin.mutation(api.subAreas.rename, { subAreaId: child, name: 'Hebron Arm' }),
        ),
      );
      const actionId = (done as { actionId?: Id<'moderationActions'> } | null)?.actionId;
      if (actionId) w.decisions.push({ actionId, taskId: null });
      return null;
    }
    case 'undo': {
      const d = w.decisions[e.i % Math.max(1, w.decisions.length)];
      if (!d) return null;
      // Every other decision standing (not undone) whose task is decided, before this undo.
      const standing = await standingDecided(t, w.decisions, d);
      const ok = await settle(t, () =>
        attempt(() => w.admin.mutation(api.undo.run, { actionId: d.actionId, reason: 'Again' })),
      );
      if (ok === null) return null;
      // An undo reverses its own decision only: no other decision's task reopens with it.
      const reopened = await t.run(async (ctx) => {
        const out: string[] = [];
        for (const taskId of standing) {
          const task = await ctx.db.get(taskId);
          if (task === null) continue;
          const twin = (
            await ctx.db
              .query('corpusTasks')
              .withIndex('by_key', (q) => q.eq('key', task.key))
              .collect()
          ).find((x) => x.status === 'open');
          if (twin !== undefined) {
            out.push(`undo of ${d.actionId} asked ${task.key} again, decided by another decision`);
          } else if (task.status !== 'decided') {
            out.push(
              `undo of ${d.actionId} moved another decision's task ${task.key} to ${task.status}`,
            );
          }
        }
        return out;
      });
      return reopened[0] ?? twinAfterUndo(t, d);
    }
    case 'remove': {
      const id = e.b === 4 ? w.drawn : (w.ids[e.b] as Id<'waterBodies'>);
      await settle(t, () =>
        attempt(() =>
          w.admin.mutation(api.waterBodies.remove, { waterBodyId: id, reason: 'junk' }),
        ),
      );
      return null;
    }
    case 'restore': {
      const id = e.b === 4 ? w.drawn : (w.ids[e.b] as Id<'waterBodies'>);
      const b = await t.run((ctx) => ctx.db.get(id));
      if (!b) return null;
      // A removed body that is unlisted besides — a drawing rejected in review, a body merged away —
      // is refused, always, with the sentence; never the transition's own throw (seed 344774814).
      const refused = b.removedAt === undefined ? null : restoreRefusal(b);
      if (refused !== null) {
        await expect(
          w.admin.mutation(api.waterBodies.restore, { waterBodyId: id }),
        ).rejects.toThrow(expect.objectContaining({ name: 'ConvexError', data: refused }));
        return null;
      }
      await settle(t, () =>
        attempt(() => w.admin.mutation(api.waterBodies.restore, { waterBodyId: id })),
      );
      return null;
    }
  }
}

/** What the invariants find wrong: each a sentence, so a failing step names its hole. */
async function invariants(t: T): Promise<string[]> {
  return t.run(async (ctx) => {
    const holes: string[] = [];
    const bodies = await ctx.db.query('waterBodies').collect();
    const tasks = await ctx.db.query('corpusTasks').collect();
    const counts = await ctx.db.query('corpusTaskCounts').collect();
    const open = tasks.filter((x) => x.status === 'open');
    const byId = new Map(bodies.map((b) => [b._id as string, b]));
    const live = (b: Doc<'waterBodies'> | undefined) =>
      b !== undefined && goneBecause(b) === null && !drawingInReview(b) && !drawingRejected(b);

    const perKey = new Map<string, number>();
    for (const task of open) perKey.set(task.key, (perKey.get(task.key) ?? 0) + 1);
    for (const [key, n] of perKey) if (n > 1) holes.push(`${key}: ${n} open tasks`);

    for (const task of open) {
      for (const id of [task.waterBodyId, task.pairedWaterBodyId]) {
        if (id === undefined) continue;
        const b = byId.get(id);
        const why = b === undefined ? 'deleted' : goneBecause(b);
        if (why !== null) holes.push(`${task.key}: open on ${id}, ${why}`);
      }
    }

    const livePairs = new Set<string>();
    for (const a of bodies) {
      for (const id of a.duplicateCandidateIds ?? []) {
        const b = byId.get(id);
        if (id !== a._id && live(a) && live(b)) livePairs.add(pairKeyOf(a._id, id));
      }
    }
    for (const key of livePairs) {
      const n = open.filter((x) => x.key === key).length;
      if (n !== 1) holes.push(`${key}: ${n} open pair tasks`);
    }
    for (const task of open.filter((x) => x.kind === 'pair')) {
      if (!livePairs.has(task.key)) holes.push(`${task.key}: open, but not a live pair`);
    }
    for (const body of bodies) {
      if (goneBecause(body) !== null) continue;
      const reasons = body.reviewReasons ?? [];
      const hasPair = [...livePairs].some((k) => k.includes(body._id));
      const solo = open.filter((x) => x.key === `reason:duplicate-candidate:${body._id}`).length;
      const want = reasons.includes('duplicate-candidate') && !hasPair ? 1 : 0;
      if (solo !== want) holes.push(`${body._id}: ${solo} solo tasks, want ${want}`);
      const bays = open.filter((x) => x.key === `reason:bay-without-parent:${body._id}`).length;
      if (bays !== (reasons.includes('bay-without-parent') ? 1 : 0)) {
        holes.push(`${body._id}: ${bays} orphan bay tasks, reasons ${reasons.join(',')}`);
      }
    }

    const tally = new Map<string, number>();
    for (const task of tasks) {
      for (const key of countKeysOf(task)) tally.set(key, (tally.get(key) ?? 0) + 1);
    }
    const stored = new Map<string, number>();
    for (const row of counts) stored.set(row.key, (stored.get(row.key) ?? 0) + row.count);
    for (const key of new Set([...tally.keys(), ...stored.keys()])) {
      if ((stored.get(key) ?? 0) !== (tally.get(key) ?? 0)) {
        holes.push(`count ${key}: ${stored.get(key) ?? 0}, tally ${tally.get(key) ?? 0}`);
      }
    }
    for (const body of bodies) {
      const drift = await bodyTaskDrift(ctx, body._id);
      if (drift.length > 0) holes.push(`repair finds ${drift.join(',')} on ${body._id}`);
    }
    for (const lane of CORPUS_TASK_LANES_6A) {
      if ((await laneCountDrift(ctx, lane)).length > 0) {
        holes.push(`repair finds counts on ${lane}`);
      }
    }
    return holes;
  });
}

async function run(events: Ev[]): Promise<World> {
  const w = await world();
  expect(await invariants(w.t), 'after the seed').toEqual([]);
  for (const [n, e] of events.entries()) {
    const twin = await apply(w, e);
    let holes = [...(twin === null ? [] : [twin]), ...(await invariants(w.t))];
    // The one known gap (pinned below and in the pair property): a drawing listing a lake that came
    // back (restored or unmerged) isn't found from the lake. Only that pair, only from the drawing —
    // and the repair must close it, or it is a hole like any other.
    const knownGap = (h: string) =>
      (h.startsWith('dup:') && h.includes(w.drawn) && h.endsWith(': 0 open pair tasks')) ||
      h === `repair finds question_without_task on ${w.drawn}`;
    if (holes.length > 0 && holes.every(knownGap)) {
      await w.t.mutation(internal.corpusTaskJobs.repairOne, { waterBodyId: w.drawn });
      holes = await invariants(w.t);
    }
    if (holes.length > 0) {
      throw new Error(`after step ${n} (${JSON.stringify(e)}):\n${holes.join('\n')}`);
    }
  }
  return w;
}

describe('both 7b lanes, under random histories', () => {
  test.each(['first', 'second'])(
    'after every step, the stored tasks are what the bodies say (%s draw)',
    async () => {
      await fc.assert(
        fc.asyncProperty(fc.array(ev, { minLength: 6, maxLength: 18 }), async (evs) => {
          await run(evs);
        }),
        {
          numRuns: 5 * RUNS,
          endOnFailure: true,
        },
      );
    },
    300_000 * RUNS,
  );
});

describe('both 7b lanes, pinned histories', () => {
  test('a drawing flagged in review over a lake merged away before its approval: the unmerge does not find it; the repair files the pair', async () => {
    // Found at 60× (seed -582761396): the pair property's pinned gap (a lake *removed* before the
    // drawing's approval) reached by a merge and its unmerge instead. The drawing lists the lake
    // one-sidedly (D36) and no index finds a body's listers, so the unmerge's syncs never visit it.
    const w = await world();
    await apply(w, { k: 'drawnFlag' });
    await apply(w, { k: 'reconcile' });
    // Keep B: the pond (the greater id) kept, the lake merged into it.
    await apply(w, { k: 'decideDup', i: 0, verb: 1 });
    const lake = w.ids[LAKE] as Id<'waterBodies'>;
    expect((await w.t.run((ctx) => ctx.db.get(lake)))?.mergedIntoId).toBe(w.ids[POND]);
    await apply(w, { k: 'review', approved: true });
    expect(await apply(w, { k: 'undo', i: 0 })).toBeNull();
    expect((await w.t.run((ctx) => ctx.db.get(lake)))?.mergedIntoId).toBeUndefined();
    // The gap, named: the live pair lake–drawing has no task, and the repair sees it.
    const holes = await invariants(w.t);
    expect(holes).toContain(`${pairKeyOf(lake, w.drawn)}: 0 open pair tasks`);
    expect(holes).toContain(`repair finds question_without_task on ${w.drawn}`);
    // The repair's lap over flagged bodies files it from the drawing.
    expect(await w.t.mutation(internal.corpusTaskJobs.repairOne, { waterBodyId: w.drawn })).toEqual(
      {
        fixed: 1,
        kinds: ['question_without_task'],
      },
    );
    expect(await invariants(w.t)).toEqual([]);
  });

  test('a drawing removed, then rejected in review: its restore is refused with a sentence, and it stays removed', async () => {
    // Found at 20× (seed 344774814, path "353"): the restore reached `activateBody`, whose plain
    // throw on an unlisted body is no refusal a toast can show.
    const w = await run([
      { k: 'remove', b: 4 },
      { k: 'review', approved: false },
      { k: 'restore', b: 4 },
    ]);
    const drawn = await w.t.run((ctx) => ctx.db.get(w.drawn));
    expect(drawn?.reviewStatus).toBe('rejected');
    expect(drawn?.removedAt).toBeDefined();
  });

  test('made a bay, the child renamed, undone, redone', async () => {
    await run([
      { k: 'bayVerb', i: 0, verb: 0 },
      { k: 'renameChild' },
      { k: 'undo', i: 0 },
      { k: 'bayVerb', i: 0, verb: 0 },
    ]);
  });

  test('a campaign naming the folded bay, itself and nothing as partners', async () => {
    await run([
      { k: 'existingBay' },
      { k: 'bayVerb', i: 0, verb: 3 },
      { k: 'campaign', b: LAKE, on: true, partners: 3 },
      { k: 'campaign', b: POND, on: true, partners: 4 },
      { k: 'campaign', b: POND, on: true, partners: 5 },
      { k: 'undo', i: 0 },
      { k: 'campaign', b: LAKE, on: true, partners: 3 },
    ]);
  });

  test('a lake paired, kept, then a bay folded into it, both undone in turn', async () => {
    await run([
      { k: 'reconcile' },
      { k: 'decideDup', i: 0, verb: 0 },
      { k: 'bayVerb', i: 0, verb: 1 },
      { k: 'undo', i: 0 },
      { k: 'undo', i: 1 },
    ]);
  });

  test('a drawing flagged over the lake, approved, rejected after its undo', async () => {
    await run([
      { k: 'drawnFlag' },
      { k: 'review', approved: true },
      { k: 'undo', i: 0 },
      { k: 'review', approved: false },
      { k: 'undo', i: 1 },
    ]);
  });
});
