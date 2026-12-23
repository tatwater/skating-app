/**
 * The nudge to a person's other devices (B08 §21): their own row only, a time that always moves
 * forward, refused for nobody and for an account being finalized, and bounded per person.
 */
import { ACCOUNT_NOT_ACTIVE_MESSAGE, LIMITS, limitRefusalIn } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const T0 = Date.UTC(2026, 11, 22, 15, 0, 0);

afterEach(() => {
  vi.useRealTimers();
});

function harness() {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  return convexTest(schema, modules);
}

async function seed(
  t: ReturnType<typeof convexTest>,
  subject = 'u_skater',
  extra: Partial<Doc<'profiles'>> = {},
) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: 'Skater',
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member',
      status: 'active',
      createdAt: Date.UTC(2026, 0, 1),
      ...extra,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

/** The harness puts each transaction a millisecond after the last, so a time is near, not exact. */
function expectNear(got: number | null, at: number) {
  expect(got).toBeGreaterThanOrEqual(at);
  expect(got).toBeLessThan(at + 1_000);
}

const rows = (t: ReturnType<typeof convexTest>) =>
  t.run((ctx) => ctx.db.query('sessionNudges').collect());

describe('sessionNudges', () => {
  test('a nudge is read by the same person, and by no one else', async () => {
    const t = harness();
    const me = await seed(t);
    const other = await seed(t, 'u_other');
    expect(await me.as.query(api.sessionNudges.mine, {})).toBeNull();
    await me.as.mutation(api.sessionNudges.nudge, {});
    expectNear(await me.as.query(api.sessionNudges.mine, {}), T0);
    expect(await other.as.query(api.sessionNudges.mine, {})).toBeNull();
  });

  test('holds the person and a time, in one row replaced in place', async () => {
    const t = harness();
    const me = await seed(t);
    await me.as.mutation(api.sessionNudges.nudge, {});
    vi.setSystemTime(T0 + 5_000);
    await me.as.mutation(api.sessionNudges.nudge, {});
    const [row, ...more] = await rows(t);
    expect(more).toEqual([]);
    const { _id, _creationTime, at, ...held } = row as Doc<'sessionNudges'>;
    expect(held).toEqual({ userId: me.id });
    expectNear(at, T0 + 5_000);
  });

  test('always moves forward, even against a clock that is behind', async () => {
    const t = harness();
    const me = await seed(t);
    // A row another server's clock wrote, ahead of this one's.
    await t.run((ctx) => ctx.db.insert('sessionNudges', { userId: me.id, at: T0 + 60_000 }));
    await me.as.mutation(api.sessionNudges.nudge, {});
    expect(await me.as.query(api.sessionNudges.mine, {})).toBe(T0 + 60_001);
  });

  test('nobody signed in, or no profile yet: the write is refused, the read is empty', async () => {
    const t = harness();
    for (const as of [t, t.withIdentity({ subject: 'u_new' })]) {
      await expect(as.mutation(api.sessionNudges.nudge, {})).rejects.toThrow('Not authenticated');
      expect(await as.query(api.sessionNudges.mine, {})).toBeNull();
    }
    expect(await rows(t)).toEqual([]);
  });

  test('a suspended or banned person can still put a lost phone out', async () => {
    const t = harness();
    const suspended = await seed(t, 'u_suspended', { status: 'suspended' });
    const banned = await seed(t, 'u_banned', { status: 'banned' });
    for (const who of [suspended, banned]) {
      await who.as.mutation(api.sessionNudges.nudge, {});
      expectNear(await who.as.query(api.sessionNudges.mine, {}), T0);
    }
  });

  test('an account being finalized leaves no row behind', async () => {
    const t = harness();
    const me = await seed(t, 'u_leaving', { status: 'deleting' });
    await expect(me.as.mutation(api.sessionNudges.nudge, {})).rejects.toThrow(
      ACCOUNT_NOT_ACTIVE_MESSAGE,
    );
    expect(await rows(t)).toEqual([]);
  });

  test('is bounded a day, and the refusal says the devices are signed out all the same', async () => {
    const t = harness();
    const me = await seed(t);
    for (let i = 0; i < LIMITS.sessionNudge.max; i++) {
      await me.as.mutation(api.sessionNudges.nudge, {});
    }
    const last = await me.as.query(api.sessionNudges.mine, {});
    const refused = await me.as.mutation(api.sessionNudges.nudge, {}).catch((e: unknown) => e);
    expect(limitRefusalIn(refused)?.message).toMatch(/^Your other devices are signed out/);
    expect(await me.as.query(api.sessionNudges.mine, {})).toBe(last);
  });
});
