/**
 * **Connecting a watch maker, and the invitation list in front of it** (B09 §4.6, §9). These
 * tests register a fake adapter in `WATCH_ADAPTERS`; the real one's, and the route run
 * end to end, are in `garmin/`. The "not available" test runs with none.
 */

import { createHash } from 'node:crypto';
import { WATCH_WORDS as W } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import {
  LET_GO_CHECK_DELAY_MS,
  LET_GO_CHECK_TRIES,
  LET_GO_RETRY_MS,
  pkcePair,
  WATCH_STATE_TTL_MS,
} from './connections';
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
  letGo = vi.fn<WatchAdapter['letGo']>(async () => null);
  WATCH_ADAPTERS.garmin = {
    configured: () => true,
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

  test('nor is it with an adapter but no credentials on this deployment', async () => {
    if (WATCH_ADAPTERS.garmin) WATCH_ADAPTERS.garmin.configured = () => false;
    const t = convexTest(schema, modules);
    const skater = await seed(t, 'skater');
    await invite(t, skater.id);
    await expect(skater.as.mutation(api.connections.begin, { provider: 'garmin' })).rejects.toThrow(
      W.notAvailable('Garmin'),
    );
    expect(await skater.as.query(api.connections.status, { provider: 'garmin' })).toMatchObject({
      available: false,
    });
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
    expect(letGo.mock.calls[0]?.[0]).toMatchObject({ externalUserId: 'garmin-user-1' });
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
    expect(letGo.mock.calls[0]?.[0]).toEqual({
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

  test('a maker that can’t be reached is tried again, with the tokens it handed back, five times in all', async () => {
    const t = convexTest(schema, modules);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = { externalUserId: 'x', accessToken: 'a', refreshToken: 'r' };
    const newer = { externalUserId: 'x', accessToken: 'a2', refreshToken: 'r2' };
    letGo.mockResolvedValue(newer);
    await t.action(internal.connections.letGoAtMaker, { provider: 'garmin', ...first });
    expect(warn).not.toHaveBeenCalled();
    await flush(t);
    expect(letGo.mock.calls.map((c) => c[0])).toEqual([first, newer, newer, newer, newer]);
    expect(warn.mock.calls).toEqual([['connections: letting go at garmin failed']]);
  });

  test('with no tokens left there is no one to tell, and the log says so', async () => {
    const t = convexTest(schema, modules);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const skater = await seed(t, 'skater');
    await t.run((ctx) =>
      ctx.db.insert('activityConnections', {
        userId: skater.id,
        provider: 'garmin',
        externalUserId: 'x',
        scopes: [],
        connectedAt: T0,
      }),
    );
    await skater.as.mutation(api.connections.disconnect, { provider: 'garmin' });
    await flush(t);
    expect(letGo).not.toHaveBeenCalled();
    expect(warn.mock.calls.flat().join()).toContain('no tokens left');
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

describe('keeping a connection’s tokens fresh', () => {
  // Under the 24.8 days a test timer can wait; the real backend's scheduler has no such limit.
  const EVERY = 20 * 24 * 60 * 60 * 1000;
  const DAY = 24 * 60 * 60 * 1000;
  let refresh: ReturnType<typeof vi.fn<NonNullable<WatchAdapter['keepFresh']>['refresh']>>;
  let trades = 0;

  async function connected() {
    trades = 1;
    refresh = vi.fn(async () => {
      trades++;
      return {
        accessToken: `access-${trades}`,
        refreshToken: `refresh-${trades}`,
        tokenExpiresAt: Date.now() + DAY,
      };
    });
    if (WATCH_ADAPTERS.garmin) WATCH_ADAPTERS.garmin.keepFresh = { everyMs: EVERY, refresh };
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = convexTest(schema, modules);
    const skater = await seed(t, 'skater');
    await invite(t, skater.id);
    await store(t, skater.id);
    return { t, skater };
  }
  const store = (t: T, userId: Id<'profiles'>, over: Partial<ConnectedAccount> = {}) =>
    t.mutation(internal.connections.storeConnection, {
      userId,
      provider: 'garmin',
      ...ACCOUNT,
      ...over,
    });
  /** Let `ms` pass, then whatever came due and what that booked for at once. */
  async function pass(t: T, ms: number) {
    vi.advanceTimersByTime(ms);
    for (let i = 0; i < 4; i++) {
      await t.finishInProgressScheduledFunctions();
      vi.advanceTimersByTime(1);
    }
    await t.finishInProgressScheduledFunctions();
  }

  test('they are traded when due, and again each time after, once each', async () => {
    const { t } = await connected();
    await pass(t, EVERY - DAY);
    expect(refresh).not.toHaveBeenCalled();
    await pass(t, DAY);
    expect(refresh.mock.calls).toEqual([['refresh-1']]);
    const connectedAt = (await connections(t))[0]?.connectedAt;
    expect((await connections(t))[0]).toMatchObject({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      externalDisplayName: 'Ada',
      connectedAt,
    });
    // The retry it had booked finds its tokens replaced.
    await pass(t, DAY);
    expect(refresh).toHaveBeenCalledTimes(1);
    await pass(t, EVERY - DAY);
    expect(refresh.mock.calls).toEqual([['refresh-1'], ['refresh-2']]);
  });

  test('a trade that fails is tried again the next day', async () => {
    const { t } = await connected();
    refresh.mockRejectedValueOnce(new Error('refresh-1 at 503'));
    await pass(t, EVERY);
    expect((await connections(t))[0]?.refreshToken).toBe('refresh-1');
    expect(vi.mocked(console.warn).mock.calls.flat().join()).not.toContain('refresh-1');
    await pass(t, DAY);
    expect((await connections(t))[0]?.refreshToken).toBe('refresh-2');
  });

  test('a refused token goes, but not the connection: the maker didn’t say they let go', async () => {
    const { t } = await connected();
    refresh.mockResolvedValueOnce('lost');
    await pass(t, EVERY);
    const [row] = await connections(t);
    expect(row).toMatchObject({ externalUserId: ACCOUNT.externalUserId });
    expect([row?.accessToken, row?.refreshToken, row?.tokenExpiresAt]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    // Nothing left to trade, so tomorrow's try is the last.
    await pass(t, DAY);
    await pass(t, DAY);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(letGo).not.toHaveBeenCalled();
  });

  test('a connect while the trade is out is left alone, whatever the maker answers', async () => {
    const { t, skater } = await connected();
    const again = { accessToken: 'new', refreshToken: 'newer', tokenExpiresAt: T0 + 90 * DAY };
    refresh.mockImplementationOnce(async () => {
      await store(t, skater.id, again);
      return 'lost';
    });
    await pass(t, EVERY);
    expect((await connections(t))[0]).toMatchObject(again);
  });

  test('disconnected, or without the maker’s credentials, there is nothing to trade', async () => {
    const { t, skater } = await connected();
    if (WATCH_ADAPTERS.garmin) WATCH_ADAPTERS.garmin.configured = () => false;
    await pass(t, EVERY);
    expect(refresh).not.toHaveBeenCalled();
    expect(await connections(t)).toHaveLength(1);
    if (WATCH_ADAPTERS.garmin) WATCH_ADAPTERS.garmin.configured = () => true;
    await skater.as.mutation(api.connections.disconnect, { provider: 'garmin' });
    await pass(t, 2 * EVERY);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('the maker says someone has let go', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const FRESH = {
    accessToken: 'access-2',
    refreshToken: 'refresh-2',
    tokenExpiresAt: T0 + 9 * DAY,
  };
  let sharing: ReturnType<typeof vi.fn<NonNullable<WatchAdapter['notices']>['sharing']>>;
  let refresh: ReturnType<typeof vi.fn<NonNullable<WatchAdapter['keepFresh']>['refresh']>>;

  async function connected(over: Partial<ConnectedAccount> = {}) {
    sharing = vi.fn(async () => 'gone');
    refresh = vi.fn(async () => FRESH);
    const fake = WATCH_ADAPTERS.garmin as WatchAdapter;
    fake.keepFresh = { everyMs: 20 * DAY, refresh };
    fake.notices = { secret: () => null, read: () => null, sharing };
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = convexTest(schema, modules);
    const skater = await seed(t, 'skater');
    await invite(t, skater.id);
    await store(t, skater.id, over);
    const [row] = await connections(t);
    if (!row) throw new Error('no connection');
    return { t, skater, connectionId: row._id };
  }
  const store = (t: T, userId: Id<'profiles'>, over: Partial<ConnectedAccount> = {}) =>
    t.mutation(internal.connections.storeConnection, {
      userId,
      provider: 'garmin',
      ...ACCOUNT,
      ...over,
    });
  const confirm = (t: T, connectionId: Id<'activityConnections'>, attempt?: number) =>
    t.action(internal.connections.confirmLetGo, {
      connectionId,
      externalUserId: ACCOUNT.externalUserId,
      notedAt: Date.now(),
      ...(attempt !== undefined ? { attempt } : {}),
    });

  test('one check for each connection, a minute on; none for a stranger', async () => {
    const { t } = await connected();
    const note = (externalUserIds: string[]) =>
      t.mutation(internal.connections.noteLetGo, {
        provider: 'garmin',
        externalUserIds,
      });
    expect(await note(['stranger'])).toEqual({ checks: 0 });
    expect(await note([ACCOUNT.externalUserId, ACCOUNT.externalUserId])).toEqual({ checks: 1 });
    // Said again while that check is under way: no second beside it.
    expect(await note([ACCOUNT.externalUserId])).toEqual({ checks: 0 });
    const jobs = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const check = jobs.find((j) => j.name === 'connections:confirmLetGo');
    expect((check?.scheduledTime ?? 0) - T0).toBeGreaterThanOrEqual(LET_GO_CHECK_DELAY_MS);
  });

  test('a lapsed token is traded first, and what it says is believed either way', async () => {
    const { t, connectionId } = await connected({ tokenExpiresAt: T0 - 1 });
    sharing.mockResolvedValueOnce('shares');
    expect(await confirm(t, connectionId)).toBe('stays');
    expect(sharing.mock.calls).toEqual([['access-2']]);
    expect((await connections(t))[0]).toMatchObject(FRESH);
    expect(await confirm(t, connectionId)).toBe('forgotten');
    // Refused with that one, a fresh one is asked with before it is believed.
    expect(sharing.mock.calls).toEqual([['access-2'], ['access-2'], ['access-2']]);
    expect(await connections(t)).toEqual([]);
    expect(await confirm(t, connectionId)).toBe('gone');
  });

  test('a refused refresh, or no tokens at all, and the maker’s word stands', async () => {
    const lapsed = await connected({ tokenExpiresAt: T0 - 1 });
    refresh.mockResolvedValueOnce('lost');
    expect(await confirm(lapsed.t, lapsed.connectionId)).toBe('forgotten');
    const bare = await connected();
    await bare.t.mutation(internal.connections.dropTokens, {
      connectionId: bare.connectionId,
      refreshToken: ACCOUNT.refreshToken,
    });
    expect(await confirm(bare.t, bare.connectionId)).toBe('forgotten');
    expect(sharing).not.toHaveBeenCalled();
  });

  test('a maker that can’t say is asked again later, then taken at its first word', async () => {
    const { t, connectionId } = await connected();
    sharing.mockRejectedValue(new Error('access-1 at 503'));
    expect(await confirm(t, connectionId)).toBe('again');
    expect(await connections(t)).toHaveLength(1);
    await flush(t);
    expect(sharing).toHaveBeenCalledTimes(LET_GO_CHECK_TRIES);
    expect(await connections(t)).toEqual([]);
    // It never said they had gone, so it is told.
    expect(letGo).toHaveBeenCalledTimes(1);
    expect(vi.mocked(console.warn).mock.calls.flat().join()).not.toContain('access-1');
  });

  test('word that comes while a check is under way gets one of its own after it', async () => {
    const { t } = await connected({ tokenExpiresAt: T0 + 9 * DAY });
    const note = () =>
      t.mutation(internal.connections.noteLetGo, {
        provider: 'garmin',
        externalUserIds: [ACCOUNT.externalUserId],
      });
    sharing.mockResolvedValueOnce('shares');
    refresh.mockResolvedValueOnce('lost');
    await note();
    vi.advanceTimersByTime(LET_GO_CHECK_DELAY_MS - 2000);
    expect(await note()).toEqual({ checks: 0 });
    // Two seconds on, the maker still says they share; a minute after that it has caught up.
    vi.advanceTimersByTime(2001);
    await t.finishInProgressScheduledFunctions();
    expect(await connections(t)).toHaveLength(1);
    vi.advanceTimersByTime(LET_GO_CHECK_DELAY_MS + 1);
    await t.finishInProgressScheduledFunctions();
    expect(sharing).toHaveBeenCalledTimes(2);
    expect(await connections(t)).toEqual([]);
  });

  test('word again while a check waits to try once more starts no second one', async () => {
    const { t } = await connected({ tokenExpiresAt: T0 - 1 });
    const note = () =>
      t.mutation(internal.connections.noteLetGo, {
        provider: 'garmin',
        externalUserIds: [ACCOUNT.externalUserId],
      });
    refresh.mockRejectedValueOnce(new Error('503'));
    await note();
    vi.advanceTimersByTime(LET_GO_CHECK_DELAY_MS + 1);
    await t.finishInProgressScheduledFunctions();
    vi.advanceTimersByTime(LET_GO_RETRY_MS - LET_GO_CHECK_DELAY_MS);
    expect(await note()).toEqual({ checks: 0 });
    vi.advanceTimersByTime(LET_GO_CHECK_DELAY_MS + 1);
    await t.finishInProgressScheduledFunctions();
    // One trade failed, one came off, and no other beside them.
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  test('a connect doesn’t let a second check start beside one still under way', async () => {
    const { t, skater } = await connected({ tokenExpiresAt: T0 - 1 });
    const note = () =>
      t.mutation(internal.connections.noteLetGo, {
        provider: 'garmin',
        externalUserIds: [ACCOUNT.externalUserId],
      });
    const checks = async () =>
      (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).filter(
        (j) => j.name === 'connections:confirmLetGo' && j.state.kind === 'pending',
      ).length;
    refresh.mockRejectedValueOnce(new Error('503'));
    sharing.mockResolvedValue('shares');
    await note();
    vi.advanceTimersByTime(LET_GO_CHECK_DELAY_MS + 1);
    await t.finishInProgressScheduledFunctions();
    // Its second try is ten minutes off; they connect again, and the maker sends word again.
    await store(t, skater.id, { refreshToken: 'newer', tokenExpiresAt: T0 - 1 });
    expect(await note()).toEqual({ checks: 0 });
    expect(await checks()).toBe(1);
    vi.advanceTimersByTime(LET_GO_RETRY_MS + 1);
    await t.finishInProgressScheduledFunctions();
    expect(refresh.mock.calls).toEqual([['refresh-1'], ['newer']]);
    // It answers for the first word, and books the one that answers for the second.
    expect(await checks()).toBe(1);
    vi.advanceTimersByTime(LET_GO_CHECK_DELAY_MS + 1);
    await t.finishInProgressScheduledFunctions();
    expect(await checks()).toBe(0);
    const [row] = await connections(t);
    expect(row).toMatchObject({ externalUserId: ACCOUNT.externalUserId });
    expect(row?.deauthCheckAt).toBeUndefined();
  });

  test('another account connected in its place gets its own check when the old one ends', async () => {
    const { t, skater } = await connected();
    const note = (externalUserId: string) =>
      t.mutation(internal.connections.noteLetGo, {
        provider: 'garmin',
        externalUserIds: [externalUserId],
      });
    await note(ACCOUNT.externalUserId);
    await store(t, skater.id, { externalUserId: 'garmin-user-2' });
    vi.setSystemTime(Date.now() + 1000);
    await note('garmin-user-2');
    vi.advanceTimersByTime(LET_GO_CHECK_DELAY_MS + 1);
    await t.finishInProgressScheduledFunctions();
    expect(sharing).not.toHaveBeenCalled();
    expect(await connections(t)).toHaveLength(1);
    vi.advanceTimersByTime(LET_GO_CHECK_DELAY_MS + 1);
    await t.finishInProgressScheduledFunctions();
    expect(await connections(t)).toEqual([]);
  });

  test('a check that ends with nothing new leaves the next word its own at once', async () => {
    const { t, connectionId } = await connected();
    sharing.mockResolvedValueOnce('shares');
    const note = () =>
      t.mutation(internal.connections.noteLetGo, {
        provider: 'garmin',
        externalUserIds: [ACCOUNT.externalUserId],
      });
    await note();
    vi.setSystemTime(Date.now() + 1000);
    expect(await confirm(t, connectionId)).toBe('stays');
    expect((await connections(t))[0]?.deauthCheckAt).toBeUndefined();
    expect(await note()).toEqual({ checks: 1 });
  });

  test('a token refused before its time is traded, and the fresh one asked with', async () => {
    const { t, connectionId } = await connected();
    sharing.mockResolvedValueOnce('gone').mockResolvedValueOnce('stopped');
    expect(await confirm(t, connectionId)).toBe('forgotten');
    expect(sharing.mock.calls).toEqual([['access-1'], ['access-2']]);
    await flush(t);
    // Still connected there, so the maker is told, with the tokens that work.
    expect(letGo.mock.calls[0]?.[0]).toMatchObject({ accessToken: 'access-2' });
  });

  test('one who only stopped sharing is let go of at the maker too; one gone from there isn’t', async () => {
    const gone = await connected();
    expect(await confirm(gone.t, gone.connectionId)).toBe('forgotten');
    await flush(gone.t);
    expect(letGo).not.toHaveBeenCalled();
    const stopped = await connected();
    sharing.mockResolvedValueOnce('stopped');
    expect(await confirm(stopped.t, stopped.connectionId)).toBe('forgotten');
    await flush(stopped.t);
    expect(letGo).toHaveBeenCalledTimes(1);
  });

  test('tokens due to be traded wait while a check may be trading them', async () => {
    const { t, connectionId } = await connected();
    await t.mutation(internal.connections.noteLetGo, {
      provider: 'garmin',
      externalUserIds: [ACCOUNT.externalUserId],
    });
    const due = () =>
      t.mutation(internal.connections.keepFresh, {
        connectionId,
        tokenExpiresAt: ACCOUNT.tokenExpiresAt,
      });
    expect(await due()).toEqual({ due: false });
    vi.setSystemTime(T0 + 2 * 60 * 60 * 1000);
    expect(await due()).toEqual({ due: true });
  });

  test('connected again while the maker was being asked, they are asked about afresh', async () => {
    const { t, skater, connectionId } = await connected();
    const again = { accessToken: 'new', refreshToken: 'newer', tokenExpiresAt: T0 + 9 * DAY };
    sharing.mockImplementationOnce(async () => {
      await store(t, skater.id, again);
      return 'gone';
    });
    sharing.mockResolvedValueOnce('shares');
    expect(await confirm(t, connectionId)).toBe('again');
    vi.advanceTimersByTime(LET_GO_RETRY_MS);
    await t.finishInProgressScheduledFunctions();
    expect(sharing.mock.calls).toEqual([['access-1'], ['new']]);
    expect((await connections(t))[0]).toMatchObject(again);
    // The last try leaves them be rather than guess.
    sharing.mockImplementationOnce(async () => {
      await store(t, skater.id, { ...again, accessToken: 'third', refreshToken: 'third' });
      return 'gone';
    });
    expect(await confirm(t, connectionId, LET_GO_CHECK_TRIES)).toBe('stays');
  });

  test('so are they when the trade itself finds newer tokens', async () => {
    const { t, skater, connectionId } = await connected({ tokenExpiresAt: T0 - 1 });
    let n = 0;
    refresh.mockImplementation(async () => {
      await store(t, skater.id, { refreshToken: `newer-${++n}`, tokenExpiresAt: T0 - 1 });
      return FRESH;
    });
    expect(await confirm(t, connectionId)).toBe('again');
    expect(await confirm(t, connectionId, LET_GO_CHECK_TRIES)).toBe('stays');
    expect(sharing).not.toHaveBeenCalled();
  });

  test('another account in the row’s place, or no adapter, and nothing is asked', async () => {
    const { t, skater, connectionId } = await connected();
    await store(t, skater.id, { externalUserId: 'garmin-user-2' });
    expect(await confirm(t, connectionId)).toBe('gone');
    delete WATCH_ADAPTERS.garmin;
    expect(
      await t.action(internal.connections.confirmLetGo, {
        connectionId,
        externalUserId: 'garmin-user-2',
        notedAt: T0,
      }),
    ).toBe('off');
    expect(sharing).not.toHaveBeenCalled();
  });
});

describe('letting go only of someone Gli no longer holds', () => {
  const undo = {
    externalUserId: ACCOUNT.externalUserId,
    accessToken: ACCOUNT.accessToken,
    refreshToken: ACCOUNT.refreshToken,
  };
  const attempt = async (as: Awaited<ReturnType<typeof seed>>['as']) =>
    as.action(api.connections.complete, {
      provider: 'garmin',
      state: stateOf(
        (await as.mutation(api.connections.begin, { provider: 'garmin' })).authorizeUrl,
      ),
      code: 'c',
    });

  test('a connect the maker stopped is undone there, unless a connection holds that person', async () => {
    const t = convexTest(schema, modules);
    const a = await seed(t, 'a');
    await invite(t, a.id);
    completeConnect.mockResolvedValueOnce({ refused: 'declined', undo });
    expect(await attempt(a.as)).toEqual({ ok: false, reason: 'declined' });
    await flush(t);
    expect(letGo.mock.calls[0]?.[0]).toEqual(undo);

    // Asked before each try.
    const heldAgain = () =>
      t.query(internal.connections.isHeld, {
        provider: 'garmin',
        externalUserId: ACCOUNT.externalUserId,
      });
    expect(await heldAgain()).toBe(false);
    const b = await seed(t, 'b');
    await invite(t, b.id);
    await t.mutation(internal.connections.storeConnection, {
      userId: b.id,
      provider: 'garmin',
      ...ACCOUNT,
    });
    expect(await heldAgain()).toBe(true);
    letGo.mockClear();
    expect(
      await t.action(internal.connections.letGoAtMaker, { provider: 'garmin', ...undo }),
    ).toEqual({ ok: true });
    expect(letGo).not.toHaveBeenCalled();
    // An account on its way out holds nobody: its tokens are let go of now.
    await t.run((ctx) => ctx.db.patch(b.id, { status: 'deleting' }));
    expect(await heldAgain()).toBe(false);
  });

  test('a connection that can’t be stored is undone too, and the page hears it failed', async () => {
    const t = convexTest(schema, modules);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const a = await seed(t, 'a');
    await invite(t, a.id);
    // A value the write refuses, standing for any failure of it.
    completeConnect.mockResolvedValueOnce({
      ...ACCOUNT,
      tokenExpiresAt: 'soon' as unknown as number,
    });
    expect(await attempt(a.as)).toEqual({ ok: false, reason: 'failed' });
    await flush(t);
    expect(letGo.mock.calls[0]?.[0]).toEqual(undo);
    expect(warn.mock.calls.flat().join()).not.toContain('access-1');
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
