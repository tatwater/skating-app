/**
 * Expensive runs (D426): a per-person grant on an admin, held, given and taken by the ledger grant's
 * rules (`lib/grantHolders`) — opt-in, given and taken only by a holder, never left with no holder,
 * cleared by a demotion, seeded for the founder, undoable (D226), and read on the People page only by
 * a holder.
 */

import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { LAST_EDITOR_MESSAGE, LAST_RUNNER_MESSAGE } from './lib/grantHolders';
import { disciplineRefusal, LEDGER_NEUTRAL_REFUSAL } from './lib/peopleCan';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

type T = ReturnType<typeof convexTest>;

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

const DAY = 86_400_000;

async function seedUser(
  t: T,
  subject: string,
  role: 'member' | 'moderator' | 'admin' = 'member',
  extra: {
    canEditLedger?: boolean;
    canRunExpensive?: boolean;
    deletionRequestedAt?: number;
    status?: 'active' | 'suspended';
    suspendedUntil?: number;
  } = {},
) {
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
      ...extra,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

const runner = (t: T, subject: string) => seedUser(t, subject, 'admin', { canRunExpensive: true });

const profile = (t: T, id: Id<'profiles'>) => t.run((ctx) => ctx.db.get(id));

async function rowsOn(t: T, userId: Id<'profiles'>) {
  const rows = await t.run((ctx) => ctx.db.query('moderationActions').collect());
  return rows.filter((r) => r.targetType === 'user' && r.targetId === userId);
}

async function newestOn(t: T, userId: Id<'profiles'>) {
  const row = (await rowsOn(t, userId)).at(-1);
  if (!row) throw new Error(`no audit row on ${userId}`);
  return row;
}

describe('expensiveRuns.seedRunner (the founder holds it from day one)', () => {
  test('seeds an admin by handle, as the system, once', async () => {
    const t = convexTest(schema, modules);
    const founder = await seedUser(t, 'founder', 'admin');
    expect(await t.mutation(internal.expensiveRuns.seedRunner, { username: '@Founder' })).toEqual({
      seeded: true,
    });
    expect((await profile(t, founder.id))?.canRunExpensive).toBe(true);
    const row = await newestOn(t, founder.id);
    expect(row).toMatchObject({ action: 'grant_expensive_runs', metadata: { seeded: true } });
    expect(row.actorId).toBeUndefined();
    // Idempotent: the same holder again changes nothing and writes nothing.
    expect(await t.mutation(internal.expensiveRuns.seedRunner, { username: 'founder' })).toEqual({
      seeded: false,
    });
    expect(await rowsOn(t, founder.id)).toHaveLength(1);
  });

  test('refuses once anyone else holds it: a seed starts the grant, it never adds to it', async () => {
    const t = convexTest(schema, modules);
    await runner(t, 'holder');
    const other = await seedUser(t, 'other', 'admin');
    await expect(
      t.mutation(internal.expensiveRuns.seedRunner, { username: 'other' }),
    ).rejects.toThrow(/someone else already holds it/i);
    expect((await profile(t, other.id))?.canRunExpensive).toBeUndefined();
    expect(await rowsOn(t, other.id)).toEqual([]);
  });

  test('a holder who can no longer act never blocks it: the grant can always be started again', async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, 'gone', 'admin', { canRunExpensive: true, deletionRequestedAt: Date.now() });
    await seedUser(t, 'benched', 'admin', {
      canRunExpensive: true,
      status: 'suspended',
      suspendedUntil: Date.now() + DAY,
    });
    const next = await seedUser(t, 'next', 'admin');
    expect(await t.mutation(internal.expensiveRuns.seedRunner, { username: 'next' })).toEqual({
      seeded: true,
    });
    expect((await profile(t, next.id))?.canRunExpensive).toBe(true);
  });

  test('refuses a handle nobody has, and a profile that is not an admin', async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, 'mod', 'moderator');
    await expect(
      t.mutation(internal.expensiveRuns.seedRunner, { username: 'nobody' }),
    ).rejects.toThrow(/no profile has the handle/i);
    await expect(
      t.mutation(internal.expensiveRuns.seedRunner, { username: 'mod' }),
    ).rejects.toThrow(/not an admin/i);
  });
});

describe('give and take: holders only', () => {
  test('a holder gives it to another admin, no reason asked; takes it with one', async () => {
    const t = convexTest(schema, modules);
    const founder = await runner(t, 'founder');
    const other = await seedUser(t, 'other', 'admin');

    await founder.as.mutation(api.expensiveRuns.grantRunner, { userId: other.id });
    expect((await profile(t, other.id))?.canRunExpensive).toBe(true);
    expect(await newestOn(t, other.id)).toMatchObject({
      action: 'grant_expensive_runs',
      actorId: founder.id,
      reason: 'Can start expensive runs',
    });
    // The People row carries the holder, for the never-no-holder count.
    const row = await t.run((ctx) =>
      ctx.db
        .query('peopleRows')
        .withIndex('by_user', (q) => q.eq('userId', other.id))
        .first(),
    );
    expect(row?.expensiveRunner).toBe(true);

    await expect(
      founder.as.mutation(api.expensiveRuns.revokeRunner, { userId: other.id, reason: ' ' }),
    ).rejects.toThrow(/reason is required/i);
    await founder.as.mutation(api.expensiveRuns.revokeRunner, {
      userId: other.id,
      reason: 'not needed',
    });
    expect((await profile(t, other.id))?.canRunExpensive).toBeUndefined();
    expect(await newestOn(t, other.id)).toMatchObject({
      action: 'revoke_expensive_runs',
      reason: 'not needed',
    });
  });

  test('an admin without it can neither give nor take it; a ledger editor is no holder of it', async () => {
    const t = convexTest(schema, modules);
    await runner(t, 'founder');
    const plain = await seedUser(t, 'plain', 'admin', { canEditLedger: true });
    const other = await seedUser(t, 'other', 'admin');
    await expect(
      plain.as.mutation(api.expensiveRuns.grantRunner, { userId: other.id }),
    ).rejects.toThrow('Only an admin who has been given expensive runs can do this');
    await expect(
      plain.as.mutation(api.expensiveRuns.grantRunner, { userId: plain.id }),
    ).rejects.toThrow('Only an admin who has been given expensive runs can do this');
    expect((await profile(t, other.id))?.canRunExpensive).toBeUndefined();
    expect(await rowsOn(t, other.id)).toEqual([]);
  });

  test('a moderator is refused by the role, grant flag or not', async () => {
    const t = convexTest(schema, modules);
    const mod = await seedUser(t, 'mod', 'moderator', { canRunExpensive: true });
    const other = await seedUser(t, 'other', 'admin');
    await expect(
      mod.as.mutation(api.expensiveRuns.grantRunner, { userId: other.id }),
    ).rejects.toThrow('Requires admin role');
  });

  test('only an active admin can be given it, and not twice', async () => {
    const t = convexTest(schema, modules);
    const founder = await runner(t, 'founder');
    const mod = await seedUser(t, 'mod', 'moderator');
    const leaving = await seedUser(t, 'leaving', 'admin', { deletionRequestedAt: Date.now() });
    await expect(
      founder.as.mutation(api.expensiveRuns.grantRunner, { userId: mod.id }),
    ).rejects.toThrow('Only an admin can be given expensive runs');
    await expect(
      founder.as.mutation(api.expensiveRuns.grantRunner, { userId: leaving.id }),
    ).rejects.toThrow('This account is not active');
    await expect(
      founder.as.mutation(api.expensiveRuns.grantRunner, { userId: founder.id }),
    ).rejects.toThrow('They can already start expensive runs');
  });

  test('the last holder cannot be revoked; a holder steps down once another exists', async () => {
    const t = convexTest(schema, modules);
    const founder = await runner(t, 'founder');
    await expect(
      founder.as.mutation(api.expensiveRuns.revokeRunner, { userId: founder.id, reason: 'x' }),
    ).rejects.toThrow(LAST_RUNNER_MESSAGE);
    const other = await seedUser(t, 'other', 'admin');
    await founder.as.mutation(api.expensiveRuns.grantRunner, { userId: other.id });
    await founder.as.mutation(api.expensiveRuns.revokeRunner, {
      userId: founder.id,
      reason: 'stepping down',
    });
    expect((await profile(t, founder.id))?.canRunExpensive).toBeUndefined();
    // And now `other` is the last one.
    await expect(
      other.as.mutation(api.expensiveRuns.revokeRunner, { userId: other.id, reason: 'x' }),
    ).rejects.toThrow(LAST_RUNNER_MESSAGE);
  });

  test('a holder suspended or on their way out does not count toward the last one', async () => {
    const t = convexTest(schema, modules);
    const founder = await runner(t, 'founder');
    await seedUser(t, 'benched', 'admin', {
      canRunExpensive: true,
      status: 'suspended',
      suspendedUntil: Date.now() + DAY,
    });
    await seedUser(t, 'leaving', 'admin', {
      canRunExpensive: true,
      deletionRequestedAt: Date.now(),
    });
    await expect(
      founder.as.mutation(api.expensiveRuns.revokeRunner, { userId: founder.id, reason: 'x' }),
    ).rejects.toThrow(LAST_RUNNER_MESSAGE);
  });
});

describe('a demotion clears it, and never strands it', () => {
  test('revoking a holder to member clears both grants, each audited before the role row', async () => {
    const t = convexTest(schema, modules);
    const founder = await seedUser(t, 'founder', 'admin', {
      canEditLedger: true,
      canRunExpensive: true,
    });
    const other = await seedUser(t, 'other', 'admin', {
      canEditLedger: true,
      canRunExpensive: true,
    });
    await founder.as.mutation(api.admin.revokeRole, { userId: other.id, reason: 'left' });
    const after = await profile(t, other.id);
    expect(after).toMatchObject({ role: 'member' });
    expect(after?.canEditLedger).toBeUndefined();
    expect(after?.canRunExpensive).toBeUndefined();
    const rows = await rowsOn(t, other.id);
    expect(rows.map((r) => r.action)).toEqual([
      'revoke_ledger_editor',
      'revoke_expensive_runs',
      'revoke_role',
    ]);
    expect(rows[1]).toMatchObject({ metadata: { cause: 'role_change', role: 'member' } });
  });

  test('the cleared row refuses its own undo even when nothing overtook it', async () => {
    const t = convexTest(schema, modules);
    const founder = await runner(t, 'founder');
    const other = await runner(t, 'other');
    // A cascade row as the demotion writes it, with nothing after it on the person.
    const rowId = await t.run((ctx) =>
      ctx.db.insert('moderationActions', {
        actorId: founder.id,
        action: 'revoke_expensive_runs',
        targetType: 'user',
        targetId: other.id,
        reason: 'No longer an admin (now member)',
        metadata: { cause: 'role_change', role: 'member' },
        createdAt: Date.now(),
      }),
    );
    await expect(founder.as.mutation(api.undo.run, { actionId: rowId })).rejects.toThrow(
      /went with a role change/i,
    );
  });

  test('a promotion back, or the undo of the demotion, does not restore it', async () => {
    const t = convexTest(schema, modules);
    const founder = await runner(t, 'founder');
    const other = await runner(t, 'other');
    await founder.as.mutation(api.admin.grantRole, {
      userId: other.id,
      role: 'moderator',
      reason: 'less to do',
    });
    expect((await profile(t, other.id))?.canRunExpensive).toBeUndefined();
    const demotion = await newestOn(t, other.id);
    await founder.as.mutation(api.undo.run, { actionId: demotion._id, reason: 'misclick' });
    const after = await profile(t, other.id);
    expect(after?.role).toBe('admin');
    expect(after?.canRunExpensive).toBeUndefined();
  });

  test('the last holder cannot be demoted out of admin, by anyone', async () => {
    const t = convexTest(schema, modules);
    const founder = await runner(t, 'founder');
    const admin = await seedUser(t, 'admin', 'admin');
    await expect(
      admin.as.mutation(api.admin.revokeRole, { userId: founder.id, reason: 'x' }),
    ).rejects.toThrow(LAST_RUNNER_MESSAGE);
    await expect(
      admin.as.mutation(api.admin.grantRole, {
        userId: founder.id,
        role: 'moderator',
        reason: 'x',
      }),
    ).rejects.toThrow(LAST_RUNNER_MESSAGE);
    expect(await profile(t, founder.id)).toMatchObject({ role: 'admin', canRunExpensive: true });
    expect(await rowsOn(t, founder.id)).toEqual([]);
  });
});

describe('discipline never leaves expensive runs without a holder', () => {
  const ACTOR = { _id: 'acting-admin' as Id<'profiles'>, role: 'admin' as const };
  const refusal = (t: T, id: Id<'profiles'>, lever: 'suspend' | 'ban') =>
    t.run(async (ctx) => {
      const target = await ctx.db.get(id);
      return target ? disciplineRefusal(ctx, ACTOR, target, lever) : 'no such profile';
    });

  test('suspending or banning the last holder is refused; with another holder it is not', async () => {
    const t = convexTest(schema, modules);
    const only = await runner(t, 'only');
    expect(await refusal(t, only.id, 'suspend')).toBe(LAST_RUNNER_MESSAGE);
    expect(await refusal(t, only.id, 'ban')).toBe(LAST_RUNNER_MESSAGE);
    const admin = await seedUser(t, 'admin', 'admin');
    await expect(
      admin.as.mutation(api.moderation.banUser, { userId: only.id, reason: 'x' }),
    ).rejects.toThrow(LAST_RUNNER_MESSAGE);
    expect((await profile(t, only.id))?.status).toBe('active');
    await runner(t, 'second');
    expect(await refusal(t, only.id, 'suspend')).toBeNull();
  });

  test('the last holder of both grants is refused with the ledger’s sentence first', async () => {
    const t = convexTest(schema, modules);
    const both = await seedUser(t, 'both', 'admin', { canEditLedger: true, canRunExpensive: true });
    expect(await refusal(t, both.id, 'ban')).toBe(LAST_EDITOR_MESSAGE);
    await seedUser(t, 'ledger2', 'admin', { canEditLedger: true });
    expect(await refusal(t, both.id, 'ban')).toBe(LAST_RUNNER_MESSAGE);
  });
});

describe('undo (D226)', () => {
  test('undoing a give takes it away and asks why; undoing a take gives it back', async () => {
    const t = convexTest(schema, modules);
    const founder = await runner(t, 'founder');
    const other = await seedUser(t, 'other', 'admin');
    await founder.as.mutation(api.expensiveRuns.grantRunner, { userId: other.id });
    const give = await newestOn(t, other.id);
    await expect(founder.as.mutation(api.undo.run, { actionId: give._id })).rejects.toThrow(
      /needs a reason/i,
    );
    await founder.as.mutation(api.undo.run, { actionId: give._id, reason: 'wrong admin' });
    expect((await profile(t, other.id))?.canRunExpensive).toBeUndefined();
    const take = await newestOn(t, other.id);
    expect(take).toMatchObject({ action: 'revoke_expensive_runs', undoesActionId: give._id });
    await founder.as.mutation(api.undo.run, { actionId: take._id });
    expect((await profile(t, other.id))?.canRunExpensive).toBe(true);
    expect(await newestOn(t, other.id)).toMatchObject({
      action: 'grant_expensive_runs',
      undoesActionId: take._id,
    });
  });

  test('only a holder undoes either, and History shows the rows only to a holder', async () => {
    const t = convexTest(schema, modules);
    const founder = await runner(t, 'founder');
    const plain = await seedUser(t, 'plain', 'admin', { canEditLedger: true });
    const other = await seedUser(t, 'other', 'admin');
    await founder.as.mutation(api.expensiveRuns.grantRunner, { userId: other.id });
    const give = await newestOn(t, other.id);
    await expect(
      plain.as.mutation(api.undo.run, { actionId: give._id, reason: 'no' }),
    ).rejects.toThrow('Only an admin who has been given expensive runs can do this');
    const forPlain = await plain.as.query(api.moderation.listActions, {
      targetType: 'user',
      targetId: other.id,
    });
    expect(forPlain.find((a) => a.id === give._id)).toBeUndefined();
    const forFounder = await founder.as.query(api.moderation.listActions, {
      targetType: 'user',
      targetId: other.id,
    });
    expect(forFounder.find((a) => a.id === give._id)?.undo).toEqual({
      state: 'available',
      needsReason: true,
    });
  });

  test("the seeded grant's undo is refused while its holder is the last one", async () => {
    const t = convexTest(schema, modules);
    const founder = await seedUser(t, 'founder', 'admin');
    await t.mutation(internal.expensiveRuns.seedRunner, { username: 'founder' });
    const seed = await newestOn(t, founder.id);
    await expect(
      founder.as.mutation(api.undo.run, { actionId: seed._id, reason: 'test' }),
    ).rejects.toThrow(LAST_RUNNER_MESSAGE);
  });
});

describe('people.person: the row is a holder’s', () => {
  test('a holder sees the row and its levers; their own page says they are the only one', async () => {
    const t = convexTest(schema, modules);
    const founder = await runner(t, 'founder');
    const other = await seedUser(t, 'other', 'admin');
    const onOther = await founder.as.query(api.people.person, { userId: other.id });
    expect(onOther?.expensive).toEqual({
      editor: false,
      last: false,
      since: null,
      sinceCapped: false,
    });
    expect(onOther?.can.expensive).toEqual({
      grant: { ok: true, needsReason: false },
      revoke: { ok: false, why: 'They cannot start expensive runs' },
    });
    const own = await founder.as.query(api.people.person, { userId: founder.id });
    expect(own?.expensive).toMatchObject({ editor: true, last: true });
    expect(own?.can.expensive?.revoke).toEqual({ ok: false, why: LAST_RUNNER_MESSAGE });
  });

  test('an admin without it, a ledger editor, or a moderator gets neither the row nor who holds it', async () => {
    const t = convexTest(schema, modules);
    const founder = await runner(t, 'founder');
    const plain = await seedUser(t, 'plain', 'admin', { canEditLedger: true });
    const mod = await seedUser(t, 'mod', 'moderator');
    for (const viewer of [plain, mod]) {
      const read = await viewer.as.query(api.people.person, { userId: founder.id });
      expect(read?.expensive).toBeNull();
      expect(read?.can.expensive).toBeNull();
    }
    // The last holder's demotion is refused; a non-holder reads why without who.
    const read = await plain.as.query(api.people.person, { userId: founder.id });
    expect(read?.can.role.moderator).toEqual({ ok: false, why: LEDGER_NEUTRAL_REFUSAL });
  });

  test('when the grant was given: the newest give row on them', async () => {
    const t = convexTest(schema, modules);
    const founder = await runner(t, 'founder');
    const other = await seedUser(t, 'other', 'admin');
    await founder.as.mutation(api.expensiveRuns.grantRunner, { userId: other.id });
    const give = await newestOn(t, other.id);
    const read = await founder.as.query(api.people.person, { userId: other.id });
    expect(read?.expensive).toMatchObject({ editor: true, last: false, since: give.createdAt });
  });
});
