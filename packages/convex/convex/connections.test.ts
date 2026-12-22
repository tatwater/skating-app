/**
 * **Connecting a watch maker, and the invitation list in front of it** (B09 §4.6, §9). No maker's
 * adapter exists until B09-5, so these tests register a fake one in `WATCH_ADAPTERS` and take it
 * out after; the "not available" test runs with none.
 */

import { createHash } from 'node:crypto';
import { WATCH_WORDS as W } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { pkcePair, WATCH_STATE_TTL_MS } from './connections';
import { refreshPersonRow } from './lib/peopleRows';
import { undoState } from './lib/undo';
import { type ConnectedAccount, WATCH_ADAPTERS, type WatchAdapter } from './lib/watchAdapters';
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

const T0 = Date.UTC(2026, 0, 15, 14, 0, 0);

const ACCOUNT: ConnectedAccount = {
  externalUserId: 'garmin-user-1',
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  tokenExpiresAt: T0 + 3600_000,
  scopes: ['activities'],
  externalDisplayName: 'Ada',
};

let completeConnect: ReturnType<typeof vi.fn<WatchAdapter['completeConnect']>>;
let letGo: ReturnType<typeof vi.fn<WatchAdapter['letGo']>>;

function registerFake(usesPkce = true) {
  completeConnect = vi.fn<WatchAdapter['completeConnect']>(async () => ACCOUNT);
  letGo = vi.fn<WatchAdapter['letGo']>(async () => {});
  WATCH_ADAPTERS.garmin = {
    usesPkce,
    authorizeUrl: ({ state, redirectUri, codeChallenge }) =>
      `https://maker.test/authorize?state=${state}&redirect=${encodeURIComponent(redirectUri)}${
        codeChallenge !== undefined ? `&challenge=${codeChallenge}` : ''
      }`,
    completeConnect,
    letGo,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.stubEnv('WEB_APP_URL', 'https://web.test/');
  registerFake();
});
afterEach(() => {
  delete WATCH_ADAPTERS.garmin;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function seed(
  t: T,
  subject: string,
  over: {
    role?: 'member' | 'moderator' | 'admin';
    dateOfBirth?: number;
    status?: 'active' | 'deleting';
  } = {},
) {
  const id = await t.run(async (ctx) => {
    const id = await ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: over.dateOfBirth ?? Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: over.role ?? 'member',
      status: over.status ?? 'active',
      createdAt: Date.now(),
    });
    await refreshPersonRow(ctx, id);
    return id;
  });
  return { id, as: t.withIdentity({ subject }) };
}

const invite = (t: T, userId: Id<'profiles'>) =>
  t.run((ctx) =>
    ctx.db.insert('watchInvites', { userId, provider: 'garmin', invitedAt: T0, invitedBy: userId }),
  );
const connections = (t: T) => t.run((ctx) => ctx.db.query('activityConnections').collect());
const states = (t: T) => t.run((ctx) => ctx.db.query('oauthStates').collect());
const flush = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const stateOf = (url: string) => new URL(url).searchParams.get('state') ?? '';

describe('pkcePair', () => {
  test('a 43-character verifier and its S256 challenge (RFC 7636)', async () => {
    const { verifier, challenge } = await pkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
    expect((await pkcePair()).verifier).not.toBe(verifier);
  });
});

describe('begin', () => {
  test('refuses anyone not invited, a minor, and an account on its way out', async () => {
    const t = convexTest(schema, modules);
    const uninvited = await seed(t, 'uninvited');
    await expect(
      uninvited.as.mutation(api.connections.begin, { provider: 'garmin' }),
    ).rejects.toThrow(W.notInvited('Garmin'));
    const minor = await seed(t, 'minor', { dateOfBirth: Date.UTC(2012, 0, 1) });
    await invite(t, minor.id);
    await expect(minor.as.mutation(api.connections.begin, { provider: 'garmin' })).rejects.toThrow(
      W.minor,
    );
    const leaving = await seed(t, 'leaving');
    await invite(t, leaving.id);
    await t.run((ctx) => ctx.db.patch(leaving.id, { deletionRequestedAt: T0 }));
    await expect(
      leaving.as.mutation(api.connections.begin, { provider: 'garmin' }),
    ).rejects.toThrow();
    expect(await states(t)).toEqual([]);
  });

  test('with no adapter registered, the maker isn’t available', async () => {
    delete WATCH_ADAPTERS.garmin;
    const t = convexTest(schema, modules);
    const skater = await seed(t, 'skater');
    await invite(t, skater.id);
    await expect(skater.as.mutation(api.connections.begin, { provider: 'garmin' })).rejects.toThrow(
      W.notAvailable('Garmin'),
    );
    expect(await states(t)).toEqual([]);
  });

  test('mints a single-use state with a PKCE verifier and answers the maker’s address', async () => {
    const t = convexTest(schema, modules);
    const skater = await seed(t, 'skater');
    await invite(t, skater.id);
    const { authorizeUrl } = await skater.as.mutation(api.connections.begin, {
      provider: 'garmin',
    });
    const url = new URL(authorizeUrl);
    expect(url.searchParams.get('redirect')).toBe('https://web.test/garmin/callback');
    const [row] = await states(t);
    expect(row).toMatchObject({
      userId: skater.id,
      provider: 'garmin',
      state: url.searchParams.get('state'),
    });
    // Fifteen minutes (the backend's clock ticks a millisecond a call).
    expect((row?.expiresAt ?? 0) - (row?.createdAt ?? 0)).toBe(WATCH_STATE_TTL_MS);
    expect(url.searchParams.get('challenge')).toBe(
      createHash('sha256')
        .update(row?.codeVerifier ?? '')
        .digest('base64url'),
    );
  });

  test('a maker without PKCE gets no verifier', async () => {
    registerFake(false);
    const t = convexTest(schema, modules);
    const skater = await seed(t, 'skater');
    await invite(t, skater.id);
    const { authorizeUrl } = await skater.as.mutation(api.connections.begin, {
      provider: 'garmin',
    });
    expect(new URL(authorizeUrl).searchParams.get('challenge')).toBeNull();
    expect((await states(t))[0]?.codeVerifier).toBeUndefined();
  });
});

describe('complete', () => {
  async function begun() {
    const t = convexTest(schema, modules);
    const skater = await seed(t, 'skater');
    await invite(t, skater.id);
    const { authorizeUrl } = await skater.as.mutation(api.connections.begin, {
      provider: 'garmin',
    });
    return { t, skater, state: stateOf(authorizeUrl) };
  }

  test('stores the connection for the person who began it, with the verifier sent', async () => {
    const { t, skater, state } = await begun();
    const verifier = (await states(t))[0]?.codeVerifier;
    expect(
      await skater.as.action(api.connections.complete, { provider: 'garmin', state, code: 'c' }),
    ).toEqual({ ok: true });
    expect(completeConnect).toHaveBeenCalledWith({
      code: 'c',
      redirectUri: 'https://web.test/garmin/callback',
      codeVerifier: verifier,
    });
    expect(await connections(t)).toEqual([
      expect.objectContaining({
        userId: skater.id,
        provider: 'garmin',
        externalUserId: 'garmin-user-1',
        accessToken: 'access-1',
        externalDisplayName: 'Ada',
      }),
    ]);
    // Single use.
    expect(await states(t)).toEqual([]);
    expect(
      await skater.as.action(api.connections.complete, { provider: 'garmin', state, code: 'c' }),
    ).toEqual({ ok: false, reason: 'session' });
  });

  test('someone else can’t finish it, and can’t burn it', async () => {
    const { t, state } = await begun();
    const other = await seed(t, 'other');
    await invite(t, other.id);
    expect(
      await other.as.action(api.connections.complete, { provider: 'garmin', state, code: 'c' }),
    ).toEqual({ ok: false, reason: 'session' });
    expect(
      await t.action(api.connections.complete, { provider: 'garmin', state, code: 'c' }),
    ).toEqual({ ok: false, reason: 'session' });
    expect(completeConnect).not.toHaveBeenCalled();
    expect(await states(t)).toHaveLength(1);
    expect(await connections(t)).toEqual([]);
  });

  test('an expired one is refused', async () => {
    const { t, skater, state } = await begun();
    vi.setSystemTime(T0 + WATCH_STATE_TTL_MS + 1000);
    expect(
      await skater.as.action(api.connections.complete, { provider: 'garmin', state, code: 'c' }),
    ).toEqual({ ok: false, reason: 'session' });
    expect(await connections(t)).toEqual([]);
  });

  test('an invitation withdrawn since it began stops it before any code is traded', async () => {
    const { t, skater, state } = await begun();
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('watchInvites').collect()) await ctx.db.delete(row._id);
    });
    expect(
      await skater.as.action(api.connections.complete, { provider: 'garmin', state, code: 'c' }),
    ).toEqual({ ok: false, reason: 'refused', words: W.notInvited('Garmin') });
    expect(completeConnect).not.toHaveBeenCalled();
  });

  test('a sign-in the person declined at the maker says so', async () => {
    const { t, skater, state } = await begun();
    completeConnect.mockResolvedValueOnce({ refused: 'declined' });
    expect(
      await skater.as.action(api.connections.complete, { provider: 'garmin', state, code: 'c' }),
    ).toEqual({ ok: false, reason: 'declined' });
    expect(await connections(t)).toEqual([]);
  });

  test('a maker that fails mid-trade is a failed connect, not a thrown one', async () => {
    const { t, skater, state } = await begun();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    completeConnect.mockRejectedValueOnce(new Error('timed out'));
    expect(
      await skater.as.action(api.connections.complete, { provider: 'garmin', state, code: 'c' }),
    ).toEqual({ ok: false, reason: 'failed' });
    expect(await connections(t)).toEqual([]);
  });

  test('one maker account connects to one Gli account', async () => {
    const t = convexTest(schema, modules);
    const first = await seed(t, 'first');
    const second = await seed(t, 'second');
    await invite(t, first.id);
    await invite(t, second.id);
    const store = (userId: Id<'profiles'>) =>
      t.mutation(internal.connections.storeConnection, { userId, provider: 'garmin', ...ACCOUNT });
    expect(await store(first.id)).toEqual({ stored: true });
    expect(await store(second.id)).toEqual({
      stored: false,
      words: W.connectedElsewhere('Garmin'),
    });
    // The same person connecting again is a refresh of their own row.
    expect(await store(first.id)).toEqual({ stored: true });
    await flush(t);
    expect(letGo).not.toHaveBeenCalled();
    expect((await connections(t)).map((c) => c.userId)).toEqual([first.id]);
  });

  test('reconnecting as another maker account lets the first go, with its unposted skates', async () => {
    const t = convexTest(schema, modules);
    const skater = await seed(t, 'skater');
    await invite(t, skater.id);
    await t.mutation(internal.connections.storeConnection, {
      userId: skater.id,
      provider: 'garmin',
      ...ACCOUNT,
    });
    const held = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: skater.id,
        provider: 'garmin',
        providerActivityId: 'from-the-first',
        sportType: 'IceSkate',
        startTime: T0,
        promptState: 'pending',
        detectedAt: T0,
      }),
    );
    await t.mutation(internal.connections.storeConnection, {
      userId: skater.id,
      provider: 'garmin',
      ...ACCOUNT,
      externalUserId: 'garmin-user-2',
    });
    await flush(t);
    expect(letGo).toHaveBeenCalledWith(
      expect.objectContaining({ externalUserId: 'garmin-user-1' }),
    );
    expect(await t.run((ctx) => ctx.db.get(held))).toBeNull();
    expect((await connections(t)).map((c) => c.externalUserId)).toEqual(['garmin-user-2']);
  });

  test('a store refused at the last moment lets the new tokens go at the maker', async () => {
    const t = convexTest(schema, modules);
    const skater = await seed(t, 'skater');
    expect(
      await t.mutation(internal.connections.storeConnection, {
        userId: skater.id,
        provider: 'garmin',
        ...ACCOUNT,
      }),
    ).toEqual({ stored: false });
    await flush(t);
    expect(letGo).toHaveBeenCalledWith({
      externalUserId: 'garmin-user-1',
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
    });
    expect(await connections(t)).toEqual([]);
  });
});

describe('status and disconnect', () => {
  test('status says what the settings row needs, never a token', async () => {
    const t = convexTest(schema, modules);
    const skater = await seed(t, 'skater');
    expect(await t.query(api.connections.status, { provider: 'garmin' })).toBeNull();
    expect(await skater.as.query(api.connections.status, { provider: 'garmin' })).toEqual({
      provider: 'garmin',
      brand: 'Garmin',
      available: true,
      connected: false,
      connectedAt: null,
      accountName: null,
      refusal: W.notInvited('Garmin'),
      invited: false,
    });
    await invite(t, skater.id);
    await t.mutation(internal.connections.storeConnection, {
      userId: skater.id,
      provider: 'garmin',
      ...ACCOUNT,
    });
    const status = await skater.as.query(api.connections.status, { provider: 'garmin' });
    expect(status).toMatchObject({
      connected: true,
      connectedAt: expect.any(Number),
      accountName: 'Ada',
      refusal: null,
      invited: true,
    });
    expect(JSON.stringify(status)).not.toContain('access-1');
  });

  test('disconnect deletes the connection and lets go at the maker', async () => {
    const t = convexTest(schema, modules);
    const skater = await seed(t, 'skater');
    await invite(t, skater.id);
    await t.mutation(internal.connections.storeConnection, {
      userId: skater.id,
      provider: 'garmin',
      ...ACCOUNT,
    });
    expect(await skater.as.mutation(api.connections.disconnect, { provider: 'garmin' })).toEqual({
      disconnected: true,
    });
    await flush(t);
    expect(await connections(t)).toEqual([]);
    expect(letGo).toHaveBeenCalledTimes(1);
    expect(await skater.as.mutation(api.connections.disconnect, { provider: 'garmin' })).toEqual({
      disconnected: false,
    });
  });

  test('letting go at the maker is best-effort: a failure is logged without its tokens', async () => {
    const t = convexTest(schema, modules);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    letGo.mockRejectedValueOnce(new Error('access-1 refused'));
    expect(
      await t.action(internal.connections.letGoAtMaker, {
        provider: 'garmin',
        externalUserId: 'x',
        accessToken: 'access-1',
      }),
    ).toEqual({ ok: false });
    expect(warn.mock.calls.flat().join(' ')).not.toContain('access-1');
    delete WATCH_ADAPTERS.garmin;
    expect(
      await t.action(internal.connections.letGoAtMaker, {
        provider: 'garmin',
        externalUserId: 'x',
      }),
    ).toEqual({ ok: false });
  });

  test('with no adapter, deleting a connection schedules nothing at the maker', async () => {
    delete WATCH_ADAPTERS.garmin;
    const t = convexTest(schema, modules);
    const skater = await seed(t, 'skater');
    await t.run((ctx) =>
      ctx.db.insert('activityConnections', {
        userId: skater.id,
        provider: 'garmin',
        externalUserId: 'x',
        accessToken: 'a',
        scopes: [],
        connectedAt: T0,
      }),
    );
    await skater.as.mutation(api.connections.disconnect, { provider: 'garmin' });
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect(scheduled.map((s) => s.name)).toEqual(['deliveries:dropUnposted']);
  });
});

describe('the invitation list, from the console', () => {
  test('an admin invites and withdraws; each is an audit row naming the maker', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', { role: 'admin' });
    const skater = await seed(t, 'skater');
    await admin.as.mutation(api.watchGate.invite, { userId: skater.id, provider: 'garmin' });
    await expect(
      admin.as.mutation(api.watchGate.invite, { userId: skater.id, provider: 'garmin' }),
    ).rejects.toThrow(W.refuseAlready('Garmin'));
    await expect(
      admin.as.mutation(api.watchGate.withdraw, {
        userId: skater.id,
        provider: 'garmin',
        reason: ' ',
      }),
    ).rejects.toThrow(/reason/);
    await admin.as.mutation(api.watchGate.withdraw, {
      userId: skater.id,
      provider: 'garmin',
      reason: 'testing is over',
    });
    await expect(
      admin.as.mutation(api.watchGate.withdraw, {
        userId: skater.id,
        provider: 'garmin',
        reason: 'again',
      }),
    ).rejects.toThrow(W.refuseNotInvited('Garmin'));
    const audit = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(audit.map((r) => [r.action, r.reason, r.metadata])).toEqual([
      ['invite_to_watch', W.invitedReason('Garmin'), { provider: 'garmin' }],
      ['withdraw_watch_invite', 'testing is over', { provider: 'garmin' }],
    ]);
  });

  test('a withdrawal leaves a connection already made', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', { role: 'admin' });
    const skater = await seed(t, 'skater');
    await admin.as.mutation(api.watchGate.invite, { userId: skater.id, provider: 'garmin' });
    await t.mutation(internal.connections.storeConnection, {
      userId: skater.id,
      provider: 'garmin',
      ...ACCOUNT,
    });
    await admin.as.mutation(api.watchGate.withdraw, {
      userId: skater.id,
      provider: 'garmin',
      reason: 'done',
    });
    expect(await connections(t)).toHaveLength(1);
    expect(await skater.as.query(api.connections.status, { provider: 'garmin' })).toMatchObject({
      connected: true,
      refusal: W.notInvited('Garmin'),
    });
  });

  test('a moderator can neither invite nor read the row; someone leaving can’t be invited', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', { role: 'admin' });
    const mod = await seed(t, 'mod', { role: 'moderator' });
    const skater = await seed(t, 'skater');
    await expect(
      mod.as.mutation(api.watchGate.invite, { userId: skater.id, provider: 'garmin' }),
    ).rejects.toThrow();
    expect(await mod.as.query(api.watchGate.forPerson, { userId: skater.id })).toBeNull();
    expect(await admin.as.query(api.watchGate.forPerson, { userId: skater.id })).toEqual([
      {
        provider: 'garmin',
        brand: 'Garmin',
        byInvitation: true,
        invited: false,
        invitedAt: null,
        connected: false,
        leaving: false,
      },
    ]);
    const leaving = await seed(t, 'leaving', { status: 'deleting' });
    await expect(
      admin.as.mutation(api.watchGate.invite, { userId: leaving.id, provider: 'garmin' }),
    ).rejects.toThrow(W.refuseLeaving);
  });

  test('an invitation undoes to a withdrawal (asking why), and that undoes to an invitation', async () => {
    const t = convexTest(schema, modules);
    const admin = await seed(t, 'adm', { role: 'admin' });
    const skater = await seed(t, 'skater');
    const out = await admin.as.mutation(api.watchGate.invite, {
      userId: skater.id,
      provider: 'garmin',
    });
    if (!out.undoable || out.actionId === undefined) throw new Error('no undo');
    const actionId = out.actionId;
    const offer = () =>
      t.run(async (ctx) => {
        const me = await ctx.db.get(admin.id);
        const row = await ctx.db.get(actionId);
        if (!me || !row) throw new Error('missing');
        return undoState(ctx, me, row, 'one');
      });
    expect(await offer()).toEqual({ state: 'available', needsReason: true });
    await admin.as.mutation(api.undo.run, { actionId, reason: 'by mistake' });
    expect(await t.run((ctx) => ctx.db.query('watchInvites').collect())).toEqual([]);
    const withdrawal = (await t.run((ctx) => ctx.db.query('moderationActions').collect())).find(
      (r) => r.action === 'withdraw_watch_invite',
    );
    if (!withdrawal) throw new Error('no withdrawal');
    await admin.as.mutation(api.undo.run, { actionId: withdrawal._id });
    expect(
      (await t.run((ctx) => ctx.db.query('watchInvites').collect())).map((r) => r.userId),
    ).toEqual([skater.id]);
  });

  test('removing the gate empties the list without an audit row', async () => {
    const t = convexTest(schema, modules);
    const a = await seed(t, 'a');
    const b = await seed(t, 'b');
    await invite(t, a.id);
    await invite(t, b.id);
    expect(await t.mutation(internal.watchGate.clearInvites, {})).toEqual({
      deleted: 2,
      done: true,
    });
    expect(await t.run((ctx) => ctx.db.query('moderationActions').collect())).toEqual([]);
  });
});
