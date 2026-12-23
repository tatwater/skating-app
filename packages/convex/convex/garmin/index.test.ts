/** The adapter's calls to Garmin, against a stand-in for `fetch`. Nothing here leaves the machine. */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { garminAdapter as garmin } from '.';

const REDIRECT = 'https://web.test/garmin/callback';
const SECRET = 'test-secret-value';
const T0 = Date.UTC(2026, 0, 15);

type Answer = { status?: number; body?: unknown } | 'down';
/** Answers by step, taken in order; the last one stays. */
let answers: Record<'trade' | 'id' | 'permissions' | 'registration', Answer[]>;
let calls: { step: string; init: RequestInit }[];

const TOKENS = { access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 86_400 };

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 1000 });
  vi.setSystemTime(T0);
  vi.stubEnv('GARMIN_CLIENT_ID', 'app-1');
  vi.stubEnv('GARMIN_CLIENT_SECRET', SECRET);
  calls = [];
  answers = {
    trade: [{ body: TOKENS }],
    id: [{ body: { userId: 'person-1' } }],
    permissions: [{ body: { permissions: ['ACTIVITY_EXPORT', 'HEALTH_EXPORT'] } }],
    registration: [{ status: 204 }],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit) => {
      const step = input.endsWith('/oauth/token') ? 'trade' : (input.split('/').pop() as string);
      calls.push({ step, init });
      const queue = answers[step as keyof typeof answers];
      const answer = (queue.length > 1 ? queue.shift() : queue[0]) as Answer;
      if (answer === 'down') throw new TypeError('network');
      const status = answer.status ?? 200;
      return new Response(status === 204 ? null : JSON.stringify(answer.body ?? {}), { status });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const steps = () => calls.map((c) => c.step);
const form = (i: number) =>
  Object.fromEntries(calls[i]?.init.body as unknown as Iterable<[string, string]>);
const bearer = (i: number) => new Headers(calls[i]?.init.headers).get('Authorization');
const connect = () =>
  garmin.completeConnect({ code: 'the-code', redirectUri: REDIRECT, codeVerifier: 'verifier' });

describe('configured', () => {
  test('needs the id and the secret both; without them no sign-in and no trade', async () => {
    expect(garmin.configured()).toBe(true);
    vi.stubEnv('GARMIN_CLIENT_SECRET', ' ');
    expect(garmin.configured()).toBe(false);
    expect(() => garmin.authorizeUrl({ state: 's', redirectUri: REDIRECT })).toThrow();
    await expect(connect()).rejects.toThrow('not configured');
    expect(calls).toEqual([]);
  });
});

describe('the sign-in', () => {
  test('the address carries the app, the state, the challenge and the way back, never the secret', () => {
    const url = garmin.authorizeUrl({ state: 'st', redirectUri: REDIRECT, codeChallenge: 'ch' });
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
      response_type: 'code',
      client_id: 'app-1',
      redirect_uri: REDIRECT,
      state: 'st',
      code_challenge: 'ch',
      code_challenge_method: 'S256',
    });
    expect(url).not.toContain(SECRET);
  });

  test('trades the code with its verifier, then asks who it is and what they allow', async () => {
    expect(await connect()).toEqual({
      externalUserId: 'person-1',
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      tokenExpiresAt: expect.any(Number),
      scopes: ['ACTIVITY_EXPORT', 'HEALTH_EXPORT'],
    });
    expect(steps()).toEqual(['trade', 'id', 'permissions']);
    expect(form(0)).toEqual({
      client_id: 'app-1',
      client_secret: SECRET,
      grant_type: 'authorization_code',
      code: 'the-code',
      code_verifier: 'verifier',
      redirect_uri: REDIRECT,
    });
    expect(bearer(1)).toBe('Bearer access-2');
  });

  test('the token is held to lapse ten minutes early', async () => {
    const got = await connect();
    const lapses = 'tokenExpiresAt' in got ? got.tokenExpiresAt - T0 : 0;
    expect(lapses).toBeGreaterThanOrEqual((86_400 - 600) * 1000);
    expect(lapses).toBeLessThan((86_400 - 500) * 1000);
  });

  test('a refused code is a failed connect, with nothing to undo', async () => {
    answers.trade = [{ status: 400, body: { error: 'invalid_grant' } }];
    expect(await connect()).toEqual({ refused: 'failed' });
    expect(steps()).toEqual(['trade']);
  });

  const UNDO = { externalUserId: 'person-1', accessToken: 'access-2', refreshToken: 'refresh-2' };

  test('activities switched off is a declined connect, handing back what undoes it', async () => {
    answers.permissions = [{ body: { permissions: ['HEALTH_EXPORT'] } }];
    expect(await connect()).toEqual({ refused: 'declined', undo: UNDO });
    // The registration may be one Gli already holds, so nothing is undone from here.
    expect(steps()).toEqual(['trade', 'id', 'permissions']);
  });

  test.each([{ body: { permissions: 'all' } }, { status: 500 }])(
    'a failure asking what they allow hands it back too',
    async (answer) => {
      answers.permissions = [answer];
      expect(await connect()).toEqual({ refused: 'failed', undo: UNDO });
    },
  );

  test.each([{ body: {} }, { status: 500 }])(
    'without knowing who it is, the connect fails and nothing is undone',
    async (answer) => {
      answers.id = [answer];
      await expect(connect()).rejects.toThrow('garmin');
      expect(steps()).toEqual(['trade', 'id']);
    },
  );

  test('an answer without tokens throws, saying nothing of what it held', async () => {
    answers.trade = [{ body: { access_token: 'leaky-token' } }];
    await expect(connect()).rejects.toThrow('garmin: the code trade answered without tokens');
  });
});

describe('letting go', () => {
  const held = { externalUserId: 'person-1', accessToken: 'access-1', refreshToken: 'refresh-1' };
  const notHeld = async () => false;

  test('stops as soon as the person is connected again, before the first try or between two', async () => {
    await garmin.letGo(held, async () => true);
    expect(calls).toEqual([]);
    answers.registration = ['down'];
    let asked = 0;
    await garmin.letGo(held, async () => ++asked > 1);
    expect(steps()).toEqual(['registration']);
  });

  test('with the access token when it still works', async () => {
    await garmin.letGo(held, notHeld);
    expect(steps()).toEqual(['registration']);
    expect(bearer(0)).toBe('Bearer access-1');
  });

  test('with a fresh one when it has lapsed, or there is none', async () => {
    answers.registration = [{ status: 401 }, { status: 204 }];
    await garmin.letGo(held, notHeld);
    expect(steps()).toEqual(['registration', 'trade', 'registration']);
    expect(form(1)).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'refresh-1' });
    expect(bearer(2)).toBe('Bearer access-2');
    calls = [];
    await garmin.letGo({ externalUserId: 'person-1', refreshToken: 'refresh-1' }, notHeld);
    expect(steps()).toEqual(['trade', 'registration']);
  });

  test('tries again when Garmin is down, with the tokens it has by then', async () => {
    answers.registration = [{ status: 401 }, { status: 503 }, 'down', { status: 204 }];
    await garmin.letGo(held, notHeld);
    expect(steps()).toEqual([
      'registration',
      'trade',
      'registration',
      'registration',
      'registration',
    ]);
    expect(bearer(4)).toBe('Bearer access-2');
  });

  test('gives up after three tries, and at once on a refused token', async () => {
    answers.registration = ['down'];
    await expect(garmin.letGo(held, notHeld)).rejects.toThrow();
    expect(calls).toHaveLength(3);
    calls = [];
    answers.registration = [{ status: 403 }];
    answers.trade = [{ status: 400, body: { error: 'invalid_grant' } }];
    await expect(garmin.letGo(held, notHeld)).rejects.toThrow('the refresh answered 400');
    expect(steps()).toEqual(['registration', 'trade']);
  });

  test('with no token at all there is nothing to do', async () => {
    await garmin.letGo({ externalUserId: 'person-1' }, notHeld);
    expect(calls).toEqual([]);
  });
});

describe('keeping a connection fresh', () => {
  test('new tokens, or lost when the token itself is refused, and anything else throws', async () => {
    const refresh = (token: string) => garmin.keepFresh?.refresh(token);
    expect(await refresh('refresh-1')).toMatchObject({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
    });
    answers.trade = [{ status: 400, body: { error: 'invalid_grant' } }];
    expect(await refresh('refresh-1')).toBe('lost');
    // Our own credentials refused, or Garmin down, says nothing about the person.
    answers.trade = [{ status: 401, body: { error: 'invalid_client' } }];
    await expect(refresh('refresh-1')).rejects.toThrow('the refresh answered 401');
    answers.trade = ['down'];
    await expect(refresh('refresh-1')).rejects.toThrow();
  });
});

describe('a call', () => {
  test('naming another app isn’t ours; one naming ours, or none, is read', () => {
    const read = (headers: Record<string, string>) =>
      garmin.notices?.read(new Headers(headers), '{"deregistrations":[{"userId":"a"}]}');
    expect(read({ 'garmin-client-id': 'app-2' })).toBeNull();
    expect(read({ 'garmin-client-id': 'app-1' })?.ended).toEqual(['a']);
    expect(read({})?.ended).toEqual(['a']);
    expect(() => garmin.notices?.read(new Headers(), '{')).toThrow();
  });

  test('the secret must be a long one', () => {
    vi.stubEnv('GARMIN_WEBHOOK_SECRET', 'short');
    expect(garmin.notices?.secret()).toBeNull();
    vi.stubEnv('GARMIN_WEBHOOK_SECRET', 'a'.repeat(64));
    expect(garmin.notices?.secret()).toBe('a'.repeat(64));
  });

  test('whether a person still shares: by their permissions, no when the token is refused', async () => {
    const asks = () => garmin.notices?.stillShares('access-1');
    expect(await asks()).toBe(true);
    answers.permissions = [{ body: ['HEALTH_EXPORT'] }];
    expect(await asks()).toBe(false);
    answers.permissions = [{ status: 403 }];
    expect(await asks()).toBe(false);
    answers.permissions = [{ status: 500 }];
    await expect(asks()).rejects.toThrow('the permissions answered 500');
  });
});
