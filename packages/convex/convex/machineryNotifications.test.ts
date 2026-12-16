/**
 * **Machinery › Notifications' reads and its one press** (B01-8g-2, D388–D390): the queue
 * read's split, caps and the parked range's lower bound; the day counter's 29 days and today; the
 * *To staff* window, order, cap and `more`; *Send a test to me* with every refusal, what an accepted
 * press writes, and its delivery to the presser's own devices only — under the harness's limits.
 *
 * No test reaches a provider: `fetch` is stubbed for every test and answers only Expo, Resend and
 * Clerk's fakes (anything else throws), and timers are faked so nothing scheduled runs on its own.
 */

import {
  CRON_KILLED_AFTER_MS,
  EMAIL_REF_PATTERN,
  type NotificationDayWriter,
  TEST_SEND_COOLDOWN_MS,
} from '@skating/core';
import { TEST_FOOTER } from '@skating/email';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  NOWHERE_TO_SEND,
  PARKED_CAP,
  QUEUE_CAP,
  STAFF_MAIL_LISTED,
  TEST_PUSH,
  TEST_SENT_RECENTLY,
  testEmail,
} from './machineryNotifications';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-10T15:00:00Z');
const TODAY = Math.floor(NOW / DAY) * DAY;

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

type ProfileOver = Partial<Omit<Doc<'profiles'>, '_id' | '_creationTime'>>;
async function seedPerson(
  t: T,
  subject: string,
  role: 'member' | 'moderator' | 'admin',
  over: ProfileOver = {},
) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: NOW - 100 * DAY,
      ...over,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seedToken(t: T, userId: Id<'profiles'>, token: string, disabled = false) {
  return await t.run((ctx) =>
    ctx.db.insert('pushTokens', {
      userId,
      token,
      platform: 'android' as const,
      createdAt: NOW - DAY,
      lastSeenAt: NOW - DAY,
      ...(disabled ? { disabledAt: NOW - DAY } : {}),
    }),
  );
}

// ── The fake providers ──────────────────────────────────────────────────────────────────────────

/** Every Expo push message sent, every Resend body, every Clerk lookup's URL. */
const pushed: { to: string; title: string; body?: string }[] = [];
type Mailed = {
  to: string;
  subject: string;
  text?: string;
  tags?: Array<{ name: string; value: string }>;
};
const mailed: Mailed[] = [];
const clerkLooked: string[] = [];
/** Expo's answer per token: a ticket per message. */
let ticketFor: (token: string, i: number) => Record<string, unknown> = (_, i) => ({
  status: 'ok',
  id: `ticket-${i}`,
});
let clerkEmail: string | null = null;

function stubProviders() {
  pushed.length = 0;
  mailed.length = 0;
  clerkLooked.length = 0;
  ticketFor = (_, i) => ({ status: 'ok', id: `ticket-${i}` });
  clerkEmail = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith('https://exp.host/--/api/v2/push/send')) {
        const batch = JSON.parse(String(init?.body)) as { to: string; title: string }[];
        pushed.push(...batch);
        return new Response(JSON.stringify({ data: batch.map((m, i) => ticketFor(m.to, i)) }), {
          status: 200,
        });
      }
      if (url.startsWith('https://exp.host/--/api/v2/push/getReceipts')) {
        return new Response(JSON.stringify({ data: {} }), { status: 200 });
      }
      if (url.startsWith('https://api.resend.com/')) {
        mailed.push(JSON.parse(String(init?.body)) as Mailed);
        return new Response(JSON.stringify({ id: 'mail' }), { status: 200 });
      }
      if (url.startsWith('https://api.clerk.com/')) {
        clerkLooked.push(url);
        if (clerkEmail === null) return new Response('{}', { status: 404 });
        return new Response(
          JSON.stringify({
            primary_email_address_id: 'e1',
            email_addresses: [{ id: 'e1', email_address: clerkEmail }],
          }),
          { status: 200 },
        );
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  stubProviders();
  vi.stubEnv('RESEND_API_KEY', 're_test_fake');
  vi.stubEnv('RESEND_FROM_EMAIL', 'gli@example.test');
  vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_fake');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// ── The gates ───────────────────────────────────────────────────────────────────────────────────

describe('the gates', () => {
  test('every read and the press are refused to a moderator', async () => {
    const t = harness();
    const mod = await seedPerson(t, 'mod', 'moderator', { email: 'mod@example.test' });
    await expect(mod.as.query(api.machineryNotifications.queue, { now: NOW })).rejects.toThrow();
    await expect(mod.as.query(api.machineryNotifications.days, { day: TODAY })).rejects.toThrow();
    await expect(mod.as.query(api.machineryNotifications.today, { day: TODAY })).rejects.toThrow();
    await expect(
      mod.as.query(api.machineryNotifications.staffMail, { day: TODAY }),
    ).rejects.toThrow();
    await expect(
      mod.as.query(api.machineryNotifications.staffMailRecord, { id: 'anything' }),
    ).rejects.toThrow();
    await expect(mod.as.mutation(api.machineryNotifications.sendTest, {})).rejects.toThrow();
    expect(await t.run((ctx) => ctx.db.query('staffEmails').collect())).toEqual([]);
  });

  test('an admin who asked to leave still reads, and is refused the press', async () => {
    const t = harness();
    const leaving = await seedPerson(t, 'leaving', 'admin', {
      email: 'leaving@example.test',
      deletionRequestedAt: NOW - DAY,
    });
    await leaving.as.query(api.machineryNotifications.today, { day: TODAY });
    await expect(leaving.as.mutation(api.machineryNotifications.sendTest, {})).rejects.toThrow();
    expect(await t.run((ctx) => ctx.db.query('staffEmails').collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('moderationActions').collect())).toEqual([]);
  });
});

// ── In the queue now ────────────────────────────────────────────────────────────────────────────

type QueueOver = Partial<Omit<Doc<'notificationQueue'>, '_id' | '_creationTime'>>;
async function seedQueued(t: T, userId: Id<'profiles'>, n: number, over: QueueOver = {}) {
  await t.run(async (ctx) => {
    for (let i = 0; i < n; i++) {
      await ctx.db.insert('notificationQueue', {
        userId,
        kind: 'thumb' as const,
        type: 'report_rated' as const,
        coalesceKey: `${userId}:${i}:${over.flushAfter ?? 0}:${over.parkedAt ?? 'live'}`,
        count: 1,
        flushAfter: NOW + MINUTE,
        createdAt: NOW - MINUTE,
        ...over,
      });
    }
  });
}

async function seedPrompt(t: T, userId: Id<'profiles'>, key: string, over: object) {
  await t.run((ctx) =>
    ctx.db.insert('gpsActivities', {
      userId,
      provider: 'native' as const,
      providerActivityId: key,
      sportType: 'IceSkate',
      startTime: NOW - 3 * DAY,
      detectedAt: NOW - 2 * DAY,
      promptState: 'pending' as const,
      ...over,
    }),
  );
}

describe('queue', () => {
  test('splits the rows not parked into due, settling and for a digest; counts the parked', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const skater = await seedPerson(t, 'skater', 'member');
    await seedQueued(t, skater.id, 2, { flushAfter: NOW - 5 * MINUTE });
    await seedQueued(t, skater.id, 1, { flushAfter: NOW - 10 * MINUTE, kind: 'digest' });
    await seedQueued(t, skater.id, 3, { flushAfter: NOW + 2 * MINUTE });
    await seedQueued(t, skater.id, 2, { flushAfter: NOW + 5 * 3600_000, kind: 'digest' });
    await seedQueued(t, skater.id, 4, { flushAfter: NOW - DAY, parkedAt: NOW - 3600_000 });
    await seedPrompt(t, skater.id, 'parked-1', { promptParkedAt: NOW - DAY });
    await seedPrompt(t, skater.id, 'parked-2', { promptParkedAt: NOW - 2 * DAY });
    await seedPrompt(t, skater.id, 'due', {});
    await seedPrompt(t, skater.id, 'prompted-parked', {
      promptState: 'prompted',
      promptParkedAt: NOW - DAY,
    });

    const view = await admin.as.query(api.machineryNotifications.queue, { now: NOW });
    expect(view).toEqual({
      answeredAt: NOW,
      waiting: { n: 8, capped: false },
      due: 3,
      settling: 3,
      forDigest: 2,
      nextAt: NOW - 10 * MINUTE,
      parked: { n: 4, capped: false },
      promptsParked: { n: 2, capped: false },
    });
  });

  test('an empty queue has no next and nothing parked', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const view = await admin.as.query(api.machineryNotifications.queue, { now: NOW });
    expect(view).toMatchObject({
      waiting: { n: 0, capped: false },
      due: 0,
      settling: 0,
      forDigest: 0,
      nextAt: null,
      parked: { n: 0, capped: false },
      promptsParked: { n: 0, capped: false },
    });
  });

  test('the parked range has a lower bound: unparked rows are never counted parked', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const skater = await seedPerson(t, 'skater', 'member');
    await seedQueued(t, skater.id, 5, { flushAfter: NOW - MINUTE });
    await seedPrompt(t, skater.id, 'due-1', {});
    await seedPrompt(t, skater.id, 'due-2', {});
    const view = await admin.as.query(api.machineryNotifications.queue, { now: NOW });
    expect(view.waiting.n).toBe(5);
    expect(view.parked).toEqual({ n: 0, capped: false });
    expect(view.promptsParked).toEqual({ n: 0, capped: false });
  });

  test('counts to its caps and says past them', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const skater = await seedPerson(t, 'skater', 'member');
    await seedQueued(t, skater.id, QUEUE_CAP + 5, { flushAfter: NOW - MINUTE });
    await seedQueued(t, skater.id, PARKED_CAP + 3, { parkedAt: NOW - DAY });
    for (let i = 0; i < PARKED_CAP + 2; i++) {
      await seedPrompt(t, skater.id, `parked-${i}`, { promptParkedAt: NOW - DAY });
    }
    const view = await admin.as.query(api.machineryNotifications.queue, { now: NOW });
    expect(view.waiting).toEqual({ n: QUEUE_CAP, capped: true });
    expect(view.due).toBe(QUEUE_CAP);
    expect(view.parked).toEqual({ n: PARKED_CAP, capped: true });
    expect(view.promptsParked).toEqual({ n: PARKED_CAP, capped: true });
  });

  test("answers on the caller's clock, held within Machinery's slack", async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const skater = await seedPerson(t, 'skater', 'member');
    await seedQueued(t, skater.id, 1, { flushAfter: NOW - 5 * MINUTE });
    await seedQueued(t, skater.id, 1, { flushAfter: NOW - 20 * MINUTE });
    // Ten minutes behind (the page's floored clock): the row is not due yet on that clock.
    const behind = await admin.as.query(api.machineryNotifications.queue, {
      now: NOW - 10 * MINUTE,
    });
    expect(behind).toMatchObject({ answeredAt: NOW - 10 * MINUTE, due: 1, settling: 1 });
    // A day behind is past the slack: held at the slack behind the server's clock, never a day.
    const stale = await admin.as.query(api.machineryNotifications.queue, { now: NOW - DAY });
    expect(stale.answeredAt).toBeGreaterThan(NOW - 12 * MINUTE);
    expect(stale).toMatchObject({ due: 1, settling: 1 });
  });
});

// ── The day counter ─────────────────────────────────────────────────────────────────────────────

async function seedDay(
  t: T,
  day: number,
  counts: Record<string, number>,
  writer: NotificationDayWriter = 'flush',
) {
  await t.run((ctx) =>
    ctx.db.insert('notificationDays', {
      day,
      writer,
      counts,
      updatedAt: day,
      keepUntil: day + 35 * DAY,
    }),
  );
}

describe('days and today', () => {
  test('days: the 29 UTC days before the asked one, oldest first; today: that day only', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedDay(t, TODAY - 30 * DAY, { written: 99 }); // outside the window
    await seedDay(t, TODAY - 29 * DAY, { written: 1 });
    await seedDay(t, TODAY - 3 * DAY, { written: 2 });
    await seedDay(t, TODAY - 3 * DAY, { written: 1, emailed: 1 }, 'pass');
    await seedDay(t, TODAY - DAY, { written: 7 });
    // Every writer's row of a day, summed: a day can hold all five.
    await seedDay(t, TODAY, { written: 6 }, 'flush');
    await seedDay(t, TODAY, { written: 2 }, 'retry');
    await seedDay(t, TODAY, { written: 3, pushOk: 4 }, 'delivery');
    await seedDay(t, TODAY, { prompted: 1 }, 'prompt');
    await seedDay(t, TODAY, { pushOk: 1 }, 'pass');
    await seedDay(t, TODAY + DAY, { written: 13 }); // a day ahead: never in either

    const { days } = await admin.as.query(api.machineryNotifications.days, { day: TODAY });
    expect(days).toEqual([
      { day: TODAY - 29 * DAY, counts: { written: 1 } },
      { day: TODAY - 3 * DAY, counts: { written: 3, emailed: 1 } },
      { day: TODAY - DAY, counts: { written: 7 } },
    ]);
    expect(await admin.as.query(api.machineryNotifications.today, { day: TODAY })).toEqual({
      day: TODAY,
      row: { day: TODAY, counts: { written: 11, pushOk: 5, prompted: 1 } },
    });
  });

  test("a day key mid-day is its UTC day's; a day with no row answers null", async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedDay(t, TODAY - DAY, { written: 7 });
    expect(
      await admin.as.query(api.machineryNotifications.today, { day: TODAY + 9 * 3600_000 }),
    ).toEqual({ day: TODAY, row: null });
    const { days } = await admin.as.query(api.machineryNotifications.days, {
      day: TODAY + 9 * 3600_000,
    });
    expect(days.map((d) => d.day)).toEqual([TODAY - DAY]);
  });
});

// ── To staff ────────────────────────────────────────────────────────────────────────────────────

async function seedMail(t: T, sentAt: number, over: Partial<Doc<'staffEmails'>> = {}) {
  return await t.run((ctx) =>
    ctx.db.insert('staffEmails', {
      kind: 'supportTicket' as const,
      sentAt,
      recipients: 1,
      accepted: 1,
      keepUntil: sentAt + 35 * DAY,
      ...over,
    }),
  );
}

describe('staffMail', () => {
  test('the 30 days ending with the asked one, newest first, every field a count or a kind', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedMail(t, TODAY - 29 * DAY - 1); // a millisecond before the window
    const first = await seedMail(t, TODAY - 29 * DAY, {
      kind: 'seasonWatch',
      ref: 'winter',
      sentTo: 'staff',
    });
    const test1 = await seedMail(t, NOW - MINUTE, {
      kind: 'test',
      recipients: 1,
      accepted: 0,
      pushes: 2,
      pushesOk: 1,
      pending: true,
    });
    await seedMail(t, TODAY + DAY); // the next day's mail: past the window's end
    const view = await admin.as.query(api.machineryNotifications.staffMail, { day: TODAY });
    expect(view.more).toBe(false);
    expect(view.mail).toEqual([
      {
        id: test1,
        kind: 'test',
        sentAt: NOW - MINUTE,
        recipients: 1,
        accepted: 0,
        ref: null,
        sentTo: null,
        pushes: 2,
        pushesOk: 1,
        pending: true,
      },
      {
        id: first,
        kind: 'seasonWatch',
        sentAt: TODAY - 29 * DAY,
        recipients: 1,
        accepted: 1,
        ref: 'winter',
        sentTo: 'staff',
        pushes: null,
        pushesOk: null,
        pending: false,
      },
    ]);
  });

  test("a later day's mail never takes a place in an earlier window", async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const yesterday = await seedMail(t, TODAY - DAY + 60 * MINUTE);
    for (let i = 0; i < STAFF_MAIL_LISTED + 2; i++) await seedMail(t, NOW - i * MINUTE);
    const view = await admin.as.query(api.machineryNotifications.staffMail, { day: TODAY - DAY });
    expect(view).toEqual({ mail: [expect.objectContaining({ id: yesterday })], more: false });
  });

  test('lists to its cap and says there were more', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    for (let i = 0; i < STAFF_MAIL_LISTED + 2; i++) await seedMail(t, NOW - i * MINUTE);
    const view = await admin.as.query(api.machineryNotifications.staffMail, { day: TODAY });
    expect(view.more).toBe(true);
    expect(view.mail).toHaveLength(STAFF_MAIL_LISTED);
    expect(view.mail[0]?.sentAt).toBe(NOW);
    expect(view.mail.at(-1)?.sentAt).toBe(NOW - (STAFF_MAIL_LISTED - 1) * MINUTE);
  });
});

describe('staffMailRecord', () => {
  test('any kept record by its id, outside the list’s 30 days; an id that isn’t one, or gone, is null', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const old = await seedMail(t, TODAY - 33 * DAY, { kind: 'seasonWatch', ref: 'winter' });
    const listed = await admin.as.query(api.machineryNotifications.staffMail, { day: TODAY });
    expect(listed.mail.map((row) => row.id)).not.toContain(old);
    expect(
      await admin.as.query(api.machineryNotifications.staffMailRecord, { id: old }),
    ).toMatchObject({ id: old, kind: 'seasonWatch', sentAt: TODAY - 33 * DAY, ref: 'winter' });
    expect(
      await admin.as.query(api.machineryNotifications.staffMailRecord, { id: 'not-an-id' }),
    ).toBeNull();
    await t.run((ctx) => ctx.db.delete(old));
    expect(
      await admin.as.query(api.machineryNotifications.staffMailRecord, { id: old }),
    ).toBeNull();
  });
});

// ── Send a test to me ───────────────────────────────────────────────────────────────────────────

const scheduled = (t: T) => t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());

describe('sendTest', () => {
  test('an accepted press: one audit row, one pending record, deliverTest scheduled', async () => {
    const t = harness();
    const me = await seedPerson(t, 'founder', 'admin', { email: 'founder@example.test' });
    await seedToken(t, me.id, 'ExponentPushToken[mine-1]');
    await seedToken(t, me.id, 'ExponentPushToken[mine-2]');
    await seedToken(t, me.id, 'ExponentPushToken[mine-dead]', true);

    const { actionId, mailId } = await me.as.mutation(api.machineryNotifications.sendTest, {});

    const audit = await t.run((ctx) => ctx.db.query('moderationActions').collect());
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      _id: actionId,
      actorId: me.id,
      action: 'send_test_notification',
      targetType: 'user',
      targetId: me.id,
      metadata: { pushes: 2, email: true },
    });
    expect(JSON.stringify(audit[0])).not.toContain('example.test');
    expect(JSON.stringify(audit[0])).not.toContain('ExponentPushToken');

    const mail = await t.run((ctx) => ctx.db.query('staffEmails').collect());
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({
      _id: mailId,
      kind: 'test',
      recipients: 1,
      accepted: 0,
      pushes: 2,
      pushesOk: 0,
      pending: true,
      // The presser by id only, for the one-a-minute rule (never returned by `staffMail`).
      pressedBy: me.id,
    });
    expect(mail[0]?.ref).toBeUndefined();
    expect(mail[0]?.sentAt).toBe(audit[0]?.createdAt);

    const jobs = await scheduled(t);
    expect(jobs.map((j) => [j.name, j.args])).toEqual([
      ['machineryNotifications:deliverTest', [{ mailId, userId: me.id }]],
      ['machineryNotifications:abandonTest', [{ mailId }]],
    ]);
    // The fallback that clears `pending` runs only past the action limit.
    expect(jobs[1]?.scheduledTime).toBe((mail[0]?.sentAt ?? NOW) + CRON_KILLED_AFTER_MS);
    // Nothing reached a provider at the press.
    expect(pushed).toEqual([]);
    expect(mailed).toEqual([]);
  });

  test('refused within a minute of the presser’s own last press: at 59 s refused, at 60 s allowed', async () => {
    const t = harness();
    const me = await seedPerson(t, 'founder', 'admin', { email: 'founder@example.test' });
    const { mailId } = await me.as.mutation(api.machineryNotifications.sendTest, {});
    const pressedAt = (await t.run((ctx) => ctx.db.get(mailId)))?.sentAt ?? NOW;

    vi.setSystemTime(pressedAt + TEST_SEND_COOLDOWN_MS - 1000);
    await expect(me.as.mutation(api.machineryNotifications.sendTest, {})).rejects.toThrow(
      TEST_SENT_RECENTLY,
    );
    expect(await t.run((ctx) => ctx.db.query('staffEmails').collect())).toHaveLength(1);

    vi.setSystemTime(pressedAt + TEST_SEND_COOLDOWN_MS);
    await me.as.mutation(api.machineryNotifications.sendTest, {});
    expect(await t.run((ctx) => ctx.db.query('staffEmails').collect())).toHaveLength(2);
    expect(await t.run((ctx) => ctx.db.query('moderationActions').collect())).toHaveLength(2);
  });

  test('another admin’s press never refuses yours, and yours still refuses you (per presser)', async () => {
    const t = harness();
    const me = await seedPerson(t, 'founder', 'admin', { email: 'founder@example.test' });
    const other = await seedPerson(t, 'other', 'admin', { email: 'other@example.test' });
    // Staff mail of every other kind in the same minute is no press of anyone's.
    await t.run((ctx) =>
      ctx.db.insert('staffEmails', {
        kind: 'supportTicket',
        sentAt: NOW,
        recipients: 1,
        accepted: 1,
        keepUntil: NOW + 35 * DAY,
      }),
    );
    await other.as.mutation(api.machineryNotifications.sendTest, {});
    vi.setSystemTime(NOW + 1000);
    const mine = await me.as.mutation(api.machineryNotifications.sendTest, {});
    vi.setSystemTime(NOW + 2000);
    await expect(me.as.mutation(api.machineryNotifications.sendTest, {})).rejects.toThrow(
      TEST_SENT_RECENTLY,
    );
    await expect(other.as.mutation(api.machineryNotifications.sendTest, {})).rejects.toThrow(
      TEST_SENT_RECENTLY,
    );
    const tests = await t.run((ctx) =>
      ctx.db
        .query('staffEmails')
        .withIndex('by_kind_sent', (q) => q.eq('kind', 'test'))
        .collect(),
    );
    expect(tests.map((r) => r.pressedBy)).toEqual([other.id, me.id]);
    // The presser never reaches the page: `staffMail` answers counts and kinds only.
    const view = await me.as.query(api.machineryNotifications.staffMail, { day: TODAY });
    const drawn = view.mail.find((m) => m.id === mine.mailId);
    expect(drawn).toBeDefined();
    expect(Object.keys(drawn ?? {})).not.toContain('pressedBy');
    expect(JSON.stringify(view)).not.toContain(me.id);
    expect(JSON.stringify(view)).not.toContain(other.id);
  });

  test('refused when the presser has no live phone and no address', async () => {
    const t = harness();
    const me = await seedPerson(t, 'founder', 'admin');
    await seedToken(t, me.id, 'ExponentPushToken[dead]', true);
    await expect(me.as.mutation(api.machineryNotifications.sendTest, {})).rejects.toThrow(
      NOWHERE_TO_SEND,
    );
    expect(await t.run((ctx) => ctx.db.query('staffEmails').collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('moderationActions').collect())).toEqual([]);
    expect(await scheduled(t)).toEqual([]);
  });

  test('a phone with no address is somewhere to send: recipients 0, one push', async () => {
    const t = harness();
    const me = await seedPerson(t, 'founder', 'admin');
    await seedToken(t, me.id, 'ExponentPushToken[mine]');
    const { mailId } = await me.as.mutation(api.machineryNotifications.sendTest, {});
    expect(await t.run((ctx) => ctx.db.get(mailId))).toMatchObject({ recipients: 0, pushes: 1 });
  });
});

describe('abandonTest', () => {
  test('a test still sending past the action limit stops reading as sending; a finished one is left', async () => {
    const t = harness();
    const me = await seedPerson(t, 'founder', 'admin', { email: 'founder@example.test' });
    const { mailId } = await me.as.mutation(api.machineryNotifications.sendTest, {});
    // Its delivery was killed before its `finally`: only the fallback runs.
    await t.mutation(internal.machineryNotifications.abandonTest, { mailId });
    const row = await t.run((ctx) => ctx.db.get(mailId));
    expect(row?.pending).toBeUndefined();
    expect(row).toMatchObject({ recipients: 1, accepted: 0, pushesOk: 0 });

    vi.setSystemTime(NOW + TEST_SEND_COOLDOWN_MS);
    const second = await me.as.mutation(api.machineryNotifications.sendTest, {});
    await t.action(internal.machineryNotifications.deliverTest, {
      mailId: second.mailId,
      userId: me.id,
    });
    const finished = await t.run((ctx) => ctx.db.get(second.mailId));
    await t.mutation(internal.machineryNotifications.abandonTest, { mailId: second.mailId });
    expect(await t.run((ctx) => ctx.db.get(second.mailId))).toEqual(finished);
  });
});

describe('deliverTest', () => {
  test("sends only to the presser's own live tokens and address, then finishes the record", async () => {
    const t = harness();
    const me = await seedPerson(t, 'founder', 'admin', { email: 'founder@example.test' });
    await seedToken(t, me.id, 'ExponentPushToken[mine-1]');
    await seedToken(t, me.id, 'ExponentPushToken[mine-2]');
    await seedToken(t, me.id, 'ExponentPushToken[mine-dead]', true);
    // Someone else entirely: their phone and address are never touched.
    const skater = await seedPerson(t, 'skater', 'member', { email: 'skater@example.test' });
    const theirs = await seedToken(t, skater.id, 'ExponentPushToken[theirs]');

    const { mailId } = await me.as.mutation(api.machineryNotifications.sendTest, {});
    await t.action(internal.machineryNotifications.deliverTest, { mailId, userId: me.id });

    expect(pushed.map((m) => m.to).sort()).toEqual([
      'ExponentPushToken[mine-1]',
      'ExponentPushToken[mine-2]',
    ]);
    for (const m of pushed) expect(m).toMatchObject(TEST_PUSH);
    expect(mailed).toEqual([expect.objectContaining({ to: 'founder@example.test' })]);
    expect(mailed[0]?.subject).toBe(testEmail('founder').subject);
    // The staff frame, naming who pressed it.
    expect(mailed[0]?.text).toContain('GLI · STAFF / TEST');
    expect(mailed[0]?.text).toMatch(/SENT BY:\s+founder/);
    expect(clerkLooked).toEqual([]);

    const row = await t.run((ctx) => ctx.db.get(mailId));
    expect(row).toMatchObject({ recipients: 1, accepted: 1, pushes: 2, pushesOk: 2 });
    expect(row?.pending).toBeUndefined();
    // One REF: on the email, on its Resend tags beside its kind, and on the record it closes.
    const ref = mailed[0]?.tags?.find((tag) => tag.name === 'ref')?.value;
    expect(ref).toMatch(EMAIL_REF_PATTERN);
    expect(mailed[0]?.tags).toEqual([
      { name: 'ref', value: ref },
      { name: 'kind', value: 'test' },
    ]);
    expect(mailed[0]?.text).toContain(`REF ${ref}`);
    expect(row?.refCode).toBe(ref);
    // Their token is untouched; receipts are scheduled for mine, with no run.
    expect((await t.run((ctx) => ctx.db.get(theirs)))?.disabledAt).toBeUndefined();
    const receipts = (await scheduled(t)).filter((j) => j.name.includes('checkPushReceipts'));
    expect(receipts).toHaveLength(1);
    const args = receipts[0]?.args[0] as { tickets: unknown[]; run?: unknown };
    expect(args.tickets).toHaveLength(2);
    expect(args.run).toBeUndefined();
  });

  test('a dead device retires its token; a failed push counts as not accepted', async () => {
    const t = harness();
    const me = await seedPerson(t, 'founder', 'admin', { email: 'founder@example.test' });
    const dead = await seedToken(t, me.id, 'ExponentPushToken[gone]');
    await seedToken(t, me.id, 'ExponentPushToken[flaky]');
    ticketFor = (token, i) =>
      token.includes('gone')
        ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } }
        : token.includes('flaky')
          ? {
              status: 'error',
              message: 'Rate exceeded for ExponentPushToken[flaky]',
              details: { error: 'MessageRateExceeded' },
            }
          : { status: 'ok', id: `ticket-${i}` };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { mailId } = await me.as.mutation(api.machineryNotifications.sendTest, {});
    await t.action(internal.machineryNotifications.deliverTest, { mailId, userId: me.id });
    expect((await t.run((ctx) => ctx.db.get(dead)))?.disabledAt).toBeGreaterThanOrEqual(NOW);
    expect(await t.run((ctx) => ctx.db.get(mailId))).toMatchObject({ pushes: 2, pushesOk: 0 });
    // The failure is logged by its class, never by Expo's message, which can name the token.
    const logged = warn.mock.calls.map((c) => c.map(String).join(' '));
    expect(logged).toContain('Test push ticket error: MessageRateExceeded');
    for (const l of logged) expect(l).not.toContain('ExponentPushToken');
    warn.mockRestore();
    expect((await scheduled(t)).filter((j) => j.name.includes('checkPushReceipts'))).toEqual([]);
  });

  test("no address on the profile: Clerk's, cached for next time", async () => {
    const t = harness();
    const me = await seedPerson(t, 'founder', 'admin');
    await seedToken(t, me.id, 'ExponentPushToken[mine]');
    clerkEmail = 'clerk@example.test';
    const { mailId } = await me.as.mutation(api.machineryNotifications.sendTest, {});
    await t.action(internal.machineryNotifications.deliverTest, { mailId, userId: me.id });
    expect(clerkLooked).toEqual(['https://api.clerk.com/v1/users/founder']);
    expect(mailed.map((m) => m.to)).toEqual(['clerk@example.test']);
    expect(await t.run((ctx) => ctx.db.get(mailId))).toMatchObject({
      recipients: 1,
      accepted: 1,
    });
    expect((await t.run((ctx) => ctx.db.get(me.id)))?.email).toBe('clerk@example.test');
  });

  test('a presser who asked to leave since the press is sent nothing; the record still closes', async () => {
    const t = harness();
    const me = await seedPerson(t, 'founder', 'admin', { email: 'founder@example.test' });
    await seedToken(t, me.id, 'ExponentPushToken[mine]');
    const { mailId } = await me.as.mutation(api.machineryNotifications.sendTest, {});
    await t.run((ctx) => ctx.db.patch(me.id, { deletionRequestedAt: NOW }));
    await t.action(internal.machineryNotifications.deliverTest, { mailId, userId: me.id });
    expect(pushed).toEqual([]);
    expect(mailed).toEqual([]);
    const row = await t.run((ctx) => ctx.db.get(mailId));
    expect(row).toMatchObject({ recipients: 0, accepted: 0, pushes: 0, pushesOk: 0 });
    expect(row?.pending).toBeUndefined();
    // No email went, so the record carries no REF.
    expect(row?.refCode).toBeUndefined();
  });

  test('finishTest keeps a REF only when it is one', async () => {
    const t = harness();
    const counts = { recipients: 1, accepted: 1, pushes: 0, pushesOk: 0 };
    const good = await seedMail(t, NOW, { kind: 'test', pending: true });
    const bad = await seedMail(t, NOW, { kind: 'test', pending: true });
    await t.mutation(internal.machineryNotifications.finishTest, {
      mailId: good,
      ...counts,
      refCode: '4C1D-90AE',
    });
    await t.mutation(internal.machineryNotifications.finishTest, {
      mailId: bad,
      ...counts,
      refCode: 'not a ref',
    });
    expect(await t.run((ctx) => ctx.db.get(good))).toMatchObject({ refCode: '4C1D-90AE' });
    const refused = await t.run((ctx) => ctx.db.get(bad));
    expect(refused?.refCode).toBeUndefined();
    expect(refused?.pending).toBeUndefined();
  });

  test('the test email names its presser, says where it came from, and carries the test footer', () => {
    expect(testEmail('Sam Rivera')).toEqual({
      subject: 'A test from Gli',
      channel: 'TEST',
      meta: ['EMAIL'],
      title: 'A test from Gli',
      blocks: [
        { kind: 'lede', text: 'If this reached you, email works.' },
        {
          kind: 'facts',
          rows: [
            { label: 'Sent by', value: 'Sam Rivera' },
            { label: 'From', value: 'Machinery › Notifications › Send test' },
          ],
        },
      ],
      footer: TEST_FOOTER,
    });
  });

  test('finishTest closes a pending test once; any other record is left alone', async () => {
    const t = harness();
    const done = await seedMail(t, NOW, { kind: 'test', pushes: 1, pushesOk: 1 });
    const alert = await seedMail(t, NOW);
    const counts = { recipients: 3, accepted: 3, pushes: 3, pushesOk: 3 };
    await t.mutation(internal.machineryNotifications.finishTest, { mailId: done, ...counts });
    await t.mutation(internal.machineryNotifications.finishTest, { mailId: alert, ...counts });
    expect(await t.run((ctx) => ctx.db.get(done))).toMatchObject({ recipients: 1, pushes: 1 });
    expect(await t.run((ctx) => ctx.db.get(alert))).toMatchObject({ recipients: 1 });
  });
});
