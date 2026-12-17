/**
 * **Machinery › People's own reads** (B01-8i): `facts`, `resets` and `parked` — the gate, the bounds
 * (every range capped, one more read says so), the caller's clock, the sources (People rows, the
 * `jobFailures` mirrors, the sweep's own history rows, the Clerk check's run) and **who is named**:
 * only on the resets, only for a viewer with `people.read`.
 */

import { MACHINERY_READ_SLACK_MS, PEOPLE_CLERK_RETRY_MS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { refreshPersonRow } from './lib/peopleRows';
import {
  clerkUnfinishedOf,
  isLapseReset,
  PEOPLE_AUDIT_SCAN,
  PEOPLE_PARKED_LISTED,
  PEOPLE_RESETS_LISTED,
  PEOPLE_STALE_CAP,
  PEOPLE_SUSPENDED_CAP,
  personViewOf,
} from './machineryPeople';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MIN = 60_000;
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 1, 13, 0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type ProfileFields = Partial<Omit<Doc<'profiles'>, '_id' | '_creationTime'>>;

async function seed(
  t: T,
  subject: string,
  extra: ProfileFields = {},
  role: 'member' | 'moderator' | 'admin' = 'member',
): Promise<Id<'profiles'>> {
  return await t.run(async (ctx) => {
    const id = await ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Person`,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: T0 - 400 * DAY,
      ...extra,
    });
    await refreshPersonRow(ctx, id);
    return id;
  });
}

async function staff(t: T, role: 'moderator' | 'admin') {
  await seed(t, `staff-${role}`, {}, role);
  return t.withIdentity({ subject: `staff-${role}` });
}

describe('the gate', () => {
  test('every read is machinery.read: a moderator is refused', async () => {
    const t = harness();
    const mod = await staff(t, 'moderator');
    await expect(mod.query(api.machineryPeople.facts, {})).rejects.toThrow();
    await expect(mod.query(api.machineryPeople.resets, {})).rejects.toThrow();
    await expect(mod.query(api.machineryPeople.parked, {})).rejects.toThrow();
  });
});

describe('facts', () => {
  test('counts the suspended, the lapsed, the stale and the failing, from small rows', async () => {
    const t = harness();
    const admin = await staff(t, 'admin');
    await seed(t, 'soon', { status: 'suspended', suspendedUntil: T0 + 2 * DAY });
    await seed(t, 'later', { status: 'suspended', suspendedUntil: T0 + 9 * DAY });
    await seed(t, 'forever', { status: 'suspended' });
    await seed(t, 'lapsed', { status: 'suspended', suspendedUntil: T0 - MIN });
    await seed(t, 'banned', { status: 'banned' });
    const stale = await seed(t, 'stale');
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query('peopleRows')
        .withIndex('by_user', (q) => q.eq('userId', stale))
        .first();
      if (row) await ctx.db.patch(row._id, { refreshedAt: T0 - 2 * DAY });
      await ctx.db.insert('jobFailures', {
        job: 'peopleDrift',
        key: stale,
        attempts: 1,
        errorClass: 'Error',
        firstFailedAt: T0 - DAY,
        lastFailedAt: T0 - DAY,
      });
    });
    const out = await admin.query(api.machineryPeople.facts, {});
    expect(out.suspended).toEqual({ n: 3, capped: false });
    expect(out.nextEndsAt).toBe(T0 + 2 * DAY);
    expect(out.lapsed).toEqual({ n: 1, capped: false });
    expect(out.stale).toEqual({ n: 1, capped: false });
    expect(out.driftFailing).toEqual({ n: 1, capped: false });
    expect(out.clerk).toEqual({ unfinished: null, lastRun: null });
    expect(out.answeredAt).toBeGreaterThanOrEqual(T0);
  });

  test('every range is capped, one more read saying so', async () => {
    const t = harness();
    const admin = await staff(t, 'admin');
    for (let i = 0; i <= PEOPLE_SUSPENDED_CAP; i++) {
      await seed(t, `s${i}`, { status: 'suspended', suspendedUntil: T0 + DAY + i });
    }
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('peopleRows').collect()) {
        await ctx.db.patch(row._id, { refreshedAt: T0 - 2 * DAY });
      }
    });
    for (let i = 0; i <= PEOPLE_STALE_CAP - PEOPLE_SUSPENDED_CAP; i++) {
      const id = await seed(t, `x${i}`);
      await t.run(async (ctx) => {
        const row = await ctx.db
          .query('peopleRows')
          .withIndex('by_user', (q) => q.eq('userId', id))
          .first();
        if (row) await ctx.db.patch(row._id, { refreshedAt: T0 - 2 * DAY });
      });
    }
    const out = await admin.query(api.machineryPeople.facts, {});
    expect(out.suspended).toEqual({ n: PEOPLE_SUSPENDED_CAP, capped: true });
    expect(out.stale).toEqual({ n: PEOPLE_STALE_CAP, capped: true });
  });

  test('answers on the caller’s clock, within Machinery’s slack', async () => {
    const t = harness();
    const admin = await staff(t, 'admin');
    await seed(t, 'ended', { status: 'suspended', suspendedUntil: T0 - 2 * MIN });
    // A caller whose clock lags (a paced read sends its ten-minute floor): still suspended then.
    const earlier = T0 - 3 * MIN;
    expect(T0 - earlier).toBeLessThan(MACHINERY_READ_SLACK_MS);
    const out = await admin.query(api.machineryPeople.facts, { now: earlier });
    expect(out.answeredAt).toBe(earlier);
    expect(out.suspended.n).toBe(1);
    expect(out.lapsed.n).toBe(0);
    // A clock far behind is held to the slack.
    const far = await admin.query(api.machineryPeople.facts, { now: T0 - DAY });
    expect(far.answeredAt).toBeGreaterThanOrEqual(T0 - MACHINERY_READ_SLACK_MS);
  });

  test('the Clerk check: its unfinished row, with the retry it waits on, and its last run', async () => {
    const t = harness();
    const admin = await staff(t, 'admin');
    await t.run(async (ctx) => {
      await ctx.db.insert('jobFailures', {
        job: 'clerkMirror',
        key: '!run',
        scope: 'retrying',
        attempts: 2,
        errorClass: 'TooManyRequests',
        firstFailedAt: T0 - 10 * MIN,
        lastFailedAt: T0 - MIN,
      });
      // A repair's row is done work, never the run's state.
      await ctx.db.insert('jobFailures', {
        job: 'clerkMirror',
        key: '1.0',
        attempts: 1,
        errorClass: 'UnlockRepaired',
        firstFailedAt: T0 - DAY,
        lastFailedAt: T0 - DAY,
      });
      for (const [startedAt, repaired] of [
        [T0 - 2 * DAY, 2],
        [T0 - DAY, 1],
      ] as const) {
        await ctx.db.insert('cronRuns', {
          job: 'reconcile clerk ban locks',
          startedAt,
          finishedAt: startedAt + 14_000,
          outcome: 'ok',
          trigger: 'cron',
          counts: { steps: 2, repaired },
          keepUntil: T0 + 30 * DAY,
        });
      }
    });
    const { clerk } = await admin.query(api.machineryPeople.facts, {});
    expect(clerk.unfinished).toEqual({
      cause: 'TooManyRequests',
      scope: 'retrying',
      tries: 2,
      since: T0 - 10 * MIN,
      at: T0 - MIN,
      retryAt: T0 - MIN + (PEOPLE_CLERK_RETRY_MS[1] as number),
    });
    expect(clerk.lastRun).toMatchObject({
      startedAt: T0 - DAY,
      finishedAt: T0 - DAY + 14_000,
      counts: { steps: 2, repaired: 1 },
      detail: null,
    });
  });

  test('an unfinished row reads its retry only while it waits on one', () => {
    const row = (over: Partial<Doc<'jobFailures'>>) =>
      ({
        _id: 'x' as Id<'jobFailures'>,
        _creationTime: 0,
        job: 'clerkMirror',
        key: '!run',
        attempts: 1,
        errorClass: 'Capped',
        firstFailedAt: 1,
        lastFailedAt: 2,
        ...over,
      }) as Doc<'jobFailures'>;
    expect(clerkUnfinishedOf(null)).toBeNull();
    expect(clerkUnfinishedOf(row({ scope: 'limit' }))?.retryAt).toBeNull();
    expect(clerkUnfinishedOf(row({ scope: 'stopped', attempts: 4 }))?.retryAt).toBeNull();
    expect(clerkUnfinishedOf(row({ scope: 'retrying', attempts: 9 }))?.retryAt).toBeNull();
    // A row written before scopes (`Unfinished`, no scope): no place, no retry.
    expect(clerkUnfinishedOf(row({ errorClass: 'Unfinished' }))).toMatchObject({
      scope: null,
      retryAt: null,
    });
  });
});

describe('resets', () => {
  test('the sweep’s history rows of the week, named, newest first — and nothing else', async () => {
    const t = harness();
    const admin = await staff(t, 'admin');
    const first = await seed(t, 'jamie', {
      status: 'suspended',
      suspendedUntil: T0 - 2 * MIN,
      displayName: 'Jamie Moreau',
    });
    await t.mutation(internal.peopleJobs.sweepLapsedSuspensions, {});
    vi.setSystemTime(T0 + 15 * MIN);
    const second = await seed(t, 'luc', { status: 'suspended', suspendedUntil: T0 + 5 * MIN });
    await t.mutation(internal.peopleJobs.sweepLapsedSuspensions, {});
    await t.run(async (ctx) => {
      // A person lifting a suspension, and a lapse reset older than the week: neither is listed.
      const admins = await ctx.db.query('profiles').collect();
      await ctx.db.insert('moderationActions', {
        actorId: admins[0]?._id,
        action: 'unban',
        targetType: 'user',
        targetId: first,
        reason: 'Lifted early',
        createdAt: T0,
      });
      await ctx.db.insert('moderationActions', {
        action: 'unban',
        targetType: 'user',
        targetId: second,
        reason: 'The suspension ran its course',
        metadata: { lapsed: true, prev: { suspendedUntil: T0 - 9 * DAY } },
        createdAt: T0 - 8 * DAY,
      });
    });
    const out = await admin.query(api.machineryPeople.resets, {});
    expect(out.seesPeople).toBe(true);
    expect(out.count).toEqual({ n: 2, capped: false });
    expect(out.scanCapped).toBe(false);
    // The reset's time is the sweep's own clock (the fake's moves a millisecond a call).
    const second_ = (at: number) => Math.floor(at / 1000) * 1000;
    expect(out.people.map((p) => [p.userId, p.name, p.suspendedUntil, second_(p.resetAt)])).toEqual(
      [
        [second, 'luc Person', T0 + 5 * MIN, T0 + 15 * MIN],
        [first, 'Jamie Moreau', T0 - 2 * MIN, T0],
      ],
    );
    expect(out.people[0]?.handle).toBe('luc');
  });

  test('lists to its cap, and says when the week held more history than it reads', async () => {
    const t = harness();
    const admin = await staff(t, 'admin');
    const id = await seed(t, 'p');
    await t.run(async (ctx) => {
      for (let i = 0; i <= PEOPLE_RESETS_LISTED; i++) {
        await ctx.db.insert('moderationActions', {
          action: 'unban',
          targetType: 'user',
          targetId: id,
          reason: 'The suspension ran its course',
          metadata: { lapsed: true, prev: {} },
          createdAt: T0 - DAY - i,
        });
      }
    });
    const out = await admin.query(api.machineryPeople.resets, {});
    expect(out.count).toEqual({ n: PEOPLE_RESETS_LISTED, capped: true });
    expect(out.people).toHaveLength(PEOPLE_RESETS_LISTED);
    expect(out.people[0]?.suspendedUntil).toBeNull();
    await t.run(async (ctx) => {
      for (let i = 0; i < PEOPLE_AUDIT_SCAN; i++) {
        await ctx.db.insert('moderationActions', {
          action: 'ban',
          targetType: 'user',
          targetId: id,
          reason: 'x',
          createdAt: T0 - i,
        });
      }
    });
    const crowded = await admin.query(api.machineryPeople.resets, {});
    expect(crowded.scanCapped).toBe(true);
    expect(crowded.count.n).toBe(0);
  });

  test('history rows near a MiB each: the scan stops within its budget and says the count is a floor', async () => {
    const t = harness();
    const admin = await staff(t, 'admin');
    const id = await seed(t, 'heavy', { displayName: 'Heavy Person' });
    // An audit row's metadata is uncapped: 20 near a MiB, past the 16 MiB a query reads, some tied.
    const blob = 'x'.repeat(900 * 1024);
    for (let batch = 0; batch < 20; batch += 5) {
      await t.run(async (ctx) => {
        for (let i = batch; i < batch + 5; i++) {
          await ctx.db.insert('moderationActions', {
            action: 'unban',
            targetType: 'user',
            targetId: id,
            reason: 'The suspension ran its course',
            metadata: { lapsed: true, prev: {}, blob },
            createdAt: T0 - DAY - Math.floor(i / 2),
          });
        }
      });
    }
    const out = await admin.query(api.machineryPeople.resets, {});
    expect(out.scanCapped).toBe(true);
    expect(out.count.n).toBeGreaterThanOrEqual(1);
    expect(out.count.n).toBeLessThan(20);
    // Newest first, each read once across the ties, each named.
    expect(new Set(out.people.map((p) => p.key)).size).toBe(out.people.length);
    expect(out.people.map((p) => p.resetAt)).toEqual(
      [...out.people.map((p) => p.resetAt)].sort((x, y) => y - x),
    );
    expect(out.people.every((p) => p.name === 'Heavy Person')).toBe(true);
  }, 60_000);

  test('a history row is the sweep’s reset only as the sweep writes it', () => {
    const base = {
      action: 'unban' as const,
      actorId: undefined,
      targetType: 'user' as const,
      metadata: { lapsed: true },
    };
    expect(isLapseReset(base)).toBe(true);
    expect(isLapseReset({ ...base, actorId: 'a' as Id<'profiles'> })).toBe(false);
    expect(isLapseReset({ ...base, action: 'ban' })).toBe(false);
    expect(isLapseReset({ ...base, metadata: { lapsed: 'yes' } })).toBe(false);
    expect(isLapseReset({ ...base, metadata: undefined })).toBe(false);
  });
});

describe('parked', () => {
  test('the parked resets from their small mirrors, each with its person', async () => {
    const t = harness();
    const admin = await staff(t, 'admin');
    const luc = await seed(t, 'luc', {
      status: 'suspended',
      suspendedUntil: T0 - DAY,
      displayName: 'Luc Pelletier',
    });
    await t.run(async (ctx) => {
      await ctx.db.insert('jobFailures', {
        job: 'lapses',
        key: luc,
        attempts: 3,
        errorClass: 'TypeError',
        firstFailedAt: T0 - DAY,
        lastFailedAt: T0 - DAY + 30 * MIN,
        parkedAt: T0 - DAY + 30 * MIN,
        retriedAt: T0 - MIN,
      });
      // Failing but not parked: Health's count, not this list.
      await ctx.db.insert('jobFailures', {
        job: 'lapses',
        key: 'not-parked',
        attempts: 1,
        errorClass: 'Error',
        firstFailedAt: T0,
        lastFailedAt: T0,
      });
    });
    const out = await admin.query(api.machineryPeople.parked, {});
    expect(out.count).toEqual({ n: 1, capped: false });
    expect(out.maxTries).toBe(3);
    // The list's key is the mirror row's own id, never the profile's (which `userId` gates).
    expect(out.people[0]?.key).not.toBe(luc);
    expect(out.people).toEqual([
      {
        key: expect.any(String),
        userId: luc,
        name: 'Luc Pelletier',
        handle: 'luc',
        imageUrl: null,
        suspendedUntil: T0 - DAY,
        tries: 3,
        errorClass: 'TypeError',
        firstFailedAt: T0 - DAY,
        parkedAt: T0 - DAY + 30 * MIN,
        retriedAt: T0 - MIN,
      },
    ]);
  });

  test('lists to its cap, one more read saying so', async () => {
    const t = harness();
    const admin = await staff(t, 'admin');
    await t.run(async (ctx) => {
      for (let i = 0; i <= PEOPLE_PARKED_LISTED; i++) {
        await ctx.db.insert('jobFailures', {
          job: 'lapses',
          key: `gone-${i}`,
          attempts: 3,
          errorClass: 'Error',
          firstFailedAt: T0,
          lastFailedAt: T0,
          parkedAt: T0 - i,
        });
      }
    });
    const out = await admin.query(api.machineryPeople.parked, {});
    expect(out.count).toEqual({ n: PEOPLE_PARKED_LISTED, capped: true });
    // A key that names no profile: listed, never named.
    expect(out.people[0]).toMatchObject({ userId: null, name: null });
  });
});

describe('who is named', () => {
  test('a viewer without people.read sees counts and times, never a person', () => {
    const id = 'p1' as Id<'profiles'>;
    const row = { displayName: 'Jamie', username: 'jm', profileImageUrl: 'https://x/y.png' };
    expect(personViewOf(id, row, false)).toEqual({
      userId: null,
      name: null,
      handle: null,
      imageUrl: null,
    });
    expect(personViewOf(id, row, true)).toEqual({
      userId: id,
      name: 'Jamie',
      handle: 'jm',
      imageUrl: 'https://x/y.png',
    });
    // The row gone (the account erased since): the person stays linkable, unnamed.
    expect(personViewOf(id, null, true)).toEqual({
      userId: id,
      name: null,
      handle: null,
      imageUrl: null,
    });
  });
});
