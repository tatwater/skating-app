/**
 * **The pass's tasks: the opening's filing, the sync, the reopen** (B01-7d, GR34–GR37). Every task
 * here is filed by the real opening (a window tick, the run drained), and every change is a write to
 * its subject followed by the one sync — the rule (`passTaskState`) and the write
 * (`lib/corpusTaskKinds/pass.ts`) the hooks, the repair and the undo's reopen share.
 *
 * The world, season 2030 (its candidates are winter 2029–30's pins):
 * - *Ridge Lake*: a ridge pinned in 2027, 2028 and 2029 — one pattern seen in three winters (a task),
 *   and its 2029 pin a candidate inside it (GR37: each records the other);
 * - *Gas Pond*: one pin in 2029 — a one-winter pattern (tallied, read-only) and a candidate alone.
 *
 * Mutation-checked (each run, seen to fail the tests named, then restored):
 *  - **T1** `syncPassTask` syncing the newest pass even when it ended, or an older season's task
 *    (the season filter dropped): *only the current pass's tasks move*;
 *  - **T2** `reopenPassTasks` reopening only the first task of the row: *an undo reopens every task
 *    its row decided (GR37)*;
 *  - **T3** the opening filing without its key check (`'exists'` never answered): *the opening files
 *    one task a subject…* (`corpusPasses.test.ts`) and *a doubled opening files nothing twice*;
 *  - **T4** `planBodyTasks` not skipping the pass kinds (`BODY_TASK_KINDS` with `pattern`): *a body’s
 *    own sync never touches its pass tasks*.
 */

import { seasonStartMs } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { writeAudit } from './lib/audit';
import { syncPassTask, syncPassTasks } from './lib/corpusPass';
import { countKeysOf, reopenTask, syncBodyTasks } from './lib/corpusTasks';
import { mergeHazards } from './lib/hazardMerge';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const DAY = 86_400_000;
const SEASON = 2030;
const JULY_2 = Date.UTC(SEASON, 6, 2, 14);

const backend = () => convexTest(schema, modules);
type T = ReturnType<typeof backend>;

afterEach(() => {
  vi.useRealTimers();
});

const PREFS = {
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

async function seedUser(t: T, subject: string, role: 'member' | 'moderator' | 'admin' = 'member') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seedBody(t: T, name: string, at = 0) {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [at, 0],
            [at, 1],
            [at + 1, 1],
            [at + 1, 0],
            [at, 0],
          ],
        ],
      },
      bbox: { minLat: 0, minLng: at, maxLat: 1, maxLng: at + 1 },
      centroid: { lat: 0.5, lng: at + 0.5 },
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  );
}

async function seedHazard(
  t: T,
  waterBodyId: Id<'waterBodies'>,
  authorId: Id<'profiles'>,
  season: number,
  at = 0,
) {
  const reported = seasonStartMs(season) + 190 * DAY;
  return t.run((ctx) =>
    ctx.db.insert('hazards', {
      waterBodyId,
      type: 'pressure_ridge',
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point' as const, coordinates: [at + 0.5, 0.5] },
      radiusMeters: 30,
      bbox: { minLat: 0.4995, minLng: at + 0.4995, maxLat: 0.5005, maxLng: at + 0.5005 },
      createdByUserId: authorId,
      photoIds: [],
      status: 'active' as const,
      moderationStatus: 'visible' as const,
      firstReportedAt: reported,
      lastConfirmedAt: reported,
      confirmCount: 0,
      goneCount: 0,
      createdAt: reported,
    }),
  );
}

const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const tasks = (t: T) => t.run((ctx) => ctx.db.query('corpusTasks').collect());
const passRow = (t: T, season = SEASON) =>
  t.run((ctx) =>
    ctx.db
      .query('corpusPasses')
      .withIndex('by_season', (q) => q.eq('season', season))
      .first(),
  );
const taskOf = async (t: T, subjectId: string) =>
  (await tasks(t)).find((x) => x.subjectId === subjectId) as Doc<'corpusTasks'>;

/** The world above, its pass opened by a window tick. */
async function world() {
  vi.useFakeTimers();
  vi.setSystemTime(JULY_2);
  const t = backend();
  const author = await seedUser(t, 'author');
  const mod = await seedUser(t, 'mod', 'moderator');
  const ridge = await seedBody(t, 'Ridge Lake');
  for (const season of [2027, 2028]) await seedHazard(t, ridge, author.id, season);
  const ridgePin = await seedHazard(t, ridge, author.id, 2029);
  const gas = await seedBody(t, 'Gas Pond', 5);
  const gasPin = await seedHazard(t, gas, author.id, 2029, 5);
  await t.mutation(internal.recurrence.maybeRunRollover, {});
  await drain(t);
  const pattern = (await t.run((ctx) =>
    ctx.db
      .query('hazardRecurrence')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', ridge))
      .first(),
  )) as Doc<'hazardRecurrence'>;
  return { t, author, mod, ridge, gas, ridgePin, gasPin, pattern };
}

/** Every count row equals a recount of the open tasks, and the pass row a recount of its tasks. */
async function expectTallies(t: T, season = SEASON) {
  const all = await tasks(t);
  const want = new Map<string, number>();
  for (const task of all) {
    for (const key of countKeysOf(task)) want.set(key, (want.get(key) ?? 0) + 1);
  }
  const rows = await t.run((ctx) => ctx.db.query('corpusTaskCounts').collect());
  for (const row of rows) expect(row.count, row.key).toBe(want.get(row.key) ?? 0);
  for (const [key, count] of want) expect(rows.find((r) => r.key === key)?.count, key).toBe(count);
  const pass = await passRow(t, season);
  const mine = all.filter((x) => x.season === season);
  expect(pass?.total).toBe(mine.filter((x) => x.status !== 'left').length);
  expect(pass?.decided).toBe(mine.filter((x) => x.status === 'decided').length);
}

const sync = (t: T, kind: 'pattern' | 'candidate', id: string, actorId?: Id<'profiles'>) =>
  t.run((ctx) => syncPassTask(ctx, kind, id, actorId !== undefined ? { actorId } : {}));

describe('the opening files the pass’s tasks (GR34, GR37)', () => {
  test('a pattern of two or more winters and last winter’s pins, each linked to the other', async () => {
    const { t, ridge, gas, ridgePin, gasPin, pattern } = await world();
    expect(await passRow(t)).toMatchObject({ state: 'open', total: 3, decided: 0, oneWinter: 1 });
    expect(await taskOf(t, pattern._id)).toMatchObject({
      key: `pattern:${SEASON}:${pattern._id}`,
      kind: 'pattern',
      lane: 'recurrence',
      facet: 'twoOrMore',
      waterBodyId: ridge,
      season: SEASON,
      linkedSubjectId: ridgePin,
      rankKey: -pattern.priority,
    });
    expect(await taskOf(t, ridgePin)).toMatchObject({
      key: `candidate:${SEASON}:${ridgePin}`,
      kind: 'candidate',
      lane: 'promotion',
      facet: '',
      linkedSubjectId: pattern._id,
    });
    const alone = await taskOf(t, gasPin);
    expect(alone).toMatchObject({ waterBodyId: gas, status: 'open' });
    expect(alone.linkedSubjectId).toBeUndefined();
    await expectTallies(t);
  });

  test('a doubled opening files nothing twice (T3)', async () => {
    const { t } = await world();
    const pass = (await passRow(t)) as Doc<'corpusPasses'>;
    await t.run((ctx) =>
      ctx.db.patch(pass._id, {
        state: 'computing',
        opening: { phase: 'candidates', cursor: null },
      }),
    );
    await t.mutation(internal.corpusPasses.openPass, { passId: pass._id });
    await drain(t);
    expect(await tasks(t)).toHaveLength(3);
    expect(await passRow(t)).toMatchObject({ state: 'open', total: 3 });
    await expectTallies(t);
  });

  test('a body’s own sync never touches its pass tasks (T4)', async () => {
    const { t, ridge } = await world();
    const before = await tasks(t);
    await t.run((ctx) => syncBodyTasks(ctx, ridge));
    await t.run((ctx) => ctx.db.patch(ridge, { removedAt: Date.now() }));
    await t.run((ctx) => syncBodyTasks(ctx, ridge));
    expect(await tasks(t)).toEqual(before);
  });
});

describe('each subject change, re-derived by the sync (GR35)', () => {
  test('a pattern suppressed is decided; unsuppressed, open again', async () => {
    const { t, mod, pattern } = await world();
    await t.run((ctx) => ctx.db.patch(pattern._id, { suppressedAt: Date.now() }));
    await sync(t, 'pattern', pattern._id, mod.id);
    expect(await taskOf(t, pattern._id)).toMatchObject({
      status: 'decided',
      decision: 'suppressed',
      decidedByUserId: mod.id,
    });
    expect(await passRow(t)).toMatchObject({ state: 'open', total: 3, decided: 1 });
    await expectTallies(t);
    await t.run((ctx) => ctx.db.patch(pattern._id, { suppressedAt: undefined }));
    await sync(t, 'pattern', pattern._id);
    const back = await taskOf(t, pattern._id);
    expect(back.status).toBe('open');
    expect(back.decision).toBeUndefined();
    expect(back.decidedByUserId).toBeUndefined();
    await expectTallies(t);
  });

  test('a pattern a recompute dropped leaves gone, and the total falls', async () => {
    const { t, pattern } = await world();
    await t.run((ctx) => ctx.db.delete(pattern._id));
    await sync(t, 'pattern', pattern._id);
    expect(await taskOf(t, pattern._id)).toMatchObject({ status: 'left', leftBecause: 'gone' });
    expect(await passRow(t)).toMatchObject({ total: 2, decided: 0 });
    await expectTallies(t);
  });

  test('a pin hidden leaves gone; shown again, it is asked again', async () => {
    const { t, gasPin } = await world();
    await t.run((ctx) => ctx.db.patch(gasPin, { moderationStatus: 'hidden' }));
    await sync(t, 'candidate', gasPin);
    expect(await taskOf(t, gasPin)).toMatchObject({ status: 'left', leftBecause: 'gone' });
    expect(await passRow(t)).toMatchObject({ total: 2 });
    await t.run((ctx) => ctx.db.patch(gasPin, { moderationStatus: 'visible' }));
    await sync(t, 'candidate', gasPin);
    const back = await taskOf(t, gasPin);
    expect(back.status).toBe('open');
    expect(back.leftBecause).toBeUndefined();
    expect(await passRow(t)).toMatchObject({ total: 3 });
    await expectTallies(t);
  });

  test('a pin left hidden, hidden and shown again: its Leave hidden stands as its record says', async () => {
    const { t, gasPin, mod } = await world();
    const left = await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: (await taskOf(t, gasPin))._id,
      verb: 'leaveHidden',
    });
    await t.run((ctx) => ctx.db.patch(gasPin, { moderationStatus: 'hidden' }));
    await sync(t, 'candidate', gasPin);
    expect(await taskOf(t, gasPin)).toMatchObject({ status: 'left', leftBecause: 'gone' });
    await t.run((ctx) => ctx.db.patch(gasPin, { moderationStatus: 'visible' }));
    await sync(t, 'candidate', gasPin);
    expect(await taskOf(t, gasPin)).toMatchObject({
      status: 'decided',
      decision: 'left_hidden',
      decisionActionId: left.actionId,
      decidedByUserId: mod.id,
    });
    await expectTallies(t);
  });

  test('a pin merged into another leaves gone; one promoted is decided', async () => {
    const { t, gasPin, ridgePin, ridge, author } = await world();
    await t.run((ctx) => ctx.db.patch(gasPin, { mergedIntoHazardId: ridgePin }));
    await sync(t, 'candidate', gasPin);
    expect(await taskOf(t, gasPin)).toMatchObject({ status: 'left', leftBecause: 'gone' });
    const feature = await t.run((ctx) =>
      ctx.db.insert('bodyFeatures', {
        waterBodyId: ridge,
        type: 'recurring_pressure_ridge',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [0.5, 0.5] },
        radiusMeters: 30,
        bbox: { minLat: 0.4995, minLng: 0.4995, maxLat: 0.5005, maxLng: 0.5005 },
        addedByUserId: author.id,
        active: true,
        createdAt: Date.now(),
      }),
    );
    await t.run((ctx) => ctx.db.patch(ridgePin, { promotedToFeatureId: feature }));
    await sync(t, 'candidate', ridgePin);
    expect(await taskOf(t, ridgePin)).toMatchObject({ status: 'decided', decision: 'promoted' });
    await expectTallies(t);
  });

  test('a pin folded, unmerged, re-merged and unmerged again: its task follows each, eagerly', async () => {
    const { t, gas, gasPin, author, mod } = await world();
    const other = await seedHazard(t, gas, author.id, SEASON, 5);
    // An automatic merge folds the pin: its task leaves at once (and the repair agrees).
    await t.run(async (ctx) => {
      const [survivor, loser] = [await ctx.db.get(other), await ctx.db.get(gasPin)];
      await mergeHazards(ctx, survivor as Doc<'hazards'>, loser as Doc<'hazards'>, {
        reason: 'auto',
      });
    });
    expect(await taskOf(t, gasPin)).toMatchObject({ status: 'left', leftBecause: 'gone' });
    await t.mutation(internal.corpusTaskJobs.repair, { pageCap: 20 });
    expect(await taskOf(t, gasPin)).toMatchObject({ status: 'left', leftBecause: 'gone' });
    await expectTallies(t);
    // Unmerged by a moderator: the pin waits again, and so does its task.
    const unmerged = await mod.as.mutation(api.hazards.unmerge, {
      hazardId: gasPin,
      reason: 'two',
    });
    expect((await taskOf(t, gasPin)).status).toBe('open');
    await expectTallies(t);
    // The unmerge's undo re-merges: gone again; that re-merge's undo unmerges: open again.
    await mod.as.mutation(api.undo.run, { actionId: unmerged.actionId, reason: 'one after all' });
    expect(await taskOf(t, gasPin)).toMatchObject({ status: 'left', leftBecause: 'gone' });
    await expectTallies(t);
    const remerge = await t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .withIndex('by_target', (q) => q.eq('targetType', 'hazard').eq('targetId', gasPin))
        .order('desc')
        .first(),
    );
    expect(remerge?.action).toBe('merge_hazards');
    await mod.as.mutation(api.undo.run, {
      actionId: remerge?._id as Id<'moderationActions'>,
      reason: 'two after all',
    });
    expect((await taskOf(t, gasPin)).status).toBe('open');
    await expectTallies(t);
  });

  test('a pin hidden by moderation and restored: its task leaves and comes back, eagerly', async () => {
    const { t, gasPin } = await world();
    const admin = await seedUser(t, 'admin-hide', 'admin');
    await admin.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: gasPin,
      status: 'hidden',
      reason: 'spam',
    });
    expect(await taskOf(t, gasPin)).toMatchObject({ status: 'left', leftBecause: 'gone' });
    await t.mutation(internal.corpusTaskJobs.repair, { pageCap: 20 });
    await admin.as.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: gasPin,
      status: 'visible',
    });
    expect((await taskOf(t, gasPin)).status).toBe('open');
    await expectTallies(t);
  });

  test('a pin left hidden, then withdrawn by its author: its task leaves gone at once, before its erasure', async () => {
    const { t, gas, gasPin, mod, author } = await world();
    await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: (await taskOf(t, gasPin))._id,
      verb: 'leaveHidden',
    });
    expect((await taskOf(t, gasPin)).decision).toBe('left_hidden');
    // Its lake's one-winter pattern taken away, so nothing joins the pin (the withdrawal's rule).
    await t.run(async (ctx) => {
      const rows = await ctx.db
        .query('hazardRecurrence')
        .withIndex('by_water_body', (q) => q.eq('waterBodyId', gas))
        .collect();
      for (const row of rows) await ctx.db.delete(row._id);
    });
    await author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: gasPin });
    // The drift repair walks open tasks only: without the withdrawal's own sync this one would stay
    // decided, and its Left hidden row would have no pin once the erasure deletes it.
    expect(await taskOf(t, gasPin)).toMatchObject({ status: 'left', leftBecause: 'gone' });
    await expectTallies(t);
  });

  test('a lake removed: its waiting tasks leave gone, a decision on record stands', async () => {
    const { t, mod, ridge, pattern, ridgePin } = await world();
    await t.run((ctx) => ctx.db.patch(pattern._id, { suppressedAt: Date.now() }));
    await sync(t, 'pattern', pattern._id, mod.id);
    await t.run((ctx) => ctx.db.patch(ridge, { removedAt: Date.now() }));
    await sync(t, 'pattern', pattern._id);
    await sync(t, 'candidate', ridgePin);
    expect(await taskOf(t, pattern._id)).toMatchObject({ status: 'decided' });
    expect(await taskOf(t, ridgePin)).toMatchObject({ status: 'left', leftBecause: 'gone' });
    await expectTallies(t);
  });

  test('a subject the opening filed no task for gets none', async () => {
    const { t, author, gas } = await world();
    const later = await seedHazard(t, gas, author.id, 2030, 5);
    const out = await sync(t, 'candidate', later);
    expect(out).toEqual({ filed: 0, refreshed: 0, left: 0 });
    expect(await tasks(t)).toHaveLength(3);
  });
});

describe('the pass row moves with its tasks (GR32, fork 13)', () => {
  test('done on the last decision, naming who; open again on any reopening', async () => {
    const { t, mod, pattern, ridgePin, gasPin, ridge, author } = await world();
    const feature = await t.run((ctx) =>
      ctx.db.insert('bodyFeatures', {
        waterBodyId: ridge,
        type: 'recurring_pressure_ridge',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [0.5, 0.5] },
        radiusMeters: 30,
        bbox: { minLat: 0.4995, minLng: 0.4995, maxLat: 0.5005, maxLng: 0.5005 },
        addedByUserId: author.id,
        active: true,
        createdAt: Date.now(),
      }),
    );
    await t.run(async (ctx) => {
      await ctx.db.patch(pattern._id, { suppressedAt: Date.now() });
      await ctx.db.patch(ridgePin, { promotedToFeatureId: feature });
      await ctx.db.patch(gasPin, { promotedToFeatureId: feature });
    });
    await sync(t, 'pattern', pattern._id, mod.id);
    await sync(t, 'candidate', ridgePin, mod.id);
    expect((await passRow(t))?.state).toBe('open');
    vi.setSystemTime(JULY_2 + DAY);
    await sync(t, 'candidate', gasPin, mod.id);
    expect(await passRow(t)).toMatchObject({
      state: 'done',
      total: 3,
      decided: 3,
      doneByUserId: mod.id,
      doneAt: JULY_2 + DAY,
    });
    await t.run((ctx) => ctx.db.patch(pattern._id, { suppressedAt: undefined }));
    await sync(t, 'pattern', pattern._id);
    const reopened = (await passRow(t)) as Doc<'corpusPasses'>;
    expect(reopened).toMatchObject({ state: 'open', total: 3, decided: 2 });
    expect(reopened.doneAt).toBeUndefined();
    expect(reopened.doneByUserId).toBeUndefined();
    await expectTallies(t);
  });

  test('every task leaving gone makes a done pass with nothing owed and no finisher', async () => {
    const { t, pattern, ridgePin, gasPin } = await world();
    await t.run(async (ctx) => {
      await ctx.db.delete(pattern._id);
      await ctx.db.patch(ridgePin, { moderationStatus: 'hidden' });
      await ctx.db.patch(gasPin, { moderationStatus: 'hidden' });
    });
    await sync(t, 'pattern', pattern._id);
    await sync(t, 'candidate', ridgePin);
    await sync(t, 'candidate', gasPin);
    const pass = await passRow(t);
    expect(pass).toMatchObject({ state: 'done', total: 0, decided: 0 });
    expect(pass?.doneByUserId).toBeUndefined();
  });
});

describe('only the current pass’s tasks move (T1)', () => {
  test('a newer pass begun: last season’s tasks are frozen as they stand', async () => {
    const { t, pattern } = await world();
    await t.run((ctx) =>
      ctx.db.insert('corpusPasses', {
        season: SEASON + 1,
        state: 'computing',
        startedAt: Date.now(),
        total: 0,
        decided: 0,
        oneWinter: 0,
        skippedBodies: 0,
      }),
    );
    const before = await taskOf(t, pattern._id);
    await t.run((ctx) => ctx.db.patch(pattern._id, { suppressedAt: Date.now() }));
    await sync(t, 'pattern', pattern._id);
    expect(await taskOf(t, pattern._id)).toEqual(before);
    expect(await passRow(t)).toMatchObject({ total: 3, decided: 0 });
  });

  test('the newest pass ended: nothing is current, nothing moves', async () => {
    const { t, pattern } = await world();
    const pass = (await passRow(t)) as Doc<'corpusPasses'>;
    await t.run((ctx) => ctx.db.patch(pass._id, { state: 'ended', endedAt: 1, endedOpen: 3 }));
    const before = await taskOf(t, pattern._id);
    await t.run((ctx) => ctx.db.delete(pattern._id));
    await sync(t, 'pattern', pattern._id);
    expect(await taskOf(t, pattern._id)).toEqual(before);
  });
});

describe('a pattern’s promotion decides the pins it holds; its undo reopens them all (GR37)', () => {
  test('an undo reopens every task its row decided (T2)', async () => {
    const { t, mod, ridge, author, pattern, ridgePin, gasPin } = await world();
    const { actionId, feature } = await t.run(async (ctx) => {
      const feature = await ctx.db.insert('bodyFeatures', {
        waterBodyId: ridge,
        type: 'recurring_pressure_ridge',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [0.5, 0.5] },
        radiusMeters: 30,
        bbox: { minLat: 0.4995, minLng: 0.4995, maxLat: 0.5005, maxLng: 0.5005 },
        addedByUserId: author.id,
        active: true,
        createdAt: Date.now(),
      });
      await ctx.db.patch(pattern._id, { promotedToFeatureId: feature });
      for (const id of pattern.memberHazardIds) {
        await ctx.db.patch(id, { promotedToFeatureId: feature });
      }
      const actionId = await writeAudit(ctx, {
        actorId: mod.id,
        action: 'promote_recurrence',
        targetType: 'bodyFeature',
        targetId: feature,
        reason: 'seen every winter',
        metadata: { recurrenceId: pattern._id },
      });
      // As the promotion and its members' job do (B01-7d): the pattern's task, then its pins'.
      await syncPassTask(ctx, 'pattern', pattern._id, { actionId, actorId: mod.id });
      await syncPassTasks(ctx, 'candidate', pattern.memberHazardIds, { actionId, actorId: mod.id });
      return { actionId, feature };
    });
    for (const id of [pattern._id, ridgePin]) {
      expect(await taskOf(t, id)).toMatchObject({
        status: 'decided',
        decision: 'promoted',
        decisionActionId: actionId,
        decidedByUserId: mod.id,
      });
    }
    expect((await taskOf(t, gasPin)).status).toBe('open');
    expect(await passRow(t)).toMatchObject({ decided: 2 });
    // The demote's half (S9's): the pattern's link cleared, as its inverse does; then the engine's
    // reopen — which re-derives the pattern's task alone: a feature's pins reopen with their
    // backlinks, in its members' job (B01-7d), never a pattern's 2,000 pins in the undo.
    const outcome = await t.run(async (ctx) => {
      await ctx.db.patch(feature, { active: false });
      await ctx.db.patch(pattern._id, { promotedToFeatureId: undefined });
      return reopenTask(ctx, actionId);
    });
    expect(outcome).toBe('reopened');
    expect((await taskOf(t, pattern._id)).status).toBe('open');
    expect((await taskOf(t, ridgePin)).status).toBe('decided');
    // The members' job's half: each backlink cleared and its task synced with it.
    await t.run(async (ctx) => {
      for (const id of pattern.memberHazardIds) {
        await ctx.db.patch(id, { promotedToFeatureId: undefined });
      }
      await syncPassTasks(ctx, 'candidate', pattern.memberHazardIds);
    });
    for (const id of [pattern._id, ridgePin]) expect((await taskOf(t, id)).status).toBe('open');
    expect(await passRow(t)).toMatchObject({ state: 'open', decided: 0, total: 3 });
    await expectTallies(t);
  });

  test('a reopen whose subject is still decided is overtaken, and writes nothing', async () => {
    const { t, mod, pattern } = await world();
    const actionId = await t.run(async (ctx) => {
      await ctx.db.patch(pattern._id, { suppressedAt: Date.now() });
      const actionId = await writeAudit(ctx, {
        actorId: mod.id,
        action: 'suppress_recurrence',
        targetType: 'hazardRecurrence',
        targetId: pattern._id,
        reason: 'a shadow',
        metadata: {},
      });
      await syncPassTask(ctx, 'pattern', pattern._id, { actionId, actorId: mod.id });
      return actionId;
    });
    const before = await tasks(t);
    expect(await t.run((ctx) => reopenTask(ctx, actionId))).toBe('overtaken');
    expect(await tasks(t)).toEqual(before);
  });
});

describe('a body merge re-homes the pass’s tasks, and its unmerge brings them back (GR35)', () => {
  test('the pin’s task follows it to the survivor and back; the merged lake’s pattern leaves', async () => {
    const { t, ridge, gas, ridgePin, pattern } = await world();
    const admin = await seedUser(t, 'admin', 'admin');
    const merged = await admin.as.mutation(api.waterBodies.merge, {
      survivorId: gas,
      loserId: ridge,
    });
    await drain(t);
    expect(await taskOf(t, ridgePin)).toMatchObject({ waterBodyId: gas, status: 'open' });
    expect(await taskOf(t, pattern._id)).toMatchObject({ status: 'left', leftBecause: 'gone' });
    await expectTallies(t);
    await admin.as.mutation(api.undo.run, { actionId: merged.actionId, reason: 'Two lakes' });
    await drain(t);
    expect(await taskOf(t, ridgePin)).toMatchObject({ waterBodyId: ridge, status: 'open' });
    // The merged lake's pattern was recomputed away meanwhile: membership is the opening's, and a
    // pattern the recompute made since is in no pass (fork 8).
    expect((await taskOf(t, pattern._id)).status).toBe('left');
    await expectTallies(t);
  });
});

describe('the hooks: every writer of a subject syncs its task (GR36)', () => {
  test('suppress and unsuppress decide and reopen the pattern’s task, with the row', async () => {
    const { t, mod, pattern } = await world();
    await mod.as.mutation(api.recurrence.suppress, {
      recurrenceId: pattern._id,
      reason: 'a shadow',
    });
    const decided = await taskOf(t, pattern._id);
    expect(decided).toMatchObject({
      status: 'decided',
      decision: 'suppressed',
      decidedByUserId: mod.id,
    });
    const row = await t.run((ctx) =>
      ctx.db.get(decided.decisionActionId as Id<'moderationActions'>),
    );
    expect(row?.action).toBe('suppress_recurrence');
    await mod.as.mutation(api.recurrence.unsuppress, { recurrenceId: pattern._id, reason: 'real' });
    expect((await taskOf(t, pattern._id)).status).toBe('open');
    await expectTallies(t);
  });

  test('a pattern’s promotion decides its own task and its pin’s with one row; its undo reopens both', async () => {
    const { t, mod, pattern, ridgePin, gasPin } = await world();
    await mod.as.mutation(api.recurrence.promoteFromRecurrence, {
      recurrenceId: pattern._id,
      type: 'recurring_pressure_ridge',
      reason: 'every winter',
    });
    // The pin's task waits on its backlink, which the members' job sets (B01-7d): open until it runs.
    expect((await taskOf(t, ridgePin)).status).toBe('open');
    await drain(t);
    const own = await taskOf(t, pattern._id);
    const pin = await taskOf(t, ridgePin);
    expect(own).toMatchObject({ status: 'decided', decision: 'promoted' });
    expect(pin).toMatchObject({ status: 'decided', decision: 'promoted' });
    expect(pin.decisionActionId).toBe(own.decisionActionId);
    expect((await taskOf(t, gasPin)).status).toBe('open');
    await expectTallies(t);
    await mod.as.mutation(api.undo.run, {
      actionId: own.decisionActionId as Id<'moderationActions'>,
      reason: 'not yet',
    });
    expect((await taskOf(t, pattern._id)).status).toBe('open');
    await drain(t);
    expect((await taskOf(t, ridgePin)).status).toBe('open');
    expect(await passRow(t)).toMatchObject({ state: 'open', decided: 0, total: 3 });
    await expectTallies(t);
  });

  test('a suppressed or stale pattern is refused promotion, before any write (GR45)', async () => {
    const { t, mod, pattern } = await world();
    await t.run((ctx) => ctx.db.patch(pattern._id, { suppressedAt: 1 }));
    const promote = () =>
      mod.as.mutation(api.recurrence.promoteFromRecurrence, {
        recurrenceId: pattern._id,
        type: 'recurring_pressure_ridge',
        reason: 'r',
      });
    await expect(promote()).rejects.toThrow(/suppressed; unsuppress it/);
    await t.run((ctx) => ctx.db.patch(pattern._id, { suppressedAt: undefined, staleSince: 1 }));
    await expect(promote()).rejects.toThrow(/nothing current to promote/);
    expect(await t.run((ctx) => ctx.db.query('bodyFeatures').collect())).toHaveLength(0);
  });

  test('a pin’s promotion decides its task; its undo reopens it', async () => {
    const { t, mod, gasPin } = await world();
    await mod.as.mutation(api.bodyFeatures.promote, {
      hazardId: gasPin,
      type: 'gas_hole',
      reason: 'it bubbles',
    });
    const task = await taskOf(t, gasPin);
    expect(task).toMatchObject({
      status: 'decided',
      decision: 'promoted',
      decidedByUserId: mod.id,
    });
    await mod.as.mutation(api.undo.run, {
      actionId: task.decisionActionId as Id<'moderationActions'>,
      reason: 'no',
    });
    expect((await taskOf(t, gasPin)).status).toBe('open');
    await expectTallies(t);
  });

  test('a Recompute that drops a pattern leaves its task gone', async () => {
    const { t, mod, ridge, pattern } = await world();
    await t.run(async (ctx) => {
      for (const id of pattern.memberHazardIds)
        await ctx.db.patch(id, { moderationStatus: 'hidden' });
    });
    await mod.as.mutation(api.recurrence.recomputeForBody, { waterBodyId: ridge });
    expect(await taskOf(t, pattern._id)).toMatchObject({ status: 'left', leftBecause: 'gone' });
    expect(await passRow(t)).toMatchObject({ total: 2 });
  });
});

describe('the drift repair’s pass lap (GR36)', () => {
  test('a pin hidden unhooked: the dry run finds it, the repair leaves its task gone', async () => {
    const { t, gasPin } = await world();
    await t.run((ctx) => ctx.db.patch(gasPin, { moderationStatus: 'hidden' }));
    const dry = await t.mutation(internal.corpusTaskJobs.repair, { dryRun: true, pageCap: 20 });
    expect(dry.drift.pass_drift).toBe(1);
    expect((await taskOf(t, gasPin)).status).toBe('open');
    const wet = await t.mutation(internal.corpusTaskJobs.repair, { pageCap: 20 });
    expect(wet.drift.pass_drift).toBe(1);
    expect(await taskOf(t, gasPin)).toMatchObject({ status: 'left', leftBecause: 'gone' });
    await expectTallies(t);
    const again = await t.mutation(internal.corpusTaskJobs.repair, { dryRun: true, pageCap: 20 });
    expect(again.drift.pass_drift ?? 0).toBe(0);
  });
});
