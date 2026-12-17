/**
 * **The Clerk reconcile's run, every step of it** (B01-8i; the README's question 2, (b) for this job):
 * the tick reports through the dispatcher, each later step adds what it found to the tick's run — or
 * carries it while that run is unwritten — so the run's counts, and its day's, are the whole run's;
 * and the unfinished row says why, where and which try while a read waits on its retry or after a run
 * stops. A fake Clerk answers; nothing leaves the test.
 */
import { PEOPLE_CLERK_RETRY_MS, PEOPLE_COUNTS } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import {
  CLERK_PAGE,
  causeOf,
  EMPTY_TALLY,
  READS_PER_STEP,
  RETRY_WENT_THROUGH,
  RUN_KEY,
  stepCounts,
  stepDetail,
  type Tally,
  tallyCounts,
} from './clerkReconcile';
import { dayCountsOf } from './lib/cronDayCounts';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const JOB = 'reconcile clerk ban locks';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const CREATED_FROM = Date.UTC(2026, 0, 1);

/** A Clerk that lists users (newest first, by `user_id` or `banned=true`) and takes bans. */
function fakeClerk() {
  vi.stubEnv('CLERK_SECRET_KEY', 'sk_test');
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => new AbortController().signal);
  const users = new Map<string, { banned: boolean; created: number }>();
  let created = 0;
  /** What the next GETs answer with, in turn: a status, or `null` for a normal answer. */
  const failGets: Array<number | null> = [];
  const add = (id: string, banned: boolean) =>
    users.set(id, { banned, created: CREATED_FROM + 1000 * created++ });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      if (method !== 'GET') {
        const [, , id, verb] = url.pathname.replace('/v1', '').split('/');
        const user = id === undefined ? undefined : users.get(id);
        if (user) user.banned = verb === 'ban';
        return new Response('{}', { status: user ? 200 : 404 });
      }
      const status = failGets.shift();
      if (typeof status === 'number') return new Response('no', { status });
      const q = url.searchParams;
      const ids = q.getAll('user_id');
      let rows = [...users.entries()].sort((a, b) => b[1].created - a[1].created);
      if (ids.length > 0) rows = rows.filter(([id]) => ids.includes(id));
      const before = q.get('created_at_before');
      if (before !== null) rows = rows.filter(([, u]) => u.created < Number(before));
      if (q.get('banned') === 'true') rows = rows.filter(([, u]) => u.banned);
      return Response.json(
        rows
          .slice(0, Number(q.get('limit') ?? 10))
          .map(([id, u]) => ({ id, banned: u.banned, created_at: u.created })),
      );
    }),
  );
  return { users, add, failGets };
}

async function person(t: T, clerkUserId: string, status: 'active' | 'banned') {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId,
      displayName: 'x',
      username: clerkUserId,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member',
      status,
      createdAt: CREATED_FROM,
    }),
  );
}

async function pendingJobs(t: T) {
  return (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).filter(
    (j) => j.state.kind === 'pending',
  );
}

/** Every scheduled job run until none is left: the reconcile's steps, its repairs; mail dropped. */
async function drain(t: T) {
  for (let guard = 0; guard < 200; guard++) {
    const jobs = await pendingJobs(t);
    if (jobs.length === 0) return;
    for (const job of jobs) {
      await t.run((ctx) => ctx.scheduler.cancel(job._id));
      const args = job.args[0] as never;
      if (job.name.includes('setBanned')) await t.action(internal.clerkAdmin.setBanned, args);
      else if (job.name.includes('clerkReconcile')) {
        await t.action(internal.clerkReconcile.run, args);
      }
    }
  }
}

const tick = (t: T) => t.action(internal.cronRuns.tickAction, { job: JOB });
const runs = (t: T) =>
  t.run((ctx) =>
    ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', JOB))
      .collect(),
  );
const dayRows = (t: T) =>
  t.run((ctx) =>
    ctx.db
      .query('cronDayCounts')
      .withIndex('by_job_day', (q) => q.eq('job', JOB))
      .collect(),
  );
const unfinished = (t: T) =>
  t.run((ctx) =>
    ctx.db
      .query('jobFailures')
      .withIndex('by_job_key', (q) => q.eq('job', 'clerkMirror').eq('key', RUN_KEY))
      .first(),
  );

/** Locked users with no profile, enough to fill `pages` of Clerk's banned list. */
function fillPages(clerk: ReturnType<typeof fakeClerk>, pages: number) {
  for (let i = 0; i < pages * CLERK_PAGE; i++) clerk.add(`u_none_${i}`, true);
}

describe('the run is every step', () => {
  test('the tick’s step opens the run, a repair found in a later step adds to it, and the day counter sees the same', async () => {
    const t = harness();
    const clerk = fakeClerk();
    // The oldest locked user, active here: on the Clerk side's last page, so in the run's second step.
    clerk.add('u_lift', true);
    await person(t, 'u_lift', 'active');
    fillPages(clerk, READS_PER_STEP);
    await tick(t);
    // The tick's step read Clerk, so it is the run (the founder, 2026-12-12), repairs or none; the next
    // step carries nothing.
    expect(await runs(t)).toHaveLength(1);
    const [next] = await pendingJobs(t);
    expect(next?.args[0]).not.toHaveProperty('carried');
    await drain(t);
    const [run] = await runs(t);
    expect(run?.counts).toMatchObject({
      steps: 2,
      repaired: 1,
      unlockAsked: 1,
      lockAsked: 0,
      clerkChecked: READS_PER_STEP * CLERK_PAGE + 1,
      noProfile: READS_PER_STEP * CLERK_PAGE,
      clerkReads: READS_PER_STEP + 1,
    });
    expect(run?.outcome).toBe('ok');
    const [day] = await dayRows(t);
    expect(day).toMatchObject({ runs: 1, worked: 1 });
    expect(day?.counts).toEqual(dayCountsOf(JOB, run?.counts));
  });

  test('a run the tick already wrote takes each later step’s counts, summed', async () => {
    const t = harness();
    const clerk = fakeClerk();
    // The newest locked user, active here: repaired in the tick's own step, so the tick writes the run.
    fillPages(clerk, READS_PER_STEP);
    clerk.add('u_lift', true);
    await person(t, 'u_lift', 'active');
    await person(t, 'u_ban', 'banned');
    clerk.add('u_ban', false);
    await tick(t);
    expect((await runs(t))[0]?.counts).toMatchObject({ steps: 1, repaired: 1 });
    await drain(t);
    const all = await runs(t);
    expect(all).toHaveLength(1);
    expect(all[0]?.counts).toMatchObject({
      steps: 2,
      repaired: 2,
      unlockAsked: 1,
      lockAsked: 1,
      convexChecked: 1,
      clerkReads: READS_PER_STEP + 2,
    });
    const [day] = await dayRows(t);
    expect(day).toMatchObject({ runs: 1, worked: 1 });
    expect(day?.counts).toEqual(dayCountsOf(JOB, all[0]?.counts));
  });

  test('a check that finds everyone in step is a run with its tally, and the day counts it', async () => {
    const t = harness();
    const clerk = fakeClerk();
    fillPages(clerk, READS_PER_STEP);
    await person(t, 'u_banned', 'banned');
    clerk.add('u_banned', true);
    await tick(t);
    await drain(t);
    // A finished check is a run whether or not it repaired anything (the founder, 2026-12-12): the
    // page's head always has the last check's tally.
    const all = await runs(t);
    expect(all).toHaveLength(1);
    expect(all[0]?.outcome).toBe('ok');
    expect(all[0]?.counts).toMatchObject({ repaired: 0, convexChecked: 1 });
    expect(all[0]?.counts?.steps).toBeGreaterThanOrEqual(2);
    const [day] = await dayRows(t);
    expect(day).toMatchObject({ runs: 1, worked: 1 });
    expect(day?.counts).toEqual(dayCountsOf(JOB, all[0]?.counts));
    expect(await unfinished(t)).toBeNull();
  });
});

describe('the unfinished row', () => {
  test('a read Clerk turns down waits on its retry, named, and clears when the retry goes through', async () => {
    const t = harness();
    const clerk = fakeClerk();
    clerk.add('u_lift', true);
    await person(t, 'u_lift', 'active');
    clerk.failGets.push(429);
    await tick(t);
    expect(await unfinished(t)).toMatchObject({
      errorClass: 'TooManyRequests',
      scope: 'retrying',
      attempts: 1,
    });
    await drain(t);
    expect(await unfinished(t)).toBeNull();
    const [run] = await runs(t);
    expect(run?.counts).toMatchObject({ steps: 2, repaired: 1 });
    // The retry's headline is replaced once it went through: the run never says it still tries.
    expect(run?.detail).toBe(RETRY_WENT_THROUGH);
  });

  test('a later step that runs out of retries fails its run, says why, and keeps the row', async () => {
    const t = harness();
    const clerk = fakeClerk();
    clerk.failGets.push(503);
    const tickAt = Date.now() - 60_000;
    const out = await t.action(internal.clerkReconcile.run, {
      side: 'clerk',
      attempt: PEOPLE_CLERK_RETRY_MS.length,
      tickAt,
      carried: { steps: 3, clerkReads: 2 },
    });
    expect(out.state).toBe('stopped');
    const [run] = await runs(t);
    expect(run).toMatchObject({ startedAt: tickAt, outcome: 'failed' });
    expect(run?.counts).toMatchObject({ steps: 4, clerkReads: 3, repaired: 0 });
    expect(run?.detail).toMatch(/kept turning it down/);
    expect(await unfinished(t)).toMatchObject({
      errorClass: 'ClerkDown',
      scope: 'stopped',
      attempts: PEOPLE_CLERK_RETRY_MS.length + 1,
    });
  });

  test('the ladder the page draws is the one the sync climbs', async () => {
    const t = harness();
    const clerk = fakeClerk();
    for (const [attempt, delay] of PEOPLE_CLERK_RETRY_MS.entries()) {
      clerk.failGets.push(503);
      const before = Date.now();
      await t.action(internal.clerkReconcile.run, { side: 'clerk', attempt });
      const jobs = await pendingJobs(t);
      const step = jobs.find((j) => j.name.includes('clerkReconcile'));
      expect(step?.scheduledTime).toBeGreaterThanOrEqual(before + delay);
      expect(step?.scheduledTime).toBeLessThan(Date.now() + delay + 1);
      expect((await unfinished(t))?.attempts).toBe(attempt + 1);
      for (const j of jobs) await t.run((ctx) => ctx.scheduler.cancel(j._id));
    }
  });

  test('a dry run reports nothing and writes no row', async () => {
    const t = harness();
    const clerk = fakeClerk();
    clerk.failGets.push(429);
    const out = await t.action(internal.clerkReconcile.run, { dryRun: true, tickAt: Date.now() });
    expect(out.state).toBe('retrying');
    expect(out).not.toHaveProperty('cronReport');
    expect(await unfinished(t)).toBeNull();
    expect(await runs(t)).toHaveLength(0);
  });
});

describe('the counts, pure', () => {
  const tallyArb = fc.record({
    convexChecked: fc.nat(500),
    clerkChecked: fc.nat(500),
    lockRepairs: fc.nat(50),
    unlockRepairs: fc.nat(50),
    notInClerk: fc.nat(50),
    noProfile: fc.nat(50),
    beingDeleted: fc.nat(50),
    overCap: fc.nat(50),
    clerkReads: fc.nat(50),
    seedSkipped: fc.nat(50),
  });
  const plus = (a: Tally, b: Tally): Tally => {
    const out: Record<string, number> = {};
    for (const k of Object.keys(b)) {
      out[k] =
        ((a as Record<string, number | undefined>)[k] ?? 0) +
        ((b as Record<string, number>)[k] ?? 0);
    }
    return out as Tally;
  };

  test('a run’s steps add up to its whole tally, one step each', () => {
    fc.assert(
      fc.property(fc.array(tallyArb, { minLength: 1, maxLength: 8 }), (gains) => {
        let tally: Tally = { ...EMPTY_TALLY };
        const total: Record<string, number> = {};
        for (const gain of gains) {
          const next = plus(tally, gain);
          for (const [k, n] of Object.entries(stepCounts(tally, next))) {
            total[k] = (total[k] ?? 0) + n;
          }
          tally = next;
        }
        expect(total.steps).toBe(gains.length);
        const whole = tallyCounts(tally);
        for (const [k, n] of Object.entries(whole)) expect(total[k]).toBe(n);
        expect(whole.repaired).toBe((whole.lockAsked ?? 0) + (whole.unlockAsked ?? 0));
      }),
    );
  });

  test('every count a step reports is one the spec keeps', () => {
    const keys = new Set(PEOPLE_COUNTS[JOB].keys);
    for (const k of Object.keys(stepCounts(EMPTY_TALLY, EMPTY_TALLY))) {
      expect(keys.has(k)).toBe(true);
    }
  });

  test('a failure’s cause is never Clerk’s own words', () => {
    expect(causeOf({ failure: '429 Too Many Requests', retryable: true })).toBe('TooManyRequests');
    expect(causeOf({ failure: '503 Service Unavailable', retryable: true })).toBe('ClerkDown');
    expect(causeOf({ failure: '401 Unauthorized', retryable: false })).toBe('Refused');
    expect(causeOf({ failure: 'The operation timed out', retryable: true })).toBe('NoAnswer');
    expect(causeOf({ failure: 'an answer that was not a list of users', retryable: false })).toBe(
      'BadAnswer',
    );
  });

  test('a step’s headline says what stopped it, and nothing for a step that went on', () => {
    expect(stepDetail({ kind: 'continued' })).toBeNull();
    expect(stepDetail({ kind: 'done' })).toBeNull();
    expect(stepDetail({ kind: 'capped' })).toMatch(/limit/);
    expect(
      stepDetail({ kind: 'retrying', cause: 'TooManyRequests', tries: 1, failure: '429' }),
    ).toMatch(/tries again/);
    expect(stepDetail({ kind: 'stopped', cause: 'Unfinished', tries: 1, failure: 'boom' })).toMatch(
      /Convex error/,
    );
  });
});
