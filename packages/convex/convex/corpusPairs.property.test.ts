/**
 * **The one writer's pair kind, under random histories** (B01-7b, D320). Random sequences of the
 * source events — a campaign asserting and dropping the duplicate reasons with its partners changed
 * or not, the reconciliation's flags, a drawing's one-sided flag and its review moving, *Keep A* /
 * *Keep B* and their unmerge, *Not duplicates* and `redup_bodies`, *Looks right* and its unsettle, a
 * remove and its restore — and after every step:
 *
 * - every live pair (both bodies live, either listing the other, neither a drawing in review) has
 *   exactly one open pair task, and no other pair task is open;
 * - a body's `duplicate-candidate` is held by a pair task iff it has a live partner, else by exactly
 *   one solo task; a *Catalog twice* has its one task;
 * - every count row equals its tally, and the drift repair finds nothing.
 *
 * `CORPUS_PROPERTY_RUNS` scales the runs (the report runs it at 20×).
 */

import { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { drawnNow } from './corpusDrawn.testing';
import { drawingInReview, goneBecause, pairKeyOf } from './lib/corpusTaskKinds/pairs';
import { bodyTaskDrift, CORPUS_TASK_LANES_6A, laneCountDrift } from './lib/corpusTaskRepair';
import { countKeysOf, keepMissedPairs, syncBodyTasks } from './lib/corpusTasks';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const RUNS = Math.max(1, Number(process.env.CORPUS_PROPERTY_RUNS ?? 1));

afterEach(() => {
  vi.useRealTimers();
});

const square = (x: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, 0],
      [x + 1, 0],
      [x + 1, 1],
      [x, 1],
      [x, 0],
    ],
  ],
});

/** The three catalog records the campaigns re-send. */
const OSM = ['way/1', 'way/2', 'way/3'] as const;
/** Partner variants a record carries: none recorded, none, one partner, one partner with a new id. */
const PARTNERS = (i: number) => {
  const next = OSM[(i + 1) % 3] as string;
  return [undefined, [], [{ osmId: next }], [{ osmId: next, nhdId: `N${i}` }]] as const;
};

type Ev =
  | { k: 'campaign'; b: number; dup: boolean; twice: boolean; partners: number }
  | { k: 'reconcile'; a: number; b: number }
  | { k: 'drawnFlag'; b: number }
  | { k: 'review'; approved: boolean }
  | { k: 'decide'; i: number; verb: number }
  | { k: 'undo'; i: number }
  | { k: 'remove'; b: number }
  | { k: 'restore'; b: number };

const ev: fc.Arbitrary<Ev> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      k: fc.constant('campaign' as const),
      b: fc.nat(2),
      dup: fc.boolean(),
      twice: fc.boolean(),
      partners: fc.nat(3),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ k: fc.constant('reconcile' as const), a: fc.nat(2), b: fc.nat(2) }),
  },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('drawnFlag' as const), b: fc.nat(2) }) },
  {
    weight: 1,
    arbitrary: fc.record({ k: fc.constant('review' as const), approved: fc.boolean() }),
  },
  {
    weight: 4,
    arbitrary: fc.record({ k: fc.constant('decide' as const), i: fc.nat(5), verb: fc.nat(3) }),
  },
  { weight: 3, arbitrary: fc.record({ k: fc.constant('undo' as const), i: fc.nat(5) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('remove' as const), b: fc.nat(2) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('restore' as const), b: fc.nat(2) }) },
);

type World = {
  t: T;
  mod: ReturnType<T['withIdentity']>;
  admin: ReturnType<T['withIdentity']>;
  drawn: Id<'waterBodies'>;
  decisions: Id<'moderationActions'>[];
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

function record(i: number, reasons: Doc<'waterBodies'>['reviewReasons'], partners: number) {
  const duplicateOf = PARTNERS(i)[partners];
  return {
    source: 'osm' as const,
    states: ['VT'],
    externalId: OSM[i] as string,
    osmId: OSM[i] as string,
    name: 'Example Pond',
    type: 'lakePond' as const,
    polygon: square(i * 3),
    bbox: { minLat: 0, minLng: i * 3, maxLat: 1, maxLng: i * 3 + 1 },
    centroid: { lat: 0.5, lng: i * 3 + 0.5 },
    surfaceAreaSqM: 1_000_000,
    ...(reasons !== undefined && reasons.length > 0 ? { reviewReasons: reasons } : {}),
    ...(duplicateOf !== undefined ? { duplicateOf: [...duplicateOf] } : {}),
  };
}

async function world(): Promise<World> {
  const t = harness();
  const mod = await person(t, 'user_mod', 'moderator');
  const admin = await person(t, 'user_admin', 'admin');
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: OSM.map((_, i) => record(i, ['duplicate-candidate'], 0)),
  });
  const drawn = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Drawn Pond',
      searchText: 'Drawn Pond',
      type: 'lakePond',
      source: 'user',
      // Approved from the start; the `review` events put it back in review and out again.
      reviewStatus: 'approved',
      polygon: square(20),
      bbox: { minLat: 0, minLng: 20, maxLat: 1, maxLng: 21 },
      centroid: { lat: 0.5, lng: 20.5 },
      surfaceAreaSqM: 1_000_000,
      dedupStatus: 'clean',
      createdAt: Date.now(),
    }),
  );
  return { t, mod, admin, drawn, decisions: [] };
}

const bodyOf = (t: T, i: number) =>
  t.run((ctx) =>
    ctx.db
      .query('waterBodies')
      .withIndex('by_osm_id', (q) => q.eq('osmId', OSM[i] as string))
      .first(),
  );

/** A step a person may be refused: the refusal is the rule working, not a hole. */
async function attempt<V>(fn: () => Promise<V>): Promise<V | null> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ConvexError) return null;
    throw e;
  }
}

async function apply(w: World, e: Ev): Promise<void> {
  const { t } = w;
  switch (e.k) {
    case 'campaign': {
      const reasons: NonNullable<Doc<'waterBodies'>['reviewReasons']> = [];
      if (e.twice) reasons.push('same-source-duplicate');
      if (e.dup) reasons.push('duplicate-candidate');
      await t.mutation(internal.waterBodies.importCanonical, {
        bodies: [record(e.b, reasons, e.partners)],
      });
      return;
    }
    case 'reconcile': {
      const [a, b] = [await bodyOf(t, e.a), await bodyOf(t, e.b)];
      if (!a || !b || a._id === b._id) return;
      await t.mutation(internal.waterBodies.importReconciliation, {
        duplicateGroups: [[a._id, b._id]],
      });
      return;
    }
    case 'drawnFlag': {
      // D36's one-sided flag: the drawing lists a body, the body lists nothing — only a live body,
      // as `create`'s match does (a removed one refuses the drawing; a merged one is unlisted).
      const b = await bodyOf(t, e.b);
      if (!b || goneBecause(b) !== null) return;
      await t.run(async (ctx) => {
        const d = await ctx.db.get(w.drawn);
        if (!d || d.dedupStatus === 'merged') return;
        await ctx.db.patch(w.drawn, {
          dedupStatus: 'suspected_duplicate',
          duplicateCandidateIds: [...new Set([...(d.duplicateCandidateIds ?? []), b._id])],
          dedupEvidence: [{ otherId: b._id, reason: 'create-overlap', iou: 0.6 }],
        });
        await syncBodyTasks(ctx, w.drawn);
      });
      return;
    }
    case 'review': {
      // The drawing's review moving, as `moveDrawnReview` does, then its tasks synced.
      await t.run(async (ctx) => {
        const d = await ctx.db.get(w.drawn);
        if (!d || d.dedupStatus === 'merged') return;
        await ctx.db.patch(w.drawn, { reviewStatus: e.approved ? 'approved' : 'pending' });
        await syncBodyTasks(ctx, w.drawn);
        if (e.approved) await keepMissedPairs(ctx, w.drawn);
      });
      return;
    }
    case 'decide': {
      const open = await t.run((ctx) =>
        ctx.db
          .query('corpusTasks')
          .withIndex('by_status_lane_rank', (q) => q.eq('status', 'open').eq('lane', 'duplicates'))
          .collect(),
      );
      const task = open[e.i % Math.max(1, open.length)];
      if (!task) return;
      const verbs = (
        task.kind === 'pair'
          ? ['keepA', 'keepB', 'notDuplicates', 'notDuplicates']
          : ['looksRight', 'looksRight', 'looksRight', 'looksRight']
      ) as ('keepA' | 'keepB' | 'notDuplicates' | 'looksRight')[];
      const verb = verbs[e.verb] ?? 'looksRight';
      vi.useFakeTimers();
      const done = await attempt(async () =>
        w.mod.mutation(
          api.corpusDuplicates.decideDuplicate,
          await drawnNow(t, { taskId: task._id, verb }),
        ),
      );
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      vi.useRealTimers();
      if (done) w.decisions.push(done.actionId);
      return;
    }
    case 'undo': {
      const actionId = w.decisions[e.i % Math.max(1, w.decisions.length)];
      if (!actionId) return;
      vi.useFakeTimers();
      await attempt(() => w.mod.mutation(api.undo.run, { actionId, reason: 'Two waters' }));
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      vi.useRealTimers();
      return;
    }
    case 'remove': {
      const b = await bodyOf(t, e.b);
      if (!b) return;
      await attempt(() =>
        w.admin.mutation(api.waterBodies.remove, { waterBodyId: b._id, reason: 'junk' }),
      );
      return;
    }
    case 'restore': {
      const b = await bodyOf(t, e.b);
      if (!b || b.mergedIntoId !== undefined) return;
      await attempt(() => w.admin.mutation(api.waterBodies.restore, { waterBodyId: b._id }));
      return;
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
      b !== undefined && goneBecause(b) === null && !drawingInReview(b);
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
      const twice = open.filter((x) => x.key === `reason:same-source-duplicate:${body._id}`).length;
      if (twice !== (reasons.includes('same-source-duplicate') ? 1 : 0)) {
        holes.push(`${body._id}: ${twice} catalog-twice tasks`);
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
      if ((await laneCountDrift(ctx, lane)).length > 0)
        holes.push(`repair finds counts on ${lane}`);
    }
    return holes;
  });
}

async function run(events: Ev[]) {
  const w = await world();
  expect(await invariants(w.t), 'after the first load').toEqual([]);
  for (const [n, e] of events.entries()) {
    await apply(w, e);
    const holes = await invariants(w.t);
    if (holes.length > 0) {
      throw new Error(`after step ${n} (${JSON.stringify(e)}):\n${holes.join('\n')}`);
    }
  }
}

describe('the pair kind, under random histories', () => {
  test.each(['first', 'second'])(
    'after every step, the stored tasks are what the bodies say (%s draw)',
    async () => {
      await fc.assert(fc.asyncProperty(fc.array(ev, { minLength: 6, maxLength: 20 }), run), {
        numRuns: 5 * RUNS,
        endOnFailure: true,
      });
    },
    240_000 * RUNS,
  );
});

describe('the pair kind, pinned histories', () => {
  // A drawing in review files no pair, so a lake gone before the approval had no pair to be found by.
  test('a drawing flagged in review, its lake removed, the drawing approved, the lake restored: the pair is asked', async () => {
    await run([
      { k: 'review', approved: false },
      { k: 'drawnFlag', b: 0 },
      { k: 'remove', b: 0 },
      { k: 'review', approved: true },
      { k: 'restore', b: 0 },
    ]);
  });

  test('a drawing flagged in review, its lake merged away, the drawing approved, the merge undone: the pair is asked', async () => {
    // Lake 0 is the pair's lesser id, so *Keep B* merges it away (CI's draw: seed 868268982).
    await run([
      { k: 'review', approved: false },
      { k: 'reconcile', a: 0, b: 2 },
      { k: 'drawnFlag', b: 0 },
      { k: 'campaign', b: 2, dup: false, twice: false, partners: 1 },
      { k: 'decide', i: 1, verb: 1 },
      { k: 'review', approved: true },
      { k: 'undo', i: 0 },
    ]);
  });

  /**
   * Lake 2 merged into lake 0, then lake 0's other pair dismissed: its flags have moved since the
   * merge, so the merge's undo puts lake 2's flag back and leaves lake 0's alone — a pair only lake 2
   * names.
   */
  const ONE_SIDED_ONCE_UNMERGED: Ev[] = [
    { k: 'campaign', b: 2, dup: true, twice: false, partners: 3 },
    { k: 'campaign', b: 0, dup: false, twice: true, partners: 3 },
    { k: 'decide', i: 0, verb: 0 },
    { k: 'decide', i: 4, verb: 2 },
  ];
  /** The pair tasks of lakes `a` and `b`, by status. */
  const pairTasks = async (t: T, a: number, b: number) => {
    const [x, y] = [await bodyOf(t, a), await bodyOf(t, b)];
    if (!x || !y) throw new Error('no such lake');
    const key = pairKeyOf(x._id, y._id);
    const rows = await t.run((ctx) =>
      ctx.db
        .query('corpusTasks')
        .withIndex('by_key', (q) => q.eq('key', key))
        .collect(),
    );
    return rows.map((r) => r.status).sort();
  };

  test('a merge undone while the surviving lake is removed: its restore asks about the pair, once', async () => {
    // CI's draw on #375: seed -217521628, path "2".
    const w = await world();
    const steps: Ev[] = [
      ...ONE_SIDED_ONCE_UNMERGED,
      { k: 'remove', b: 0 },
      { k: 'undo', i: 0 },
      { k: 'restore', b: 0 },
    ];
    for (const e of steps) {
      await apply(w, e);
      expect(await invariants(w.t), JSON.stringify(e)).toEqual([]);
    }
    expect(await pairTasks(w.t, 0, 2)).toEqual(['decided', 'left', 'open']);
    // The pair dismissed earlier stays dismissed: its flag is gone, so nothing asks about it again.
    expect(await pairTasks(w.t, 0, 1)).toEqual(['decided']);
    // Asked, answered *Not duplicates*, and the lake gone and back: not asked a third time.
    const at = await w.t.run(async (ctx) => {
      const open = await ctx.db
        .query('corpusTasks')
        .withIndex('by_status_lane_rank', (q) => q.eq('status', 'open').eq('lane', 'duplicates'))
        .collect();
      return open.findIndex((x) => x.kind === 'pair');
    });
    await apply(w, { k: 'decide', i: at, verb: 2 });
    expect(await pairTasks(w.t, 0, 2)).toEqual(['decided', 'decided', 'left']);
    await apply(w, { k: 'remove', b: 0 });
    await apply(w, { k: 'restore', b: 0 });
    expect(await pairTasks(w.t, 0, 2)).toEqual(['decided', 'decided', 'left']);
    expect(await invariants(w.t)).toEqual([]);
  });

  test.each<[string, Ev[]]>([
    [
      'undone after the restore',
      [
        { k: 'remove', b: 0 },
        { k: 'restore', b: 0 },
        { k: 'undo', i: 0 },
      ],
    ],
    [
      'the merged-away lake removed instead',
      [
        { k: 'remove', b: 2 },
        { k: 'undo', i: 0 },
        { k: 'restore', b: 2 },
      ],
    ],
    [
      'both removed, the survivor back first',
      [
        { k: 'remove', b: 0 },
        { k: 'remove', b: 2 },
        { k: 'undo', i: 0 },
        { k: 'restore', b: 0 },
        { k: 'restore', b: 2 },
      ],
    ],
    [
      'both removed, the merged-away lake back first',
      [
        { k: 'remove', b: 0 },
        { k: 'remove', b: 2 },
        { k: 'undo', i: 0 },
        { k: 'restore', b: 2 },
        { k: 'restore', b: 0 },
      ],
    ],
    [
      'removed and restored again after',
      [
        { k: 'remove', b: 0 },
        { k: 'undo', i: 0 },
        { k: 'restore', b: 0 },
        { k: 'remove', b: 0 },
        { k: 'remove', b: 2 },
        { k: 'restore', b: 0 },
        { k: 'restore', b: 2 },
      ],
    ],
    [
      'the merge undone while it is removed, the dismissal once it is back',
      [
        { k: 'remove', b: 0 },
        { k: 'undo', i: 0 },
        { k: 'undo', i: 1 },
        { k: 'restore', b: 0 },
        { k: 'undo', i: 1 },
      ],
    ],
  ])('a merge undone around a removal, the pair asked whatever the order: %s', async (_, after) => {
    await run([...ONE_SIDED_ONCE_UNMERGED, ...after]);
  });

  test('a removed lake flagged, the lake it names removed before it is back: the pair is asked once both are', async () => {
    // A flag names live lakes only, so lake 1, removed, is the only one naming the other.
    const w = await world();
    const steps: Ev[] = [
      { k: 'remove', b: 1 },
      { k: 'reconcile', a: 0, b: 1 },
      { k: 'remove', b: 0 },
      { k: 'restore', b: 1 },
      { k: 'restore', b: 0 },
    ];
    for (const e of steps) {
      await apply(w, e);
      expect(await invariants(w.t), JSON.stringify(e)).toEqual([]);
    }
    expect(await pairTasks(w.t, 0, 1)).toEqual(['left', 'open']);
  });

  test('two drawings in review, one matched to the other: approving both asks about the pair', async () => {
    const w = await world();
    const second = await w.t.run(async (ctx) => {
      const { _id, _creationTime, ...first } = (await ctx.db.get(w.drawn)) as Doc<'waterBodies'>;
      await ctx.db.patch(_id, { reviewStatus: 'pending' });
      return ctx.db.insert('waterBodies', {
        ...first,
        reviewStatus: 'pending',
        dedupStatus: 'suspected_duplicate',
        duplicateCandidateIds: [_id],
      });
    });
    // The matcher is approved first, while the drawing it lists is still in review.
    for (const id of [second, w.drawn]) {
      await w.mod.mutation(api.waterBodies.approve, { waterBodyId: id });
      expect(await invariants(w.t)).toEqual([]);
    }
  });

  test('a dismissal undone while the drawing is in review again: its approval asks about the pair', async () => {
    const w = await world();
    await apply(w, { k: 'drawnFlag', b: 0 });
    // The flag on the lake's side alone: only the lake names the drawing.
    await w.t.run(async (ctx) => {
      const lake = await ctx.db
        .query('waterBodies')
        .withIndex('by_osm_id', (q) => q.eq('osmId', OSM[0]))
        .first();
      if (!lake) throw new Error('no lake');
      await ctx.db.patch(lake._id, {
        dedupStatus: 'suspected_duplicate',
        duplicateCandidateIds: [w.drawn],
      });
      await ctx.db.patch(w.drawn, { dedupStatus: 'clean', duplicateCandidateIds: undefined });
    });
    expect(await invariants(w.t)).toEqual([]);
    const pair = await w.t.run(async (ctx) =>
      (await ctx.db.query('corpusTasks').collect()).find((x) => x.kind === 'pair'),
    );
    const done = await w.mod.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(w.t, {
        taskId: (pair as Doc<'corpusTasks'>)._id,
        verb: 'notDuplicates' as const,
      }),
    );
    await apply(w, { k: 'review', approved: false });
    await w.mod.mutation(api.undo.run, { actionId: done.actionId, reason: 'Two waters' });
    expect(await invariants(w.t)).toEqual([]);
    await apply(w, { k: 'review', approved: true });
    expect(await invariants(w.t)).toEqual([]);
  });

  test('the pair a drawing missed is kept once, uncounted, and only once the drawing is approved', async () => {
    const w = await world();
    const kept = () =>
      w.t.run(async (ctx) =>
        (await ctx.db.query('corpusTasks').collect()).filter((x) => x.kind === 'pair'),
      );
    await apply(w, { k: 'review', approved: false });
    await apply(w, { k: 'drawnFlag', b: 0 });
    await apply(w, { k: 'remove', b: 0 });
    await apply(w, { k: 'review', approved: false });
    expect(await kept()).toEqual([]);
    await apply(w, { k: 'review', approved: true });
    await apply(w, { k: 'review', approved: true });
    const rows = await kept();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'left', leftBecause: 'removed', lane: 'duplicates' });
    // No count moved, and the repair sees nothing to fix.
    expect(await invariants(w.t)).toEqual([]);
  });

  test('a pair no left task names (written before one was kept): the repair files it once the lake is back', async () => {
    const w = await world();
    await apply(w, { k: 'review', approved: false });
    await apply(w, { k: 'drawnFlag', b: 0 });
    await apply(w, { k: 'remove', b: 0 });
    await apply(w, { k: 'review', approved: true });
    await w.t.run(async (ctx) => {
      for (const x of await ctx.db.query('corpusTasks').collect()) {
        if (x.kind === 'pair') await ctx.db.delete(x._id);
      }
    });
    await apply(w, { k: 'restore', b: 0 });
    expect((await invariants(w.t)).some((h) => h.includes('0 open pair tasks'))).toBe(true);
    // The repair's lap visits flagged bodies (`dedup:*` phases) and files it from the drawing.
    const fixed = await w.t.mutation(internal.corpusTaskJobs.repairOne, { waterBodyId: w.drawn });
    // The pair filed; the lake's solo leaves in its cascade.
    expect(fixed).toEqual({ fixed: 1, kinds: ['question_without_task'] });
    expect(await invariants(w.t)).toEqual([]);
  });

  test('stamped, kept, unmerged: the pair reopens', async () => {
    await run([
      { k: 'campaign', b: 0, dup: true, twice: false, partners: 2 },
      { k: 'campaign', b: 1, dup: true, twice: false, partners: 2 },
      { k: 'decide', i: 0, verb: 0 },
      { k: 'undo', i: 0 },
    ]);
  });

  test('dismissed, the campaign again (held), the partners changed (asked again), the old dismissal undone', async () => {
    await run([
      { k: 'campaign', b: 0, dup: true, twice: false, partners: 2 },
      { k: 'campaign', b: 1, dup: true, twice: false, partners: 2 },
      { k: 'decide', i: 0, verb: 2 },
      { k: 'campaign', b: 0, dup: true, twice: false, partners: 2 },
      { k: 'campaign', b: 0, dup: true, twice: false, partners: 3 },
      { k: 'undo', i: 0 },
    ]);
  });

  test('a drawing flagged, approved, back in review', async () => {
    await run([
      { k: 'drawnFlag', b: 1 },
      { k: 'review', approved: true },
      { k: 'decide', i: 0, verb: 2 },
      { k: 'undo', i: 0 },
      { k: 'review', approved: false },
    ]);
  });
});
