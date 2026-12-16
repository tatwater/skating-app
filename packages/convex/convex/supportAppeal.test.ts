/**
 * The one definition of an appeal (D438), and the Appeals open lane that lists by it: an app
 * ticket of category `account` from someone suspended or banned now, or an emailed ticket whose
 * sender check passed from the address of exactly one suspended or banned account.
 */
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { APPEALS_BYTES, APPEALS_CAP, readWaitingAppeals } from './lib/peopleFigures';
import { markReady, refreshPersonRow } from './lib/peopleRows';
import { DOC_MAX, ReadBudget } from './lib/readBudget';
import { appealOf, isAppeal, mayBeAppeal, standingHoldsAppeal } from './lib/supportAppeal';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const DAY = 86_400_000;
type T = ReturnType<typeof convexTest>;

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

async function seed(t: T, subject: string, over: Partial<Doc<'profiles'>> = {}) {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert('profiles', {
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
      ...over,
    });
    await refreshPersonRow(ctx, id);
    return id;
  });
}

async function ready(t: T) {
  await t.run(async (ctx) => {
    await markReady(ctx, 'rows');
    await markReady(ctx, 'flagSubjects');
    await markReady(ctx, 'undoChains');
  });
}

const as = (t: T, subject: string) => t.withIdentity({ subject });

function appTicket(
  t: T,
  userId: Id<'profiles'>,
  over: Partial<Doc<'supportTickets'>> = {},
): Promise<Id<'supportTickets'>> {
  return t.run((ctx) =>
    ctx.db.insert('supportTickets', {
      userId,
      category: 'account',
      status: 'open',
      body: 'Please look at my suspension again',
      createdAt: Date.now(),
      ...over,
    }),
  );
}

function emailTicket(
  t: T,
  fromEmail: string,
  over: Partial<Doc<'supportTickets'>> = {},
): Promise<Id<'supportTickets'>> {
  return t.run((ctx) =>
    ctx.db.insert('supportTickets', {
      category: 'other',
      origin: 'email',
      fromEmail,
      emailAuth: 'pass',
      status: 'open',
      body: 'Why was I banned?',
      createdAt: Date.now(),
      ...over,
    }),
  );
}

async function appealIn(t: T, ticketId: Id<'supportTickets'>, now = Date.now()) {
  return t.run(async (ctx) => {
    const ticket = await ctx.db.get(ticketId);
    if (ticket === null) throw new Error('no ticket');
    return appealOf(ctx, ticket, now);
  });
}

describe('the one definition of an appeal (D438)', () => {
  test('an app ticket of category account is an appeal while its filer is suspended or banned', async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const active = await seed(t, 'active');
    const suspended = await seed(t, 'suspended', {
      status: 'suspended',
      suspendedUntil: now + DAY,
    });
    const openEnded = await seed(t, 'open', { status: 'suspended' });
    const lapsed = await seed(t, 'lapsed', { status: 'suspended', suspendedUntil: now - 1 });
    const banned = await seed(t, 'banned', { status: 'banned' });
    const gone = await seed(t, 'gone', { status: 'deleted' });
    const going = await seed(t, 'going', { status: 'deleting' });

    expect(await appealIn(t, await appTicket(t, active), now)).toBeNull();
    expect(await appealIn(t, await appTicket(t, suspended), now)).toEqual({
      userId: suspended,
      door: 'app',
    });
    expect(await appealIn(t, await appTicket(t, openEnded), now)).toEqual({
      userId: openEnded,
      door: 'app',
    });
    // A suspension whose end has passed is over, swept or not: the sign-in gate's own reading.
    expect(await appealIn(t, await appTicket(t, lapsed), now)).toBeNull();
    expect(await appealIn(t, await appTicket(t, banned), now)).toEqual({
      userId: banned,
      door: 'app',
    });
    expect(await appealIn(t, await appTicket(t, gone), now)).toBeNull();
    expect(await appealIn(t, await appTicket(t, going), now)).toBeNull();
    // Another category, or a ticket with no filer, is never one.
    expect(await appealIn(t, await appTicket(t, banned, { category: 'bug' }), now)).toBeNull();
    const noFiler = await t.run((ctx) =>
      ctx.db.insert('supportTickets', {
        category: 'account',
        status: 'open',
        body: 'x',
        createdAt: now,
      }),
    );
    expect(await appealIn(t, noFiler, now)).toBeNull();
    // A filer whose profile is gone holds nothing.
    const vanished = await seed(t, 'vanished', { status: 'banned' });
    const orphan = await appTicket(t, vanished);
    await t.run((ctx) => ctx.db.delete(vanished));
    expect(await appealIn(t, orphan, now)).toBeNull();
  });

  test('the answer is read at the instant given: an appeal stops being one when the suspension ends', async () => {
    const t = convexTest(schema, modules);
    const now = Date.now();
    const until = now + DAY;
    const person = await seed(t, 'p', { status: 'suspended', suspendedUntil: until });
    const id = await appTicket(t, person);
    expect(await appealIn(t, id, until - 1)).not.toBeNull();
    expect(await appealIn(t, id, until)).toBeNull();
  });

  test('an emailed ticket is an appeal only with a passed check, from exactly one suspended or banned account', async () => {
    const t = convexTest(schema, modules);
    const banned = await seed(t, 'dana', {
      status: 'banned',
      email: 'Dana@Example.com',
      emailKey: 'dana@example.com',
    });
    await seed(t, 'ok', { email: 'ok@example.com', emailKey: 'ok@example.com' });
    await seed(t, 'twin1', { status: 'banned', emailKey: 'twin@example.com' });
    await seed(t, 'twin2', { status: 'banned', emailKey: 'twin@example.com' });

    expect(await appealIn(t, await emailTicket(t, 'dana@example.com'))).toEqual({
      userId: banned,
      door: 'email',
    });
    // The address is compared without case.
    expect(await appealIn(t, await emailTicket(t, 'DANA@example.com'))).toEqual({
      userId: banned,
      door: 'email',
    });
    // A check that failed, or that couldn't say, is never enough.
    for (const emailAuth of ['fail', 'unknown'] as const) {
      expect(await appealIn(t, await emailTicket(t, 'dana@example.com', { emailAuth }))).toBeNull();
    }
    expect(await appealIn(t, await emailTicket(t, 'ok@example.com'))).toBeNull();
    expect(await appealIn(t, await emailTicket(t, 'nobody@example.com'))).toBeNull();
    // An address on two accounts is no match.
    expect(await appealIn(t, await emailTicket(t, 'twin@example.com'))).toBeNull();
    // A ticket with no sender line is never one.
    const bare = await emailTicket(t, 'dana@example.com');
    await t.run((ctx) => ctx.db.patch(bare, { fromEmail: undefined }));
    expect(await appealIn(t, bare)).toBeNull();
    const again = await emailTicket(t, 'dana@example.com');
    expect(
      await t.run(async (ctx) => {
        const ticket = await ctx.db.get(again);
        return ticket !== null && (await isAppeal(ctx, ticket, Date.now()));
      }),
    ).toBe(true);
  });

  test('which tickets can be one, from the ticket alone', () => {
    const base = { category: 'account' as const, userId: 'u' as Id<'profiles'> };
    expect(mayBeAppeal(base)).toBe(true);
    expect(mayBeAppeal({ ...base, category: 'other' })).toBe(false);
    expect(mayBeAppeal({ ...base, userId: undefined })).toBe(false);
    const email = { category: 'other' as const, origin: 'email' as const, fromEmail: 'a@b.c' };
    expect(mayBeAppeal({ ...email, emailAuth: 'pass' })).toBe(true);
    expect(mayBeAppeal({ ...email, emailAuth: 'fail' })).toBe(false);
    expect(mayBeAppeal({ ...email, emailAuth: undefined })).toBe(false);
    expect(mayBeAppeal({ ...email, emailAuth: 'pass', fromEmail: undefined })).toBe(false);
  });

  test('standing holds an appeal exactly when banned, or suspended with no end or an end still ahead', () => {
    const status = fc.constantFrom(
      'active',
      'suspended',
      'banned',
      'deleting',
      'deleted',
    ) as fc.Arbitrary<Doc<'profiles'>['status']>;
    fc.assert(
      fc.property(
        status,
        fc.option(fc.integer({ min: 0, max: 4_000_000_000_000 }), { nil: undefined }),
        fc.integer({ min: 0, max: 4_000_000_000_000 }),
        (s, suspendedUntil, now) => {
          const expected =
            s === 'banned' ||
            (s === 'suspended' && (suspendedUntil === undefined || suspendedUntil > now));
          expect(standingHoldsAppeal({ status: s, suspendedUntil }, now)).toBe(expected);
        },
      ),
    );
  });
});

describe('the Appeals open lane lists by the one definition', () => {
  test('an emailed appeal is listed and marked; an active filer’s account ticket is not; count and list agree', async () => {
    const t = convexTest(schema, modules);
    await seed(t, 'adm', { role: 'admin' });
    const rob = await seed(t, 'rob', { status: 'suspended' });
    const dana = await seed(t, 'dana', { status: 'banned', emailKey: 'dana@example.com' });
    const kim = await seed(t, 'kim');
    await ready(t);
    const now = Date.now();
    await appTicket(t, rob, { createdAt: now - 3 * DAY });
    await emailTicket(t, 'dana@example.com', { createdAt: now - 2 * DAY });
    await emailTicket(t, 'dana@example.com', { createdAt: now - DAY, status: 'in_progress' });
    await appTicket(t, dana, { createdAt: now - DAY / 2 });
    await appTicket(t, kim, { createdAt: now - 4 * DAY });
    // A resolved appeal is not waiting.
    await emailTicket(t, 'dana@example.com', { status: 'resolved', resolvedAt: now });

    const lanes = await as(t, 'adm').query(api.people.lanes, {});
    const lane = lanes.lanes.find((l) => l.lane === 'appeals');
    expect(lane?.count).toEqual({ count: 2, capped: false });
    const page = await as(t, 'adm').query(api.people.listPage, { lane: 'appeals' });
    expect(page.rows.map((r) => r.userId)).toEqual([rob, dana]);
    expect(page.rows.map((r) => [r.appeals, r.appealsByEmail])).toEqual([
      [1, 0],
      [3, 2],
    ]);
    // Its oldest waiting appeal is what the lane sorts and ages by, whichever door it came through.
    expect(page.rows[1]?.oldestOpenAt).toBe(now - 2 * DAY);
    const overview = await as(t, 'adm').query(api.console.overview, {});
    expect(overview.people.appealsOpen).toEqual(lane?.count);

    // Lifting the ban takes Dana's appeals out at the next read; nothing was stored.
    await t.run(async (ctx) => {
      await ctx.db.patch(dana, { status: 'active' });
      await refreshPersonRow(ctx, dana);
    });
    const after = await as(t, 'adm').query(api.people.listPage, { lane: 'appeals' });
    expect(after.rows.map((r) => r.userId)).toEqual([rob]);
  });

  test('a queue past its cap says so, and the appeals it read are still listed', async () => {
    const t = convexTest(schema, modules);
    await seed(t, 'adm', { role: 'admin' });
    const dana = await seed(t, 'dana', { status: 'banned', emailKey: 'dana@example.com' });
    await ready(t);
    const now = Date.now();
    await emailTicket(t, 'dana@example.com', { createdAt: now - DAY });
    await t.run(async (ctx) => {
      for (let i = 0; i <= APPEALS_CAP; i++) {
        await ctx.db.insert('supportTickets', {
          category: 'other',
          origin: 'email',
          fromEmail: `someone${i}@example.com`,
          emailAuth: 'pass',
          status: 'open',
          body: 'a question',
          createdAt: now,
        });
      }
    });
    const lanes = await as(t, 'adm').query(api.people.lanes, {});
    const lane = lanes.lanes.find((l) => l.lane === 'appeals');
    expect(lane?.count).toEqual({ count: 1, capped: true });
    expect(lane?.reasons).toEqual(['tickets_capped']);
    const page = await as(t, 'adm').query(api.people.listPage, { lane: 'appeals' });
    expect(page.rows.map((r) => r.userId)).toEqual([dana]);
    expect(page.reasons).toContain('tickets_capped');
  });

  test('a queue whose allowance runs short stops, oldest kept, and says it is a floor', async () => {
    const t = convexTest(schema, modules);
    const first = await seed(t, 'first', { status: 'banned' });
    const second = await seed(t, 'second', { status: 'banned' });
    const now = Date.now();
    await appTicket(t, first, { createdAt: now - 2 * DAY });
    await appTicket(t, second, { createdAt: now - DAY });
    const read = await t.run((ctx) => readWaitingAppeals(ctx, now, new ReadBudget(APPEALS_BYTES)));
    expect(read.appeals.map((a) => a.appeal.userId)).toEqual([first, second]);
    expect(read.capped).toBe(false);
    // Room for the ticket reads, and not for an account's worst once they are charged: nothing is
    // claimed, and the answer says it is a floor rather than "none".
    const tight = await t.run((ctx) => {
      const budget = new ReadBudget(APPEALS_BYTES);
      budget.spend(APPEALS_BYTES - 2 * DOC_MAX);
      return readWaitingAppeals(ctx, now, budget);
    });
    expect(tight).toEqual({ appeals: [], capped: true });
    // No room even for a status's ticket read: capped before anything is read.
    const none = await t.run((ctx) => {
      const budget = new ReadBudget(APPEALS_BYTES);
      budget.spend(APPEALS_BYTES - 1);
      return readWaitingAppeals(ctx, now, budget);
    });
    expect(none).toEqual({ appeals: [], capped: true });
  });
});
