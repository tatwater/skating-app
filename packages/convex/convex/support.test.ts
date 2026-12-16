/**
 * Phase 07 support tickets (D35/D37). Covers the staff-only inbox gate, the key affordance that a
 * suspended/banned user can still file an appeal (create uses getCurrentProfile, not requireProfile),
 * and the two abuse bounds that affordance needs to stay safe: authentication is required, and one
 * account is capped per window (2026-07-24 review).
 */
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

function harness() {
  const t = convexTest(schema, modules);
  return t;
}

async function seed(
  t: ReturnType<typeof convexTest>,
  subject: string,
  role: 'member' | 'admin' = 'member',
  status: 'active' | 'banned' = 'active',
): Promise<Id<'profiles'>> {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: {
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
      },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status,
      createdAt: Date.now(),
    }),
  ) as Promise<Id<'profiles'>>;
}

const as = (t: ReturnType<typeof convexTest>, subject: string) => t.withIdentity({ subject });

describe('support.create', () => {
  test('a signed-in user files a ticket with captured context', async () => {
    const t = harness();
    await seed(t, 'user');
    const id = await as(t, 'user').mutation(api.support.create, {
      category: 'bug',
      body: 'map is blank',
      context: { platform: 'web', appVersion: '1.0.0' },
    });
    const ticket = await t.run((ctx) => ctx.db.get(id));
    expect(ticket?.status).toBe('open');
    expect(ticket?.context?.platform).toBe('web');
  });

  test('a BANNED user can still file an appeal (the whole point of not using requireProfile)', async () => {
    const t = harness();
    await seed(t, 'banned', 'member', 'banned');
    const id = await as(t, 'banned').mutation(api.support.create, {
      category: 'account',
      body: 'I think my ban was a mistake, here is context',
    });
    expect(await t.run((ctx) => ctx.db.get(id))).toBeTruthy();
  });

  test('an empty body is rejected', async () => {
    const t = harness();
    await seed(t, 'user');
    await expect(
      as(t, 'user').mutation(api.support.create, { category: 'other', body: '   ' }),
    ).rejects.toThrow(/describe the issue/);
  });

  test('an UNAUTHENTICATED caller cannot file (no anonymous ticket/email flood)', async () => {
    const t = harness();
    await expect(
      t.mutation(api.support.create, { category: 'bug', body: 'anonymous spam' }),
    ).rejects.toThrow(/Sign in/);
    expect(await t.run((ctx) => ctx.db.query('supportTickets').collect())).toHaveLength(0);
  });

  test('a signed-in caller with no profile row yet can file, stamped with their Clerk subject', async () => {
    const t = harness();
    const id = await as(t, 'unprovisioned').mutation(api.support.create, {
      category: 'bug',
      body: 'signup is broken so I have no account',
    });
    const ticket = await t.run((ctx) => ctx.db.get(id));
    expect(ticket?.userId).toBeUndefined();
    expect(ticket?.clerkUserId).toBe('unprovisioned');
  });

  test('one account is rate-limited after 5 tickets in the window', async () => {
    const t = harness();
    await seed(t, 'noisy');
    for (let i = 0; i < 5; i++) {
      await as(t, 'noisy').mutation(api.support.create, { category: 'bug', body: `issue ${i}` });
    }
    await expect(
      as(t, 'noisy').mutation(api.support.create, { category: 'bug', body: 'issue 6' }),
    ).rejects.toThrow(/You’ve sent a few already/);
    expect(await t.run((ctx) => ctx.db.query('supportTickets').collect())).toHaveLength(5);

    // The cap is per submitter, not global — a second account is unaffected.
    await seed(t, 'other');
    await expect(
      as(t, 'other').mutation(api.support.create, { category: 'bug', body: 'my own issue' }),
    ).resolves.toBeTruthy();
  });

  test('the rate limit only counts tickets inside the window', async () => {
    const t = harness();
    await seed(t, 'olduser');
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    await t.run(async (ctx) => {
      for (let i = 0; i < 5; i++) {
        await ctx.db.insert('supportTickets', {
          clerkUserId: 'olduser',
          category: 'bug',
          body: `old ${i}`,
          status: 'open',
          createdAt: dayAgo,
        });
      }
    });
    await expect(
      as(t, 'olduser').mutation(api.support.create, { category: 'bug', body: 'a new issue' }),
    ).resolves.toBeTruthy();
  });
});

describe('support inbox (staff-only, PII)', () => {
  test('a member cannot resolve', async () => {
    const t = harness();
    await seed(t, 'member');
    const user = await seed(t, 'reporter');
    const ticketId = await as(t, 'reporter').mutation(api.support.create, {
      category: 'bug',
      body: 'x is broken',
    });
    void user;
    // The lane's floor is a moderator (B06): a skater is still refused, in the gate's words.
    await expect(as(t, 'member').mutation(api.support.resolve, { ticketId })).rejects.toThrow(
      'Requires moderator role',
    );
  });

  test('an admin resolves an open ticket', async () => {
    const t = harness();
    const adminId = await seed(t, 'admin', 'admin');
    await seed(t, 'reporter');
    const ticketId = await as(t, 'reporter').mutation(api.support.create, {
      category: 'bug',
      body: 'x is broken',
    });

    expect((await t.run((ctx) => ctx.db.get(ticketId)))?.status).toBe('open');
    await as(t, 'admin').mutation(api.support.resolve, { ticketId });
    const ticket = await t.run((ctx) => ctx.db.get(ticketId));
    expect(ticket?.status).toBe('resolved');
    expect(ticket?.resolvedByUserId).toBe(adminId);
  });
});

/**
 * The behavioral side of the guard `ticketResolvedStamp` (which reads the sources): after every path
 * that ends with a ticket resolved, its `resolvedAt` is a number, and the July clear's read
 * (`by_status_resolved_at`, bounded below) finds it.
 */
describe('every path that ends with a ticket resolved', () => {
  const stampedAndRead = async (t: ReturnType<typeof harness>, ticketId: Id<'supportTickets'>) => {
    const ticket = await t.run((ctx) => ctx.db.get(ticketId));
    expect(ticket?.status).toBe('resolved');
    expect(typeof ticket?.resolvedAt).toBe('number');
    const read = await t.run((ctx) =>
      ctx.db
        .query('supportTickets')
        .withIndex('by_status_resolved_at', (q) => q.eq('status', 'resolved').gte('resolvedAt', 0))
        .collect(),
    );
    expect(read.map((r) => r._id)).toContain(ticketId);
  };

  test('a resolve, a reopen undone, and a resolve after a resolve undone each stamp a number', async () => {
    const t = harness();
    await seed(t, 'admin', 'admin');
    await seed(t, 'reporter');
    const file = () =>
      as(t, 'reporter').mutation(api.support.create, { category: 'bug', body: 'x is broken' });
    const admin = as(t, 'admin');

    // Resolved.
    const first = await file();
    await admin.mutation(api.support.resolve, { ticketId: first });
    await stampedAndRead(t, first);

    // Resolved, reopened, and the reopen undone: resolved again.
    const second = await file();
    await admin.mutation(api.support.resolve, { ticketId: second });
    const reopen = await admin.mutation(api.support.reopen, { ticketId: second });
    expect((await t.run((ctx) => ctx.db.get(second)))?.resolvedAt).toBeUndefined();
    await admin.mutation(api.undo.run, { actionId: reopen.actionId });
    await stampedAndRead(t, second);

    // Resolved, the resolve undone (open), then resolved once more.
    const third = await file();
    const resolve = await admin.mutation(api.support.resolve, { ticketId: third });
    await admin.mutation(api.undo.run, { actionId: resolve.actionId });
    expect((await t.run((ctx) => ctx.db.get(third)))?.status).toBe('open');
    await admin.mutation(api.support.resolve, { ticketId: third });
    await stampedAndRead(t, third);
  });
});
