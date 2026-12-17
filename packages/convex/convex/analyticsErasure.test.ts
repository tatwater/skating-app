/**
 * Deleting an account reaches PostHog (B07-4): one request per account, retried on a blip, owed
 * while the key is unset, and handed to staff when it can't go — never reported done when it isn't.
 * `fetch` is stubbed throughout: nothing here talks to PostHog.
 */
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import {
  OWED_PER_RUN,
  queueAnalyticsErasure,
  RETRY_DELAYS_MS,
  requestPersonDelete,
} from './analyticsErasure';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

type T = ReturnType<typeof convexTest>;

const scheduled = (t: T) => t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());

const rows = (t: T) => t.run((ctx) => ctx.db.query('analyticsErasures').collect());

/** A queued erasure, its first send scheduled, as the tombstone leaves it. */
async function queued(t: T, distinctId = 'user_abc') {
  await t.run((ctx) => queueAnalyticsErasure(ctx, distinctId));
  const [row] = await rows(t);
  // biome-ignore lint/style/noNonNullAssertion: queued just above.
  return row!._id;
}

function stubFetch(answer: () => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => answer());
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const accepted = () =>
  new Response(JSON.stringify({ persons_found: 1, deletion_errors: [] }), { status: 202 });

describe('queueAnalyticsErasure', () => {
  test('writes one pending row and schedules its send', async () => {
    const t = convexTest(schema, modules);
    const id = await queued(t);
    const [row] = await rows(t);
    expect(row).toMatchObject({ distinctId: 'user_abc', state: 'pending', attempts: 0 });
    const jobs = await scheduled(t);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.name).toContain('analyticsErasure');
    expect(jobs[0]?.args[0]).toEqual({ erasureId: id });
  });

  test('a second call for the same account leaves the first row be', async () => {
    const t = convexTest(schema, modules);
    await queued(t);
    await t.run((ctx) => queueAnalyticsErasure(ctx, 'user_abc'));
    expect(await rows(t)).toHaveLength(1);
    expect(await scheduled(t)).toHaveLength(1);
  });
});

describe('requestPersonDelete', () => {
  test('asks for the person and their events, by distinct id, with the key as a bearer token', async () => {
    const fetchMock = stubFetch(accepted);
    expect(await requestPersonDelete('phs_test', '4242', 'user_abc')).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://us.posthog.com/api/projects/4242/persons/bulk_delete/');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer phs_test' });
    expect(JSON.parse(String(init?.body))).toEqual({
      distinct_ids: ['user_abc'],
      delete_events: true,
    });
  });

  test('a 202 that lists a deletion error is a failure worth retrying', async () => {
    stubFetch(
      () =>
        new Response(JSON.stringify({ deletion_errors: [{ uuid: 'x', error: 'boom' }] }), {
          status: 202,
        }),
    );
    expect(await requestPersonDelete('k', '4242', 'id')).toMatchObject({
      ok: false,
      retryable: true,
    });
  });

  test('a 2xx with no readable body is taken', async () => {
    stubFetch(() => new Response('not json', { status: 202 }));
    expect(await requestPersonDelete('k', '4242', 'id')).toEqual({ ok: true });
  });

  test.each([
    [500, true],
    [503, true],
    [408, true],
    [429, true],
    [400, false],
    [401, false],
    [403, false],
    [404, false],
  ])('status %i is retryable: %s', async (status, retryable) => {
    stubFetch(() => new Response('x', { status }));
    const answer = await requestPersonDelete('k', '4242', 'id');
    expect(answer).toMatchObject({ ok: false, retryable });
    if (!answer.ok) expect(answer.failure).toMatch(String(status));
  });

  test('a thrown fetch (network, timeout) is retryable and never escapes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('The operation timed out.');
      }),
    );
    expect(await requestPersonDelete('k', '4242', 'id')).toEqual({
      ok: false,
      failure: 'The operation timed out.',
      retryable: true,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw 'odd';
      }),
    );
    expect(await requestPersonDelete('k', '4242', 'id')).toMatchObject({ failure: 'odd' });
  });
});

describe('analyticsErasure.send', () => {
  test.each([
    ['no key and no project', {}],
    ['a project but no key', { POSTHOG_PROJECT_ID: '4242' }],
    ['a key but no project', { POSTHOG_PERSONS_KEY: 'phs_test' }],
    [
      'a key and a project id that is not one',
      { POSTHOG_PERSONS_KEY: 'phs_test', POSTHOG_PROJECT_ID: 'prod' },
    ],
  ])('with %s, the step is owed — nothing sent, not done, not failed', async (_label, vars) => {
    vi.stubEnv('POSTHOG_PERSONS_KEY', '');
    vi.stubEnv('POSTHOG_PROJECT_ID', '');
    for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
    const t = convexTest(schema, modules);
    const id = await queued(t);
    const fetchMock = stubFetch(accepted);
    await t.action(internal.analyticsErasure.send, { erasureId: id });
    expect(fetchMock).not.toHaveBeenCalled();
    const [row] = await rows(t);
    expect(row).toMatchObject({ state: 'owed', attempts: 0 });
  });

  test('sends to the project this deployment names, never a built-in one', async () => {
    vi.stubEnv('POSTHOG_PERSONS_KEY', 'phs_test');
    vi.stubEnv('POSTHOG_PROJECT_ID', ' 98765 ');
    const t = convexTest(schema, modules);
    const id = await queued(t);
    const fetchMock = stubFetch(accepted);
    await t.action(internal.analyticsErasure.send, { erasureId: id });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      'https://us.posthog.com/api/projects/98765/persons/bulk_delete/',
    );
  });

  test('taken by PostHog, the row is gone: the work is over', async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv('POSTHOG_PERSONS_KEY', 'phs_test');
    vi.stubEnv('POSTHOG_PROJECT_ID', '4242');
    const id = await queued(t);
    stubFetch(accepted);
    await t.action(internal.analyticsErasure.send, { erasureId: id });
    expect(await rows(t)).toHaveLength(0);
  });

  test('a blip is retried on the schedule, and the row says what happened', async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv('POSTHOG_PERSONS_KEY', 'phs_test');
    vi.stubEnv('POSTHOG_PROJECT_ID', '4242');
    const id = await queued(t);
    stubFetch(() => new Response('down', { status: 503, statusText: 'Service Unavailable' }));
    await t.action(internal.analyticsErasure.send, { erasureId: id });
    const [row] = await rows(t);
    expect(row).toMatchObject({
      state: 'pending',
      attempts: 1,
      failure: '503 Service Unavailable',
    });
    expect(row?.lastTriedAt).toBeTypeOf('number');
    const jobs = await scheduled(t);
    const retry = jobs.at(-1);
    expect(retry?.name).toContain('analyticsErasure');
    expect(retry?.args[0]).toEqual({ erasureId: id });
    // The first retry waits the first delay.
    expect((retry?.scheduledTime ?? 0) - (retry?._creationTime ?? 0)).toBeGreaterThanOrEqual(
      (RETRY_DELAYS_MS[0] ?? 0) - 1000,
    );
  });

  test('past the retry budget, the row is failed and staff are emailed the id and the fix', async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv('POSTHOG_PERSONS_KEY', 'phs_test');
    vi.stubEnv('POSTHOG_PROJECT_ID', '4242');
    const id = await queued(t);
    await t.run((ctx) => ctx.db.patch(id, { attempts: RETRY_DELAYS_MS.length }));
    stubFetch(() => new Response('down', { status: 502 }));
    await t.action(internal.analyticsErasure.send, { erasureId: id });
    const [row] = await rows(t);
    expect(row).toMatchObject({ state: 'failed', attempts: RETRY_DELAYS_MS.length + 1 });
    const alert = (await scheduled(t)).at(-1);
    expect(alert?.name).toContain('operatorAlerts');
    expect(alert?.args[0]).toMatchObject({
      kind: 'analyticsEraseFailed',
      ref: `analyticsErasures:${id}`,
      hud: {
        channel: 'POSTHOG',
        meta: [`${RETRY_DELAYS_MS.length + 1} TRIES`],
        blocks: expect.arrayContaining([
          expect.objectContaining({
            kind: 'facts',
            rows: expect.arrayContaining([expect.objectContaining({ value: 'user_abc' })]),
          }),
        ]),
      },
    });
  });

  test('a permanent refusal (a bad key) fails at once rather than retrying', async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv('POSTHOG_PERSONS_KEY', 'phs_wrong');
    vi.stubEnv('POSTHOG_PROJECT_ID', '4242');
    const id = await queued(t);
    stubFetch(() => new Response('nope', { status: 401, statusText: 'Unauthorized' }));
    await t.action(internal.analyticsErasure.send, { erasureId: id });
    const [row] = await rows(t);
    expect(row).toMatchObject({ state: 'failed', attempts: 1, failure: '401 Unauthorized' });
    expect((await scheduled(t)).at(-1)?.args[0]).toMatchObject({
      hud: { meta: ['1 TRY'] },
    });
  });

  test('a row already sent, or parked, is left alone', async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv('POSTHOG_PERSONS_KEY', 'phs_test');
    vi.stubEnv('POSTHOG_PROJECT_ID', '4242');
    const id = await queued(t);
    const fetchMock = stubFetch(accepted);
    await t.run((ctx) => ctx.db.patch(id, { state: 'owed' }));
    await t.action(internal.analyticsErasure.send, { erasureId: id });
    await t.run((ctx) => ctx.db.delete(id));
    await t.action(internal.analyticsErasure.send, { erasureId: id });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('settling a row that is already gone does nothing', async () => {
    const t = convexTest(schema, modules);
    const id = await queued(t);
    await t.run((ctx) => ctx.db.delete(id));
    await t.mutation(internal.analyticsErasure.settle, { erasureId: id, outcome: 'failed' });
    expect(await rows(t)).toHaveLength(0);
  });
});

describe('analyticsErasure.sendOwed', () => {
  test('requeues what is owed, then what failed, each with a fresh budget', async () => {
    const t = convexTest(schema, modules);
    const owed = await queued(t, 'a');
    await t.run((ctx) => queueAnalyticsErasure(ctx, 'b'));
    const failed = (await rows(t)).find((r) => r.distinctId === 'b')
      ?._id as Id<'analyticsErasures'>;
    await t.run(async (ctx) => {
      await ctx.db.patch(owed, { state: 'owed' });
      await ctx.db.patch(failed, { state: 'failed', attempts: 4, failure: '401' });
    });
    const before = (await scheduled(t)).length;
    expect(await t.mutation(internal.analyticsErasure.sendOwed, {})).toEqual({ queued: 2 });
    for (const row of await rows(t)) expect(row).toMatchObject({ state: 'pending', attempts: 0 });
    expect((await scheduled(t)).length).toBe(before + 2);
  });

  test(`stops at ${OWED_PER_RUN} a run, and the next run takes the rest`, async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      for (let i = 0; i < OWED_PER_RUN + 3; i++) {
        await ctx.db.insert('analyticsErasures', {
          distinctId: `u${i}`,
          requestedAt: i,
          state: i % 2 ? 'owed' : 'failed',
          attempts: 0,
        });
      }
    });
    expect(await t.mutation(internal.analyticsErasure.sendOwed, {})).toEqual({
      queued: OWED_PER_RUN,
    });
    expect(await t.mutation(internal.analyticsErasure.sendOwed, {})).toEqual({ queued: 3 });
    expect(await t.mutation(internal.analyticsErasure.sendOwed, {})).toEqual({ queued: 0 });
  });
});
