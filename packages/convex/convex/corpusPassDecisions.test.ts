/**
 * **The pass's decisions, their rules and their undos** (B01-7d, GR45): `decidePattern`,
 * `decideCandidate`, `reopenCorpusTask` and `recomputeForBody`'s record, each through its mutation as
 * a moderator would press it — the rule first, the write after, every refusal in the rule's words —
 * and each round trip through History's undo, the pass flipping `done` on its last decision and back
 * to `open` on that decision's undo. The world is `corpusPassTasks.test.ts`': *Ridge Lake*'s pattern
 * (three winters) holding its 2029 pin, and *Gas Pond*'s 2029 pin alone; season 2030.
 *
 * Mutation-checked (each run, seen to fail the tests named, then restored):
 *  - **D1** `decidePattern` not asking the rule (`assertCorpusVerb` dropped): *a pattern suppressed
 *    since refuses both verbs…*;
 *  - (not caught, and named: the undo of a *Leave hidden* skipping its own check that the task is
 *    still decided by its row — the engine's rule that a later row on the target overtakes it refuses
 *    first, so the handler's check is a second line no test can reach through History);
 *  - **D3m** `leaveHiddenImpl` syncing without `leaveHidden`: *Leave hidden and Reopen…*.
 */

import {
  MAX_BODY_FEATURE_NOTE_LENGTH,
  PATTERN_SUPPRESSED_SINCE,
  PIN_PROMOTED_SINCE,
  seasonStartMs,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { rebuildBodyLibrary } from './lib/bodyLibrary';
import { countKeysOf, TASK_LEFT } from './lib/corpusTasks';
import schema from './schema';
import { removeBodyImpl } from './waterBodies';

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

describe('decidePattern (GR45)', () => {
  test('Suppress: the task decided with the suppression’s row; the result carries it and its undo', async () => {
    const { t, mod, pattern } = await world();
    const task = await taskOf(t, pattern._id);
    const result = await mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: task._id,
      verb: 'suppress',
      reason: 'a shadow on the ice',
    });
    expect(result).toMatchObject({ taskId: task._id, undoable: true });
    const row = await t.run((ctx) => ctx.db.get(result.actionId));
    expect(row?.action).toBe('suppress_recurrence');
    expect(await taskOf(t, pattern._id)).toMatchObject({
      status: 'decided',
      decision: 'suppressed',
      decisionActionId: result.actionId,
    });
    await mod.as.mutation(api.undo.run, { actionId: result.actionId, reason: 'real after all' });
    expect((await taskOf(t, pattern._id)).status).toBe('open');
    await expectTallies(t);
  });

  test('Promote: the suggested type when none is sent; the pin it holds decided with it (GR37)', async () => {
    const { t, mod, pattern, ridgePin } = await world();
    const task = await taskOf(t, pattern._id);
    const result = await mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: task._id,
      verb: 'promote',
      note: '  Reported here in most winters  ',
      reason: 'every winter',
    });
    const feature = (await t.run((ctx) =>
      ctx.db.query('bodyFeatures').first(),
    )) as Doc<'bodyFeatures'>;
    expect(feature.type).toBe(pattern.suggestedFeatureType);
    expect(feature.note).toBe('Reported here in most winters');
    // The pin's backlink, and with it its task, by the members' job (B01-7d).
    await drain(t);
    expect(await taskOf(t, ridgePin)).toMatchObject({
      status: 'decided',
      decision: 'promoted',
      decisionActionId: result.actionId,
    });
    await expectTallies(t);
  });

  test('a reason is required to promote or suppress', async () => {
    const { t, mod, pattern } = await world();
    const task = await taskOf(t, pattern._id);
    for (const verb of ['promote', 'suppress'] as const) {
      await expect(
        mod.as.mutation(api.corpusPass.decidePattern, { taskId: task._id, verb, reason: '  ' }),
      ).rejects.toThrow(/A reason is required/);
    }
  });

  test('a note past its cap is refused on either Promote, before anything is written', async () => {
    const { t, mod, pattern, gasPin } = await world();
    const note = 'x'.repeat(MAX_BODY_FEATURE_NOTE_LENGTH + 1);
    await expect(
      mod.as.mutation(api.corpusPass.decidePattern, {
        taskId: (await taskOf(t, pattern._id))._id,
        verb: 'promote',
        note,
        reason: 'Every winter',
      }),
    ).rejects.toThrow(/Keep the note under/);
    await expect(
      mod.as.mutation(api.corpusPass.decideCandidate, {
        taskId: (await taskOf(t, gasPin))._id,
        verb: 'promote',
        note,
        reason: 'Every winter',
      }),
    ).rejects.toThrow(/Keep the note under/);
    expect(await t.run((ctx) => ctx.db.query('bodyFeatures').collect())).toHaveLength(0);
    await expectTallies(t);
  });

  test('a pattern suppressed since refuses both verbs in the rule’s words (D1)', async () => {
    const { t, mod, pattern } = await world();
    await t.run((ctx) => ctx.db.patch(pattern._id, { suppressedAt: 1 }));
    const task = await taskOf(t, pattern._id);
    for (const verb of ['promote', 'suppress'] as const) {
      await expect(
        mod.as.mutation(api.corpusPass.decidePattern, { taskId: task._id, verb, reason: 'r' }),
      ).rejects.toThrow(PATTERN_SUPPRESSED_SINCE);
    }
  });

  test('a pattern a recompute dropped is gone: its task can’t be decided', async () => {
    const { t, mod, pattern } = await world();
    await t.run((ctx) => ctx.db.delete(pattern._id));
    const task = await taskOf(t, pattern._id);
    await expect(
      mod.as.mutation(api.corpusPass.decidePattern, {
        taskId: task._id,
        verb: 'suppress',
        reason: 'r',
      }),
    ).rejects.toThrow(TASK_LEFT.gone);
  });

  test('a pin’s task is not a pattern’s: the lane refuses the verb', async () => {
    const { t, mod, gasPin } = await world();
    const task = await taskOf(t, gasPin);
    await expect(
      mod.as.mutation(api.corpusPass.decidePattern, {
        taskId: task._id,
        verb: 'suppress',
        reason: 'r',
      }),
    ).rejects.toThrow(/isn’t a recurrence pattern/);
  });

  test('a member without the pass’s capability is refused before anything is read', async () => {
    const { t, author, pattern } = await world();
    const task = await taskOf(t, pattern._id);
    await expect(
      author.as.mutation(api.corpusPass.decidePattern, {
        taskId: task._id,
        verb: 'suppress',
        reason: 'r',
      }),
    ).rejects.toThrow();
  });
});

describe('decideCandidate (GR45)', () => {
  test('Promote: the pin’s own target when none is sent; its undo reopens the task', async () => {
    const { t, mod, gasPin } = await world();
    const task = await taskOf(t, gasPin);
    const result = await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: task._id,
      verb: 'promote',
      reason: 'seen twice',
    });
    const feature = (await t.run((ctx) =>
      ctx.db.query('bodyFeatures').first(),
    )) as Doc<'bodyFeatures'>;
    expect(feature.type).toBe('recurring_pressure_ridge');
    expect(await taskOf(t, gasPin)).toMatchObject({ status: 'decided', decision: 'promoted' });
    await mod.as.mutation(api.undo.run, { actionId: result.actionId, reason: 'no' });
    expect((await taskOf(t, gasPin)).status).toBe('open');
    await expectTallies(t);
  });

  test('Promote needs a reason; Leave hidden doesn’t', async () => {
    const { t, mod, gasPin } = await world();
    const task = await taskOf(t, gasPin);
    await expect(
      mod.as.mutation(api.corpusPass.decideCandidate, { taskId: task._id, verb: 'promote' }),
    ).rejects.toThrow(/A reason is required/);
    const left = await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: task._id,
      verb: 'leaveHidden',
    });
    const row = await t.run((ctx) => ctx.db.get(left.actionId));
    expect(row).toMatchObject({
      action: 'leave_hidden',
      targetType: 'corpusTask',
      targetId: task._id,
    });
    expect(row?.reason).toBe('Left hidden, no reason given');
  });

  test('a pin left hidden: a raced second decision’s lock names the decision in words (Co36)', async () => {
    const { t, mod, gasPin } = await world();
    const task = await taskOf(t, gasPin);
    await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: task._id,
      verb: 'leaveHidden',
    });
    const raced = mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: task._id,
      verb: 'promote',
      type: 'gas_hole',
      reason: 'raced',
    });
    await expect(raced).rejects.toThrow('Decided by mod · left hidden');
    await expect(
      mod.as.mutation(api.corpusPass.decideCandidate, { taskId: task._id, verb: 'leaveHidden' }),
    ).rejects.not.toThrow(/left_hidden/);
  });

  test('a pin promoted with its pattern since: the lock answers both verbs', async () => {
    const { t, mod, pattern, ridgePin } = await world();
    await mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: (await taskOf(t, pattern._id))._id,
      verb: 'promote',
      reason: 'every winter',
    });
    await drain(t);
    const task = await taskOf(t, ridgePin);
    await expect(
      mod.as.mutation(api.corpusPass.decideCandidate, { taskId: task._id, verb: 'leaveHidden' }),
    ).rejects.toThrow(/Decided by mod · promoted/);
  });

  test('a pin promoted elsewhere since (the old editor): the rung refuses in its words', async () => {
    const { t, mod, gasPin, gas, author } = await world();
    await t.run(async (ctx) => {
      const feature = await ctx.db.insert('bodyFeatures', {
        waterBodyId: gas,
        type: 'gas_hole',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [5.5, 0.5] },
        radiusMeters: 30,
        bbox: { minLat: 0.4995, minLng: 5.4995, maxLat: 0.5005, maxLng: 5.5005 },
        addedByUserId: author.id,
        active: true,
        createdAt: Date.now(),
      });
      await ctx.db.patch(gasPin, { promotedToFeatureId: feature });
    });
    const task = await taskOf(t, gasPin);
    await expect(
      mod.as.mutation(api.corpusPass.decideCandidate, { taskId: task._id, verb: 'leaveHidden' }),
    ).rejects.toThrow(PIN_PROMOTED_SINCE);
  });

  test('a pin hidden since is refused at once, before the repair leaves its task (GR36)', async () => {
    const { t, mod, gasPin } = await world();
    await t.run((ctx) => ctx.db.patch(gasPin, { moderationStatus: 'hidden' }));
    const task = await taskOf(t, gasPin);
    await expect(
      mod.as.mutation(api.corpusPass.decideCandidate, {
        taskId: task._id,
        verb: 'promote',
        reason: 'r',
      }),
    ).rejects.toThrow(/hidden, withdrawn or merged since/);
  });
});

describe('Leave hidden and Reopen undo each other (D3m)', () => {
  test('left hidden, reopened, left hidden again by the reopen’s undo; the pass with them', async () => {
    const { t, mod, gasPin, ridgePin, pattern } = await world();
    // Two of three decided first, so the third's decision finishes the pass.
    await mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: (await taskOf(t, pattern._id))._id,
      verb: 'promote',
      reason: 'every winter',
    });
    await drain(t);
    expect((await taskOf(t, ridgePin)).status).toBe('decided');
    const task = await taskOf(t, gasPin);
    const left = await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: task._id,
      verb: 'leaveHidden',
      reason: 'one sighting',
    });
    expect(await taskOf(t, gasPin)).toMatchObject({ status: 'decided', decision: 'left_hidden' });
    expect(await passRow(t)).toMatchObject({ state: 'done', doneByUserId: mod.id });
    const reopened = await mod.as.mutation(api.corpusPass.reopenCorpusTask, { taskId: task._id });
    expect((await taskOf(t, gasPin)).status).toBe('open');
    expect((await passRow(t))?.state).toBe('open');
    await mod.as.mutation(api.undo.run, { actionId: reopened.actionId });
    expect(await taskOf(t, gasPin)).toMatchObject({ status: 'decided', decision: 'left_hidden' });
    expect((await passRow(t))?.state).toBe('done');
    await expectTallies(t);
    // The first Leave hidden's undo is overtaken: the reopen's undo left it hidden again since.
    await expect(mod.as.mutation(api.undo.run, { actionId: left.actionId })).rejects.toThrow();
  });

  test('an undo of Leave hidden reopens the task, and the pass (D2)', async () => {
    const { t, mod, gasPin } = await world();
    const task = await taskOf(t, gasPin);
    const left = await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: task._id,
      verb: 'leaveHidden',
    });
    await mod.as.mutation(api.undo.run, { actionId: left.actionId });
    expect((await taskOf(t, gasPin)).status).toBe('open');
    await expectTallies(t);
  });

  test('Reopen refuses a task not left hidden, and a pin hidden since', async () => {
    const { t, mod, gasPin } = await world();
    const task = await taskOf(t, gasPin);
    await expect(
      mod.as.mutation(api.corpusPass.reopenCorpusTask, { taskId: task._id }),
    ).rejects.toThrow(/Only a pin left hidden/);
    await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: task._id,
      verb: 'leaveHidden',
    });
    await t.run((ctx) => ctx.db.patch(gasPin, { moderationStatus: 'hidden' }));
    await expect(
      mod.as.mutation(api.corpusPass.reopenCorpusTask, { taskId: task._id }),
    ).rejects.toThrow(/hidden, withdrawn or merged since/);
  });

  test('Reopen refuses a pin whose lake was removed since, and writes nothing', async () => {
    const { t, mod, gasPin, gas } = await world();
    const task = await taskOf(t, gasPin);
    await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: task._id,
      verb: 'leaveHidden',
    });
    await t.run(async (ctx) => {
      const actor = (await ctx.db.get(mod.id)) as Doc<'profiles'>;
      await removeBodyImpl(ctx, actor, { waterBodyId: gas, reason: 'junk' });
    });
    const rows = () =>
      t.run((ctx) =>
        ctx.db
          .query('moderationActions')
          .filter((q) => q.eq(q.field('action'), 'reopen_corpus_task'))
          .collect(),
      );
    await expect(
      mod.as.mutation(api.corpusPass.reopenCorpusTask, { taskId: task._id }),
    ).rejects.toThrow(TASK_LEFT.removed);
    expect(await rows()).toEqual([]);
    expect((await taskOf(t, gasPin)).status).toBe('decided');
    // The item says so in its can: Reopen is drawn, refused in the same words.
    const read = await mod.as.query(api.corpusTasks.item, { ref: task._id, lane: 'promotion' });
    expect(read.item && 'can' in read.item && read.item.can.reopenCandidate).toBe(
      TASK_LEFT.removed,
    );
    // A library row lagging its lake (a parked refresh) lets neither write through: the decision and
    // History's undo of the Leave hidden ask the lake itself.
    await t.run(async (ctx) => {
      for (const row of await ctx.db
        .query('bodyLibraryRows')
        .withIndex('by_body', (q) => q.eq('waterBodyId', gas))
        .collect()) {
        await ctx.db.patch(row._id, { standing: 'active' });
      }
    });
    await expect(
      mod.as.mutation(api.corpusPass.reopenCorpusTask, { taskId: task._id }),
    ).rejects.toThrow(TASK_LEFT.removed);
    const left = (await taskOf(t, gasPin)).decisionActionId as Id<'moderationActions'>;
    await expect(mod.as.mutation(api.undo.run, { actionId: left })).rejects.toThrow(
      TASK_LEFT.removed,
    );
    expect(await rows()).toEqual([]);
  });

  test('Reopen goes through on a live lake whose library row still says removed', async () => {
    const { t, mod, gasPin, gas } = await world();
    const task = await taskOf(t, gasPin);
    await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: task._id,
      verb: 'leaveHidden',
    });
    // A restore whose refresh was queued: the row lags, the lake stands.
    await t.run(async (ctx) => {
      await rebuildBodyLibrary(ctx, gas);
      const rows = await ctx.db
        .query('bodyLibraryRows')
        .withIndex('by_body', (q) => q.eq('waterBodyId', gas))
        .collect();
      expect(rows.length).toBeGreaterThan(0);
      for (const row of await ctx.db
        .query('bodyLibraryRows')
        .withIndex('by_body', (q) => q.eq('waterBodyId', gas))
        .collect()) {
        await ctx.db.patch(row._id, { standing: 'removed' });
      }
    });
    await mod.as.mutation(api.corpusPass.reopenCorpusTask, { taskId: task._id });
    expect((await taskOf(t, gasPin)).status).toBe('open');
  });

  test('an undo of Leave hidden after the pin was decided again is refused in words', async () => {
    const { t, mod, gasPin } = await world();
    const task = await taskOf(t, gasPin);
    const left = await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: task._id,
      verb: 'leaveHidden',
    });
    await mod.as.mutation(api.corpusPass.reopenCorpusTask, { taskId: task._id });
    await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: task._id,
      verb: 'promote',
      reason: 'seen again',
    });
    await expect(mod.as.mutation(api.undo.run, { actionId: left.actionId })).rejects.toThrow();
  });
});

describe('the pass ended under a task (D328)', () => {
  test('a decision on last season’s task is refused: the pass ended', async () => {
    const { t, mod, gasPin } = await world();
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
    const task = await taskOf(t, gasPin);
    await expect(
      mod.as.mutation(api.corpusPass.decideCandidate, { taskId: task._id, verb: 'leaveHidden' }),
    ).rejects.toThrow(TASK_LEFT.ended);
  });

  test('an ended pass’s open tasks leave ended, a page at a time, its record kept', async () => {
    const { t, gasPin } = await world();
    const pass = (await passRow(t)) as Doc<'corpusPasses'>;
    await t.run((ctx) =>
      ctx.db.patch(pass._id, { state: 'ended', endedAt: Date.now(), endedOpen: 3 }),
    );
    expect(await t.mutation(internal.corpusPasses.leaveEndedTasks, { season: SEASON })).toEqual({
      left: 3,
      more: false,
    });
    expect(await taskOf(t, gasPin)).toMatchObject({ status: 'left', leftBecause: 'ended' });
    expect(await passRow(t)).toMatchObject({ state: 'ended', total: 3, decided: 0, endedOpen: 3 });
    const counts = await t.run((ctx) => ctx.db.query('corpusTaskCounts').collect());
    for (const row of counts) expect(row.count, row.key).toBe(0);
  });
});

describe('an ended pass’s leaving job that died', () => {
  test('the repair’s pass lap leaves its open tasks ended (D328)', async () => {
    const { t, gasPin } = await world();
    const pass = (await passRow(t)) as Doc<'corpusPasses'>;
    // Ended, its leaving job never run (killed with its transaction's schedule).
    await t.run((ctx) =>
      ctx.db.patch(pass._id, { state: 'ended', endedAt: Date.now(), endedOpen: 3 }),
    );
    const dry = await t.mutation(internal.corpusTaskJobs.repair, { dryRun: true, pageCap: 20 });
    expect(dry.drift.pass_drift).toBe(3);
    await t.mutation(internal.corpusTaskJobs.repair, { pageCap: 20 });
    expect(await taskOf(t, gasPin)).toMatchObject({ status: 'left', leftBecause: 'ended' });
    expect(await passRow(t)).toMatchObject({ state: 'ended', total: 3, endedOpen: 3 });
  });
});

describe('Recompute this lake is recorded (GR45)', () => {
  test('a recompute_recurrence row naming the lake, with no undo', async () => {
    const { t, mod, ridge } = await world();
    await mod.as.mutation(api.recurrence.recomputeForBody, { waterBodyId: ridge });
    const row = await t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .filter((q) => q.eq(q.field('action'), 'recompute_recurrence'))
        .first(),
    );
    expect(row).toMatchObject({ targetType: 'waterbody', targetId: ridge, actorId: mod.id });
    expect(row?.reason).toMatch(/Recomputed/);
    await expect(
      mod.as.mutation(api.undo.run, { actionId: row?._id as Id<'moderationActions'> }),
    ).rejects.toThrow();
  });
});
