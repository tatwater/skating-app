/**
 * **Machinery › Notifications' record** (B01-8g-2, D386–D388): what the flush, the retry
 * and the prompt sweep report (core's `NOTIFICATIONS_COUNTS`), how a tick's run follows its messages
 * through delivery and Expo's receipts (N4 (b)), how a run that is never reported to settles, and the
 * day counter that sums the runs (N3 (a)). Every line is counts and kinds (N2): a seeded display name,
 * profile id, body id and push token are held never to appear in one.
 */

import {
  deliveryOwedUntil,
  NOTIFICATION_DAY_KEYS,
  NOTIFICATIONS_FLUSH_JOB,
  NOTIFICATIONS_PROMPT_JOB,
  NOTIFICATIONS_RETRY_JOB,
  receiptsOwedUntil,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { foldNow } from '../test/folds';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import * as cronRunReports from './cronRunReports';
import { recorder, unreportedLine } from './cronRuns';
import { dayTotalsOf } from './lib/notificationDays';
import * as recurringWork from './lib/recurringWork';
import { LATE_REPORT_LINE } from './notificationDelivery';
import { FLUSH_BATCH_CAP } from './notifications';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Wednesday 2 December 2026, 20:00 UTC. */
const T0 = Date.UTC(2026, 11, 2, 20, 0);
const FLUSH = NOTIFICATIONS_FLUSH_JOB;
const RETRY = NOTIFICATIONS_RETRY_JOB;
const PROMPT = NOTIFICATIONS_PROMPT_JOB;
/** A name no line may carry (N2). */
const SECRET_NAME = 'Wendell Quillfeather';
const SECRET_TOKEN = 'ExponentPushToken[wendell-secret]';

const PREFS = {
  activityDetected: true,
  bountyRequest: true,
  hazardConfirmation: true,
  bountyAnswered: true,
  reportRated: true,
  reportCommented: true,
  contentFlagResolved: true,
  favoriteReport: true,
  nearbyReportDigest: true,
  greatReportNearby: false,
  moderatorDecision: true,
  supportEmailReceived: false,
};

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('RESEND_FROM_EMAIL', 'Gli Updates <updates@example.test>');
  vi.stubEnv('WEB_APP_URL', 'https://app.example.test');
  vi.stubEnv('CONVEX_SITE_URL', 'https://example.convex.site');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

// ── Seeds ────────────────────────────────────────────────────────────────────────────────────────

async function seedUser(
  t: T,
  subject: string,
  over: { displayName?: string; email?: string; token?: string } = {},
): Promise<Id<'profiles'>> {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: over.displayName ?? subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: PREFS,
      ...(over.email !== undefined ? { email: over.email } : {}),
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: T0 - DAY,
    }),
  );
  if (over.token !== undefined) {
    const token = over.token;
    await t.run((ctx) =>
      ctx.db.insert('pushTokens', {
        userId: id,
        token,
        platform: 'android' as const,
        createdAt: T0 - DAY,
        lastSeenAt: T0 - DAY,
      }),
    );
  }
  return id;
}

async function seedBody(t: T, externalId: string): Promise<Id<'waterBodies'>> {
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm' as const,
        states: ['VT'],
        externalId,
        osmId: externalId,
        name: `Pond ${externalId}`,
        type: 'lakePond' as const,
        polygon: {
          type: 'Polygon' as const,
          coordinates: [
            [
              [0, 0],
              [0, 1],
              [1, 1],
              [1, 0],
              [0, 0],
            ],
          ],
        },
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        centroid: { lat: 0.5, lng: 0.5 },
      },
    ],
  });
  const body = (await t.run((ctx) => ctx.db.query('waterBodies').collect())).find(
    (b) => b.externalId === externalId,
  );
  if (!body) throw new Error('seed failed');
  return body._id;
}

async function seedReport(
  t: T,
  authorId: Id<'profiles'>,
  waterBodyId: Id<'waterBodies'>,
  moderationStatus: 'visible' | 'hidden' = 'visible',
): Promise<Id<'reports'>> {
  return t.run((ctx) =>
    ctx.db.insert('reports', {
      authorId,
      waterBodyId,
      point: { lat: 0.5, lng: 0.5 },
      skateEndTime: T0 - DAY,
      reportTime: T0 - DAY,
      source: 'native' as const,
      iceTypes: [],
      surfaceTags: [],
      photoIds: [],
      moderationStatus,
      hazardIdsCreated: [],
      createdAt: T0 - DAY,
      updatedAt: T0 - DAY,
    }),
  );
}

/** A report-audience row (favorite or digest), due at `due`. */
async function queueNotice(
  t: T,
  userId: Id<'profiles'>,
  kind: 'favorite' | 'digest',
  waterBodyId: Id<'waterBodies'>,
  reportId: Id<'reports'>,
  due: number,
  key = '',
): Promise<Id<'notificationQueue'>> {
  return t.run((ctx) =>
    ctx.db.insert('notificationQueue', {
      userId,
      waterBodyId,
      kind,
      type: kind === 'favorite' ? ('favorite_report' as const) : ('nearby_report_digest' as const),
      coalesceKey: `${userId}:${waterBodyId}:${kind}${key}`,
      latestReportId: reportId,
      latestAt: due,
      count: 1,
      flushAfter: due,
      firstDueAt: due,
      createdAt: due,
    }),
  );
}

/** An email-eligible actor row (a flag the recipient filed, ruled on), due now. */
async function queueFlagRuling(t: T, userId: Id<'profiles'>): Promise<void> {
  await t.run(async (ctx) => {
    const flagId = await ctx.db.insert('contentFlags', {
      flaggerId: userId,
      targetType: 'report',
      targetId: 'r',
      reason: 'spam',
      status: 'actioned',
      origin: 'user',
      createdAt: T0 - MINUTE,
    });
    await ctx.db.insert('notificationQueue', {
      userId,
      kind: 'flag_resolved',
      type: 'content_flag_resolved',
      coalesceKey: `${userId}:${flagId}:flag_resolved`,
      count: 1,
      flushAfter: Date.now() - 1,
      firstDueAt: Date.now() - 1,
      createdAt: Date.now() - 1,
      trigger: { kind: 'flag_resolved', flagId, resolution: 'actioned' },
    });
  });
}

// ── Reads ────────────────────────────────────────────────────────────────────────────────────────

const tick = (t: T, job: string, extra: { trigger?: 'manual'; byUserId?: Id<'profiles'> } = {}) =>
  t.mutation(internal.cronRuns.tickMutation, { job, ...extra });

const runsOf = (t: T, job: string) =>
  t.run((ctx) =>
    ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', job))
      .collect(),
  );

async function onlyRun(t: T, job: string): Promise<Doc<'cronRuns'>> {
  const runs = await runsOf(t, job);
  expect(runs).toHaveLength(1);
  return runs[0] as Doc<'cronRuns'>;
}

const linesOf = (t: T, id: Id<'cronRuns'>) =>
  t.run(async (ctx) =>
    (
      await ctx.db
        .query('runEvents')
        .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', id))
        .collect()
    ).map((e) => ({ kind: e.kind, text: e.text })),
  );

/** The day counter as the page reads it: each day's writers' rows summed (`dayTotalsOf`). */
const days = async (t: T) =>
  dayTotalsOf(await t.run((ctx) => ctx.db.query('notificationDays').collect()));

/** A run's counts under the day keys, zeros dropped: what its day row must hold. */
function dayPart(counts: Readonly<Record<string, number>> | undefined): Record<string, number> {
  const keys = new Set<string>(NOTIFICATION_DAY_KEYS);
  return Object.fromEntries(
    Object.entries(counts ?? {}).filter(([k, n]) => keys.has(k) && n !== 0),
  );
}

/** The day rows' counts, zeros dropped (a count taken back to zero stays on the row). */
const dayCounts = async (t: T) => (await days(t)).map((d) => dayPart(d.counts));

/** Every pending scheduled call to `name` (`module:function`), with its arguments. */
async function pending(
  t: T,
  name: string,
): Promise<{ id: Id<'_scheduled_functions'>; args: never }[]> {
  return t.run(async (ctx) =>
    (await ctx.db.system.query('_scheduled_functions').collect())
      .filter((f) => f.name === name && f.state.kind === 'pending')
      .map((f) => ({ id: f._id, args: f.args[0] as never })),
  );
}

/** The `run` a scheduled delivery carries (a missing call fails the test). */
function runArgOf(call: { args: never } | undefined): unknown {
  if (call === undefined) throw new Error('expected a scheduled call');
  return (call.args as { run?: unknown }).run;
}

/** Take a scheduled call off the table (the test runs it by hand, or never). */
const cancel = (t: T, id: Id<'_scheduled_functions'>) => t.run((ctx) => ctx.scheduler.cancel(id));

/** A `fetch` stub answering Expo and Resend by URL. */
function stubFetch(routes: Array<{ match: RegExp; body: unknown }>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      const route = routes.find((r) => r.match.test(url));
      if (!route) throw new Error(`unstubbed fetch: ${url}`);
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => route.body,
      } as Response;
    }),
  );
}

/** `at` within a second of `want` (convex-test's clock can move a millisecond between calls). */
function expectNear(at: number | undefined, want: number) {
  expect(at).toEqual(expect.any(Number));
  expect(Math.abs((at as number) - want)).toBeLessThan(1_000);
}

/** No line names a person, a profile, a body or a device (N2). */
function expectNoPerson(lines: { text: string }[], secrets: readonly string[]) {
  for (const { text } of lines) {
    for (const secret of secrets) expect(text).not.toContain(secret);
  }
}

// ── The flush ────────────────────────────────────────────────────────────────────────────────────

describe('the flush reports what its tick changed', () => {
  test('a tick over a digest across lakes, a favorite, a comment dropped at the re-check and one past its window: one run with every count, owing its delivery batch', async () => {
    const t = harness();
    const lakeA = await seedBody(t, 'osm/a');
    const lakeB = await seedBody(t, 'osm/b');
    const author = await seedUser(t, 'author');
    const wendell = await seedUser(t, 'wendell', { displayName: SECRET_NAME });
    const fan = await seedUser(t, 'fan');
    const reportA = await seedReport(t, author, lakeA);
    const reportB = await seedReport(t, author, lakeB);
    const hidden = await seedReport(t, author, lakeA, 'hidden');
    const due = T0 - MINUTE;
    await queueNotice(t, wendell, 'digest', lakeA, reportA, due);
    await queueNotice(t, wendell, 'digest', lakeB, reportB, due);
    await queueNotice(t, fan, 'favorite', lakeA, reportA, due);
    // Past its window (twelve hours from when it fell due): expired, never sent.
    await queueNotice(t, fan, 'favorite', lakeB, reportB, T0 - 13 * HOUR, ':old');
    await t.run((ctx) =>
      ctx.db.insert('notificationQueue', {
        userId: wendell,
        kind: 'comment',
        type: 'report_commented',
        coalesceKey: `${wendell}:${hidden}:comment`,
        count: 1,
        flushAfter: due,
        firstDueAt: due,
        createdAt: due,
        trigger: { kind: 'comment', reportId: hidden, commentIds: [], actorIds: [] },
      }),
    );

    await tick(t, FLUSH);

    const run = await onlyRun(t, FLUSH);
    expect(run).toMatchObject({ outcome: 'ok', trigger: 'cron' });
    expect(run.startedAt - T0).toBeLessThan(1_000);
    expect(run.counts).toEqual({
      rows: 5,
      written: 2,
      dropped: 1,
      expired: 1,
      failed: 0,
      parked: 0,
      batches: 1,
      reads: expect.any(Number),
      written_nearby_report_digest: 1,
      written_favorite_report: 1,
      dropped_report_commented: 1,
    });
    expect(run.owed).toBe(1);
    expect(run.owedUntil).toBe(deliveryOwedUntil(run.startedAt));
    const lines = await linesOf(t, run._id);
    expect(lines[0]?.text).toMatch(
      /^flush rows=5 written=2 dropped=1 expired=1 reads \d+ of 3,000$/,
    );
    expect(lines.map((l) => l.text)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^inbox wrote (nearby_report_digest=1 favorite_report=1|favorite_report=1 nearby_report_digest=1) → 1 delivery batch$/,
        ),
        'recheck dropped report_commented=1',
      ]),
    );
    expectNoPerson(lines, [SECRET_NAME, wendell, fan, author, lakeA, lakeB, reportA, hidden]);

    // The day holds the run's counts under its keys; the batch carries the run.
    expect((await days(t)).map((d) => [d.day, d.counts])).toEqual([
      [T0 - (T0 % DAY), dayPart(run.counts)],
    ]);
    const batches = await pending(t, 'notificationDelivery:deliverBatch');
    expect(batches).toHaveLength(1);
    expect(runArgOf(batches[0])).toEqual({ job: FLUSH, tickAt: run.startedAt });
  });

  test('a quiet tick writes no run and no day row', async () => {
    const t = harness();
    await tick(t, FLUSH);
    expect(await runsOf(t, FLUSH)).toEqual([]);
    expect(await days(t)).toEqual([]);
  });

  test('a tick whose rows only failed is quiet: its failure is its failing work, not a run', async () => {
    const t = harness();
    const lake = await seedBody(t, 'osm/f');
    const fan = await seedUser(t, 'fan');
    const report = await seedReport(t, fan, lake);
    const row = await queueNotice(t, fan, 'favorite', lake, report, T0 - MINUTE);
    const real = recurringWork.asItem;
    vi.spyOn(recurringWork, 'asItem').mockImplementation(async (key, work) => {
      if (key === 'batch' || key === row) throw new Error('poison');
      return real(key, work);
    });
    await tick(t, FLUSH);
    expect(await runsOf(t, FLUSH)).toEqual([]);
    expect(await days(t)).toEqual([]);
    expect((await t.run((ctx) => ctx.db.get(row)))?.attempts).toBe(1);
  });

  test('a backlog past the batch cap: the tick and its continuation are one run, and the day is equal to it', async () => {
    const t = harness();
    const lake = await seedBody(t, 'osm/big');
    const fan = await seedUser(t, 'fan');
    const report = await seedReport(t, fan, lake);
    const n = FLUSH_BATCH_CAP + 10;
    await t.run(async (ctx) => {
      for (let i = 0; i < n; i++) {
        await ctx.db.insert('notificationQueue', {
          userId: fan,
          waterBodyId: lake,
          kind: 'favorite',
          type: 'favorite_report',
          coalesceKey: `${fan}:${lake}:favorite:${i}`,
          latestReportId: report,
          count: 1,
          flushAfter: T0 - MINUTE,
          firstDueAt: T0 - MINUTE,
          createdAt: T0 - MINUTE,
        });
      }
    });
    await tick(t, FLUSH);
    const [next, ...more] = await pending(t, 'notifications:flushNotificationQueue');
    expect(more).toEqual([]);
    const tickRun = await onlyRun(t, FLUSH);
    expect(next?.args).toEqual({ cutoff: tickRun.startedAt, tickAt: tickRun.startedAt });
    if (next === undefined) throw new Error('expected a continuation');
    await cancel(t, next.id);
    vi.setSystemTime(T0 + 2_000);
    await t.mutation(internal.notifications.flushNotificationQueue, next.args);
    expect(await pending(t, 'notifications:flushNotificationQueue')).toEqual([]);

    const run = await onlyRun(t, FLUSH);
    expect(run.counts).toMatchObject({
      rows: n,
      written: n,
      passes: 1,
      batches: 3,
      written_favorite_report: n,
    });
    expect(run.owed).toBe(3);
    expect(run.finishedAt).toBeGreaterThanOrEqual(T0 + 2_000);
    const lines = await linesOf(t, run._id);
    expect(lines.some((l) => l.text.startsWith('pass rows=10 written=10'))).toBe(true);
    expect(await dayCounts(t)).toEqual([dayPart(run.counts)]);
    const batches = await pending(t, 'notificationDelivery:deliverBatch');
    expect(batches.map((b) => (b.args as { run: unknown }).run)).toEqual(
      Array(3).fill({ job: FLUSH, tickAt: run.startedAt }),
    );
  });

  test("a quiet tick's counts ride the chain: the pass that changes something opens the run with them", async () => {
    const t = harness();
    const lake = await seedBody(t, 'osm/carry');
    const fan = await seedUser(t, 'fan');
    const report = await seedReport(t, fan, lake);
    await queueNotice(t, fan, 'favorite', lake, report, T0 - MINUTE);
    // The tick (no run written: it only failed) handed its counts on; this pass delivers one.
    const tickAt = T0 - 1_000;
    const carried = { rows: 0, written: 0, failed: 50, reads: 40 };
    await t.mutation(internal.notifications.flushNotificationQueue, {
      cutoff: T0,
      tickAt,
      carried,
    });
    const run = await onlyRun(t, FLUSH);
    expect(run.startedAt).toBe(tickAt);
    expect(run.counts).toMatchObject({ rows: 1, written: 1, failed: 50, passes: 1 });
    expect(run.counts?.reads).toBeGreaterThan(40);
    expect(await dayCounts(t)).toEqual([dayPart(run.counts)]);
  });

  test('a pass carrying counts whose tick wrote its run adds only its own (the run holds the rest)', async () => {
    const t = harness();
    const lake = await seedBody(t, 'osm/carried-run');
    const fan = await seedUser(t, 'fan');
    const report = await seedReport(t, fan, lake);
    const tickAt = T0 - 1_000;
    await t.run((ctx) =>
      ctx.db.insert('cronRuns', {
        job: FLUSH,
        startedAt: tickAt,
        finishedAt: tickAt + 40,
        outcome: 'ok',
        trigger: 'manual',
        counts: { failed: 50 },
        keepUntil: tickAt + 30 * DAY,
      }),
    );
    await queueNotice(t, fan, 'favorite', lake, report, T0 - MINUTE);
    await t.mutation(internal.notifications.flushNotificationQueue, {
      cutoff: T0,
      tickAt,
      carried: { failed: 50 },
    });
    const run = await onlyRun(t, FLUSH);
    expect(run.counts).toMatchObject({ written: 1, failed: 50, passes: 1 });
  });

  test('a continuation scheduled before the deploy (no tickAt) records nothing', async () => {
    const t = harness();
    const lake = await seedBody(t, 'osm/old');
    const fan = await seedUser(t, 'fan');
    const report = await seedReport(t, fan, lake);
    await queueNotice(t, fan, 'favorite', lake, report, T0 - MINUTE);
    const out = await t.mutation(internal.notifications.flushNotificationQueue, { cutoff: T0 });
    expect(out).toMatchObject({ delivered: 1 });
    expect(out).not.toHaveProperty('cronReport');
    expect(await runsOf(t, FLUSH)).toEqual([]);
    expect(await days(t)).toEqual([]);
    const [batch] = await pending(t, 'notificationDelivery:deliverBatch');
    expect(batch?.args).not.toHaveProperty('run');
  });
});

// ── Delivery and receipts ────────────────────────────────────────────────────────────────────────

/** A flush tick that writes one email-eligible row for a person with two phones; returns the run. */
async function deliveringTick(t: T) {
  const wendell = await seedUser(t, 'wendell', {
    displayName: SECRET_NAME,
    email: 'wendell@example.test',
    token: SECRET_TOKEN,
  });
  await t.run((ctx) =>
    ctx.db.insert('pushTokens', {
      userId: wendell,
      token: 'ExponentPushToken[gone]',
      platform: 'android' as const,
      createdAt: T0 - DAY,
      lastSeenAt: T0 - DAY,
    }),
  );
  await queueFlagRuling(t, wendell);
  await tick(t, FLUSH);
  const run = await onlyRun(t, FLUSH);
  const [batch] = await pending(t, 'notificationDelivery:deliverBatch');
  if (batch === undefined) throw new Error('expected a delivery batch');
  await cancel(t, batch.id);
  return { run, batch, wendell };
}

const EXPO_TICKETS = {
  data: [
    { status: 'ok', id: 'ticket-1' },
    {
      status: 'error',
      message: `"${SECRET_TOKEN}" is not a registered push notification recipient`,
      details: { error: 'DeviceNotRegistered' },
    },
  ],
};

describe('a run follows its messages through delivery and receipts', () => {
  test('a batch adds its tickets and email to the run, its clock unchanged, its own debt paid and its receipts owed; the receipts clear what is left', async () => {
    const t = harness();
    const { run, batch, wendell } = await deliveringTick(t);
    stubFetch([
      { match: /push\/send/, body: EXPO_TICKETS },
      { match: /api\.resend\.com/, body: { id: 'email-1' } },
    ]);
    vi.setSystemTime(T0 + 5_000);
    await t.action(internal.notificationDelivery.deliverBatch, batch.args);
    // The batch wrote a report, not the run: the run is as the tick left it until the fold.
    expect((await onlyRun(t, FLUSH)).counts).toEqual(run.counts);
    await foldNow(t);

    let after = await onlyRun(t, FLUSH);
    expect(after.finishedAt).toBe(run.finishedAt);
    expect(after.counts).toMatchObject({
      pushMessages: 2,
      pushOk: 1,
      pushErrors: 0,
      deadTokens: 1,
      emailed: 1,
      emailFailed: 0,
    });
    expect(after.owed).toBe(1);
    expectNear(after.owedUntil, receiptsOwedUntil(T0 + 5_000));
    let lines = await linesOf(t, run._id);
    expect(lines.map((l) => l.text)).toEqual(
      expect.arrayContaining([
        'push 2 messages → expo tickets ok=1 DeviceNotRegistered=1',
        'tokens retired 1',
        'email content_flag_resolved sent 1',
      ]),
    );
    expect(await dayCounts(t)).toEqual([dayPart(after.counts)]);

    const [check] = await pending(t, 'notificationDelivery:checkPushReceipts');
    if (check === undefined) throw new Error('expected a receipt check');
    expect(runArgOf(check)).toEqual({ job: FLUSH, tickAt: run.startedAt });
    await cancel(t, check.id);
    stubFetch([{ match: /getReceipts/, body: { data: { 'ticket-1': { status: 'ok' } } } }]);
    vi.setSystemTime(T0 + 16 * MINUTE);
    await t.action(internal.notificationDelivery.checkPushReceipts, check.args);
    await foldNow(t);

    after = await onlyRun(t, FLUSH);
    expect(after.counts).toMatchObject({ receiptsChecked: 1, receiptsOk: 1, receiptErrors: 0 });
    expect(after.owed).toBeUndefined();
    expect(after.owedUntil).toBeUndefined();
    expect(after.outcome).toBe('ok');
    lines = await linesOf(t, run._id);
    expect(lines.map((l) => l.text)).toContain('receipts 1 checked ok=1');
    expect(await dayCounts(t)).toEqual([dayPart(after.counts)]);
    expectNoPerson(lines, [SECRET_NAME, SECRET_TOKEN, 'wendell@example.test', wendell]);
  });

  test('a batch that never reports: the next tick past its clock stops waiting (unreported, a line, the outcome ok); a late report takes it back, never counted twice', async () => {
    const t = harness();
    const { run, batch } = await deliveringTick(t);
    vi.setSystemTime(deliveryOwedUntil(T0) + 1);
    await tick(t, FLUSH);
    let after = await onlyRun(t, FLUSH);
    expect(after.counts?.unreported).toBe(1);
    expect(after.owed).toBeUndefined();
    expect(after.outcome).toBe('ok');
    expect((await linesOf(t, run._id)).at(-1)).toEqual({
      kind: 'warn',
      text: unreportedLine(1),
    });
    expect(await dayCounts(t)).toEqual([dayPart(after.counts)]);

    // It reports after all: the run takes it back, and owes its receipts.
    stubFetch([
      { match: /push\/send/, body: EXPO_TICKETS },
      { match: /api\.resend\.com/, body: { id: 'email-1' } },
    ]);
    await t.action(internal.notificationDelivery.deliverBatch, batch.args);
    await foldNow(t);
    after = await onlyRun(t, FLUSH);
    expect(after.counts).toMatchObject({ unreported: 0, pushMessages: 2, emailed: 1 });
    expect(after.owed).toBe(1);
    expect((await linesOf(t, run._id)).map((l) => l.text)).toContain(LATE_REPORT_LINE);
    expect(await dayCounts(t)).toEqual([dayPart(after.counts)]);
  });

  test('a delivery for a tick whose run was never written credits no other run (the previous minute’s is untouched)', async () => {
    const t = harness();
    const { run } = await deliveringTick(t);
    const before = await onlyRun(t, FLUSH);
    // The next minute's tick delivers, but its record is lost (the recorder threw).
    vi.setSystemTime(T0 + MINUTE);
    const wendell = await seedUser(t, 'second', { token: 'ExponentPushToken[second]' });
    await queueFlagRuling(t, wendell);
    vi.spyOn(recorder, 'recordTick').mockRejectedValueOnce(new Error('recorder down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await tick(t, FLUSH);
    const [batch] = await pending(t, 'notificationDelivery:deliverBatch');
    expect(runArgOf(batch)).toMatchObject({ job: FLUSH });
    expect((runArgOf(batch) as { tickAt: number }).tickAt).toBeGreaterThanOrEqual(T0 + MINUTE);
    stubFetch([
      { match: /push\/send/, body: { data: [{ status: 'ok', id: 'ticket-2' }] } },
      { match: /api\.resend\.com/, body: { id: 'email-2' } },
    ]);
    await t.action(internal.notificationDelivery.deliverBatch, batch?.args as never);
    // The fold finds no run at the tick's start and drops the report: nothing else is credited.
    expect(await foldNow(t)).toEqual([{ folded: 0, runs: 0, dropped: 1, late: 0 }]);
    const after = await onlyRun(t, FLUSH);
    expect(after._id).toBe(run._id);
    expect(after.counts).toEqual(before.counts);
    expect(after.owed).toBe(before.owed);
  });

  test('a record that throws never undoes the stamps, and the run settles it later', async () => {
    const t = harness();
    const { batch } = await deliveringTick(t);
    stubFetch([
      { match: /push\/send/, body: EXPO_TICKETS },
      { match: /api\.resend\.com/, body: { id: 'email-1' } },
    ]);
    vi.spyOn(cronRunReports, 'reportToRun').mockRejectedValue(new Error('record down'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await t.action(internal.notificationDelivery.deliverBatch, batch.args);
    expect(errors).toHaveBeenCalled();
    await foldNow(t);
    const [row] = await t.run((ctx) => ctx.db.query('notifications').collect());
    expect(row?.pushedAt).toEqual(expect.any(Number));
    expect(row?.emailedAt).toEqual(expect.any(Number));
    expect(
      (await t.run((ctx) => ctx.db.query('pushTokens').collect())).filter(
        (k) => k.disabledAt !== undefined,
      ),
    ).toHaveLength(1);
    let run = await onlyRun(t, FLUSH);
    expect(run.owed).toBe(1);
    expect(run.counts?.pushMessages).toBeUndefined();
    vi.mocked(cronRunReports.reportToRun).mockRestore();
    // Its receipt check was never owed to the run (the record that owed it was lost), so it carries
    // no run and can't pay off the batch's own debt: the batch still settles as unreported.
    const [check] = await pending(t, 'notificationDelivery:checkPushReceipts');
    expect(runArgOf(check)).toBeUndefined();
    await cancel(t, check?.id as Id<'_scheduled_functions'>);
    stubFetch([{ match: /getReceipts/, body: { data: { 'ticket-1': { status: 'ok' } } } }]);
    vi.setSystemTime(T0 + 16 * MINUTE);
    await t.action(internal.notificationDelivery.checkPushReceipts, check?.args as never);
    await foldNow(t);
    run = await onlyRun(t, FLUSH);
    expect(run.owed).toBe(1);
    expect(run.counts?.receiptsChecked).toBeUndefined();
    vi.setSystemTime(deliveryOwedUntil(T0) + 1);
    await tick(t, FLUSH);
    run = await onlyRun(t, FLUSH);
    expect(run.counts?.unreported).toBe(1);
    expect((await linesOf(t, run._id)).map((l) => l.text)).not.toContain(LATE_REPORT_LINE);
  });

  test('an email due with no address to send it to is counted skipped, with a line, never silent', async () => {
    const t = harness();
    const { run, batch, wendell } = await deliveringTick(t);
    // No address on the profile, and Clerk can't be asked (no key here): nothing reaches Resend.
    await t.run((ctx) => ctx.db.patch(wendell, { email: undefined }));
    stubFetch([{ match: /push\/send/, body: EXPO_TICKETS }]);
    await t.action(internal.notificationDelivery.deliverBatch, batch.args);
    await foldNow(t);
    const after = await onlyRun(t, FLUSH);
    expect(after.counts).toMatchObject({ emailed: 0, emailFailed: 0, emailSkipped: 1 });
    const lines = await linesOf(t, run._id);
    expect(lines).toContainEqual({
      kind: 'warn',
      text: 'email content_flag_resolved skipped 1 (no address or unsubscribe link)',
    });
    expect(await dayCounts(t)).toEqual([dayPart(after.counts)]);
  });

  test('a record lost to a write conflict is tried again (it never committed), and lands once', async () => {
    const t = harness();
    const { batch } = await deliveringTick(t);
    stubFetch([
      { match: /push\/send/, body: EXPO_TICKETS },
      { match: /api\.resend\.com/, body: { id: 'email-1' } },
    ]);
    const add = vi
      .spyOn(cronRunReports, 'reportToRun')
      .mockRejectedValueOnce(
        new Error(
          'Documents read from or written to the "cronFoldLanes" table changed while this mutation was being run',
        ),
      );
    const sent = t.action(internal.notificationDelivery.deliverBatch, batch.args);
    for (let i = 0; i < 20 && add.mock.calls.length < 2; i++) {
      await vi.advanceTimersByTimeAsync(200);
    }
    await sent;
    expect(add).toHaveBeenCalledTimes(2);
    await foldNow(t);
    const run = await onlyRun(t, FLUSH);
    expect(run.counts).toMatchObject({ pushMessages: 2, emailed: 1 });
    expect(await dayCounts(t)).toEqual([dayPart(run.counts)]);
  });
});

// ── The retry ────────────────────────────────────────────────────────────────────────────────────

describe('the retry reports, and follows its messages', () => {
  test('pressed by hand: its run holds what it tried and wrote, owes its batch, and the batch adds to it', async () => {
    const t = harness();
    const lake = await seedBody(t, 'osm/r');
    const fan = await seedUser(t, 'fan', { token: 'ExponentPushToken[fan]' });
    const admin = await seedUser(t, 'admin');
    const report = await seedReport(t, fan, lake);
    const row = await queueNotice(t, fan, 'favorite', lake, report, T0 - HOUR);
    await t.run((ctx) =>
      ctx.db.patch(row, { attempts: 3, lastErrorClass: 'Error', parkedAt: T0 - 30 * MINUTE }),
    );
    await tick(t, RETRY, { trigger: 'manual', byUserId: admin });
    const run = await onlyRun(t, RETRY);
    expect(run).toMatchObject({ trigger: 'manual', byUserId: admin, outcome: 'ok' });
    expect(run.counts).toEqual({
      tried: 1,
      written: 1,
      dropped: 0,
      expired: 0,
      failed: 0,
      batches: 1,
      forgotten: 0,
      written_favorite_report: 1,
    });
    expect(run.owed).toBe(1);
    const lines = await linesOf(t, run._id);
    expect(lines.map((l) => l.text)).toEqual([
      'retry tried=1 written=1 dropped=0 expired=0 failed=0',
      'inbox wrote favorite_report=1 → 1 delivery batch',
    ]);

    const [batch] = await pending(t, 'notificationDelivery:deliverBatch');
    expect(runArgOf(batch)).toEqual({ job: RETRY, tickAt: run.startedAt });
    stubFetch([{ match: /push\/send/, body: { data: [{ status: 'ok', id: 'r-1' }] } }]);
    await t.action(internal.notificationDelivery.deliverBatch, batch?.args as never);
    await foldNow(t);
    const after = await onlyRun(t, RETRY);
    expect(after.counts).toMatchObject({ pushMessages: 1, pushOk: 1 });
    expect(after.owed).toBe(1);
    expectNear(after.owedUntil, receiptsOwedUntil(T0));
    expect(await dayCounts(t)).toEqual([dayPart(after.counts)]);
  });

  test('pressed with nothing parked: a run with zero counts, and no day row', async () => {
    const t = harness();
    const admin = await seedUser(t, 'admin');
    await tick(t, RETRY, { trigger: 'manual', byUserId: admin });
    const run = await onlyRun(t, RETRY);
    expect(run.counts).toEqual({
      tried: 0,
      written: 0,
      dropped: 0,
      expired: 0,
      failed: 0,
      batches: 0,
      forgotten: 0,
    });
    expect(run.owed).toBeUndefined();
    expect(await days(t)).toEqual([]);
  });
});

// ── The prompt sweep ─────────────────────────────────────────────────────────────────────────────

async function seedActivity(t: T, userId: Id<'profiles'>, i: number) {
  return t.run((ctx) =>
    ctx.db.insert('gpsActivities', {
      userId,
      provider: 'native' as const,
      providerActivityId: `session-${i}`,
      sportType: 'IceSkate',
      startTime: T0 - 10 * DAY + i * DAY,
      promptState: 'pending' as const,
      detectedAt: T0 - 5 * HOUR - i,
    }),
  );
}

describe('the prompt sweep reports', () => {
  test('its tick is a run with its counts and prompted on the day; a continuation adds its pass', async () => {
    const t = harness();
    const skater = await seedUser(t, 'skater', { displayName: SECRET_NAME });
    await seedActivity(t, skater, 0);
    await tick(t, PROMPT);
    const run = await onlyRun(t, PROMPT);
    expect(run.counts).toEqual({
      scanned: 1,
      prompted: 1,
      superseded: 0,
      settled: 0,
      failed: 0,
      parked: 0,
    });
    const lines = await linesOf(t, run._id);
    expect(lines.map((l) => l.text)).toEqual([
      'sweep scanned=1 prompted=1 superseded=0 settled=0 failed=0 parked=0',
    ]);
    expectNoPerson(lines, [SECRET_NAME, skater]);
    expect(await dayCounts(t)).toEqual([{ prompted: 1 }]);

    // A later pass of the same tick (the window rule: an hourly cron).
    const other = await seedUser(t, 'other');
    await seedActivity(t, other, 1);
    vi.setSystemTime(T0 + 3_000);
    await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      cutoff: run.startedAt,
      tickAt: run.startedAt,
    });
    const after = await onlyRun(t, PROMPT);
    expect(after.counts).toMatchObject({ scanned: 2, prompted: 2, passes: 1 });
    expect(await dayCounts(t)).toEqual([{ prompted: 2 }]);
  });

  test('a pass scheduled before the deploy (no tickAt) records nothing; a quiet tick writes nothing', async () => {
    const t = harness();
    await tick(t, PROMPT);
    expect(await runsOf(t, PROMPT)).toEqual([]);
    const skater = await seedUser(t, 'skater');
    await seedActivity(t, skater, 0);
    const out = await t.mutation(internal.gpsActivities.sweepUnpromptedActivities, {
      cutoff: T0,
    });
    expect(out).toMatchObject({ prompted: 1 });
    expect(out).not.toHaveProperty('cronReport');
    expect(await runsOf(t, PROMPT)).toEqual([]);
    expect(await days(t)).toEqual([]);
  });
});
