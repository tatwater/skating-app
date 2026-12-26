import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { deauthorizedAthlete, STRAVA_WEBHOOK_PATH } from './lib/stravaWebhookRoute';
import { sameSecret } from './lib/webhookAddress';
import schema from './schema';
import {
  DEAUTH_CHECK_DELAY_MS,
  DEAUTH_CHECK_TRIES,
  DEAUTH_CHECK_WINDOW_MS,
  DEAUTH_RETRY_MS,
} from './stravaWebhook';

const modules = import.meta.glob('./**/*.*s');

/** A made-up secret of the shape `openssl rand -hex 32` gives. */
const SECRET = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SITE = 'https://example-animal-123.convex.site';
const ATHLETE = '4242';
const HOOK = `${STRAVA_WEBHOOK_PATH}?key=${SECRET}`;
/** The old address, the secret in the path: refused, since Convex's log prints a path. */
const PATH_HOOK = `${STRAVA_WEBHOOK_PATH}${SECRET}`;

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

async function seedUser(t: ReturnType<typeof convexTest>, subject: string) {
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
      role: 'member' as const,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seedConnection(t: ReturnType<typeof convexTest>, userId: Id<'profiles'>) {
  return t.run((ctx) =>
    ctx.db.insert('activityConnections', {
      userId,
      provider: 'strava' as const,
      externalUserId: ATHLETE,
      accessToken: 'access-old',
      refreshToken: 'refresh-old',
      scopes: ['read', 'activity:write'],
      tokenExpiresAt: Date.now() + 6 * 3_600_000,
      connectedAt: Date.now(),
    }),
  );
}

type Call = { url: string; method: string; body: string };
type Route = { match: RegExp; method?: string; status?: number; body?: unknown; throws?: true };

/** A `fetch` stub answering by URL and method, recording every call; unmatched calls throw. */
function stubFetch(routes: Route[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: String(init?.body ?? '') });
      const route = routes.find(
        (r) => r.match.test(url) && (r.method === undefined || r.method === method),
      );
      if (!route) throw new Error(`unstubbed fetch: ${method} ${url}`);
      if (route.throws) throw new TypeError('fetch failed');
      const status = route.status ?? 200;
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => {
          if (route.body === undefined) throw new SyntaxError('empty body');
          return route.body;
        },
      } as Response;
    }),
  );
  return calls;
}

const tokenCalls = (calls: Call[]) => calls.filter((c) => c.url.endsWith('/oauth/token'));
const revokeCalls = (calls: Call[]) => calls.filter((c) => c.url.endsWith('/oauth/revoke'));

/** Strava's deauthorization event for an athlete, as its docs describe one. */
const deauthorization = (owner: unknown = Number(ATHLETE)) => ({
  aspect_type: 'update',
  event_time: 1_766_300_000,
  object_id: owner,
  object_type: 'athlete',
  owner_id: owner,
  subscription_id: 120_475,
  updates: { authorized: 'false' },
});

function post(t: ReturnType<typeof convexTest>, body: unknown, path = HOOK) {
  return t.fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const rows = (t: ReturnType<typeof convexTest>) =>
  t.run((ctx) => ctx.db.query('activityConnections').collect());
const scheduled = (t: ReturnType<typeof convexTest>) =>
  t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());

/** The token refresh's two answers that matter: refused for the refresh token, or fresh tokens. */
const REFUSED_TOKEN: Route = {
  match: /oauth\/token/,
  status: 400,
  body: {
    message: 'Bad Request',
    errors: [{ resource: 'RefreshToken', field: 'refresh_token', code: 'invalid' }],
  },
};
const FRESH_TOKENS: Route = {
  match: /oauth\/token/,
  body: {
    access_token: 'access-fresh',
    refresh_token: 'refresh-fresh',
    expires_at: Math.floor(Date.now() / 1000) + 21_600,
  },
};

beforeEach(() => {
  vi.stubEnv('STRAVA_CLIENT_ID', 'client-id');
  vi.stubEnv('STRAVA_CLIENT_SECRET', 'client-secret-value');
  vi.stubEnv('STRAVA_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('CONVEX_SITE_URL', SITE);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the address is the key, and a wrong one reads as no route at all', () => {
  test('the subscription handshake echoes the challenge as JSON', async () => {
    const t = convexTest(schema, modules);
    const query = new URLSearchParams({
      'hub.mode': 'subscribe',
      'hub.challenge': '15f7d1a91c1f40f8a748fd134752feb3',
      'hub.verify_token': SECRET,
    });
    const res = await t.fetch(`${HOOK}&${query.toString()}`, { method: 'GET' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/json');
    expect(await res.json()).toEqual({ 'hub.challenge': '15f7d1a91c1f40f8a748fd134752feb3' });
  });

  test('the handshake is answered however Strava joins its parameters to ours', async () => {
    const t = convexTest(schema, modules);
    const query = `hub.verify_token=${SECRET}&hub.challenge=c1&hub.mode=subscribe`;
    for (const address of [`${HOOK}&${query}`, `${HOOK}?${query}`]) {
      const res = await t.fetch(address, { method: 'GET' });
      expect(res.status, address).toBe(200);
      expect(await res.json()).toEqual({ 'hub.challenge': 'c1' });
    }
    // Neither join lets a wrong key through.
    const wrong = `${STRAVA_WEBHOOK_PATH}?key=${'w'.repeat(64)}`;
    for (const address of [`${wrong}&${query}`, `${wrong}?${query}`]) {
      expect((await t.fetch(address, { method: 'GET' })).status, address).toBe(404);
    }
  });

  test('an event is taken with today’s secret, and not with one since changed', async () => {
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    await seedConnection(t, user.id);
    vi.stubEnv('STRAVA_WEBHOOK_SECRET', 'n'.repeat(64));
    expect((await post(t, deauthorization(), HOOK)).status).toBe(404);
    expect(await scheduled(t)).toEqual([]);
    vi.stubEnv('STRAVA_WEBHOOK_SECRET', SECRET);
    expect((await post(t, deauthorization(), HOOK)).status).toBe(200);
    expect(await scheduled(t)).toHaveLength(1);
  });

  test.each([
    ['a wrong verify token', { 'hub.verify_token': 'nope' }],
    ['no verify token', { 'hub.verify_token': undefined }],
    ['another mode', { 'hub.mode': 'unsubscribe' }],
    ['no challenge', { 'hub.challenge': undefined }],
    ['a challenge with a space', { 'hub.challenge': 'a b' }],
    ['an overlong challenge', { 'hub.challenge': 'x'.repeat(256) }],
  ])('the handshake with %s is refused as no route', async (_why, change) => {
    const t = convexTest(schema, modules);
    const params: Record<string, string | undefined> = {
      'hub.mode': 'subscribe',
      'hub.challenge': 'abc',
      'hub.verify_token': SECRET,
      ...change,
    };
    const query = new URLSearchParams(
      Object.entries(params).filter((e): e is [string, string] => e[1] !== undefined),
    );
    const res = await t.fetch(`${HOOK}&${query.toString()}`, { method: 'GET' });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe(`No HttpAction routed for ${STRAVA_WEBHOOK_PATH}`);
  });

  test('a wrong, missing or extended secret, or the right one in the path, answers exactly as a path nobody routes', async () => {
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    await seedConnection(t, user.id);
    const calls = stubFetch([]);
    // What the router itself says for a path it doesn't know: the same words and status.
    const unrouted = await t.fetch('/no/such/route', { method: 'POST' });
    expect(unrouted.status).toBe(404);
    expect(await unrouted.text()).toBe('No HttpAction routed for /no/such/route');
    for (const path of [
      `${STRAVA_WEBHOOK_PATH}?key=${SECRET.slice(0, -1)}1`,
      `${STRAVA_WEBHOOK_PATH}${SECRET.slice(0, -1)}1`,
      `${STRAVA_WEBHOOK_PATH}?key=`,
      `${STRAVA_WEBHOOK_PATH}?`,
      // The right secret in the path, alone and beside itself in the query.
      PATH_HOOK,
      `${PATH_HOOK}/`,
      `${PATH_HOOK}?key=${SECRET}`,
      `${PATH_HOOK}/extra?`,
      `${HOOK}0`,
      `${STRAVA_WEBHOOK_PATH}elsewhere?key=${SECRET}`,
    ]) {
      for (const method of ['GET', 'POST']) {
        const res =
          method === 'POST'
            ? await post(t, deauthorization(), path)
            : await t.fetch(
                `${path}${path.includes('?') ? '&' : '?'}hub.mode=subscribe&hub.challenge=x&hub.verify_token=${SECRET}`,
                {
                  method,
                },
              );
        expect(res.status, `${method} ${path}`).toBe(404);
        expect(await res.text()).toBe(`No HttpAction routed for ${path.split('?')[0]}`);
      }
    }
    expect(await scheduled(t)).toEqual([]);
    expect((await rows(t))[0]?.deauthCheckAt).toBeUndefined();
    expect(calls).toEqual([]);
  });

  test.each([
    ['unset', undefined],
    ['blank', ''],
    ['too short to be unguessable', 'a1b2c3d4e5f6'],
    ['not URL-safe', `${SECRET.slice(0, 40)}/../${SECRET.slice(0, 20)}`],
  ])('with the variable %s, even its own value finds no route', async (_why, value) => {
    vi.stubEnv('STRAVA_WEBHOOK_SECRET', value);
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    await seedConnection(t, user.id);
    const path = `${STRAVA_WEBHOOK_PATH}?key=${encodeURIComponent(value ?? '')}`;
    const res = await post(t, deauthorization(), path);
    expect(res.status).toBe(404);
    const get = await t.fetch(`${path}&hub.mode=subscribe&hub.challenge=x`, { method: 'GET' });
    expect(get.status).toBe(404);
    expect(await scheduled(t)).toEqual([]);
  });

  test('sameSecret compares by digest, so any difference, length included, is a miss', async () => {
    expect(await sameSecret(SECRET, SECRET)).toBe(true);
    expect(await sameSecret(`${SECRET}x`, SECRET)).toBe(false);
    expect(await sameSecret('', SECRET)).toBe(false);
    expect(await sameSecret(SECRET.toUpperCase(), SECRET)).toBe(false);
  });
});

describe('an event is read only for a deauthorization', () => {
  test('deauthorizedAthlete names the athlete of a deauthorization and nothing else', () => {
    expect(deauthorizedAthlete(deauthorization())).toBe(ATHLETE);
    expect(deauthorizedAthlete(deauthorization('4242'))).toBe(ATHLETE);
    expect(deauthorizedAthlete({ ...deauthorization(), updates: { authorized: false } })).toBe(
      ATHLETE,
    );
    for (const other of [
      null,
      'text',
      42,
      { ...deauthorization(), updates: { authorized: 'true' } },
      { ...deauthorization(), updates: { title: 'Morning skate' } },
      { ...deauthorization(), updates: null },
      { ...deauthorization(), updates: 'authorized=false' },
      { ...deauthorization(), object_type: 'activity' },
      { ...deauthorization(), aspect_type: 'create' },
      deauthorization(0),
      deauthorization(-5),
      deauthorization(1.5),
      deauthorization('04242'),
      deauthorization('4242; drop'),
      deauthorization(null),
    ]) {
      expect(deauthorizedAthlete(other), JSON.stringify(other)).toBeNull();
    }
  });

  test('every other event, and a body it cannot read, is answered 200 and does nothing', async () => {
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    await seedConnection(t, user.id);
    const calls = stubFetch([]);
    for (const body of [
      {
        aspect_type: 'create',
        object_type: 'activity',
        object_id: 1,
        owner_id: Number(ATHLETE),
        updates: {},
      },
      {
        aspect_type: 'update',
        object_type: 'activity',
        object_id: 1,
        owner_id: Number(ATHLETE),
        updates: { title: 'Lunch skate' },
      },
      { ...deauthorization(), updates: { authorized: 'true' } },
      'not json',
      '',
      JSON.stringify({ ...deauthorization(), padding: 'x'.repeat(5000) }),
    ]) {
      const res = await post(t, body);
      expect(res.status).toBe(200);
    }
    expect(await scheduled(t)).toEqual([]);
    expect((await rows(t))[0]?.deauthCheckAt).toBeUndefined();
    expect(calls).toEqual([]);
  });

  test('a POST with no body at all is answered and ignored', async () => {
    const t = convexTest(schema, modules);
    const res = await t.fetch(HOOK, { method: 'POST' });
    expect(res.status).toBe(200);
    expect(await scheduled(t)).toEqual([]);
  });

  test('a body declared larger than any event is ignored unread', async () => {
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    await seedConnection(t, user.id);
    const res = await t.fetch(HOOK, {
      method: 'POST',
      headers: { 'Content-Length': '999999' },
      body: JSON.stringify(deauthorization()),
    });
    expect(res.status).toBe(200);
    expect(await scheduled(t)).toEqual([]);
  });

  test('an athlete we hold no connection for writes and schedules nothing', async () => {
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    await seedConnection(t, user.id);
    const res = await post(t, deauthorization(999));
    expect(res.status).toBe(200);
    expect(await scheduled(t)).toEqual([]);
    expect((await rows(t))[0]?.deauthCheckAt).toBeUndefined();
  });

  test('with Strava unconfigured here, a deauthorization starts no check', async () => {
    vi.stubEnv('STRAVA_CLIENT_SECRET', '');
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    await seedConnection(t, user.id);
    expect((await post(t, deauthorization())).status).toBe(200);
    expect(await scheduled(t)).toEqual([]);
  });
});

describe('a deauthorization is checked at Strava before the connection goes', () => {
  test('Strava refusing the refresh token lets the row go, revoked, a minute after the event', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    await seedConnection(t, user.id);
    const calls = stubFetch([REFUSED_TOKEN, { match: /oauth\/revoke/ }]);

    expect((await post(t, deauthorization())).status).toBe(200);
    // Answered before any call to Strava; the check is scheduled, a minute out.
    expect(calls).toEqual([]);
    const jobs = await scheduled(t);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.name).toContain('confirmDeauthorization');
    expect((jobs[0]?.scheduledTime ?? 0) - Date.now()).toBeGreaterThanOrEqual(
      DEAUTH_CHECK_DELAY_MS - 1000,
    );
    // No token rides in the scheduled call's arguments.
    expect(JSON.stringify(jobs[0]?.args)).not.toContain('refresh-old');

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await rows(t)).toEqual([]);
    expect(tokenCalls(calls)).toHaveLength(1);
    expect(tokenCalls(calls)[0]?.body).toContain('"refresh_token":"refresh-old"');
    expect(revokeCalls(calls).map((c) => c.body)).toEqual([
      'token=refresh-old&token_type_hint=refresh_token',
    ]);
  });

  test('still authorized: the row stays, with the fresh tokens, and one line says so', async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    await seedConnection(t, user.id);
    const calls = stubFetch([FRESH_TOKENS]);

    await post(t, deauthorization());
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const [row] = await rows(t);
    expect(row?.refreshToken).toBe('refresh-fresh');
    expect(row?.accessToken).toBe('access-fresh');
    expect(row?.deauthCheckAt).toBeTypeOf('number');
    expect(revokeCalls(calls)).toEqual([]);
    const lines = log.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('webhook'));
    expect(lines).toEqual([
      'strava.webhook: a deauthorization event, but Strava still holds the authorization; the connection stays',
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toContain(ATHLETE);
  });

  test.each([
    ['unreachable', { match: /oauth\/token/, throws: true } as Route],
    ['answering 502', { match: /oauth\/token/, status: 502 } as Route],
    [
      'refusing the app, not the token',
      {
        match: /oauth\/token/,
        status: 401,
        body: { errors: [{ resource: 'Application', field: 'client_secret', code: 'invalid' }] },
      } as Route,
    ],
  ])('Strava %s: no certain answer, so the row stays for its next use', async (_why, route) => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    const connectionId = await seedConnection(t, user.id);
    const calls = stubFetch([route]);
    expect(
      await t.action(internal.stravaWebhook.confirmDeauthorization, {
        connectionId,
        athleteId: ATHLETE,
      }),
    ).toBe('unclear');
    expect(warn).toHaveBeenCalledWith(
      'strava.webhook: no certain answer from Strava; trying again (try 1 of 3)',
    );
    // Tried again, ten and then twenty minutes later, and left alone after the third.
    const retry = (await scheduled(t))[0];
    expect((retry?.scheduledTime ?? 0) - Date.now()).toBeGreaterThanOrEqual(DEAUTH_RETRY_MS - 1000);
    expect(retry?.args).toEqual([{ connectionId, athleteId: ATHLETE, attempt: 2 }]);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(tokenCalls(calls)).toHaveLength(DEAUTH_CHECK_TRIES);
    expect(warn).toHaveBeenCalledWith(
      'strava.webhook: no certain answer from Strava after 3 tries; the connection stays for its next use to settle',
    );
    const [row] = await rows(t);
    expect(row?.refreshToken).toBe('refresh-old');
    expect(revokeCalls(calls)).toEqual([]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('refresh-old');
  });

  test('a retry that finds the authorization gone lets the row go', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    await seedConnection(t, user.id);
    let tries = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        if (String(input).endsWith('/oauth/revoke')) return { ok: true, status: 200 } as Response;
        tries++;
        return tries === 1
          ? ({ ok: false, status: 503, json: async () => null } as unknown as Response)
          : ({ ok: false, status: 400, json: async () => REFUSED_TOKEN.body } as Response);
      }),
    );
    await post(t, deauthorization());
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(tries).toBe(2);
    expect(await rows(t)).toEqual([]);
  });

  test('an account being deleted: Strava answers, the store refuses, and the check says nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    const connectionId = await seedConnection(t, user.id);
    await t.run((ctx) => ctx.db.patch(user.id, { status: 'deleting' as const }));
    stubFetch([FRESH_TOKENS, { match: /oauth\/revoke/ }]);
    expect(
      await t.action(internal.stravaWebhook.confirmDeauthorization, {
        connectionId,
        athleteId: ATHLETE,
      }),
    ).toBe('already_gone');
    const lines = [...warn.mock.calls, ...log.mock.calls].map((c) => String(c[0]));
    expect(lines.filter((l) => l.includes('strava.webhook'))).toEqual([]);
  });

  test('a row reconnected in place as another athlete is not the one the event named', async () => {
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    const connectionId = await seedConnection(t, user.id);
    await t.run((ctx) => ctx.db.patch(connectionId, { externalUserId: '777' }));
    const calls = stubFetch([]);
    expect(
      await t.action(internal.stravaWebhook.confirmDeauthorization, {
        connectionId,
        athleteId: ATHLETE,
      }),
    ).toBe('changed');
    expect(calls).toEqual([]);
  });

  test('our own disconnect makes Strava send this event for a row already gone: a quiet no-op', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    await seedConnection(t, user.id);
    const calls = stubFetch([{ match: /oauth\/revoke/ }]);
    await user.as.mutation(api.strava.disconnect, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(revokeCalls(calls)).toHaveLength(1);

    // Strava, told by our revoke, sends the deauthorization.
    expect((await post(t, deauthorization())).status).toBe(200);
    const pending = (await scheduled(t)).filter((j) => j.state.kind === 'pending');
    expect(pending).toEqual([]);
    expect(tokenCalls(calls)).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    expect(log.mock.calls.filter((c) => String(c[0]).includes('webhook'))).toEqual([]);
  });

  test('a check whose connection went before it ran asks Strava nothing', async () => {
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    const connectionId = await seedConnection(t, user.id);
    await t.run((ctx) => ctx.db.delete(connectionId));
    const calls = stubFetch([]);
    expect(
      await t.action(internal.stravaWebhook.confirmDeauthorization, {
        connectionId,
        athleteId: ATHLETE,
      }),
    ).toBe('already_gone');
    expect(calls).toEqual([]);
  });

  test('a check with Strava unconfigured by the time it runs asks nothing', async () => {
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    const connectionId = await seedConnection(t, user.id);
    vi.stubEnv('STRAVA_CLIENT_ID', '');
    const calls = stubFetch([]);
    expect(
      await t.action(internal.stravaWebhook.confirmDeauthorization, {
        connectionId,
        athleteId: ATHLETE,
      }),
    ).toBe('off');
    expect(calls).toEqual([]);
  });

  test('a reconnect while the check was at Strava is kept', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    const connectionId = await seedConnection(t, user.id);
    // At Strava's token endpoint the person connects again: the refusal is for the old token only.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await t.run((ctx) => ctx.db.patch(connectionId, { refreshToken: 'refresh-reconnected' }));
        return {
          ok: false,
          status: 400,
          json: async () => REFUSED_TOKEN.body,
        } as Response;
      }),
    );
    expect(
      await t.action(internal.stravaWebhook.confirmDeauthorization, {
        connectionId,
        athleteId: ATHLETE,
      }),
    ).toBe('changed');
    expect((await rows(t))[0]?.refreshToken).toBe('refresh-reconnected');
  });

  test('a refresh that finds the connection changed under it keeps what is there', async () => {
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    const connectionId = await seedConnection(t, user.id);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await t.run((ctx) => ctx.db.patch(connectionId, { refreshToken: 'refresh-rotated' }));
        return { ok: true, status: 200, json: async () => FRESH_TOKENS.body } as Response;
      }),
    );
    expect(
      await t.action(internal.stravaWebhook.confirmDeauthorization, {
        connectionId,
        athleteId: ATHLETE,
      }),
    ).toBe('changed');
    expect((await rows(t))[0]?.refreshToken).toBe('refresh-rotated');
  });
});

describe('a repeated or forged event cannot spend the quota', () => {
  test('one check per connection per window, however many events come', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    await seedConnection(t, user.id);
    const calls = stubFetch([FRESH_TOKENS]);

    for (let i = 0; i < 5; i++) expect((await post(t, deauthorization())).status).toBe(200);
    expect(await scheduled(t)).toHaveLength(1);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    // Still inside the window after the check ran: nothing more.
    await post(t, deauthorization());
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(tokenCalls(calls)).toHaveLength(1);

    // Past the window, the next event starts one more check.
    vi.advanceTimersByTime(DEAUTH_CHECK_WINDOW_MS);
    await post(t, deauthorization());
    await post(t, deauthorization());
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(tokenCalls(calls)).toHaveLength(2);
  });

  test('a connect starts the window afresh; a refresh keeps it', async () => {
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    const connectionId = await seedConnection(t, user.id);
    await t.run((ctx) => ctx.db.patch(connectionId, { deauthCheckAt: Date.now() }));
    const store = (replacing?: string) =>
      t.mutation(internal.strava.storeConnection, {
        userId: user.id,
        externalUserId: ATHLETE,
        accessToken: 'a',
        refreshToken: 'refresh-old',
        tokenExpiresAt: Date.now() + 3_600_000,
        scopes: ['read', 'activity:write'],
        ...(replacing !== undefined ? { replacing } : {}),
      });
    await store('refresh-old');
    expect((await rows(t))[0]?.deauthCheckAt).toBeTypeOf('number');
    await store();
    expect((await rows(t))[0]?.deauthCheckAt).toBeUndefined();
  });

  test('a connection without a refresh token is not checked', async () => {
    const t = convexTest(schema, modules);
    const user = await seedUser(t, 'skater');
    const connectionId = await seedConnection(t, user.id);
    await t.run((ctx) => ctx.db.patch(connectionId, { refreshToken: undefined }));
    expect(
      await t.mutation(internal.stravaWebhook.claimDeauthorizationCheck, { athleteId: ATHLETE }),
    ).toBe(0);
    expect(await t.query(internal.stravaWebhook.connectionToCheck, { connectionId })).toBeNull();
  });

  test('two people holding the same athlete each get their own check', async () => {
    const t = convexTest(schema, modules);
    const a = await seedUser(t, 'skater-a');
    const b = await seedUser(t, 'skater-b');
    await seedConnection(t, a.id);
    await seedConnection(t, b.id);
    expect(
      await t.mutation(internal.stravaWebhook.claimDeauthorizationCheck, { athleteId: ATHLETE }),
    ).toBe(2);
    expect(
      await t.mutation(internal.stravaWebhook.claimDeauthorizationCheck, { athleteId: ATHLETE }),
    ).toBe(0);
  });
});

describe('the one-time setup says nothing secret', () => {
  /** Nothing secret in what an action returns: the webhook secret, the app's secret, the address. */
  function expectSafe(result: unknown) {
    const text = JSON.stringify(result);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('client-secret-value');
    expect(text).not.toContain(STRAVA_WEBHOOK_PATH);
  }

  test('subscribe sends this deployment’s address and the secret as the verify token', async () => {
    const calls = stubFetch([
      { match: /push_subscriptions$/, method: 'POST', status: 201, body: { id: 120475 } },
    ]);
    const t = convexTest(schema, modules);
    const result = await t.action(internal.stravaWebhook.subscribe, {});
    expect(result).toEqual({
      ok: true,
      subscriptionId: 120475,
      callbackHost: 'example-animal-123.convex.site',
    });
    expectSafe(result);
    expect(calls).toHaveLength(1);
    const form = new URLSearchParams(calls[0]?.body);
    expect(form.get('client_id')).toBe('client-id');
    expect(form.get('client_secret')).toBe('client-secret-value');
    expect(form.get('callback_url')).toBe(`${SITE}${HOOK}`);
    expect(form.get('verify_token')).toBe(SECRET);
  });

  test('the address Strava is given is the one the handshake answers', async () => {
    const t = convexTest(schema, modules);
    const query = new URLSearchParams({
      'hub.mode': 'subscribe',
      'hub.challenge': 'c',
      'hub.verify_token': SECRET,
    });
    const callback = new URL(`${SITE}${HOOK}`);
    const res = await t.fetch(`${callback.pathname}${callback.search}&${query.toString()}`, {
      method: 'GET',
    });
    expect(res.status).toBe(200);
  });

  test.each([
    ['the Strava id is unset', 'STRAVA_CLIENT_ID', '', /STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET/],
    ['the Strava secret is unset', 'STRAVA_CLIENT_SECRET', '', /STRAVA_CLIENT_ID and/],
    ['the webhook secret is unset', 'STRAVA_WEBHOOK_SECRET', '', /STRAVA_WEBHOOK_SECRET is unset/],
    ['the webhook secret is malformed', 'STRAVA_WEBHOOK_SECRET', 'short', /32 to 128/],
    ['the site address is unset', 'CONVEX_SITE_URL', '', /CONVEX_SITE_URL/],
    [
      'the address would pass Strava’s 255 characters',
      'CONVEX_SITE_URL',
      `https://${'x'.repeat(180)}.convex.site`,
      /255 characters/,
    ],
  ])('subscribe refuses, asking Strava nothing, when %s', async (_why, name, value, words) => {
    vi.stubEnv(name, value);
    const calls = stubFetch([]);
    const t = convexTest(schema, modules);
    const result = await t.action(internal.stravaWebhook.subscribe, {});
    expect(result).toMatchObject({ ok: false, refused: expect.stringMatching(words) });
    expect(calls).toEqual([]);
    expectSafe(result);
  });

  test('a refused subscribe says Strava’s words, never what it was sent', async () => {
    stubFetch([
      {
        match: /push_subscriptions$/,
        status: 400,
        body: {
          message: 'Bad Request',
          errors: [
            { resource: 'PushSubscription', field: 'callback url', code: 'not verifiable' },
            { resource: `${SITE}${HOOK}`, field: SECRET, code: 'client-secret-value' },
          ],
        },
      },
    ]);
    const t = convexTest(schema, modules);
    const result = await t.action(internal.stravaWebhook.subscribe, {});
    expect(result).toEqual({
      ok: false,
      status: 400,
      said: 'Bad Request; PushSubscription.callback url not verifiable; ?.? client-secret-value',
    });
    // The app's secret here is a made-up word short enough to pass; a real one (40 hex) is not.
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  test('subscribe with no answer, or an answer without an id, says so', async () => {
    const t = convexTest(schema, modules);
    stubFetch([{ match: /push_subscriptions$/, throws: true }]);
    expect(await t.action(internal.stravaWebhook.subscribe, {})).toEqual({
      ok: false,
      status: null,
      said: 'no answer',
    });
    stubFetch([{ match: /push_subscriptions$/, status: 201, body: {} }]);
    expect(await t.action(internal.stravaWebhook.subscribe, {})).toEqual({
      ok: false,
      status: 201,
      said: 'no fault given',
    });
  });

  const LISTED = [
    {
      id: 120475,
      resource_state: 2,
      application_id: 5,
      callback_url: `${SITE}${HOOK}`,
      created_at: '2026-12-22T15:00:00Z',
      updated_at: '2026-12-22T15:00:00Z',
    },
  ];

  test('view lists the subscription by id and host, and whether it is this one with today’s secret', async () => {
    const calls = stubFetch([{ match: /push_subscriptions\?/, method: 'GET', body: LISTED }]);
    const t = convexTest(schema, modules);
    const result = await t.action(internal.stravaWebhook.viewSubscription, {});
    expect(result).toEqual({
      ok: true,
      subscriptions: [
        {
          id: 120475,
          createdAt: '2026-12-22T15:00:00Z',
          updatedAt: '2026-12-22T15:00:00Z',
          callbackHost: 'example-animal-123.convex.site',
          pointsHere: true,
          secretMatches: true,
          secretInPath: false,
        },
      ],
    });
    expectSafe(result);
    const asked = new URL(calls[0]?.url ?? '');
    expect(asked.searchParams.get('client_id')).toBe('client-id');

    // A rotated secret: still this deployment's route, no longer its secret.
    vi.stubEnv('STRAVA_WEBHOOK_SECRET', `${SECRET.slice(0, -1)}1`);
    expect(await t.action(internal.stravaWebhook.viewSubscription, {})).toMatchObject({
      subscriptions: [{ pointsHere: true, secretMatches: false }],
    });
  });

  test('view says when the secret is in the path, which the route doesn’t take', async () => {
    stubFetch([
      {
        match: /push_subscriptions\?/,
        body: [{ ...LISTED[0], callback_url: `${SITE}${PATH_HOOK}` }],
      },
    ]);
    const t = convexTest(schema, modules);
    expect(await t.action(internal.stravaWebhook.viewSubscription, {})).toMatchObject({
      subscriptions: [{ pointsHere: true, secretMatches: false, secretInPath: true }],
    });
  });

  test('view with the secret unset still says where the subscription points', async () => {
    stubFetch([{ match: /push_subscriptions\?/, body: LISTED }]);
    vi.stubEnv('STRAVA_WEBHOOK_SECRET', '');
    const t = convexTest(schema, modules);
    expect(await t.action(internal.stravaWebhook.viewSubscription, {})).toMatchObject({
      subscriptions: [{ pointsHere: true, secretMatches: false }],
    });
    vi.stubEnv('CONVEX_SITE_URL', '');
    expect(await t.action(internal.stravaWebhook.viewSubscription, {})).toMatchObject({
      subscriptions: [{ pointsHere: false, secretMatches: false }],
    });
  });

  test('a fault that is not an object is read as unknown words', async () => {
    stubFetch([{ match: /push_subscriptions$/, status: 400, body: { errors: ['x', null] } }]);
    const t = convexTest(schema, modules);
    expect(await t.action(internal.stravaWebhook.subscribe, {})).toEqual({
      ok: false,
      status: 400,
      said: '?.? ?; ?.? ?',
    });
  });

  test('view reads an odd listing without echoing it', async () => {
    stubFetch([
      {
        match: /push_subscriptions\?/,
        body: [
          { id: 1, callback_url: 'not a url', created_at: 'yesterday, roughly' },
          { id: 2, callback_url: `https://elsewhere.example${HOOK}` },
          { callback_url: `${SITE}${HOOK}` },
          'junk',
        ],
      },
    ]);
    const t = convexTest(schema, modules);
    const result = await t.action(internal.stravaWebhook.viewSubscription, {});
    expect(result).toEqual({
      ok: true,
      subscriptions: [
        {
          id: 1,
          createdAt: null,
          updatedAt: null,
          callbackHost: null,
          pointsHere: false,
          secretMatches: false,
          secretInPath: false,
        },
        {
          id: 2,
          createdAt: null,
          updatedAt: null,
          callbackHost: 'elsewhere.example',
          pointsHere: false,
          secretMatches: false,
          secretInPath: false,
        },
      ],
    });
    expectSafe(result);
  });

  test('view refuses unconfigured, and says what Strava answered instead of a list', async () => {
    const t = convexTest(schema, modules);
    stubFetch([
      { match: /push_subscriptions\?/, status: 401, body: { message: 'Authorization Error' } },
    ]);
    expect(await t.action(internal.stravaWebhook.viewSubscription, {})).toEqual({
      ok: false,
      status: 401,
      said: 'Authorization Error',
    });
    stubFetch([{ match: /push_subscriptions\?/, throws: true }]);
    expect(await t.action(internal.stravaWebhook.viewSubscription, {})).toMatchObject({
      status: null,
    });
    vi.stubEnv('STRAVA_CLIENT_ID', '');
    expect(await t.action(internal.stravaWebhook.viewSubscription, {})).toMatchObject({
      ok: false,
      refused: expect.stringContaining('not both set'),
    });
  });

  test('unsubscribe deletes the subscription that points here', async () => {
    const calls = stubFetch([
      { match: /push_subscriptions\?/, method: 'GET', body: LISTED },
      { match: /push_subscriptions\/120475\?/, method: 'DELETE', status: 204 },
    ]);
    const t = convexTest(schema, modules);
    const result = await t.action(internal.stravaWebhook.unsubscribe, {});
    expect(result).toEqual({ ok: true, deleted: 120475 });
    const deleted = new URL(calls.find((c) => c.method === 'DELETE')?.url ?? '');
    expect(deleted.pathname).toBe('/api/v3/push_subscriptions/120475');
    expect(deleted.searchParams.get('client_secret')).toBe('client-secret-value');
    expectSafe(result);
  });

  test('unsubscribe leaves alone a subscription pointing anywhere else, and says why', async () => {
    const calls = stubFetch([
      {
        match: /push_subscriptions\?/,
        body: [{ ...LISTED[0], callback_url: `https://other-animal-9.convex.site${HOOK}` }],
      },
    ]);
    const t = convexTest(schema, modules);
    expect(await t.action(internal.stravaWebhook.unsubscribe, {})).toEqual({
      ok: false,
      refused:
        "0 of the app's 1 subscription(s) point at this deployment's webhook; nothing was deleted",
    });
    expect(calls.filter((c) => c.method === 'DELETE')).toEqual([]);
  });

  test('unsubscribe with an id deletes that one of the app’s, wherever it points', async () => {
    const elsewhere = [{ ...LISTED[0], callback_url: `https://other-animal-9.convex.site${HOOK}` }];
    const calls = stubFetch([
      { match: /push_subscriptions\?/, method: 'GET', body: elsewhere },
      { match: /push_subscriptions\/120475\?/, method: 'DELETE', status: 204 },
    ]);
    const t = convexTest(schema, modules);
    expect(await t.action(internal.stravaWebhook.unsubscribe, { subscriptionId: 120475 })).toEqual({
      ok: true,
      deleted: 120475,
    });
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
    expect(await t.action(internal.stravaWebhook.unsubscribe, { subscriptionId: 9 })).toEqual({
      ok: false,
      refused: 'the app has no subscription 9; nothing was deleted',
    });
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
  });

  test('unsubscribe reports a refused list, a refused delete and no answer', async () => {
    const t = convexTest(schema, modules);
    stubFetch([{ match: /push_subscriptions\?/, status: 500 }]);
    expect(await t.action(internal.stravaWebhook.unsubscribe, {})).toEqual({
      ok: false,
      status: 500,
      said: 'no fault given',
    });
    stubFetch([
      { match: /push_subscriptions\?/, method: 'GET', body: LISTED },
      {
        match: /push_subscriptions\/120475/,
        method: 'DELETE',
        status: 404,
        body: { message: 'Record Not Found' },
      },
    ]);
    expect(await t.action(internal.stravaWebhook.unsubscribe, {})).toEqual({
      ok: false,
      status: 404,
      said: 'Record Not Found',
    });
    stubFetch([
      { match: /push_subscriptions\?/, method: 'GET', body: LISTED },
      { match: /push_subscriptions\/120475/, method: 'DELETE', throws: true },
    ]);
    expect(await t.action(internal.stravaWebhook.unsubscribe, {})).toMatchObject({
      status: null,
    });
    vi.stubEnv('STRAVA_CLIENT_SECRET', '');
    expect(await t.action(internal.stravaWebhook.unsubscribe, {})).toMatchObject({
      refused: expect.stringContaining('not both set'),
    });
  });
});
