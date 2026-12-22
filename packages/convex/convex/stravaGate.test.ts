/**
 * **The Strava gate** (D481): an admin invites a person to connect Strava, or withdraws it; ten
 * places, counted as the people invited or connected; each write an audit row with its undo; and the
 * row on a person's page read by admins only.
 */
import { STRAVA_GATE_WORDS as W } from '@skating/core';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { refreshPersonRow } from './lib/peopleRows';
import { PLACES_READ, STRAVA_ATHLETE_CAP } from './lib/stravaGate';
import { undoState } from './lib/undo';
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

async function seed(
  t: T,
  subject: string,
  role: 'member' | 'moderator' | 'admin' = 'member',
  status: 'active' | 'deleting' = 'active',
) {
  const id = await t.run(async (ctx) => {
    const id = await ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status,
      createdAt: Date.now(),
    });
    await refreshPersonRow(ctx, id);
    return id;
  });
  return { id, as: t.withIdentity({ subject }) };
}

function connect(t: T, userId: Id<'profiles'>) {
  return t.run((ctx) =>
    ctx.db.insert('activityConnections', {
      userId,
      provider: 'strava' as const,
      externalUserId: '1',
      accessToken: 'a',
      refreshToken: 'r',
      scopes: ['activity:write'],
      connectedAt: Date.now(),
    }),
  );
}

const invites = (t: T) =>
  t.run(async (ctx) => (await ctx.db.query('stravaInvites').collect()).map((r) => r.userId));

/** The audit row a write answered with. */
function actionIdOf(out: { undoable: boolean } & Partial<{ actionId: Id<'moderationActions'> }>) {
  if (!out.undoable || out.actionId === undefined) throw new Error('no undoable row');
  return out.actionId;
}

/** What History offers `viewer` for the audit row `actionId`, as the engine answers it. */
function offer(t: T, viewer: Id<'profiles'>, actionId: Id<'moderationActions'>) {
  return t.run(async (ctx) => {
    const me = await ctx.db.get(viewer);
    const row = await ctx.db.get(actionId);
    if (!me || !row) throw new Error('missing');
    return undoState(ctx, me, row, 'one');
  });
}

const audit = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.query('moderationActions').collect()).map((r) => ({
      action: r.action,
      targetId: r.targetId,
      reason: r.reason,
    })),
  );

/** Fill places until `count` are used, each with a fresh invited person. */
async function fill(t: T, admin: Awaited<ReturnType<typeof seed>>, count: number) {
  for (let i = 0; i < count; i++) {
    const p = await seed(t, `filler-${i}`);
    await admin.as.mutation(api.stravaGate.invite, { userId: p.id });
  }
}

describe('inviting and withdrawing', () => {
  test('an admin invites, with an audit row, and withdraws, asking why', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', 'admin');
    const skater = await seed(t, 'skater');

    const out = await admin.as.mutation(api.stravaGate.invite, { userId: skater.id });
    expect(out).toMatchObject({ userId: skater.id });
    expect(await invites(t)).toEqual([skater.id]);
    await expect(admin.as.mutation(api.stravaGate.invite, { userId: skater.id })).rejects.toThrow(
      W.refuseAlready,
    );

    await expect(
      admin.as.mutation(api.stravaGate.withdraw, { userId: skater.id, reason: '  ' }),
    ).rejects.toThrow(/reason is required/);
    await admin.as.mutation(api.stravaGate.withdraw, { userId: skater.id, reason: 'swap' });
    expect(await invites(t)).toEqual([]);
    await expect(
      admin.as.mutation(api.stravaGate.withdraw, { userId: skater.id, reason: 'again' }),
    ).rejects.toThrow(W.refuseNotInvited);

    expect(await audit(t)).toEqual([
      { action: 'invite_to_strava', targetId: skater.id, reason: W.invitedReason },
      { action: 'withdraw_strava_invite', targetId: skater.id, reason: 'swap' },
    ]);
  });

  test('an invitation carries its own reason when one is given', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', 'admin');
    const skater = await seed(t, 'skater');
    await admin.as.mutation(api.stravaGate.invite, { userId: skater.id, reason: ' tester ' });
    expect((await audit(t))[0]?.reason).toBe('tester');
  });

  test('a moderator can neither invite nor withdraw, nor read the row', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', 'admin');
    const mod = await seed(t, 'mod', 'moderator');
    const skater = await seed(t, 'skater');
    await expect(mod.as.mutation(api.stravaGate.invite, { userId: skater.id })).rejects.toThrow();
    await admin.as.mutation(api.stravaGate.invite, { userId: skater.id });
    await expect(
      mod.as.mutation(api.stravaGate.withdraw, { userId: skater.id, reason: 'x' }),
    ).rejects.toThrow();
    expect(await mod.as.query(api.stravaGate.forPerson, { userId: skater.id })).toBeNull();
    // A skater can't read it at all.
    await expect(
      skater.as.query(api.stravaGate.forPerson, { userId: skater.id }),
    ).rejects.toThrow();
  });

  test('an account on its way out is refused an invitation', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', 'admin');
    const leaver = await seed(t, 'leaver', 'member', 'deleting');
    await expect(admin.as.mutation(api.stravaGate.invite, { userId: leaver.id })).rejects.toThrow(
      W.refuseLeaving,
    );
    expect(await admin.as.query(api.stravaGate.forPerson, { userId: leaver.id })).toMatchObject({
      leaving: true,
    });
  });
});

describe('the ten places', () => {
  test('counts Strava’s connections only, however many other providers have (B09 §4.6)', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', 'admin');
    const strava = await seed(t, 'on-strava');
    await connect(t, strava.id);
    // More watch connections than the count's read bound: once counted over the whole table, these
    // made every invitation uncountable.
    for (let i = 0; i <= PLACES_READ; i++) {
      const p = await seed(t, `watch-${i}`);
      await t.run((ctx) =>
        ctx.db.insert('activityConnections', {
          userId: p.id,
          provider: 'garmin' as const,
          externalUserId: `g-${i}`,
          scopes: [],
          connectedAt: Date.now(),
        }),
      );
    }
    const next = await seed(t, 'next');
    expect(await admin.as.query(api.stravaGate.forPerson, { userId: next.id })).toMatchObject({
      used: 1,
      full: false,
    });
    await admin.as.mutation(api.stravaGate.invite, { userId: next.id });
  });

  test(`the cap is ${STRAVA_ATHLETE_CAP}, counting the invited and the connected once each`, async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', 'admin');
    // Connected before the gate, not invited: holds a place all the same.
    const early = await seed(t, 'early');
    await connect(t, early.id);
    // Invited and connected: one place, not two.
    const both = await seed(t, 'both');
    await admin.as.mutation(api.stravaGate.invite, { userId: both.id });
    await connect(t, both.id);
    await fill(t, admin, STRAVA_ATHLETE_CAP - 2);

    const next = await seed(t, 'eleventh');
    expect(await admin.as.query(api.stravaGate.forPerson, { userId: next.id })).toEqual({
      invited: false,
      invitedAt: null,
      connected: false,
      used: STRAVA_ATHLETE_CAP,
      cap: STRAVA_ATHLETE_CAP,
      full: true,
      leaving: false,
    });
    await expect(admin.as.mutation(api.stravaGate.invite, { userId: next.id })).rejects.toThrow(
      W.refuseFull(STRAVA_ATHLETE_CAP),
    );

    // Inviting the one already connected takes no new place, so it is allowed at the cap.
    expect(await admin.as.query(api.stravaGate.forPerson, { userId: early.id })).toMatchObject({
      connected: true,
      full: false,
    });
    await admin.as.mutation(api.stravaGate.invite, { userId: early.id });
    expect((await admin.as.query(api.stravaGate.forPerson, { userId: next.id }))?.used).toBe(
      STRAVA_ATHLETE_CAP,
    );

    // A withdrawal frees a place.
    await admin.as.mutation(api.stravaGate.withdraw, {
      userId: (await invites(t)).at(-2) as Id<'profiles'>,
      reason: 'swap',
    });
    await admin.as.mutation(api.stravaGate.invite, { userId: next.id });
  });

  test('a count that would read too far is no count: the invitation is refused', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', 'admin');
    const skater = await seed(t, 'skater');
    await t.run(async (ctx) => {
      for (let i = 0; i < 201; i++) {
        await ctx.db.insert('stravaInvites', {
          userId: admin.id,
          invitedAt: Date.now(),
          invitedBy: admin.id,
        });
      }
    });
    expect(await admin.as.query(api.stravaGate.forPerson, { userId: skater.id })).toMatchObject({
      used: null,
      full: true,
    });
    await expect(admin.as.mutation(api.stravaGate.invite, { userId: skater.id })).rejects.toThrow(
      W.refuseUncounted,
    );
  });

  test('the row reads their invitation for an admin', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', 'admin');
    const skater = await seed(t, 'skater');
    await admin.as.mutation(api.stravaGate.invite, { userId: skater.id });
    const row = await admin.as.query(api.stravaGate.forPerson, { userId: skater.id });
    expect(row).toMatchObject({ invited: true, connected: false, used: 1, full: false });
    expect(typeof row?.invitedAt).toBe('number');
    // A deleted id reads nothing.
    await t.run((ctx) => ctx.db.delete(skater.id));
    expect(await admin.as.query(api.stravaGate.forPerson, { userId: skater.id })).toBeNull();
  });
});

describe('undo', () => {
  test('an invitation undoes to a withdrawal (asking why), and that undoes to an invitation', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', 'admin');
    const skater = await seed(t, 'skater');
    const actionId = actionIdOf(
      await admin.as.mutation(api.stravaGate.invite, { userId: skater.id }),
    );

    await expect(admin.as.mutation(api.undo.run, { actionId })).rejects.toThrow(/reason/);
    await admin.as.mutation(api.undo.run, { actionId, reason: 'by mistake' });
    expect(await invites(t)).toEqual([]);

    const withdrawal = await t.run(async (ctx) =>
      (await ctx.db.query('moderationActions').order('desc').collect()).find(
        (r) => r.action === 'withdraw_strava_invite',
      ),
    );
    expect(withdrawal?.reason).toBe('by mistake');
    await admin.as.mutation(api.undo.run, { actionId: withdrawal?._id as never });
    expect(await invites(t)).toEqual([skater.id]);
  });

  test('a moderator cannot undo either', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', 'admin');
    const mod = await seed(t, 'mod', 'moderator');
    const skater = await seed(t, 'skater');
    const actionId = actionIdOf(
      await admin.as.mutation(api.stravaGate.invite, { userId: skater.id }),
    );
    await expect(mod.as.mutation(api.undo.run, { actionId, reason: 'x' })).rejects.toThrow();
    expect(await invites(t)).toEqual([skater.id]);
  });

  test('History offers each undo only while the write would take it', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', 'admin');
    const skater = await seed(t, 'skater');
    const invited = actionIdOf(
      await admin.as.mutation(api.stravaGate.invite, { userId: skater.id }),
    );
    expect(await offer(t, admin.id, invited)).toEqual({ state: 'available', needsReason: true });
    const withdrawn = actionIdOf(
      await admin.as.mutation(api.stravaGate.withdraw, { userId: skater.id, reason: 'swap' }),
    );
    // A later row on them has overtaken it (and the invitation it would withdraw has gone).
    expect((await offer(t, admin.id, invited)).state).toBe('overtaken');
    expect(await offer(t, admin.id, withdrawn)).toEqual({
      state: 'available',
      needsReason: false,
    });
    await fill(t, admin, STRAVA_ATHLETE_CAP);
    expect(await offer(t, admin.id, withdrawn)).toEqual({
      state: 'unavailable',
      why: W.refuseFull(STRAVA_ATHLETE_CAP),
    });
    // An account on its way out is not invited back either.
    await t.run((ctx) => ctx.db.patch(skater.id, { status: 'deleting' as const }));
    expect(await offer(t, admin.id, withdrawn)).toMatchObject({ state: 'unavailable' });
  });

  test('an invitation withdrawn by hand since is not offered to be withdrawn again', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', 'admin');
    const skater = await seed(t, 'skater');
    const invited = actionIdOf(
      await admin.as.mutation(api.stravaGate.invite, { userId: skater.id }),
    );
    // Gone with no audit row (the gate's own clear, say): the row still stands newest.
    await t.mutation(internal.stravaGate.clearInvites, {});
    expect(await offer(t, admin.id, invited)).toEqual({
      state: 'unavailable',
      why: W.refuseNotInvited,
    });
  });

  test('undoing a withdrawal is refused once the places are full', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', 'admin');
    const skater = await seed(t, 'skater');
    await admin.as.mutation(api.stravaGate.invite, { userId: skater.id });
    const actionId = actionIdOf(
      await admin.as.mutation(api.stravaGate.withdraw, { userId: skater.id, reason: 'swap' }),
    );
    await fill(t, admin, STRAVA_ATHLETE_CAP);
    await expect(admin.as.mutation(api.undo.run, { actionId })).rejects.toThrow(
      W.refuseFull(STRAVA_ATHLETE_CAP),
    );
    expect(await invites(t)).not.toContain(skater.id);
  });
});

describe('removing the gate', () => {
  test('clearInvites empties the table a page at a time, writing no audit row', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', 'admin');
    await t.run(async (ctx) => {
      for (let i = 0; i < 201; i++) {
        await ctx.db.insert('stravaInvites', {
          userId: admin.id,
          invitedAt: Date.now(),
          invitedBy: admin.id,
        });
      }
    });
    for (let page = 0; page < 4; page++) {
      expect(await t.mutation(internal.stravaGate.clearInvites, {})).toEqual({
        deleted: PLACES_READ,
        done: false,
      });
    }
    expect(await t.mutation(internal.stravaGate.clearInvites, {})).toEqual({
      deleted: 201 - 4 * PLACES_READ,
      done: true,
    });
    expect(await invites(t)).toEqual([]);
    expect(await audit(t)).toEqual([]);
  });
});
