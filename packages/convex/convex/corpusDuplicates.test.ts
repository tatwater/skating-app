/**
 * **The Duplicates lane's decisions** (B01-7b, `corpusDuplicates.ts`): *Keep A* / *Keep B* (the merge
 * deciding its pair) and the unmerge's reopen; *Not duplicates* and `redup_bodies`; *Looks right* and
 * its unsettle; the rule and the write saying the same thing for every verb × refusal × role; and the
 * counts equal to their tallies after each.
 */

import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { drawnNow } from './corpusDrawn.testing';
import { DISMISSED_BEFORE_UNDO, REDUP_BODY_GONE } from './corpusDuplicates';
import { type CorpusVerb, corpusCan, corpusVerbRefusal, TASK_REFRESHED } from './lib/corpusRules';
import {
  NOT_THIS_SHAPE,
  PAIR_DRAWING_REJECTED,
  PAIR_IN_REVIEW,
} from './lib/corpusRules/duplicates';
import { pairKeyOf } from './lib/corpusTaskKinds/pairs';
import { countKeysOf, NO_SUCH_TASK, syncBodyTasks, TASK_LEFT } from './lib/corpusTasks';
import { SETTLE_ASKED_AGAIN } from './lib/undoHandlersCorpus';
import { UNMERGING_REFUSAL } from './lib/unmergeState';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
type BodyId = Id<'waterBodies'>;
const NOW = Date.UTC(2026, 10, 28, 12);

afterEach(() => {
  vi.useRealTimers();
});

const square = (x: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, 44],
      [x, 44.01],
      [x + 0.01, 44.01],
      [x + 0.01, 44],
      [x, 44],
    ],
  ],
});

async function person(t: T, subject: string, role: 'member' | 'moderator' | 'admin' = 'moderator') {
  const id = await t.run((ctx) =>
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
      createdAt: NOW,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

let nextX = -72;
async function body(t: T, extra: Partial<Doc<'waterBodies'>> = {}): Promise<BodyId> {
  const x = nextX;
  nextX += 0.02;
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Moore Reservoir',
      searchText: 'Moore Reservoir',
      type: 'reservoir',
      source: 'osm',
      externalId: `osm/way/${Math.round((x + 100) * 1000)}`,
      polygon: square(x),
      bbox: { minLat: 44, minLng: x, maxLat: 44.01, maxLng: x + 0.01 },
      centroid: { lat: 44.005, lng: x + 0.005 },
      surfaceAreaSqM: 900_000,
      dedupStatus: 'clean',
      createdAt: NOW,
      displayScore: 0.5,
      ...extra,
      ...(extra.reviewReasons ? { reviewReason: extra.reviewReasons[0] } : {}),
    }),
  );
}

function must<V>(value: V | null | undefined): V {
  if (value === null || value === undefined) throw new Error('expected a value');
  return value;
}

/** Two bodies flagged as each other's duplicates, with the duplicate reason, and their pair task. */
async function pair(t: T, extra: Partial<Doc<'waterBodies'>> = {}) {
  const a0 = await body(t, { reviewReasons: ['duplicate-candidate'], ...extra });
  const b0 = await body(t, { reviewReasons: ['duplicate-candidate'] });
  const [a, b] = a0 < b0 ? [a0, b0] : [b0, a0];
  await t.run(async (ctx) => {
    await ctx.db.patch(a, {
      dedupStatus: 'near_certain',
      duplicateCandidateIds: [b],
      dedupEvidence: [{ otherId: b, reason: 'catalog-id' }],
    });
    await ctx.db.patch(b, {
      dedupStatus: 'near_certain',
      duplicateCandidateIds: [a],
      dedupEvidence: [{ otherId: a, reason: 'catalog-id' }],
    });
    await syncBodyTasks(ctx, a);
    await syncBodyTasks(ctx, b);
  });
  const task = must(
    await t.run((ctx) =>
      ctx.db
        .query('corpusTasks')
        .withIndex('by_key', (q) => q.eq('key', pairKeyOf(a, b)).eq('status', 'open'))
        .first(),
    ),
  );
  return { a, b, task };
}

const get = <K extends 'waterBodies' | 'corpusTasks' | 'moderationActions'>(t: T, id: Id<K>) =>
  t.run((ctx) => ctx.db.get(id));
const tasks = (t: T) => t.run((ctx) => ctx.db.query('corpusTasks').collect());

async function expectCountsTally(t: T) {
  const all = await tasks(t);
  const counts = await t.run((ctx) => ctx.db.query('corpusTaskCounts').collect());
  const tally = new Map<string, number>();
  for (const task of all) {
    for (const key of countKeysOf(task)) tally.set(key, (tally.get(key) ?? 0) + 1);
  }
  const stored = new Map<string, number>();
  for (const row of counts) stored.set(row.key, (stored.get(row.key) ?? 0) + row.count);
  for (const key of new Set([...tally.keys(), ...stored.keys()])) {
    expect(stored.get(key) ?? 0, key).toBe(tally.get(key) ?? 0);
  }
}

async function undo(
  t: T,
  as: Awaited<ReturnType<typeof person>>['as'],
  actionId: Id<'moderationActions'>,
) {
  vi.useFakeTimers();
  await as.mutation(api.undo.run, { actionId, reason: 'Two waters after all' });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();
}

describe('Keep A / Keep B', () => {
  test.each(['keepA', 'keepB'] as const)(
    '%s merges the other side away, deciding the pair with the merge’s row; its undo reopens it',
    async (verb) => {
      const t = harness();
      const mod = await person(t, 'user_mod');
      const { a, b, task } = await pair(t);
      const result = await mod.as.mutation(
        api.corpusDuplicates.decideDuplicate,
        await drawnNow(t, {
          taskId: task._id,
          verb,
        }),
      );
      const [survivor, loser] = verb === 'keepA' ? [a, b] : [b, a];
      expect(must(await get(t, loser))).toMatchObject({
        dedupStatus: 'merged',
        mergedIntoId: survivor,
      });
      const row = must(await get(t, result.actionId));
      expect(row).toMatchObject({ action: 'merge_waterbody', targetId: loser });
      expect(must(await get(t, task._id))).toMatchObject({
        status: 'decided',
        decision: 'merged',
        decisionActionId: result.actionId,
        decidedByUserId: mod.id,
      });
      for (const id of [a, b]) {
        expect(must(await get(t, id)).reviewSettled?.map((s) => s.actionId)).toEqual([
          result.actionId,
        ]);
      }
      expect(result).toMatchObject({ taskId: task._id, undoable: true });
      await expectCountsTally(t);

      await undo(t, mod.as, result.actionId);
      expect(must(await get(t, task._id))).toMatchObject({ status: 'open' });
      expect((await tasks(t)).filter((x) => x.kind === 'pair')).toHaveLength(1);
      for (const id of [a, b]) {
        const back = must(await get(t, id));
        expect(back.reviewSettled).toBeUndefined();
        expect(back.reviewReasons).toEqual(['duplicate-candidate']);
        expect(back.duplicateCandidateIds).toEqual([id === a ? b : a]);
        expect(back.mergedIntoId).toBeUndefined();
      }
      await expectCountsTally(t);
    },
  );
});

describe('Not duplicates', () => {
  test('clears both flags, records what they were, settles the pair; redup_bodies puts it all back', async () => {
    const t = harness();
    const mod = await person(t, 'user_mod');
    const { a, b, task } = await pair(t);
    const result = await mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: task._id,
        verb: 'notDuplicates',
        reason: 'Two reservoirs on one river',
      }),
    );
    const row = must(await get(t, result.actionId));
    expect(row).toMatchObject({
      action: 'dismiss_duplicate',
      targetId: a,
      reason: 'Two reservoirs on one river',
    });
    expect(row.metadata.prev).toEqual([
      {
        id: a,
        dedupStatus: 'near_certain',
        duplicateCandidateIds: [b],
        dedupEvidence: [{ otherId: b, reason: 'catalog-id' }],
      },
      {
        id: b,
        dedupStatus: 'near_certain',
        duplicateCandidateIds: [a],
        dedupEvidence: [{ otherId: a, reason: 'catalog-id' }],
      },
    ]);
    for (const id of [a, b]) {
      const now = must(await get(t, id));
      expect(now).toMatchObject({ dedupStatus: 'clean' });
      // The evidence stays (inert while unlisted); the candidates and the reason go.
      expect([now.duplicateCandidateIds, now.reviewReasons]).toEqual([undefined, undefined]);
    }
    expect(must(await get(t, task._id))).toMatchObject({
      status: 'decided',
      decision: 'dismissed',
    });
    // Nothing open: no solo (the reason is settled), no twin (the flags are gone).
    expect((await tasks(t)).filter((x) => x.status === 'open')).toEqual([]);
    await expectCountsTally(t);

    await undo(t, mod.as, result.actionId);
    const redup = await t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .filter((q) => q.eq(q.field('action'), 'redup_bodies'))
        .collect(),
    );
    expect(redup.map((r) => [r.targetId, r.metadata.waterBodyIds])).toEqual([[a, [a, b]]]);
    expect(must(await get(t, task._id))).toMatchObject({ status: 'open' });
    for (const id of [a, b]) {
      const back = must(await get(t, id));
      expect(back).toMatchObject({ dedupStatus: 'near_certain' });
      expect(back.duplicateCandidateIds).toEqual([id === a ? b : a]);
      expect(back.reviewSettled).toBeUndefined();
      expect(back.reviewReasons).toEqual(['duplicate-candidate']);
    }
    await expectCountsTally(t);
  });

  test('a flag recorded since the dismissal survives its undo (a union, never a loss)', async () => {
    const t = harness();
    const mod = await person(t, 'user_mod');
    const { a, task } = await pair(t);
    const c = await body(t);
    const result = await mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: task._id,
        verb: 'notDuplicates',
      }),
    );
    await t.run(async (ctx) => {
      await ctx.db.patch(a, {
        dedupStatus: 'suspected_duplicate',
        duplicateCandidateIds: [c],
        dedupEvidence: [{ otherId: c, reason: 'import-overlap', iou: 0.4 }],
      });
      await syncBodyTasks(ctx, a);
    });
    await undo(t, mod.as, result.actionId);
    const back = must(await get(t, a));
    expect(back.duplicateCandidateIds?.length).toBe(2);
    expect(back.duplicateCandidateIds).toContain(c);
    expect(back.dedupEvidence?.map((e) => e.otherId)).toContain(c);
    // The status a flag set since stands.
    expect(back.dedupStatus).toBe('suspected_duplicate');
    await expectCountsTally(t);
  });

  test('undone, it puts back only the pair it cleared — never a link a later dismissal cleared', async () => {
    // A < B < C: B is flagged with both. Dismiss A–B, then B–C, then undo A–B: B's `prev` from the
    // first still lists C, which the second dismissal cleared and settled on its own.
    const t = harness();
    const mod = await person(t, 'user_mod');
    const ids = (
      await Promise.all([0, 1, 2].map(() => body(t, { reviewReasons: ['duplicate-candidate'] })))
    ).sort();
    const [a, b, c] = ids as [BodyId, BodyId, BodyId];
    await t.run(async (ctx) => {
      const flag = (self: BodyId, others: BodyId[]) =>
        ctx.db.patch(self, {
          dedupStatus: 'near_certain',
          duplicateCandidateIds: others,
          dedupEvidence: others.map((otherId) => ({ otherId, reason: 'catalog-id' as const })),
        });
      await flag(a, [b]);
      await flag(b, [a, c]);
      await flag(c, [b]);
      for (const id of [a, b, c]) await syncBodyTasks(ctx, id);
    });
    const open = async (x: BodyId, y: BodyId) =>
      t.run((ctx) =>
        ctx.db
          .query('corpusTasks')
          .withIndex('by_key', (q) => q.eq('key', pairKeyOf(x, y)).eq('status', 'open'))
          .first(),
      );
    const ab = await mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: must(await open(a, b))._id,
        verb: 'notDuplicates',
      }),
    );
    await mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: must(await open(b, c))._id,
        verb: 'notDuplicates',
      }),
    );
    await undo(t, mod.as, ab.actionId);
    // A–B is back; B–C stays as its own later decision left it.
    expect(must(await get(t, b)).duplicateCandidateIds ?? []).toEqual([a]);
    // (Evidence for C stays, as a clear leaves it: read only for a partner still listed.)
    expect(must(await get(t, b)).dedupEvidence?.map((e) => e.otherId)).toContain(a);
    expect(must(await get(t, c)).duplicateCandidateIds ?? []).toEqual([]);
    expect(await open(a, b)).not.toBeNull();
    expect(await open(b, c)).toBeNull();
    await expectCountsTally(t);
  });

  test('a dismissal from before undo existed refuses its undo in words', async () => {
    const t = harness();
    const mod = await person(t, 'user_mod');
    const a = await body(t);
    const actionId = await t.run((ctx) =>
      ctx.db.insert('moderationActions', {
        actorId: mod.id,
        action: 'dismiss_duplicate',
        targetType: 'waterbody',
        targetId: a,
        reason: 'Reviewed and judged distinct bodies',
        metadata: { waterBodyIds: [a] },
        createdAt: NOW,
      }),
    );
    await expect(mod.as.mutation(api.undo.run, { actionId, reason: 'Again' })).rejects.toThrow(
      DISMISSED_BEFORE_UNDO,
    );
  });

  test('a body merged away since refuses the undo', async () => {
    const t = harness();
    const mod = await person(t, 'user_mod');
    const { a, b, task } = await pair(t);
    const result = await mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: task._id,
        verb: 'notDuplicates',
      }),
    );
    const other = await body(t);
    await t.run((ctx) => ctx.db.patch(b, { dedupStatus: 'merged', mergedIntoId: other }));
    await expect(
      mod.as.mutation(api.undo.run, { actionId: result.actionId, reason: 'Again' }),
    ).rejects.toThrow(REDUP_BODY_GONE);
    expect(must(await get(t, a)).dedupStatus).toBe('clean');
  });
});

describe('a pair refreshed under its decision (Co40)', () => {
  test('the partner’s catalog partners changed since the lever was drawn: refused, nothing written', async () => {
    const t = harness();
    const mod = await person(t, 'user_mod');
    const { b, task } = await pair(t);
    const drawn = await drawnNow(t, { taskId: task._id, verb: 'notDuplicates' as const });
    // A campaign records the partner's overlap partners: the evidence its settle would record.
    await t.run((ctx) => ctx.db.patch(b, { duplicateOf: [{ osmId: 'way/77' }] }));
    const rows = await t.run(
      async (ctx) => (await ctx.db.query('moderationActions').collect()).length,
    );
    await expect(mod.as.mutation(api.corpusDuplicates.decideDuplicate, drawn)).rejects.toThrow(
      TASK_REFRESHED,
    );
    expect(
      await t.run(async (ctx) => (await ctx.db.query('moderationActions').collect()).length),
    ).toBe(rows);
    expect(await get(t, task._id)).toMatchObject({ status: 'open' });
    await mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, { taskId: task._id, verb: 'notDuplicates' as const }),
    );
    expect(await get(t, task._id)).toMatchObject({ status: 'decided', decision: 'dismissed' });
  });
});

describe('Looks right', () => {
  test.each([
    ['a solo candidate', 'duplicate-candidate'],
    ['a catalog twice', 'same-source-duplicate'],
  ] as const)('settles %s as it is; its undo reopens the task', async (_, reason) => {
    const t = harness();
    const mod = await person(t, 'user_mod');
    const a = await body(t, { reviewReasons: [reason] });
    await t.run((ctx) => syncBodyTasks(ctx, a));
    const [task] = await tasks(t);
    const result = await mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: must(task)._id,
        verb: 'looksRight',
      }),
    );
    expect(must(await get(t, must(task)._id))).toMatchObject({
      status: 'decided',
      decision: 'kept',
    });
    const settled = must(await get(t, a));
    expect(settled.reviewReasons).toBeUndefined();
    expect(settled.reviewSettled?.map((s) => [s.reason, s.evidence])).toEqual([
      [reason, 'unrecorded'],
    ]);
    await expectCountsTally(t);
    await undo(t, mod.as, result.actionId);
    expect(must(await get(t, must(task)._id))).toMatchObject({ status: 'open' });
    expect(must(await get(t, a)).reviewReasons).toEqual([reason]);
    await expectCountsTally(t);
  });

  test('a solo a pair holds since: History offers no undo the run would refuse', async () => {
    const t = harness();
    const mod = await person(t, 'user_mod');
    const a = await body(t, { reviewReasons: ['duplicate-candidate'] });
    await t.run((ctx) => syncBodyTasks(ctx, a));
    const [task] = await tasks(t);
    const result = await mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: must(task)._id,
        verb: 'looksRight',
      }),
    );
    // A partner flagged since names the body: the live pair holds its duplicate question now.
    const c = await body(t);
    await t.run(async (ctx) => {
      await ctx.db.patch(c, {
        dedupStatus: 'near_certain',
        duplicateCandidateIds: [a],
        dedupEvidence: [{ otherId: a, reason: 'catalog-id' }],
      });
      await syncBodyTasks(ctx, c);
    });
    expect((await tasks(t)).filter((x) => x.kind === 'pair' && x.status === 'open')).toHaveLength(
      1,
    );
    const history = await mod.as.query(api.moderation.listActions, {
      targetType: 'waterbody',
      targetId: a,
    });
    expect(history.find((r) => r.id === result.actionId)?.undo).toEqual({
      state: 'unavailable',
      why: SETTLE_ASKED_AGAIN,
    });
    await expect(
      mod.as.mutation(api.undo.run, { actionId: result.actionId, reason: 'Again' }),
    ).rejects.toThrow(SETTLE_ASKED_AGAIN);
  });
});

describe('the rule and the write say the same thing', () => {
  type Case = {
    name: string;
    verb: CorpusVerb & ('keepA' | 'keepB' | 'notDuplicates' | 'looksRight');
    role: 'member' | 'moderator' | 'admin';
    setup: (t: T, w: { a: BodyId; b: BodyId; task: Doc<'corpusTasks'> }) => Promise<void>;
    refusal: string | null;
  };
  const none = async () => {};
  const cases: Case[] = [];
  for (const verb of ['keepA', 'keepB', 'notDuplicates', 'looksRight'] as const) {
    cases.push({
      name: `${verb}: a member lacks the capability`,
      verb,
      role: 'member',
      setup: none,
      refusal: 'Requires moderator role',
    });
  }
  for (const role of ['moderator', 'admin'] as const) {
    for (const verb of ['keepA', 'keepB', 'notDuplicates'] as const) {
      cases.push({ name: `${verb} by a ${role}: allowed`, verb, role, setup: none, refusal: null });
      cases.push({
        name: `${verb} by a ${role}: the partner removed since`,
        verb,
        role,
        setup: async (t, { b }) => {
          await t.run((ctx) => ctx.db.patch(b, { removedAt: NOW }));
        },
        refusal: TASK_LEFT.removed,
      });
      cases.push({
        name: `${verb} by a ${role}: a drawing in the pair back in review`,
        verb,
        role,
        setup: async (t, { b }) => {
          await t.run((ctx) => ctx.db.patch(b, { source: 'user', reviewStatus: 'pending' }));
        },
        refusal: PAIR_IN_REVIEW,
      });
      cases.push({
        name: `${verb} by a ${role}: a drawing in the pair rejected`,
        verb,
        role,
        setup: async (t, { b }) => {
          await t.run((ctx) => ctx.db.patch(b, { source: 'user', reviewStatus: 'rejected' }));
        },
        refusal: PAIR_DRAWING_REJECTED,
      });
      cases.push({
        name: `${verb} by a ${role}: the task decided`,
        verb,
        role,
        setup: async (t, { task }) => {
          await t.run((ctx) => ctx.db.patch(task._id, { status: 'decided' }));
        },
        refusal: 'This has already been decided.',
      });
    }
    cases.push({
      name: `looksRight by a ${role}: not a pair’s decision`,
      verb: 'looksRight',
      role,
      setup: none,
      refusal: NOT_THIS_SHAPE,
    });
    for (const verb of ['keepA', 'keepB'] as const) {
      cases.push({
        name: `${verb} by a ${role}: an unmerge still running on a side`,
        verb,
        role,
        setup: async (t, { a }) => {
          const row = await t.run((ctx) =>
            ctx.db.insert('moderationActions', {
              action: 'unmerge_waterbody',
              targetType: 'waterbody',
              targetId: a,
              reason: 'running',
              createdAt: NOW,
            }),
          );
          await t.run((ctx) => ctx.db.patch(a, { unmergeActionId: row }));
        },
        refusal: UNMERGING_REFUSAL,
      });
    }
  }

  test.each(cases)('$name', async (c) => {
    const t = harness();
    const who = await person(t, `user_${c.role}`, c.role);
    const w = await pair(t);
    await c.setup(t, w);
    const [profile, task, a] = await t.run(async (ctx) => [
      must(await ctx.db.get(who.id)),
      must(await ctx.db.get(w.task._id)),
      await ctx.db.get(w.a),
    ]);
    const ruled = await t.run((ctx) =>
      corpusVerbRefusal(
        ctx,
        profile as Doc<'profiles'>,
        task as Doc<'corpusTasks'>,
        a as Doc<'waterBodies'> | null,
        c.verb,
      ),
    );
    const ruledDrawn = await t.run(async (ctx) =>
      corpusCan(
        ctx,
        profile as Doc<'profiles'>,
        task as Doc<'corpusTasks'>,
        a as Doc<'waterBodies'> | null,
      ),
    );
    const written = await who.as
      .mutation(
        api.corpusDuplicates.decideDuplicate,
        await drawnNow(t, { taskId: w.task._id, verb: c.verb }),
      )
      .then(
        () => null,
        (e: Error) => e.message,
      );
    if (c.refusal === null) {
      expect(ruled).toBeNull();
      expect(written).toBeNull();
    } else {
      expect(ruled).toBe(c.refusal);
      expect(written).toContain(c.refusal);
    }
    // What `can` draws for a drawn verb is the rule's own answer.
    if (c.verb in ruledDrawn) expect(ruledDrawn[c.verb]).toBe(ruled);
  });

  test('a solo task draws Looks right only; Keep A asked of it is refused in words', async () => {
    const t = harness();
    const mod = await person(t, 'user_mod');
    const a = await body(t, { reviewReasons: ['duplicate-candidate'] });
    await t.run((ctx) => syncBodyTasks(ctx, a));
    const [task] = await tasks(t);
    await expect(
      mod.as.mutation(
        api.corpusDuplicates.decideDuplicate,
        await drawnNow(t, {
          taskId: must(task)._id,
          verb: 'keepA',
        }),
      ),
    ).rejects.toThrow(NOT_THIS_SHAPE);
  });

  test('a missing task is refused once the capability passes', async () => {
    const t = harness();
    const member = await person(t, 'user_member', 'member');
    const mod = await person(t, 'user_mod');
    const { task } = await pair(t);
    await t.run((ctx) => ctx.db.delete(task._id));
    await expect(
      member.as.mutation(
        api.corpusDuplicates.decideDuplicate,
        await drawnNow(t, { taskId: task._id, verb: 'keepA' }),
      ),
    ).rejects.toThrow('Requires moderator role');
    await expect(
      mod.as.mutation(
        api.corpusDuplicates.decideDuplicate,
        await drawnNow(t, { taskId: task._id, verb: 'keepA' }),
      ),
    ).rejects.toThrow(NO_SUCH_TASK);
  });
});
