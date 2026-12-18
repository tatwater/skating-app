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
  STUCK_AFTER_MS,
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
    // Its send now, and its watch for a send that dies untold.
    expect(jobs.map((j) => j.name.split(':').at(-1)).sort()).toEqual(['send', 'watch']);
    for (const job of jobs) expect(job.args[0]).toEqual({ erasureId: id });
    const watch = jobs.find((j) => j.name.endsWith('watch'));
    expect((watch?.scheduledTime ?? 0) - (watch?._creationTime ?? 0)).toBeGreaterThanOrEqual(
      STUCK_AFTER_MS - 1000,
    );
  });

  test('a second call for the same account leaves the first row be', async () => {
    const t = convexTest(schema, modules);
    await queued(t);
    await t.run((ctx) => queueAnalyticsErasure(ctx, 'user_abc'));
    expect(await rows(t)).toHaveLength(1);
    expect(await scheduled(t)).toHaveLength(2);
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
    expect(row?.idleSince).toBeTypeOf('number');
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
    await t.mutation(internal.analyticsErasure.settle, { erasureId: id, outcome: 'refused' });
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
    // A send and a watch each.
    expect((await scheduled(t)).length).toBe(before + 4);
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
          idleSince: i,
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

/**
 * **Nothing waits unseen** (B07-4 review): every consequence of a send — the retry, the alert —
 * is written in the mutation that settles its row, a row left `pending` by a send that died is
 * found by its watch, and a deployment without its key tells staff once, not once per deletion.
 */
describe('nothing waits unseen', () => {
  const sends = async (t: T) => (await scheduled(t)).filter((j) => j.name.endsWith('send'));
  const alerts = async (t: T) =>
    (await scheduled(t)).filter((j) => j.name.includes('operatorAlerts'));

  test('a refusal settles with its retry, or with its alert, in the same write', async () => {
    const t = convexTest(schema, modules);
    const id = await queued(t);
    const before = (await sends(t)).length;
    await t.mutation(internal.analyticsErasure.settle, {
      erasureId: id,
      outcome: 'refused',
      failure: '503',
      retryable: true,
    });
    expect((await sends(t)).length).toBe(before + 1);
    expect(await alerts(t)).toHaveLength(0);
    await t.run((ctx) => ctx.db.patch(id, { attempts: RETRY_DELAYS_MS.length }));
    await t.mutation(internal.analyticsErasure.settle, {
      erasureId: id,
      outcome: 'refused',
      failure: '503',
      retryable: true,
    });
    expect((await rows(t))[0]).toMatchObject({ state: 'failed' });
    expect(await alerts(t)).toHaveLength(1);
    // Settled already: a late or repeated send changes nothing.
    await t.mutation(internal.analyticsErasure.settle, { erasureId: id, outcome: 'done' });
    expect(await rows(t)).toHaveLength(1);
  });

  test('a send that dies between its request and its settle is found by the watch', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.UTC(2026, 11, 17, 12));
      const t = convexTest(schema, modules);
      const id = await queued(t);
      // The send asked PostHog and died: nothing settled, nothing scheduled after it.
      vi.setSystemTime(Date.now() + STUCK_AFTER_MS);
      await t.mutation(internal.analyticsErasure.watch, { erasureId: id });
      expect((await rows(t))[0]).toMatchObject({
        state: 'pending',
        attempts: 1,
        failure: 'a send never finished',
      });
      const jobs = (await scheduled(t)).filter((j) => j.state.kind === 'pending');
      expect(jobs.some((j) => j.name.endsWith('send'))).toBe(true);
      expect(jobs.filter((j) => j.name.endsWith('watch')).length).toBeGreaterThan(0);
      // Out of tries, the watch fails it and tells staff.
      await t.run((ctx) => ctx.db.patch(id, { attempts: RETRY_DELAYS_MS.length }));
      vi.setSystemTime(Date.now() + STUCK_AFTER_MS);
      await t.mutation(internal.analyticsErasure.watch, { erasureId: id });
      expect((await rows(t))[0]).toMatchObject({ state: 'failed' });
      expect(await alerts(t)).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a row tried lately is watched again later, and a settled one ends the watch', async () => {
    const t = convexTest(schema, modules);
    const id = await queued(t);
    const before = (await scheduled(t)).length;
    await t.mutation(internal.analyticsErasure.watch, { erasureId: id });
    expect((await rows(t))[0]).toMatchObject({ attempts: 0 });
    expect((await scheduled(t)).length).toBe(before + 1);
    await t.run((ctx) => ctx.db.patch(id, { state: 'owed' }));
    await t.mutation(internal.analyticsErasure.watch, { erasureId: id });
    expect((await scheduled(t)).length).toBe(before + 1);
  });

  test('sendOwed also takes a pending row too old to be waiting on anything', async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert('analyticsErasures', {
        distinctId: 'stuck',
        requestedAt: now - STUCK_AFTER_MS - 1,
        state: 'pending',
        attempts: 1,
        idleSince: now - STUCK_AFTER_MS - 1,
      });
      await ctx.db.insert('analyticsErasures', {
        distinctId: 'retrying',
        requestedAt: now - STUCK_AFTER_MS - 1,
        idleSince: now,
        state: 'pending',
        attempts: 1,
      });
      await ctx.db.insert('analyticsErasures', {
        distinctId: 'fresh',
        requestedAt: now,
        state: 'pending',
        attempts: 0,
        idleSince: now,
      });
    });
    expect(await t.mutation(internal.analyticsErasure.sendOwed, {})).toEqual({ queued: 1 });
    expect((await rows(t)).find((r) => r.distinctId === 'stuck')).toMatchObject({ attempts: 0 });
  });

  test('stuck rows past a whole page drain run by run: a row just requeued is never read again', async () => {
    const t = convexTest(schema, modules);
    const old = Date.now() - STUCK_AFTER_MS - 1;
    await t.run(async (ctx) => {
      for (let i = 0; i < OWED_PER_RUN + 1; i++) {
        await ctx.db.insert('analyticsErasures', {
          distinctId: `stuck${i}`,
          requestedAt: old - i,
          state: 'pending',
          attempts: 1,
          idleSince: old - i,
        });
      }
    });
    // The second run comes before any of the first run's sends have finished.
    expect(await t.mutation(internal.analyticsErasure.sendOwed, {})).toEqual({
      queued: OWED_PER_RUN,
    });
    expect(await t.mutation(internal.analyticsErasure.sendOwed, {})).toEqual({ queued: 1 });
    expect(await t.mutation(internal.analyticsErasure.sendOwed, {})).toEqual({ queued: 0 });
    for (const row of await rows(t)) expect(row).toMatchObject({ state: 'pending', attempts: 0 });
  });

  test('without the key, staff hear once — not once per deletion', async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv('POSTHOG_PERSONS_KEY', '');
    const first = await queued(t, 'a');
    await t.run((ctx) => queueAnalyticsErasure(ctx, 'b'));
    const second = (await rows(t)).find((r) => r.distinctId === 'b')
      ?._id as Id<'analyticsErasures'>;
    stubFetch(accepted);
    await t.action(internal.analyticsErasure.send, { erasureId: first });
    await t.action(internal.analyticsErasure.send, { erasureId: second });
    expect((await rows(t)).map((r) => r.state)).toEqual(['owed', 'owed']);
    const sent = await alerts(t);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.args[0]).toMatchObject({
      kind: 'analyticsEraseFailed',
      ref: 'analyticsErasures:owed',
      hud: { meta: ['OWED'] },
    });
  });

  test('an id PostHog never saw is done: found none, refused none', async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv('POSTHOG_PERSONS_KEY', 'phs_test');
    vi.stubEnv('POSTHOG_PROJECT_ID', '4242');
    const id = await queued(t);
    stubFetch(
      () =>
        new Response(
          JSON.stringify({ persons_found: 0, persons_deleted: 0, deletion_errors: [] }),
          { status: 202 },
        ),
    );
    await t.action(internal.analyticsErasure.send, { erasureId: id });
    expect(await rows(t)).toHaveLength(0);
    expect(await alerts(t)).toHaveLength(0);
  });
});
