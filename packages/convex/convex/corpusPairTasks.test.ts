/**
 * **The pair kind in the one writer** (B01-7b, D320, GR1–GR2, GR6–GR7): a pair filed from either
 * side, left when either body goes, a solo `duplicate-candidate` iff no live partner, no pair for a
 * drawing in review, *Catalog twice* for a catalog's own twin; `decideTask` (a task this transaction
 * left included), `settlePair`, and the undo's adoption under `withReopening` — the counts equal to
 * their tallies after each.
 */

import { reviewEvidence } from '@skating/core';
import { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { NEAR_CERTAIN_RANK, pairKeyOf, pairsOfBody } from './lib/corpusTaskKinds/pairs';
import {
  countKeysOf,
  decideTask,
  leaveBodyTasks,
  leaveTask,
  reopenTask,
  settlePair,
  syncBodyTasks,
  TASK_LEFT,
  withReopening,
} from './lib/corpusTasks';
import schema from './schema';
import { mergeBodyInto, returnToReviewImpl, reviewDrawnBodyImpl } from './waterBodies';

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

async function person(t: T, subject = 'user_mod', role: 'moderator' | 'admin' = 'moderator') {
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

/** Flag `a` as listing `b` (one-sided), with its evidence. */
async function flag(
  t: T,
  a: BodyId,
  b: BodyId,
  evidence: { reason: 'catalog-id' | 'import-overlap' | 'create-overlap'; iou?: number } = {
    reason: 'import-overlap',
    iou: 0.91,
  },
  status: 'near_certain' | 'suspected_duplicate' = 'near_certain',
) {
  await t.run(async (ctx) => {
    const row = await ctx.db.get(a);
    if (!row) throw new Error('no body');
    await ctx.db.patch(a, {
      dedupStatus: status,
      duplicateCandidateIds: [...new Set([...(row.duplicateCandidateIds ?? []), b])],
      dedupEvidence: [
        ...(row.dedupEvidence ?? []).filter((e) => e.otherId !== b),
        { otherId: b, ...evidence },
      ],
    });
  });
}

/** The value, or the test fails here: a fixture that should exist. */
function must<V>(value: V | null | undefined): V {
  if (value === null || value === undefined) throw new Error('expected a value');
  return value;
}

const sync = (t: T, id: BodyId) => t.run((ctx) => syncBodyTasks(ctx, id, { now: NOW }));
const tasks = (t: T) => t.run((ctx) => ctx.db.query('corpusTasks').collect());
const open = async (t: T) => (await tasks(t)).filter((x) => x.status === 'open');
const get = <K extends 'waterBodies' | 'corpusTasks'>(t: T, id: Id<K>) =>
  t.run((ctx) => ctx.db.get(id));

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

async function auditRow(
  t: T,
  actorId: Id<'profiles'>,
  target: BodyId,
  action = 'dismiss_duplicate',
) {
  return t.run((ctx) =>
    ctx.db.insert('moderationActions', {
      actorId,
      action: action as Doc<'moderationActions'>['action'],
      targetType: 'waterbody',
      targetId: target,
      reason: 'From the lane.',
      createdAt: NOW,
    }),
  );
}

describe('filing a pair', () => {
  test('a pair is filed from either side under the lesser id, and found from the other', async () => {
    const t = harness();
    const a = await body(t);
    const b = await body(t);
    // Only the greater lists the lesser: the greater's sync files it, under the lesser.
    const [lo, hi] = a < b ? [a, b] : [b, a];
    await flag(t, hi, lo);
    expect(await sync(t, hi)).toMatchObject({ filed: 1 });
    const [task] = await open(t);
    expect(task).toMatchObject({
      key: pairKeyOf(a, b),
      kind: 'pair',
      lane: 'duplicates',
      waterBodyId: lo,
      pairedWaterBodyId: hi,
      subjectId: pairKeyOf(a, b),
    });
    // The lesser lists nothing, but finds the pair through the paired index and keeps it.
    expect(await sync(t, lo)).toEqual({ filed: 0, refreshed: 0, left: 0 });
    expect(await sync(t, hi)).toEqual({ filed: 0, refreshed: 0, left: 0 });
    // Both listing each other is still one task.
    await flag(t, lo, hi);
    await sync(t, lo);
    await sync(t, hi);
    expect(await open(t)).toHaveLength(1);
    await expectCountsTally(t);
  });

  test('pairsOfBody answers the same pair from both bodies, reading each partner once', async () => {
    const t = harness();
    const a = await body(t);
    const b = await body(t);
    const c = await body(t);
    await flag(t, a, b);
    await flag(t, a, c);
    await sync(t, a);
    const fromA = await t.run(async (ctx) => pairsOfBody(ctx, must(await ctx.db.get(a))));
    const fromB = await t.run(async (ctx) => pairsOfBody(ctx, must(await ctx.db.get(b))));
    expect(fromA.map((p) => p.key).sort()).toEqual([pairKeyOf(a, b), pairKeyOf(a, c)].sort());
    // A group of three is its pairs: b and c don't list each other, so b has one.
    expect(fromB.map((p) => p.key)).toEqual([pairKeyOf(a, b)]);
    expect(await open(t)).toHaveLength(2);
  });

  test('a near-certain catalog-id pair is Near certain and ranks first; an overlap is Suspected', async () => {
    const t = harness();
    const a = await body(t, { displayScore: 0.2 });
    const b = await body(t, { displayScore: 0.9 });
    const c = await body(t);
    const d = await body(t);
    await flag(t, a, b, { reason: 'catalog-id' });
    await flag(t, c, d, { reason: 'import-overlap', iou: 0.5 });
    await sync(t, a);
    await sync(t, c);
    const byKey = new Map((await open(t)).map((x) => [x.key, x]));
    expect(byKey.get(pairKeyOf(a, b))).toMatchObject({
      facet: 'nearCertain',
      rankKey: -NEAR_CERTAIN_RANK - 0.9,
    });
    expect(byKey.get(pairKeyOf(c, d))).toMatchObject({ facet: 'suspected', rankKey: -0.5 });
    // A suspected status with a catalog id is suspected: the facet asks both.
    await flag(t, c, d, { reason: 'catalog-id' }, 'suspected_duplicate');
    await sync(t, c);
    expect((await open(t)).find((x) => x.key === pairKeyOf(c, d))?.facet).toBe('suspected');
    await expectCountsTally(t);
  });

  test('a skater’s drawing in review files no pair (the Inbox decides it); approved, it does', async () => {
    const t = harness();
    const lake = await body(t);
    const drawn = await body(t, { source: 'user', reviewStatus: 'pending' });
    await flag(t, drawn, lake, { reason: 'create-overlap' });
    await sync(t, drawn);
    await sync(t, lake);
    expect(await open(t)).toEqual([]);
    await t.run((ctx) => ctx.db.patch(drawn, { reviewStatus: 'approved' }));
    await sync(t, drawn);
    expect((await open(t)).map((x) => [x.key, x.facet])).toEqual([
      [pairKeyOf(drawn, lake), 'nearCertain'],
    ]);
    // Back in review, the pair leaves again.
    await t.run((ctx) => ctx.db.patch(drawn, { reviewStatus: 'pending' }));
    await sync(t, lake);
    expect(await open(t)).toEqual([]);
    await expectCountsTally(t);
  });
  test('the review itself moves the pair: approve files it, the return to review leaves it', async () => {
    const t = harness();
    const mod = await person(t);
    const lake = await body(t);
    const drawn = await body(t, { source: 'user', reviewStatus: 'pending' });
    await flag(t, drawn, lake, { reason: 'create-overlap' });
    await sync(t, drawn);
    expect(await open(t)).toEqual([]);
    // No sync by hand: the review's own write (`moveDrawnReview`) syncs the drawing's tasks.
    const approved = await t.run(async (ctx) =>
      reviewDrawnBodyImpl(ctx, must(await ctx.db.get(mod.id)), {
        waterBodyId: drawn,
        verdict: 'approved',
      }),
    );
    expect((await open(t)).map((x) => x.key)).toEqual([pairKeyOf(drawn, lake)]);
    await t.run(async (ctx) =>
      returnToReviewImpl(ctx, must(await ctx.db.get(mod.id)), {
        waterBodyId: drawn,
        from: 'approved',
        reason: 'Undo',
        undoes: approved,
      }),
    );
    expect(await open(t)).toEqual([]);
    await expectCountsTally(t);
  });

  test('a rejected drawing stands in no pair: the rejection files none, and a filed pair leaves', async () => {
    const t = harness();
    const mod = await person(t);
    const lake = await body(t);
    const drawn = await body(t, { source: 'user', reviewStatus: 'pending' });
    await flag(t, drawn, lake, { reason: 'create-overlap' });
    // The rejection's own write syncs the drawing: off the map, it is no one's pair.
    await t.run(async (ctx) =>
      reviewDrawnBodyImpl(ctx, must(await ctx.db.get(mod.id)), {
        waterBodyId: drawn,
        verdict: 'rejected',
      }),
    );
    expect(await open(t)).toEqual([]);
    // Approved, its pair files; rejected after, the pair leaves from either side.
    await t.run((ctx) => ctx.db.patch(drawn, { reviewStatus: 'approved' }));
    await sync(t, drawn);
    expect((await open(t)).map((x) => x.key)).toEqual([pairKeyOf(drawn, lake)]);
    await t.run((ctx) => ctx.db.patch(drawn, { reviewStatus: 'rejected' }));
    await sync(t, lake);
    expect(await open(t)).toEqual([]);
    await expectCountsTally(t);
  });
});

describe('the solo task, and Catalog twice', () => {
  test('a duplicate-candidate is a solo task iff the body has no live partner', async () => {
    const t = harness();
    const a = await body(t, { reviewReasons: ['duplicate-candidate'] });
    const b = await body(t, { reviewReasons: ['duplicate-candidate'] });
    await sync(t, a);
    await sync(t, b);
    expect((await open(t)).map((x) => [x.kind, x.facet]).sort()).toEqual([
      ['reason', 'suspected'],
      ['reason', 'suspected'],
    ]);
    // A partner recorded: both solos leave, the pair holds both reasons.
    await flag(t, a, b);
    await sync(t, a);
    await sync(t, b);
    const now = await open(t);
    expect(now.map((x) => x.key)).toEqual([pairKeyOf(a, b)]);
    const solos = (await tasks(t)).filter((x) => x.kind === 'reason');
    expect(solos.map((x) => [x.status, x.leftBecause])).toEqual([
      ['left', 'notAsserted'],
      ['left', 'notAsserted'],
    ]);
    // The flag cleared: the pair leaves, the solos are filed again.
    await t.run((ctx) =>
      ctx.db.patch(a, { duplicateCandidateIds: undefined, dedupStatus: 'clean' }),
    );
    await sync(t, a);
    await sync(t, b);
    expect((await open(t)).map((x) => x.kind).sort()).toEqual(['reason', 'reason']);
    await expectCountsTally(t);
  });

  test('a same-source duplicate is a reason task in Catalog twice', async () => {
    const t = harness();
    const a = await body(t, { reviewReasons: ['same-source-duplicate'] });
    await sync(t, a);
    expect((await open(t)).map((x) => [x.key, x.lane, x.facet])).toEqual([
      [`reason:same-source-duplicate:${a}`, 'duplicates', 'catalogTwice'],
    ]);
    await expectCountsTally(t);
  });
});

describe('leaving a pair', () => {
  test('either body merged, removed or deleted leaves the pair, from either side', async () => {
    for (const [side, how] of [
      ['lo', 'merged'],
      ['hi', 'merged'],
      ['lo', 'removed'],
      ['hi', 'removed'],
      ['hi', 'deleted'],
    ] as const) {
      const t = harness();
      const a = await body(t);
      const b = await body(t);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      await flag(t, lo, hi);
      await sync(t, lo);
      const goes = side === 'lo' ? lo : hi;
      const stays = side === 'lo' ? hi : lo;
      if (how === 'merged') {
        await t.run((ctx) => ctx.db.patch(goes, { dedupStatus: 'merged', mergedIntoId: stays }));
        await sync(t, goes);
      } else if (how === 'removed') {
        await t.run((ctx) => ctx.db.patch(goes, { removedAt: NOW }));
        await t.run((ctx) => leaveBodyTasks(ctx, goes, 'removed', { now: NOW }));
      } else {
        await t.run((ctx) => ctx.db.delete(goes));
        // The survivor's own sync finds the partner gone.
        await sync(t, stays);
      }
      const [task] = await tasks(t);
      expect(task, `${side} ${how}`).toMatchObject({ status: 'left', leftBecause: how });
      await expectCountsTally(t);
    }
  });

  test('the partner’s sync names the partner’s going: a pair asks both bodies', async () => {
    const t = harness();
    const a = await body(t);
    const b = await body(t);
    await flag(t, a, b);
    await sync(t, a);
    await t.run((ctx) => ctx.db.patch(b, { removedAt: NOW }));
    // Synced from the body that stays: left `removed`, never `notAsserted`.
    await sync(t, a);
    expect((await tasks(t))[0]).toMatchObject({ status: 'left', leftBecause: 'removed' });
  });
});

describe('dropBodyTasks (a dev seed’s clear)', () => {
  test('drops every row naming the body, moves the counts to nothing, and asks the partner alone again', async () => {
    const t = harness();
    const mod = await person(t);
    const a = await body(t, { reviewReasons: ['duplicate-candidate'] });
    const b = await body(t, { reviewReasons: ['duplicate-candidate', 'same-source-duplicate'] });
    await flag(t, a, b);
    await sync(t, a);
    await sync(t, b);
    // A decided row too: every status goes.
    const [twice] = (await open(t)).filter((x) => x.kind === 'reason');
    const row = await auditRow(t, mod.id, b, 'settle_review_reason');
    await t.run(async (ctx) => {
      const { settleReason } = await import('./lib/corpusTasks');
      await settleReason(ctx, {
        task: must(twice),
        decision: 'kept',
        actionId: row,
        actorId: mod.id,
      });
    });
    await t.run((ctx) => ctx.db.delete(a));
    const { dropBodyTasks } = await import('./lib/corpusTasks');
    expect(await t.run((ctx) => dropBodyTasks(ctx, a))).toBe(1);
    expect(await t.run((ctx) => dropBodyTasks(ctx, b))).toBeGreaterThan(0);
    expect(await tasks(t)).toEqual([]);
    // Every count at zero (a settle's tab row stays at zero, as the writer keeps it).
    const counts = await t.run((ctx) => ctx.db.query('corpusTaskCounts').collect());
    expect(counts.filter((c) => c.count !== 0)).toEqual([]);
  });
});

describe('decideTask', () => {
  test('decides an open task, and a task this same transaction left — never one left before', async () => {
    const t = harness();
    const mod = await person(t);
    const a = await body(t);
    const b = await body(t);
    await flag(t, a, b);
    await sync(t, a);
    const [task] = await open(t);
    const row = await auditRow(t, mod.id, a, 'merge_waterbody');
    // Left and decided in one transaction: what `mergeBodyInto({ decides })` does.
    await t.run(async (ctx) => {
      await leaveTask(ctx, must(task), 'merged', { now: NOW });
      await decideTask(ctx, {
        task: must(task),
        decision: 'merged',
        actionId: row,
        actorId: mod.id,
      });
    });
    const decidedNow = must(await get(t, must(task)._id));
    expect(decidedNow).toMatchObject({
      status: 'decided',
      decision: 'merged',
      decisionActionId: row,
      decidedByUserId: mod.id,
    });
    expect([decidedNow.leftAt, decidedNow.leftBecause]).toEqual([undefined, undefined]);
    await expectCountsTally(t);

    // A task left in an earlier transaction says why, and is not decided.
    const c = await body(t);
    const d = await body(t);
    await flag(t, c, d);
    await sync(t, c);
    const other = (await open(t)).find((x) => x.key === pairKeyOf(c, d));
    await t.run((ctx) => leaveTask(ctx, must(other), 'removed', { now: NOW }));
    await expect(
      t.run((ctx) =>
        decideTask(ctx, { task: must(other), decision: 'merged', actionId: row, actorId: mod.id }),
      ),
    ).rejects.toThrow(TASK_LEFT.removed);
    // A decided task takes no second decision.
    await expect(
      t.run((ctx) =>
        decideTask(ctx, {
          task: must(task),
          decision: 'dismissed',
          actionId: row,
          actorId: mod.id,
        }),
      ),
    ).rejects.toThrow(ConvexError);
  });

  test('a merge that decides its pair decides it with the merge’s row, from either side', async () => {
    for (const loserIs of ['lo', 'hi'] as const) {
      const t = harness();
      const mod = await person(t);
      const a = await body(t, { reviewReasons: ['duplicate-candidate'] });
      const b = await body(t, { reviewReasons: ['duplicate-candidate'] });
      const [lo, hi] = a < b ? [a, b] : [b, a];
      await flag(t, lo, hi);
      await flag(t, hi, lo);
      await sync(t, lo);
      const [task] = await open(t);
      const [loser, survivor] = loserIs === 'lo' ? [lo, hi] : [hi, lo];
      const { actionId } = await t.run(async (ctx) =>
        mergeBodyInto(ctx, {
          survivor: must(await ctx.db.get(survivor)),
          loser: must(await ctx.db.get(loser)),
          actorId: mod.id,
          reason: 'Keep A',
          decides: { taskId: must(task)._id, decision: 'merged' },
        }),
      );
      expect(await get(t, must(task)._id), loserIs).toMatchObject({
        status: 'decided',
        decision: 'merged',
        decisionActionId: actionId,
      });
      await expectCountsTally(t);
    }
  });
});

describe('settlePair', () => {
  test('both bodies’ duplicate reasons settled on their evidence, the task decided, counts moved', async () => {
    const t = harness();
    const mod = await person(t);
    const duplicateOf = [{ nhdId: '3290011' }];
    const a = await body(t, {
      reviewReasons: ['duplicate-candidate', 'name-conflict'],
      duplicateOf,
    });
    const b = await body(t, { reviewReasons: ['duplicate-candidate'] });
    await flag(t, a, b);
    await sync(t, a);
    await sync(t, b);
    const pair = must((await open(t)).find((x) => x.kind === 'pair'));
    const row = await auditRow(t, mod.id, a);
    await t.run(async (ctx) => {
      // The dismissal's own write clears the flags first; the settle follows it.
      await ctx.db.patch(a, { duplicateCandidateIds: undefined, dedupStatus: 'clean' });
      await settlePair(
        ctx,
        { task: pair, decision: 'dismissed', actionId: row, actorId: mod.id },
        { now: NOW },
      );
    });
    expect(await get(t, pair._id)).toMatchObject({ status: 'decided', decision: 'dismissed' });
    const A = must(await get(t, a));
    const B = must(await get(t, b));
    expect(A.reviewReasons).toEqual(['name-conflict']);
    expect(A.reviewReason).toBe('name-conflict');
    expect(B.reviewReasons).toBeUndefined();
    expect(A.reviewSettled).toEqual([
      {
        reason: 'duplicate-candidate',
        evidence: reviewEvidence('duplicate-candidate', { duplicateOf }),
        at: NOW,
        actionId: row,
      },
    ]);
    expect(B.reviewSettled?.[0]).toMatchObject({ evidence: 'unrecorded', actionId: row });
    // No solo is filed (the reason is settled) and no twin of the pair (its flags are gone).
    expect((await open(t)).map((x) => x.lane)).toEqual(['nameConflicts']);
    await expectCountsTally(t);
  });

  test('a pair the merge already decided with the same row is settled, not decided twice', async () => {
    const t = harness();
    const mod = await person(t);
    const a = await body(t, { reviewReasons: ['duplicate-candidate'] });
    const b = await body(t, { reviewReasons: ['duplicate-candidate'] });
    await flag(t, a, b);
    await flag(t, b, a);
    await sync(t, a);
    const [task] = await open(t);
    await t.run(async (ctx) => {
      const { actionId } = await mergeBodyInto(ctx, {
        survivor: must(await ctx.db.get(a)),
        loser: must(await ctx.db.get(b)),
        actorId: mod.id,
        reason: 'Keep A',
        decides: { taskId: must(task)._id, decision: 'merged' },
      });
      await settlePair(ctx, { task: must(task), decision: 'merged', actionId, actorId: mod.id });
    });
    const decided = must(await get(t, must(task)._id));
    expect(decided).toMatchObject({ status: 'decided', decision: 'merged' });
    for (const id of [a, b]) {
      const row = must(await get(t, id));
      expect(row.reviewReasons).toBeUndefined();
      expect(row.reviewSettled?.map((s) => [s.reason, s.actionId])).toEqual([
        ['duplicate-candidate', decided.decisionActionId],
      ]);
    }
    // No solo stands open on the survivor: its reason is settled.
    expect(await open(t)).toEqual([]);
    await expectCountsTally(t);
  });

  test('refuses a reason task', async () => {
    const t = harness();
    const mod = await person(t);
    const a = await body(t, { reviewReasons: ['same-source-duplicate'] });
    await sync(t, a);
    const [task] = await open(t);
    const row = await auditRow(t, mod.id, a);
    await expect(
      t.run((ctx) =>
        settlePair(ctx, {
          task: must(task),
          decision: 'dismissed',
          actionId: row,
          actorId: mod.id,
        }),
      ),
    ).rejects.toThrow('settlePair takes a pair task');
  });
});

describe('the undo’s adoption (GR7)', () => {
  /** A pair dismissed: the flags cleared, both settled, the task decided with `row`. */
  async function dismissed() {
    const t = harness();
    const mod = await person(t);
    const a = await body(t, { reviewReasons: ['duplicate-candidate'] });
    const b = await body(t, { reviewReasons: ['duplicate-candidate', 'name-conflict'] });
    await flag(t, a, b);
    await flag(t, b, a);
    await sync(t, a);
    await sync(t, b);
    const pair = must((await open(t)).find((x) => x.kind === 'pair'));
    const row = await auditRow(t, mod.id, a);
    await t.run(async (ctx) => {
      for (const id of [a, b]) {
        await ctx.db.patch(id, { duplicateCandidateIds: undefined, dedupStatus: 'clean' });
      }
      await settlePair(ctx, { task: pair, decision: 'dismissed', actionId: row, actorId: mod.id });
    });
    return { t, mod, a, b, pair, row };
  }

  /** The flags put back, each body synced — inside `withReopening(row)` when `adopt`. */
  async function reflag(t: T, a: BodyId, b: BodyId, row: Id<'moderationActions'>, adopt: boolean) {
    return t.run(async (ctx) => {
      const work = async () => {
        await ctx.db.patch(a, { duplicateCandidateIds: [b], dedupStatus: 'near_certain' });
        await ctx.db.patch(b, { duplicateCandidateIds: [a], dedupStatus: 'near_certain' });
        await syncBodyTasks(ctx, a);
        await syncBodyTasks(ctx, b);
        return reopenTask(ctx, row);
      };
      return adopt ? withReopening(ctx, row, work) : work();
    });
  }

  test('a sync inside the undo reopens the decided task — never a twin — and the reopen says reopened', async () => {
    const { t, a, b, pair, row } = await dismissed();
    expect(await reflag(t, a, b, row, true)).toBe('reopened');
    const all = (await tasks(t)).filter((x) => x.kind === 'pair');
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ _id: pair._id, status: 'open' });
    expect([all[0]?.decision, all[0]?.decisionActionId]).toEqual([undefined, undefined]);
    // Both bodies' settles carrying the row are gone, and their reasons are back.
    for (const [id, reasons] of [
      [a, ['duplicate-candidate']],
      [b, ['name-conflict', 'duplicate-candidate']],
    ] as const) {
      const row2 = must(await get(t, id));
      expect(row2.reviewSettled).toBeUndefined();
      expect(row2.reviewReasons).toEqual(reasons);
    }
    await expectCountsTally(t);
  });

  test('without the wrap, the sync files a twin and the old decision is overtaken (the bug GR7 closes)', async () => {
    const { t, a, b, row } = await dismissed();
    expect(await reflag(t, a, b, row, false)).toBe('overtaken');
    expect(
      (await tasks(t))
        .filter((x) => x.kind === 'pair')
        .map((x) => x.status)
        .sort(),
    ).toEqual(['decided', 'open']);
  });

  test('reopenTask alone reopens a pair once its flags are back, and is overtaken while they are not', async () => {
    const { t, a, b, pair, row } = await dismissed();
    expect(await t.run((ctx) => reopenTask(ctx, row))).toBe('overtaken');
    await t.run(async (ctx) => {
      await ctx.db.patch(a, { duplicateCandidateIds: [b], dedupStatus: 'near_certain' });
    });
    expect(await t.run((ctx) => reopenTask(ctx, row))).toBe('reopened');
    expect(await get(t, pair._id)).toMatchObject({ status: 'open' });
    expect(must(await get(t, a)).reviewReasons).toEqual(['duplicate-candidate']);
    await expectCountsTally(t);
  });

  test('a Keep A merge undone: the unmerge reopens the pair, both settles gone, the flags back', async () => {
    const t = harness();
    const mod = await person(t);
    const a = await body(t, { reviewReasons: ['duplicate-candidate'] });
    const b = await body(t, { reviewReasons: ['duplicate-candidate'] });
    await flag(t, a, b);
    await flag(t, b, a);
    await sync(t, a);
    const [task] = await open(t);
    const actionId = await t.run(async (ctx) => {
      const merged = await mergeBodyInto(ctx, {
        survivor: must(await ctx.db.get(a)),
        loser: must(await ctx.db.get(b)),
        actorId: mod.id,
        reason: 'Keep A',
        decides: { taskId: must(task)._id, decision: 'merged' },
      });
      await settlePair(ctx, {
        task: must(task),
        decision: 'merged',
        actionId: merged.actionId,
        actorId: mod.id,
      });
      return merged.actionId;
    });
    vi.useFakeTimers();
    await mod.as.mutation(api.undo.run, { actionId, reason: 'Two reservoirs' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const pairs = (await tasks(t)).filter((x) => x.kind === 'pair');
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ _id: must(task)._id, status: 'open' });
    for (const id of [a, b]) {
      const row = must(await get(t, id));
      expect(row.reviewSettled).toBeUndefined();
      expect(row.reviewReasons).toEqual(['duplicate-candidate']);
      expect(row.duplicateCandidateIds).toEqual([id === a ? b : a]);
    }
    await expectCountsTally(t);
  });

  test('a body unmerged is found again by a body that listed it one-sidedly (its left pair)', async () => {
    const t = harness();
    const mod = await person(t);
    const lister = await body(t);
    const x = await body(t, { reviewReasons: ['duplicate-candidate'] });
    const s = await body(t);
    // The lister names x (x names nothing back): a pair, found from x through the paired index.
    await flag(t, lister, x);
    await sync(t, lister);
    const listerPair = pairKeyOf(lister, x);
    // x merged into s by a person's merge; the pair with the lister leaves `merged`.
    const actionId = await t.run(async (ctx) => {
      const { actionId } = await mergeBodyInto(ctx, {
        survivor: must(await ctx.db.get(s)),
        loser: must(await ctx.db.get(x)),
        actorId: mod.id,
        reason: 'Merged',
      });
      return actionId;
    });
    expect((await tasks(t)).find((k) => k.key === listerPair)?.status).toBe('left');
    vi.useFakeTimers();
    await mod.as.mutation(api.undo.run, { actionId, reason: 'Two waters' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    // Back: the lister's pair is open again, and x's question is held by it (no solo).
    const now = await open(t);
    expect(now.filter((k) => k.key === listerPair)).toHaveLength(1);
    expect(now.some((k) => k.key === `reason:duplicate-candidate:${x}`)).toBe(false);
    await expectCountsTally(t);
  });

  test('7a’s reason tasks reopen as before inside the wrap: a settle reopened once, no twin', async () => {
    const t = harness();
    const mod = await person(t);
    const a = await body(t, { reviewReasons: ['same-source-duplicate'] });
    await sync(t, a);
    const [task] = await open(t);
    const row = await auditRow(t, mod.id, a, 'settle_review_reason');
    await t.run(async (ctx) => {
      const { settleReason } = await import('./lib/corpusTasks');
      await settleReason(ctx, {
        task: must(task),
        decision: 'kept',
        actionId: row,
        actorId: mod.id,
      });
    });
    expect(
      await t.run((ctx) =>
        withReopening(ctx, row, async () => {
          await syncBodyTasks(ctx, a);
          return reopenTask(ctx, row);
        }),
      ),
    ).toBe('reopened');
    expect((await tasks(t)).map((x) => [x._id, x.status])).toEqual([[must(task)._id, 'open']]);
    await expectCountsTally(t);
  });
});
