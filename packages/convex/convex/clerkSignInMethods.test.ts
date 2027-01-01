/**
 * The daily read of everyone's ways to sign in (D648): it walks Clerk's whole list, keeps what moved on
 * each profile, saves the day's totals only when it reached the end, and leaves people who are leaving
 * alone. The webhook's half of the same field is here too. No real call leaves a test: `fetch` is a
 * fake Clerk.
 */
import { type CronReport, metricDay } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import type { ActionCtx } from './_generated/server';
import { CLERK_LIST_PAGE, JOB, MAX_PAGES, RUN_DEADLINE_MS, runHandler } from './clerkSignInMethods';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const NOW = Date.UTC(2027, 0, 14, 10, 25);
const CREATED_FROM = Date.UTC(2026, 0, 1);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(NOW);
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

const ok = { verification: { status: 'verified' } };
const google = { ...ok, provider: 'oauth_google', email_address: 'private@example.test' };
const apple = { ...ok, provider: 'oauth_apple' };
const passkey = { ...ok, name: 'Her laptop' };
const phone = { ...ok, phone_number: '+15555550100' };

/** What Clerk sends for an account with only its email: every list, empty. */
const NOTHING = { external_accounts: [], passkeys: [], phone_numbers: [] };

type ClerkUser = Record<string, unknown> & { id: string; created_at: number | null };

/** A Clerk whose list is `users`, newest first, answering as its API does. */
function fakeClerk() {
  vi.stubEnv('CLERK_SECRET_KEY', 'sk_test');
  const users: ClerkUser[] = [];
  const asked: URL[] = [];
  const state: { answer: ((n: number) => Response | null) | null } = { answer: null };
  const add = (id: string, over: Record<string, unknown> = {}) => {
    const user = {
      id,
      created_at: CREATED_FROM + users.length * 1000,
      ...NOTHING,
      ...over,
    };
    users.push(user);
    return user as Record<string, unknown>;
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(init?.method ?? 'GET').toBe('GET');
      expect(url.pathname).toBe('/v1/users');
      asked.push(url);
      const special = state.answer?.(asked.length);
      if (special) return special;
      const before = url.searchParams.get('created_at_before');
      return Response.json(
        users
          .filter((u) => before === null || (u.created_at ?? 0) < Number(before))
          .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))
          .slice(0, Number(url.searchParams.get('limit') ?? 10)),
      );
    }),
  );
  return { users, asked, state, add };
}

async function seed(t: T, subject: string, over: Partial<Doc<'profiles'>> = {}) {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: NOW,
      ...over,
    }),
  );
}

const run = (t: T) => t.action(internal.clerkSignInMethods.run, {});
const methodsOf = (t: T, id: Doc<'profiles'>['_id']) =>
  t.run(async (ctx) => (await ctx.db.get(id))?.signInMethods ?? null);
const totals = (t: T) =>
  t.run((ctx) =>
    ctx.db
      .query('metricSnapshots')
      .withIndex('by_metric_date', (q) => q.eq('metric', 'sign_in_methods'))
      .collect(),
  );

describe('the daily read', () => {
  test('keeps each person’s ways in and saves how many people have each', async () => {
    const t = harness();
    const clerk = fakeClerk();
    clerk.add('plain');
    clerk.add('goog', { external_accounts: [google] });
    clerk.add('both', { external_accounts: [google, apple], passkeys: [passkey, passkey] });
    clerk.add('phoned', { phone_numbers: [phone] });
    clerk.add('stranger', { external_accounts: [apple] });
    const plain = await seed(t, 'plain');
    await seed(t, 'goog');
    const both = await seed(t, 'both');
    await seed(t, 'phoned');

    const { cronReport } = await run(t);
    expect(cronReport.counts).toMatchObject({
      checked: 5,
      updated: 4,
      noProfile: 1,
      clerkReads: 1,
    });
    expect(await methodsOf(t, plain)).toEqual({
      google: false,
      apple: false,
      passkeys: 0,
      phone: false,
    });
    expect(await methodsOf(t, both)).toEqual({
      google: true,
      apple: true,
      passkeys: 2,
      phone: false,
    });
    // Somebody in Clerk with no profile never finished signing up: in no total.
    expect(await totals(t)).toMatchObject([
      {
        date: metricDay(NOW),
        meta: { people: 4, emailOnly: 1, google: 2, apple: 1, passkey: 1, phone: 1 },
      },
    ]);
  });

  test('keeps no address, number or passkey name, on the profile or in its log', async () => {
    const t = harness();
    const clerk = fakeClerk();
    clerk.add('ada', {
      external_accounts: [google],
      passkeys: [passkey],
      phone_numbers: [phone],
    });
    const id = await seed(t, 'ada');
    await run(t);
    const kept = JSON.stringify(await t.run((ctx) => ctx.db.get(id)));
    const logged = JSON.stringify(
      [console.log, console.warn, console.error].map((f) => vi.mocked(f).mock.calls),
    );
    for (const secret of ['private@example.test', '+15555550100', 'Her laptop']) {
      expect(kept).not.toContain(secret);
      expect(logged).not.toContain(secret);
    }
  });

  test('a second run writes no profile, and replaces the day’s totals rather than adding a row', async () => {
    const t = harness();
    const clerk = fakeClerk();
    clerk.add('ada', { external_accounts: [google] });
    await seed(t, 'ada');
    await run(t);
    expect((await run(t)).cronReport.counts).toMatchObject({ checked: 1, updated: 0 });
    expect(await totals(t)).toHaveLength(1);
  });

  test('walks every page, reading people created at one moment once each', async () => {
    const t = harness();
    const clerk = fakeClerk();
    const n = CLERK_LIST_PAGE * 2 + 5;
    // Ties straddle both page edges.
    for (let i = 0; i < n; i++) clerk.add(`u${i}`, { created_at: CREATED_FROM + (i >> 2) * 1000 });
    await t.run(async (ctx) => {
      for (let i = 0; i < n; i++) {
        await ctx.db.insert('profiles', {
          clerkUserId: `u${i}`,
          displayName: `u${i}`,
          username: `u${i}`,
          driveTimePrefMinutes: 60,
          profileVisibility: 'public',
          notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
          dateOfBirth: 0,
          reputationPoints: 0,
          role: 'member',
          status: 'active',
          createdAt: NOW,
        });
      }
    });
    expect((await run(t)).cronReport.counts).toMatchObject({
      checked: n,
      updated: n,
      clerkReads: 3,
    });
    expect((await totals(t))[0]?.meta).toMatchObject({ people: n, emailOnly: n });
  });

  test('a read that fails partway fails the run, keeps what it wrote, and saves no totals', async () => {
    const t = harness();
    const clerk = fakeClerk();
    for (let i = 0; i < CLERK_LIST_PAGE + 1; i++) clerk.add(`u${i}`);
    const newest = await seed(t, `u${CLERK_LIST_PAGE}`);
    clerk.state.answer = (n) => (n >= 2 ? new Response('no', { status: 500 }) : null);
    const error = await run(t).then(
      () => null,
      (e: unknown) => e,
    );
    expect(String(error)).toContain('stopped short');
    expect(await methodsOf(t, newest)).not.toBeNull();
    expect(await totals(t)).toEqual([]);
  });

  test('an answer that is no list, an unpageable one and too many pages all fail the run', async () => {
    const t = harness();
    const clerk = fakeClerk();
    clerk.state.answer = () => Response.json({ data: [] });
    await expect(run(t)).rejects.toThrow('not a list of users');

    clerk.state.answer = () =>
      Response.json(
        Array.from({ length: CLERK_LIST_PAGE }, (_, i) => ({ id: `x${i}`, ...NOTHING })),
      );
    await expect(run(t)).rejects.toThrow('no creation time');

    clerk.asked.length = 0;
    clerk.state.answer = (n) =>
      Response.json(
        Array.from({ length: CLERK_LIST_PAGE }, (_, i) => ({
          id: `p${n}-${i}`,
          ...NOTHING,
          created_at: CREATED_FROM - n * 1_000_000 - i,
        })),
      );
    await expect(run(t)).rejects.toThrow(`more accounts than ${MAX_PAGES} requests read`);
    expect(clerk.asked).toHaveLength(MAX_PAGES);
    expect(await totals(t)).toEqual([]);
  }, 30_000);

  test('an entry that names no one is passed over', async () => {
    const t = harness();
    const clerk = fakeClerk();
    const ada = { id: 'ada', ...NOTHING };
    clerk.state.answer = () => Response.json([null, 'x', { created_at: 1 }, ada]);
    await seed(t, 'ada');
    expect((await run(t)).cronReport.counts).toMatchObject({ checked: 1, updated: 1 });
    expect((await totals(t))[0]?.meta).toMatchObject({ people: 1 });
  });

  test.each(['external_accounts', 'passkeys', 'phone_numbers'])(
    'a list that leaves out %s fails the run: never totals with people quietly missing',
    async (left) => {
      const t = harness();
      fakeClerk().add('ada', { [left]: undefined });
      await seed(t, 'ada');
      await expect(run(t)).rejects.toThrow('no word on some of its ways to sign in');
      expect(await totals(t)).toEqual([]);
    },
  );

  test('with no key it reads nothing and saves nothing', async () => {
    const t = harness();
    const clerk = fakeClerk();
    vi.stubEnv('CLERK_SECRET_KEY', '');
    await run(t);
    expect(clerk.asked).toEqual([]);
    expect(await totals(t)).toEqual([]);
  });

  test('someone leaving or gone is left alone and uncounted; someone banned is kept current', async () => {
    const t = harness();
    const clerk = fakeClerk();
    for (const id of ['leaving', 'gone', 'banned', 'paused']) {
      clerk.add(id, { external_accounts: [google] });
    }
    const leaving = await seed(t, 'leaving', { deletionRequestedAt: NOW - 1000 });
    const gone = await seed(t, 'gone', { status: 'deleted' });
    const banned = await seed(t, 'banned', { status: 'banned' });
    const paused = await seed(t, 'paused', { status: 'suspended' });
    expect((await run(t)).cronReport.counts).toMatchObject({ beingDeleted: 2, updated: 2 });
    expect(await methodsOf(t, leaving)).toBeNull();
    expect(await methodsOf(t, gone)).toBeNull();
    expect(await methodsOf(t, banned)).toMatchObject({ google: true });
    expect(await methodsOf(t, paused)).toMatchObject({ google: true });
    expect((await totals(t))[0]?.meta).toMatchObject({ people: 2, google: 2 });
  });

  test('a list older than what a webhook already brought is refused, and what is kept is counted', async () => {
    const t = harness();
    const clerk = fakeClerk();
    clerk.add('ada', { updated_at: NOW - 5000 });
    const id = await seed(t, 'ada', {
      signInMethodsAt: NOW,
      signInMethods: { google: true, apple: false, passkeys: 0, phone: false },
    });
    expect((await run(t)).cronReport.counts).toMatchObject({ updated: 0 });
    expect(await methodsOf(t, id)).toMatchObject({ google: true });
    expect((await totals(t))[0]?.meta).toMatchObject({ google: 1, emailOnly: 0 });
  });

  test('a page heavier than one transaction can read is written over several', async () => {
    const t = harness();
    const clerk = fakeClerk();
    for (let i = 0; i < 24; i++) {
      clerk.add(`u${i}`);
      await seed(t, `u${i}`, { bio: 'x'.repeat(900_000) });
    }
    expect((await run(t)).cronReport.counts).toMatchObject({
      checked: 24,
      updated: 24,
      clerkReads: 1,
    });
  }, 30_000);

  test('a failed run carries its counts for Health', async () => {
    fakeClerk().state.answer = () => new Response('no', { status: 500 });
    // It fails on its first read, before it touches the context.
    const error = (await runHandler({} as ActionCtx).catch((e: unknown) => e)) as Error & {
      cronReport?: CronReport;
    };
    expect(error.cronReport?.counts).toMatchObject({ clerkReads: 1 });
  });

  test('so does one a Convex write stopped, partway or at the totals', async () => {
    const clerk = fakeClerk();
    clerk.add('ada');
    const page = { taken: 1, updated: 1, noProfile: 0, beingDeleted: 0, methods: [] };
    for (const [answers, counts] of [
      [[], { checked: 0, updated: 0, clerkReads: 1 }],
      [[page], { checked: 1, updated: 1, clerkReads: 1 }],
    ] as const) {
      const left = [...answers];
      const ctx = {
        runMutation: async () => {
          const answer = left.shift();
          if (answer === undefined) throw new Error('the write failed');
          return answer;
        },
      } as unknown as ActionCtx;
      const error = (await runHandler(ctx).catch((e: unknown) => e)) as Error & {
        cronReport?: CronReport;
      };
      expect(error.message).toBe('the write failed');
      expect(error.cronReport?.counts).toMatchObject(counts);
    }
  });

  test('a day Clerk is too slow to read whole stops itself, and saves no totals', async () => {
    const t = harness();
    const clerk = fakeClerk();
    for (let i = 0; i < CLERK_LIST_PAGE * 2; i++) clerk.add(`u${i}`);
    clerk.state.answer = () => {
      vi.setSystemTime(Date.now() + RUN_DEADLINE_MS);
      return null;
    };
    await expect(run(t)).rejects.toThrow('not read whole in 8 minutes');
    expect(clerk.asked).toHaveLength(1);
    expect(await totals(t)).toEqual([]);
  });

  test('a write that takes no one fails the run rather than asking for ever', async () => {
    fakeClerk().add('ada');
    const ctx = { runMutation: async () => ({ taken: 0 }) } as unknown as ActionCtx;
    await expect(runHandler(ctx)).rejects.toThrow('a write that took no one');
  });

  test('it is the registry’s, by this name', async () => {
    const { CRON_JOBS } = await import('./cronJobs');
    expect(CRON_JOBS.find((j) => j.name === JOB)).toMatchObject({ kind: 'action', runsOn: 'both' });
  });
});

describe('the webhook’s half', () => {
  const apply = (t: T, args: Record<string, unknown>) =>
    t.mutation(internal.profiles.applyClerkMirrors, { clerkUserId: 'ada', ...args } as never);
  const KEPT = { google: false, apple: false, passkeys: 2, phone: false };

  test('a change lands at once, and a passkey count the event didn’t carry stays', async () => {
    const t = harness();
    const id = await seed(t, 'ada', { signInMethods: KEPT });
    await apply(t, { signInMethods: { google: true, apple: false, phone: false }, updatedAt: NOW });
    expect(await methodsOf(t, id)).toEqual({ ...KEPT, google: true });
  });

  test('an older delivery arriving late changes nothing', async () => {
    const t = harness();
    const id = await seed(t, 'ada', { signInMethods: KEPT });
    await apply(t, { signInMethods: { google: true }, updatedAt: NOW });
    await apply(t, { signInMethods: { google: false }, updatedAt: NOW - 1 });
    expect(await methodsOf(t, id)).toMatchObject({ google: true });
  });

  test('a delivery older than the daily read can’t undo it, even when the read found nothing new', async () => {
    const t = harness();
    const clerk = fakeClerk();
    clerk.add('ada', { updated_at: NOW - 1000, external_accounts: [google] });
    // `clerkUpdatedAt`, the address's stamp, is older than both and isn't the daily read's to move.
    const id = await seed(t, 'ada', {
      clerkUpdatedAt: NOW - 9000,
      signInMethods: { ...KEPT, google: true, passkeys: 0 },
    });
    expect((await run(t)).cronReport.counts).toMatchObject({ updated: 0 });
    await apply(t, { signInMethods: { google: false }, updatedAt: NOW - 5000 });
    expect(await methodsOf(t, id)).toMatchObject({ google: true });
    await apply(t, { signInMethods: { google: false }, updatedAt: NOW });
    expect(await methodsOf(t, id)).toMatchObject({ google: false });
  });

  test('the daily read leaves the address’s stamp alone', async () => {
    const t = harness();
    fakeClerk().add('ada', { updated_at: NOW });
    const id = await seed(t, 'ada', { clerkUpdatedAt: NOW - 9000 });
    await run(t);
    expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({
      clerkUpdatedAt: NOW - 9000,
      signInMethodsAt: NOW,
    });
  });

  test('someone banned: two deliveries out of order keep the newer', async () => {
    const t = harness();
    const id = await seed(t, 'ada', { status: 'banned', signInMethods: KEPT });
    await apply(t, { signInMethods: { google: false }, updatedAt: NOW });
    await apply(t, { signInMethods: { google: true }, updatedAt: NOW - 1 });
    expect(await methodsOf(t, id)).toMatchObject({ google: false });
  });

  test('a part of the picture with nothing kept yet waits for the daily read', async () => {
    const t = harness();
    const id = await seed(t, 'ada');
    await apply(t, { signInMethods: { google: true, apple: false, phone: false } });
    expect(await methodsOf(t, id)).toBeNull();
  });

  test('nothing comes back for someone who asked to leave, and nobody is made for a stranger', async () => {
    const t = harness();
    const id = await seed(t, 'ada', { signInMethods: KEPT });
    await t.withIdentity({ subject: 'ada' }).mutation(api.accountDeletion.requestDeletion, {});
    expect(await t.run((ctx) => ctx.db.get(id))).not.toHaveProperty('signInMethodsAt');
    expect(await methodsOf(t, id)).toBeNull();
    await apply(t, { signInMethods: { ...KEPT, google: true }, updatedAt: NOW + 1 });
    expect(await methodsOf(t, id)).toBeNull();
    expect(
      await t.mutation(internal.profiles.applyClerkMirrors, {
        clerkUserId: 'nobody',
        signInMethods: KEPT,
      }),
    ).toBeNull();
  });
});
