/**
 * **The Support lane's hourly staff email** (`lib/supportDigest`, the founder's answer of
 * 2026-12-14): the first ticket after quiet is mailed at once to every active moderator and admin; the
 * rest of the hour is one email with a count when the hour is up; a quiet hour ends the window; a
 * safety ticket is mailed at once and never counted, up to the hour's bound for the lane, past which
 * it waits for the lane email and is counted there, named first; a seeded ticket is never mailed nor
 * counted; a read that stops short always sends; an email quotes up to three tickets' excerpts, and
 * never a name or an address (D441); a lost window close heals.
 *
 * The scheduler is driven by hand ({@link runDue}): each scheduled job runs at its own time (or late,
 * when a test says so), so every window close reads the clock it would on a deployment. No test
 * reaches a provider: `fetch` is stubbed (Resend and Clerk fakes; anything else throws).
 */

import { EXCERPT_EMPTY } from '@skating/core';
import { renderHudText, SUPPORT_LANE_FOOTER, staffEmail } from '@skating/email';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { busyUntil, clearBusyUntil } from './lib/dailyThrottle';
import { glimpseBlocks } from './lib/staffAlerts';
import {
  andMoreLine,
  laneEmail,
  noteNewSupportTicket,
  SUPPORT_LANE_KEY,
  SUPPORT_LANE_PATH,
  SUPPORT_SAFETY_HELD_LOG,
  SUPPORT_SAFETY_HOUR_MS,
  SUPPORT_SAFETY_IMMEDIATE_MAX,
  SUPPORT_WINDOW_COUNT_CAP,
  SUPPORT_WINDOW_LATE_MS,
  SUPPORT_WINDOW_LOST_LOG,
  SUPPORT_WINDOW_MS,
  SUPPORT_WINDOW_STALE_LOG,
  topicLine,
} from './lib/supportDigest';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const NOW = Date.parse('2026-12-14T15:00:00Z');
const MIN = 60_000;
const HOUR = SUPPORT_WINDOW_MS;
/**
 * The harness steps its clock a millisecond a transaction, so a mutation's `Date.now()` runs a few
 * milliseconds ahead of the faked time: a job is due "at" a moment within this of it.
 */
const EPS = 500;

const PREFS = {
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

type Mail = { to: string; subject: string; text: string; html: string };
const mailed: Mail[] = [];
let clerkAddresses: Record<string, string> = {};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(NOW);
  mailed.length = 0;
  clerkAddresses = {};
  vi.stubEnv('RESEND_API_KEY', 're_test_fake');
  vi.stubEnv('RESEND_FROM_EMAIL', 'gli@example.test');
  vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_fake');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith('https://api.resend.com/')) {
        mailed.push(JSON.parse(String(init?.body)) as Mail);
        return new Response('{}', { status: 200 });
      }
      if (url.startsWith('https://api.clerk.com/v1/users/')) {
        const address = clerkAddresses[url.slice('https://api.clerk.com/v1/users/'.length)];
        if (address === undefined) return new Response('{}', { status: 404 });
        return new Response(
          JSON.stringify({
            primary_email_address_id: 'e1',
            email_addresses: [{ id: 'e1', email_address: address }],
          }),
          { status: 200 },
        );
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function person(
  t: T,
  subject: string,
  role: 'member' | 'moderator' | 'admin',
  opts: { status?: 'active' | 'suspended'; displayName?: string } = {},
) {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: opts.displayName ?? subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: opts.status ?? 'active',
      createdAt: NOW - 100 * 86_400_000,
    }),
  );
  clerkAddresses[subject] = `${subject}@example.test`;
}

/** The staff, a skater, a suspended moderator and a fake "Test-" moderator from the dev seed. */
async function world() {
  const t = harness();
  await person(t, 'user_admin', 'admin');
  await person(t, 'user_mod', 'moderator');
  await person(t, 'user_away', 'moderator', { status: 'suspended' });
  await person(t, 'seed_inbox_ada', 'moderator', { displayName: 'Ada Test-Lindqvist' });
  await person(t, 'user_skater', 'member');
  return t;
}

let filed = 0;
/** A ticket from a person of its own (the per-person hourly cap never binds). */
async function file(
  t: T,
  category: Doc<'supportTickets'>['category'],
  body = `Ticket body ${++filed}`,
  subject = `user_filer_${++filed}`,
) {
  return (await t.withIdentity({ subject }).mutation(api.support.create, {
    category,
    body,
  })) as Id<'supportTickets'>;
}

type Job = {
  _id: string;
  name: string;
  scheduledTime: number;
  args: unknown[];
};
const ran = new WeakMap<T, Set<string>>();
const jobs = async (t: T): Promise<Job[]> =>
  (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())) as Job[];

/**
 * Run every scheduled job due by `to` (within {@link EPS}), in time order, each at its own time plus `late(job)` — then
 * leave the clock at `to`. A job `lose` names is never run (a lost close).
 */
async function runDue(
  t: T,
  to: number,
  opts: { late?: (job: Job) => number; lose?: (job: Job) => boolean } = {},
) {
  const done = ran.get(t) ?? new Set<string>();
  ran.set(t, done);
  for (;;) {
    const due = (await jobs(t))
      .filter((j) => !done.has(j._id))
      .map((j) => ({ j, at: j.scheduledTime + (opts.late?.(j) ?? 0) }))
      .filter(({ at }) => at <= to + EPS)
      .sort((a, b) => a.at - b.at)[0];
    if (due === undefined) break;
    done.add(due.j._id);
    if (opts.lose?.(due.j)) continue;
    vi.setSystemTime(Math.max(due.at, Date.now()));
    const args = due.j.args[0] as never;
    if (due.j.name === 'operatorAlerts:closeSupportWindow') {
      await t.mutation(internal.operatorAlerts.closeSupportWindow, args);
    } else if (due.j.name === 'operatorAlerts:broadcastToStaff') {
      await t.action(internal.operatorAlerts.broadcastToStaff, args);
    }
  }
  vi.setSystemTime(Math.max(to, Date.now()));
}

const laneMail = () => mailed.filter((m) => m.subject.includes('new in Support'));
const laneSubjects = () => [...new Set(laneMail().map((m) => m.subject))];
const records = (t: T) => t.run((ctx) => ctx.db.query('staffEmails').collect());
const laneUntil = (t: T) => t.run((ctx) => busyUntil(ctx, SUPPORT_LANE_KEY));
/** `actual` is `expected`, give or take the harness's clock steps. */
const expectNear = (actual: number | null | undefined, expected: number) =>
  expect(Math.abs((actual ?? Number.NaN) - expected)).toBeLessThan(EPS);
const pendingCloses = async (t: T) =>
  (await jobs(t)).filter(
    (j) => j.name === 'operatorAlerts:closeSupportWindow' && !ran.get(t)?.has(j._id),
  );

describe('the first ticket after quiet', () => {
  test('is mailed at once, count 1, to each active moderator and admin and nobody else', async () => {
    const t = await world();
    await file(t, 'bug');
    await runDue(t, NOW);
    expect(laneMail().map((m) => m.to)).toEqual(
      expect.arrayContaining(['user_admin@example.test', 'user_mod@example.test']),
    );
    expect(laneMail()).toHaveLength(2);
    expect(laneSubjects()).toEqual(['1 new in Support']);
    const first = laneMail()[0] as Mail;
    expect(first.text).toContain('1 bug');
    expect(first.text).toContain(SUPPORT_LANE_PATH);
    // The seeded "Test-" moderator is not even counted as someone to tell.
    expect(await records(t)).toMatchObject([{ kind: 'supportDigest', recipients: 2, accepted: 2 }]);
    // The window is open for the hour, and its close is scheduled for its end.
    expectNear(await laneUntil(t), NOW + HOUR);
    const closes = await pendingCloses(t);
    expect(closes).toHaveLength(1);
    expectNear(closes[0]?.scheduledTime, NOW + HOUR);
  });
});

describe('a busy hour', () => {
  test('five tickets in the hour are two emails: the first, then the rest counted, opening a new window', async () => {
    const t = await world();
    await file(t, 'bug');
    for (const [i, category] of (['other', 'account', 'other', 'other'] as const).entries()) {
      await runDue(t, NOW + (i + 1) * 10 * MIN);
      await file(t, category);
    }
    await runDue(t, NOW + HOUR - MIN);
    expect(laneSubjects()).toEqual(['1 new in Support']);
    await runDue(t, NOW + HOUR);
    expect(laneSubjects()).toEqual(['1 new in Support', '4 new in Support']);
    const second = laneMail().find((m) => m.subject === '4 new in Support') as Mail;
    expect(second.text).toContain('3 other · 1 account');
    expect(second.text).toContain('Since the last email.');
    expect(await records(t)).toHaveLength(2);
    // The second email opened a new window: busy for another hour, its close scheduled.
    expectNear(await laneUntil(t), NOW + 2 * HOUR);
    const closes = await pendingCloses(t);
    expect(closes).toHaveLength(1);
    expectNear(closes[0]?.scheduledTime, NOW + 2 * HOUR);
    // A ticket in it is held for that window's close, then counted alone.
    await runDue(t, NOW + HOUR + 5 * MIN);
    await file(t, 'bug');
    await runDue(t, NOW + HOUR + 6 * MIN);
    expect(await records(t)).toHaveLength(2);
    await runDue(t, NOW + 2 * HOUR);
    expect(laneSubjects()).toEqual(['1 new in Support', '4 new in Support']);
    expect(await records(t)).toHaveLength(3);
    // Then a quiet hour ends it.
    await runDue(t, NOW + 3 * HOUR);
    expect(await records(t)).toHaveLength(3);
    expect(await laneUntil(t)).toBeNull();
  });

  test('a quiet window sends nothing and frees the lane: the next ticket is mailed at once', async () => {
    const t = await world();
    await file(t, 'bug');
    await runDue(t, NOW + HOUR);
    expect(await records(t)).toHaveLength(1);
    expect(await laneUntil(t)).toBeNull();
    expect(await pendingCloses(t)).toEqual([]);
    await runDue(t, NOW + HOUR + MIN);
    await file(t, 'account');
    await runDue(t, NOW + HOUR + MIN);
    expect(await records(t)).toHaveLength(2);
    expect(laneMail().filter((m) => m.text.includes('1 account'))).toHaveLength(2);
  });
});

describe('a safety ticket', () => {
  test('is mailed at once to every staff member while the lane is busy, with today’s content, and never counted', async () => {
    const t = await world();
    await file(t, 'bug');
    await runDue(t, NOW + 10 * MIN);
    const safetyId = await file(t, 'safety', 'The warning sign at the north launch is down');
    await runDue(t, NOW + 10 * MIN);
    const safety = mailed.filter((m) => m.subject === 'New safety ticket');
    expect(safety.map((m) => m.to).sort()).toEqual([
      'user_admin@example.test',
      'user_mod@example.test',
    ]);
    expect(safety[0]?.text).toContain('GLI · STAFF / SUPPORT · SAFETY');
    expect(safety[0]?.text).toContain('NEW SAFETY TICKET');
    // Who filed it (this filer has no profile row yet), and when, in New York; then its excerpt,
    // quoted (D441).
    expect(safety[0]?.text).toMatch(
      /From a signed-in user with no profile yet, \w{3}, \w{3} \d+, \d+:\d{2} [ap]m\./,
    );
    expect(safety[0]?.text).toContain('THEIR MESSAGE');
    expect(safety[0]?.text).toContain('The warning sign at the north launch is down');
    expect(safety[0]?.text).toContain(`/admin/inbox?item=ticket:${safetyId}`);
    expect((await records(t)).map((r) => [r.kind, r.ref ?? null])).toEqual([
      ['supportDigest', null],
      ['supportTicket', `ticket:${safetyId}`],
    ]);
    // The lane's close counts the bug that came after it, not the safety ticket.
    await runDue(t, NOW + 20 * MIN);
    await file(t, 'bug');
    await runDue(t, NOW + HOUR);
    expect(laneSubjects()).toEqual(['1 new in Support']);
    expect(laneMail()).toHaveLength(4);
  });

  test('a filer with a profile is named by their display name, never their handle', async () => {
    const t = await world();
    await person(t, 'user_sam', 'member', { displayName: 'Sam Rivera' });
    await file(t, 'safety', 'The sign is down', 'user_sam');
    await runDue(t, NOW);
    const mail = mailed.find((m) => m.subject === 'New safety ticket') as Mail;
    expect(mail.text).toContain('From Sam Rivera, ');
    expect(mail.text).not.toContain('@user_sam');
  });

  test('a safety ticket alone opens no window', async () => {
    const t = await world();
    await file(t, 'safety');
    expect(await laneUntil(t)).toBeNull();
    expect(await pendingCloses(t)).toEqual([]);
  });

  test('its excerpt is the skater’s words verbatim: escaped, never formatted', async () => {
    const t = await world();
    await file(t, 'safety', 'Sign says **thin** near `the dam` <b>keep off</b>');
    await runDue(t, NOW);
    const mail = mailed.find((m) => m.subject === 'New safety ticket') as Mail;
    expect(mail.html).toContain('Sign says **thin** near `the dam` &lt;b&gt;keep off&lt;/b&gt;');
    expect(mail.html).not.toContain('<strong>thin');
    expect(mail.html).not.toContain('<code');
    expect(mail.html).not.toContain('<b>');
    expect(mail.text).toContain('> Sign says **thin** near `the dam` <b>keep off</b>');
  });

  test('a long one is cut to 200 characters, its ellipsis included', async () => {
    const t = await world();
    await file(t, 'safety', 'x'.repeat(250));
    await runDue(t, NOW);
    const text = mailed[0]?.text ?? '';
    expect(text).toContain(`> ${'x'.repeat(199)}…`);
    expect(text).not.toContain('x'.repeat(200));
  });

  test('it leads with the filer’s name; its link and address are replaced', async () => {
    const t = await world();
    await person(t, 'user_named', 'member', { displayName: 'Kim Lake' });
    await file(
      t,
      'safety',
      'Thin ice, see https://pics.example/1 or ask kim@example.org',
      'user_named',
    );
    await runDue(t, NOW);
    const mail = mailed.find((m) => m.subject === 'New safety ticket') as Mail;
    expect(`${mail.text}${mail.html}`).not.toContain('pics.example');
    expect(`${mail.text}${mail.html}`).not.toContain('kim@');
    expect(mail.text).toMatch(/From Kim Lake, [^\n]+\. Safety tickets come to you right away\./);
    expect(mail.text).toContain('THEIR MESSAGE\n> Thin ice, see [link] or ask [address]');
    expect(mail.text).toMatch(/\/admin\/inbox\?item=ticket:\w+/);
  });
});

describe('an emailed safety ticket', () => {
  test('if one were filed, its email would lead with no sender line: no address is ever mailed', async () => {
    // Email files as `other` today, so only a direct call can reach this; the rule holds regardless.
    const t = await world();
    await t.run(async (ctx) => {
      const ticketId = await ctx.db.insert('supportTickets', {
        category: 'safety',
        body: 'Ice hut left on the bay',
        status: 'open',
        createdAt: NOW,
        origin: 'email',
        fromEmail: 'sam@example.test',
      });
      await noteNewSupportTicket(ctx, {
        ticketId,
        category: 'safety',
        createdAt: NOW,
        origin: 'email',
        body: 'Ice hut left on the bay',
      });
    });
    await runDue(t, NOW);
    const mail = mailed.find((m) => m.subject === 'New safety ticket') as Mail;
    expect(mail.text).toMatch(/By email, [^\n]+\. Safety tickets come to you right away\./);
    expect(mail.text).toContain('THEIR MESSAGE\n> Ice hut left on the bay');
    expect(`${mail.text}${mail.html}`).not.toContain('sam@');
    expect(`${mail.text}${mail.html}`).not.toContain('From ');
  });
});

describe('the bound on immediate safety emails', () => {
  const safetyMail = () => mailed.filter((m) => m.subject === 'New safety ticket');
  const ticket = (t: T, id: Id<'supportTickets'>) => t.run((ctx) => ctx.db.get(id));

  test('the tenth in the hour is mailed at once; the eleventh waits for the lane, which names it', async () => {
    const t = await world();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ids: Id<'supportTickets'>[] = [];
    for (let i = 0; i < SUPPORT_SAFETY_IMMEDIATE_MAX; i++) ids.push(await file(t, 'safety'));
    await runDue(t, NOW + MIN);
    // At the bound: every one of the ten, to both staff members.
    expect(safetyMail()).toHaveLength(SUPPORT_SAFETY_IMMEDIATE_MAX * 2);
    expect(await laneUntil(t)).toBeNull();
    for (const id of ids) expect((await ticket(t, id))?.heldForLane).toBeUndefined();

    // One past it: held, and with the lane quiet it opens a window, mailed as the lane's first.
    const held = await file(t, 'safety', 'The ice by the inlet cracked under a skater');
    await runDue(t, NOW + 2 * MIN);
    expect(safetyMail()).toHaveLength(SUPPORT_SAFETY_IMMEDIATE_MAX * 2);
    expect((await ticket(t, held))?.heldForLane).toBe(true);
    expect(laneSubjects()).toEqual(['1 new in Support']);
    expect(laneMail()[0]?.text).toContain('1 safety');
    // A held safety ticket is quoted in the lane email like any other (D441).
    expect(laneMail()[0]?.text).toContain('> The ice by the inlet cracked under a skater');
    expect(
      (console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.map((c) => c[0]),
    ).toContain(SUPPORT_SAFETY_HELD_LOG);

    // Another held one and two bugs in the window: counted at the close, safety named first.
    await file(t, 'safety');
    await file(t, 'bug');
    await file(t, 'bug');
    await runDue(t, NOW + HOUR + 2 * MIN);
    expect(laneSubjects()).toEqual(['1 new in Support', '3 new in Support']);
    const window = laneMail().find((m) => m.subject === '3 new in Support') as Mail;
    expect(window.text).toContain('1 safety · 2 bug');
    expect(safetyMail()).toHaveLength(SUPPORT_SAFETY_IMMEDIATE_MAX * 2);
  });

  test('the bound is a rolling hour: once the ten have aged out, a safety ticket is mailed at once again', async () => {
    const t = await world();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (let i = 0; i < SUPPORT_SAFETY_IMMEDIATE_MAX; i++) await file(t, 'safety');
    await runDue(t, NOW + SUPPORT_SAFETY_HOUR_MS - MIN);
    const stillHeld = await file(t, 'safety');
    expect((await t.run((ctx) => ctx.db.get(stillHeld)))?.heldForLane).toBe(true);
    await runDue(t, NOW + SUPPORT_SAFETY_HOUR_MS + MIN);
    const mailedAgain = await file(t, 'safety');
    expect((await t.run((ctx) => ctx.db.get(mailedAgain)))?.heldForLane).toBeUndefined();
    await runDue(t, NOW + SUPPORT_SAFETY_HOUR_MS + MIN);
    expect(safetyMail()).toHaveLength((SUPPORT_SAFETY_IMMEDIATE_MAX + 1) * 2);
  });

  test('a mailed safety ticket counts whatever its status: one picked up or resolved inside the hour still fills the bound', async () => {
    const t = await world();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ids: Id<'supportTickets'>[] = [];
    for (let i = 0; i < SUPPORT_SAFETY_IMMEDIATE_MAX; i++) ids.push(await file(t, 'safety'));
    await runDue(t, NOW + MIN);
    // Staff answered most of them at once: none of the ten is open any more but one.
    await t.run(async (ctx) => {
      for (const [i, id] of ids.entries()) {
        if (i === 0) continue;
        await ctx.db.patch(id, i % 2 === 0 ? { status: 'in_progress' } : { status: 'resolved' });
      }
    });
    const next = await file(t, 'safety');
    expect((await ticket(t, next))?.heldForLane).toBe(true);
    await runDue(t, NOW + 2 * MIN);
    expect(safetyMail()).toHaveLength(SUPPORT_SAFETY_IMMEDIATE_MAX * 2);
  });

  test('a bound read that fills before it can tell holds the ticket: fifty held in the hour, fewer than ten mailed', async () => {
    const t = await world();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const few = 3;
    for (let i = 0; i < few; i++) await file(t, 'safety');
    await runDue(t, NOW + MIN);
    // A flood the bound held earlier in the hour (written as held, as the bound writes them).
    const first = await file(t, 'bug');
    await t.run(async (ctx) => {
      const row = await ctx.db.get(first);
      if (row === null) throw new Error('no ticket');
      const { _id, _creationTime, ...rest } = row;
      for (let i = 0; i < SUPPORT_SAFETY_IMMEDIATE_MAX * 5 - few; i++) {
        await ctx.db.insert('supportTickets', {
          ...rest,
          category: 'safety',
          heldForLane: true,
          clerkUserId: `user_flood_${i}`,
        });
      }
    });
    const next = await file(t, 'safety');
    expect((await ticket(t, next))?.heldForLane).toBe(true);
    await runDue(t, NOW + 2 * MIN);
    expect(safetyMail()).toHaveLength(few * 2);
  });

  test('a seeded safety ticket neither mails nor counts toward the bound', async () => {
    const t = await world();
    for (let i = 0; i < SUPPORT_SAFETY_IMMEDIATE_MAX; i++) {
      await file(t, 'safety', 'seeded safety', `seed_inbox_s${i}`);
    }
    expect(await jobs(t)).toEqual([]);
    const real = await file(t, 'safety');
    await runDue(t, NOW + MIN);
    expect(safetyMail()).toHaveLength(2);
    expect((await t.run((ctx) => ctx.db.get(real)))?.heldForLane).toBeUndefined();
  });
});

describe('a seeded person’s ticket', () => {
  test('sends nothing, opens nothing, and is not counted in an open window', async () => {
    const t = await world();
    await file(t, 'bug', 'seeded', 'seed_inbox_ben');
    expect(await jobs(t)).toEqual([]);
    expect(await laneUntil(t)).toBeNull();
    await file(t, 'bug');
    await runDue(t, NOW + 10 * MIN);
    await file(t, 'account', 'seeded again', 'seed_inbox_cleo');
    await file(t, 'safety', 'seeded safety', 'seed_inbox_dev');
    await runDue(t, NOW + HOUR);
    // The window held only seeded tickets: it ends quiet.
    expect(laneSubjects()).toEqual(['1 new in Support']);
    expect(await records(t)).toHaveLength(1);
    // And no seeded words reach any email.
    for (const m of mailed) expect(`${m.text}${m.html}`).not.toContain('seeded');
    expect(await laneUntil(t)).toBeNull();
  });
});

describe('a ticket being erased', () => {
  test("is not counted at its window's close, and its words are never quoted to staff", async () => {
    const t = await world();
    await file(t, 'bug', 'Opening ticket');
    await runDue(t, NOW + 5 * MIN);
    const erasing = await file(t, 'other', 'Purple elephant being erased', 'user_erased');
    await runDue(t, NOW + 10 * MIN);
    await file(t, 'account', 'Kept in the count', 'user_kept');
    // An admin pressed Erase on it inside the window; its passes haven't reached it yet.
    await t.run((ctx) => ctx.db.patch(erasing, { erasingAt: Date.now() }));
    await runDue(t, NOW + HOUR);
    expect(laneSubjects()).toEqual(['1 new in Support']);
    const close = laneMail()
      .filter((m) => m.subject === '1 new in Support')
      .at(-1) as Mail;
    expect(close.text).toContain('Since the last email.');
    expect(close.text).toContain('1 account');
    expect(close.text).toContain('> Kept in the count');
    for (const m of mailed) expect(`${m.text}${m.html}`).not.toContain('Purple elephant');
  });

  test('alone in its window, the window closes quiet', async () => {
    const t = await world();
    await file(t, 'bug', 'Opening ticket');
    await runDue(t, NOW + 5 * MIN);
    const erasing = await file(t, 'other', 'Purple elephant being erased', 'user_erased');
    await t.run((ctx) => ctx.db.patch(erasing, { erasingAt: Date.now() }));
    await runDue(t, NOW + HOUR);
    expect(await records(t)).toHaveLength(1);
    expect(await laneUntil(t)).toBeNull();
  });
});

describe('what the lane email carries', () => {
  test('the first email of a window quotes its one ticket: topic, how it came, its excerpt', async () => {
    const t = await world();
    await file(t, 'bug', 'Purple elephant on the dock', 'user_kate');
    await runDue(t, NOW);
    const first = laneMail()[0] as Mail;
    expect(first.subject).toBe('1 new in Support');
    const lines = first.text.split('\n');
    for (const line of [
      '1 NEW IN SUPPORT',
      'Anything else that comes in within the hour arrives together in one email when the hour is up.',
      'BY TOPIC:  1 bug',
      'BUG · FROM A SIGNED-IN MEMBER',
      '> Purple elephant on the dock',
      `Open support: ${process.env.WEB_APP_URL ?? ''}${SUPPORT_LANE_PATH}`,
    ]) {
      expect(lines).toContain(line);
    }
    expect(first.html).toContain('BUG · FROM A SIGNED-IN MEMBER</p>');
    expect(first.html).toContain('>Purple elephant on the dock</p>');
  });

  test('a window close with five tickets quotes the first three by filing time, then "And 2 more."', async () => {
    const t = await world();
    await file(t, 'bug', 'Opening ticket');
    const bodies = ['First held', 'Second held', 'Third held', 'Fourth held', 'Fifth held'];
    for (const [i, body] of bodies.entries()) {
      await runDue(t, NOW + (i + 1) * 5 * MIN);
      await file(t, i === 1 ? 'account' : 'other', body, `user_held_${i}`);
    }
    await runDue(t, NOW + HOUR);
    const close = laneMail().find((m) => m.subject === '5 new in Support') as Mail;
    const text = close.text;
    expect(text).toContain('4 other · 1 account');
    const at = (w: string) => text.indexOf(w);
    expect(at('Since the last email.')).toBeLessThan(at('OTHER · FROM A SIGNED-IN MEMBER'));
    expect(at('OTHER · FROM A SIGNED-IN MEMBER')).toBeLessThan(at('> First held'));
    expect(at('> First held')).toBeLessThan(at('ACCOUNT · FROM A SIGNED-IN MEMBER'));
    expect(at('> Second held')).toBeLessThan(at('> Third held'));
    expect(at('> Third held')).toBeLessThan(at('And 2 more.'));
    for (const unseen of ['Opening ticket', 'Fourth held', 'Fifth held']) {
      expect(`${text}${close.html}`).not.toContain(unseen);
    }
    expect(close.html.match(/FROM A SIGNED-IN MEMBER<\/p>/g)).toHaveLength(3);
    for (const who of ['user_held', 'user_admin', 'user_mod']) {
      expect(`${text}${close.html}`).not.toContain(who);
    }
    expect(`${close.subject}\n${text}`).not.toContain('@');
  });

  test('an excerpt is cleaned in the mutation: the scheduled email carries cleaned text only', async () => {
    const t = await world();
    await file(t, 'other', `Reach me: sam@example.test ${'long words '.repeat(40)}`);
    const [job] = (await jobs(t)).filter((j) => j.name === 'operatorAlerts:broadcastToStaff');
    const args = JSON.stringify(job?.args);
    expect(args).not.toContain('sam@example.test');
    expect(args).toContain('Reach me: [address] long words');
    expect(args).toContain('…');
  });

  test('past the cap it says 200+ with the topics it counted', async () => {
    const t = await world();
    await file(t, 'bug');
    await t.run(async (ctx) => {
      for (let i = 0; i < SUPPORT_WINDOW_COUNT_CAP + 5; i++) {
        await ctx.db.insert('supportTickets', {
          clerkUserId: `user_bulk_${i}`,
          category: 'other',
          body: 'bulk',
          status: 'open',
          createdAt: NOW + 1_000 + i,
        });
      }
    });
    await runDue(t, NOW + HOUR);
    expect(laneSubjects()).toEqual(['1 new in Support', '200+ new in Support']);
    const capped = laneMail().find((m) => m.subject.startsWith('200+')) as Mail;
    expect(capped.text).toContain('More than this email counted.');
    expect(capped.text).toContain('200 other');
  });

  /** Rows the close reads but does not count: seeded tickets, from `from` on. */
  const seededRows = (t: T, n: number, at: number) =>
    t.run(async (ctx) => {
      for (let i = 0; i < n; i++) {
        await ctx.db.insert('supportTickets', {
          clerkUserId: `seed_inbox_bulk_${i}`,
          category: 'other',
          body: 'seeded bulk',
          status: 'open',
          createdAt: at + i,
        });
      }
    });

  test('a read filled with rows it does not count still sends, and opens the next window', async () => {
    const t = await world();
    await file(t, 'bug');
    // The read takes the cap, the announced ticket and one more: every row it reads is seeded.
    await seededRows(t, SUPPORT_WINDOW_COUNT_CAP + 5, NOW + 1_000);
    // A real ticket past every seeded row: the read stops short of it.
    await runDue(t, NOW + 10 * MIN);
    await t.withIdentity({ subject: 'user_late' }).mutation(api.support.create, {
      category: 'bug',
      body: 'Past the read',
    });
    await runDue(t, NOW + HOUR);
    expect(laneSubjects()).toEqual([
      '1 new in Support',
      'More new in Support than this email counted',
    ]);
    const more = laneMail().find((m) => m.subject.startsWith('More')) as Mail;
    expect(more.text).toContain('The lane has them all.');
    expect(more.text).toContain('Since the last email.');
    // Not quiet: the lane stays held and the next window's close is due.
    expectNear(await laneUntil(t), NOW + 2 * HOUR);
    expect(await pendingCloses(t)).toHaveLength(1);
  });

  test('a read partly filled with seeded rows says N+ with what it counted', async () => {
    const t = await world();
    await file(t, 'bug');
    await runDue(t, NOW + MIN);
    for (let i = 0; i < 3; i++) await file(t, 'account');
    await seededRows(t, SUPPORT_WINDOW_COUNT_CAP, NOW + 2 * MIN);
    await runDue(t, NOW + HOUR);
    expect(laneSubjects()).toEqual(['1 new in Support', '3+ new in Support']);
    const partial = laneMail().find((m) => m.subject === '3+ new in Support') as Mail;
    expect(partial.text).toContain('3 account');
    expect(partial.text).toContain('More than this email counted.');
  });
});

describe('a window close that is late or lost', () => {
  test('a late close inside the grace still counts a ticket that came after the window’s end', async () => {
    const t = await world();
    await file(t, 'bug');
    const late = (j: Job) => (j.name === 'operatorAlerts:closeSupportWindow' ? 5 * MIN : 0);
    await runDue(t, NOW + HOUR + 2 * MIN, { late });
    await file(t, 'account');
    await runDue(t, NOW + HOUR + 6 * MIN, { late });
    expect(laneSubjects()).toEqual(['1 new in Support']);
    expect(laneMail().filter((m) => m.text.includes('1 account'))).toHaveLength(2);
    expectNear(await laneUntil(t), NOW + 2 * HOUR + 5 * MIN);
  });

  test('a lost close heals: past the grace the next ticket opens a fresh window', async () => {
    const t = await world();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await file(t, 'bug');
    const lose = (j: Job) => j.name === 'operatorAlerts:closeSupportWindow';
    await runDue(t, NOW + 30 * MIN, { lose });
    await file(t, 'other');
    // Still inside the grace past the window's end: held, waiting on the close that is due.
    await runDue(t, NOW + HOUR + SUPPORT_WINDOW_LATE_MS - MIN, { lose });
    await file(t, 'other');
    expect(await records(t)).toHaveLength(1);
    // Past it: the lane heals, and the ticket is mailed at once.
    await runDue(t, NOW + HOUR + SUPPORT_WINDOW_LATE_MS + MIN);
    await file(t, 'account');
    await runDue(t, NOW + HOUR + SUPPORT_WINDOW_LATE_MS + MIN);
    expect(await records(t)).toHaveLength(2);
    expect(warn.mock.calls.map((c) => c[0])).toContain(SUPPORT_WINDOW_LOST_LOG);
    expectNear(await laneUntil(t), NOW + 2 * HOUR + SUPPORT_WINDOW_LATE_MS + MIN);
  });

  test('a close that runs after a newer window opened does nothing', async () => {
    const t = await world();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await file(t, 'bug');
    const [first] = await pendingCloses(t);
    // Its close never ran in time; the lane healed and a new window opened.
    const healed = NOW + HOUR + SUPPORT_WINDOW_LATE_MS + MIN;
    await runDue(t, healed, { lose: (j) => j._id === first?._id });
    await file(t, 'account');
    await file(t, 'other');
    await runDue(t, healed);
    const before = { jobs: (await jobs(t)).length, records: await records(t) };
    // Now the old close arrives.
    const out = await t.mutation(
      internal.operatorAlerts.closeSupportWindow,
      first?.args[0] as never,
    );
    expect(out).toBe('stale');
    expect(warn.mock.calls.map((c) => c[0])).toContain(SUPPORT_WINDOW_STALE_LOG);
    expect((await jobs(t)).length).toBe(before.jobs);
    expect(await records(t)).toEqual(before.records);
    expectNear(await laneUntil(t), healed + HOUR);
  });
});

describe('the words', () => {
  test('topics: safety first, then most first, then by name; a zero is left out', () => {
    expect(topicLine({ other: 1, feedback: 2, account: 1 } as never)).toBe(
      '2 feedback · 1 account · 1 other',
    );
    expect(topicLine({ bug: 0, account: 3 })).toBe('3 account');
    expect(topicLine({ bug: 3, safety: 1 })).toBe('1 safety · 3 bug');
    expect(topicLine({ safety: 3, bug: 1 })).toBe('3 safety · 1 bug');
  });

  const HOLD =
    'Anything else that comes in within the hour arrives together in one email when the hour is up.';
  /** Every word the email says, as its plain-text part renders it. */
  const textOf = (email: ReturnType<typeof laneEmail>) =>
    renderHudText({
      ...staffEmail(email, { stamp: 'STAMP', webAppUrl: 'https://app.example' }),
      ref: 'REF',
    });
  const bug = { category: 'bug' as const, origin: 'member' as const, excerpt: 'It froze' };
  const mailedIn = { category: 'other' as const, origin: 'email' as const, excerpt: 'Hi there' };

  test('the first email, a window’s email, and a capped one', () => {
    const frame = {
      channel: 'SUPPORT · HOURLY',
      meta: ['AT MOST HOURLY'],
      button: { label: 'Open support', path: SUPPORT_LANE_PATH },
      footer: SUPPORT_LANE_FOOTER,
    };
    expect(laneEmail({ count: 1, more: false, topics: { bug: 1 }, tickets: [bug] }, true)).toEqual({
      ...frame,
      subject: '1 new in Support',
      title: '1 new in Support',
      blocks: [
        { kind: 'lede', text: HOLD },
        { kind: 'facts', rows: [{ label: 'By topic', value: '1 bug' }] },
        { kind: 'quote', label: 'BUG · FROM A SIGNED-IN MEMBER', text: 'It froze' },
      ],
    });
    // A window's email says since when, at the time the last one went (New York's clock).
    const since = Date.parse('2026-12-10T15:05:00Z');
    expect(
      laneEmail(
        { count: 3, more: false, topics: { bug: 2, other: 1 }, tickets: [bug, mailedIn, bug] },
        false,
        since,
      ),
    ).toEqual({
      ...frame,
      subject: '3 new in Support',
      title: '3 new in Support',
      blocks: [
        { kind: 'lede', text: `Since the last email. ${HOLD}` },
        {
          kind: 'facts',
          rows: [
            { label: 'By topic', value: '2 bug · 1 other' },
            { label: 'Since', value: 'The last email, at 10:05 am' },
          ],
        },
        { kind: 'quote', label: 'BUG · FROM A SIGNED-IN MEMBER', text: 'It froze' },
        { kind: 'quote', label: 'OTHER · BY EMAIL', text: 'Hi there' },
        { kind: 'quote', label: 'BUG · FROM A SIGNED-IN MEMBER', text: 'It froze' },
      ],
    });
    // The first email of a window has no "Since", even when handed a time.
    expect(
      laneEmail({ count: 1, more: false, topics: { bug: 1 }, tickets: [] }, true, since).blocks[1],
    ).toEqual({ kind: 'facts', rows: [{ label: 'By topic', value: '1 bug' }] });
    expect(
      laneEmail({ count: 202, more: true, topics: { bug: 202 }, tickets: [] }, false).subject,
    ).toBe('200+ new in Support');
    expect(
      laneEmail({ count: 150, more: true, topics: { bug: 150 }, tickets: [bug, bug, bug] }, false),
    ).toEqual({
      ...frame,
      subject: '150+ new in Support',
      title: '150+ new in Support',
      blocks: [
        {
          kind: 'lede',
          text: `Since the last email. More than this email counted. The lane has them all. ${HOLD}`,
        },
        { kind: 'facts', rows: [{ label: 'By topic', value: '150 bug' }] },
        { kind: 'quote', label: 'BUG · FROM A SIGNED-IN MEMBER', text: 'It froze' },
        { kind: 'quote', label: 'BUG · FROM A SIGNED-IN MEMBER', text: 'It froze' },
        { kind: 'quote', label: 'BUG · FROM A SIGNED-IN MEMBER', text: 'It froze' },
        { kind: 'paragraph', text: 'And 147+ more.' },
      ],
    });
    // Having counted none, it names no topic: with no "Since" either, the facts block is left out.
    expect(laneEmail({ count: 0, more: true, topics: {}, tickets: [bug] }, false)).toEqual({
      ...frame,
      subject: 'More new in Support than this email counted',
      title: 'More new in Support than this email counted',
      blocks: [{ kind: 'lede', text: `Since the last email. The lane has them all. ${HOLD}` }],
    });
  });

  test('a ticket with no words left is said in our voice, not quoted; the rest is counted plainly', () => {
    expect(glimpseBlocks({ ...mailedIn, excerpt: EXCERPT_EMPTY })).toEqual([
      { kind: 'paragraph', text: `Other · by email. ${EXCERPT_EMPTY}` },
    ]);
    // A safety ticket's glimpse is on the safety rule.
    expect(glimpseBlocks({ ...bug, category: 'safety' })).toEqual([
      {
        kind: 'quote',
        label: 'SAFETY · FROM A SIGNED-IN MEMBER',
        text: 'It froze',
        rule: 'safety',
      },
    ]);
    expect(andMoreLine(2, false)).toBe('And 2 more.');
    expect(andMoreLine(197, true)).toBe('And 197+ more.');
    // Fewer glimpses than counted, and none past the count.
    expect(
      textOf(laneEmail({ count: 2, more: false, topics: { bug: 2 }, tickets: [bug] }, false)),
    ).toContain('And 1 more.');
    expect(
      laneEmail(
        { count: 1, more: false, topics: { bug: 1 }, tickets: [bug, bug] },
        true,
      ).blocks.filter((b) => b.kind === 'quote'),
    ).toHaveLength(1);
  });

  test('the whole email, as a mail program shows it', () => {
    const email = laneEmail(
      {
        count: 5,
        more: false,
        topics: { other: 3, bug: 1, account: 1 },
        tickets: [
          bug,
          { ...mailedIn, excerpt: 'Reach me at [address], my photos are at [link]' },
          { category: 'account', origin: 'member', excerpt: EXCERPT_EMPTY },
        ],
      },
      false,
    );
    const text = textOf(email);
    for (const words of [
      '5 NEW IN SUPPORT',
      '3 other · 1 account · 1 bug',
      'BUG · FROM A SIGNED-IN MEMBER',
      'It froze',
      'OTHER · BY EMAIL',
      'Reach me at [address], my photos are at [link]',
      'Account · from a signed-in member. No text to quote.',
      'And 2 more.',
      `https://app.example${SUPPORT_LANE_PATH}`,
    ]) {
      expect(text).toContain(words);
    }
    // In the order the email gives them: the topics, the tickets by filing time, then the rest.
    const order = ['3 other', 'It froze', '[address]', 'No text to quote.', 'And 2 more.'].map(
      (w) => text.indexOf(w),
    );
    expect(order).toEqual([...order].sort((x, y) => x - y));
  });

  test('nothing says the ice is safe', () => {
    const all = JSON.stringify([
      laneEmail({ count: 1, more: false, topics: { bug: 1 }, tickets: [bug] }, true),
      laneEmail({ count: 9, more: true, topics: {}, tickets: [bug, mailedIn] }, false),
      laneEmail({ count: 0, more: true, topics: {}, tickets: [] }, false),
      laneEmail({ count: 3, more: false, topics: { safety: 2, bug: 1 }, tickets: [] }, false),
      glimpseBlocks({ ...bug, category: 'safety' }),
      glimpseBlocks({ ...mailedIn, excerpt: EXCERPT_EMPTY }),
      andMoreLine(4, true),
    ]);
    expect(all).not.toMatch(/\b(safe|skateable|good to go|ice)\b/i);
  });
});

describe('the throttle helper', () => {
  test('clearing a key that was never busy writes nothing', async () => {
    const t = harness();
    await t.run((ctx) => clearBusyUntil(ctx, 'never-busy'));
    expect(await t.run((ctx) => ctx.db.query('dailyThrottle').collect())).toEqual([]);
  });
});
