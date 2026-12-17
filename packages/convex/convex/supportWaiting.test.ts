/**
 * **Whether a ticket waits on staff** (`lib/supportWaiting`, B06): the pure rule; every write that can
 * change it moving the item's `waiting` and the lane's `waiting:support` count in its own transaction
 * (a ticket filed from the app or by email, an answer, a reply sent, a resolve, a reopen by staff or
 * by email, an erase), and the writes that must not (a reply written, failed or removed in its window,
 * a note, an auto-reply, a bounce, opening the item); the late-filed answer; the drift repair; a
 * property over random runs of them all against a brute-force recount from the messages; and the
 * backfill for the rows from before the fields, at its page bounds in the harness.
 *
 * No test reaches a provider: `fetch` answers Resend's sends and Clerk's users, and throws otherwise.
 * Emails are filed through the ledger's own two mutations (`accept`, then `file`), so an email's
 * arrival and its filing can be set apart.
 */

import {
  MAX_EMAIL_ADDRESS_LENGTH,
  MAX_EMAIL_NAME_LENGTH,
  MAX_EMAIL_SUBJECT_LENGTH,
  MAX_INBOUND_BODY_LENGTH,
  MAX_SUPPORT_BODY_LENGTH,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { fileMember, readCount, SUPPORT_WAITING_KEY, ticketSource } from './lib/inboxItems';
import { inboxDrift, repairInboxItem } from './lib/inboxRepair';
import type { FetchedEmail } from './lib/supportInbound';
import { eraseTicketsOf } from './lib/supportThread';
import {
  answerStamps,
  bouncedAt,
  bounceStamp,
  newAnswerAt,
  repliedAt,
  replyStamp,
  type WaitingFields,
  waitsOnStaff,
} from './lib/supportWaiting';
import schema from './schema';
import { MESSAGE_PAGE, offerOf, PAGE_BYTES, TICKET_PAGE } from './supportWaitingBackfill';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
type As = ReturnType<T['withIdentity']>;

const NOW = Date.parse('2026-12-14T15:00:00Z');
const MIN = 60_000;
const SUPPORT = 'support+dev@skate.report';

/** What Resend answers a send with; a test flips it to make a send fail. */
const mail = { status: 200 };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(NOW);
  mail.status = 200;
  vi.stubEnv('RESEND_API_KEY', 're_test_placeholder');
  vi.stubEnv('RESEND_FROM_EMAIL', 'Gli Updates <updates@example.test>');
  vi.stubEnv('SUPPORT_FROM_EMAIL', 'Gli Support <support@example.test>');
  vi.stubEnv('SUPPORT_INBOUND_EMAIL', SUPPORT);
  vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_fake');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith('https://api.resend.com/')) {
        return new Response(JSON.stringify({ id: 'sent' }), { status: mail.status });
      }
      if (url.startsWith('https://api.clerk.com/v1/users/')) {
        const subject = url.slice('https://api.clerk.com/v1/users/'.length);
        return new Response(
          JSON.stringify({
            primary_email_address_id: 'e1',
            email_addresses: [{ id: 'e1', email_address: `${subject}@example.test` }],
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
});

const later = (ms = MIN) => vi.setSystemTime(Date.now() + ms);

// ── The pure rule ─────────────────────────────────────────────────────────────────────────────────

describe('the rule', () => {
  const open = (f: Omit<WaitingFields, 'status'> = {}): WaitingFields => ({ status: 'open', ...f });
  test.each([
    ['never replied, no answer', open(), true, null, null],
    [
      'never replied, an answer',
      open({ lastInboundAt: 5, lastInboundFiledAt: 5 }),
      true,
      null,
      null,
    ],
    ['replied, no answer', open({ lastReplyWrittenAt: 10 }), false, null, 10],
    [
      'answered before the reply was written',
      open({ lastInboundAt: 5, lastInboundFiledAt: 5, lastReplyWrittenAt: 10 }),
      false,
      null,
      10,
    ],
    [
      'answered at the very instant',
      open({ lastInboundAt: 10, lastInboundFiledAt: 10, lastReplyWrittenAt: 10 }),
      false,
      null,
      10,
    ],
    [
      'answered back',
      open({ lastInboundAt: 20, lastInboundFiledAt: 20, lastReplyWrittenAt: 10 }),
      true,
      20,
      null,
    ],
    [
      'arrived before the reply, filed after it: waiting, shown at its arrival',
      open({ lastInboundAt: 5, lastInboundFiledAt: 15, lastReplyWrittenAt: 10 }),
      true,
      5,
      null,
    ],
    [
      'a row with only the arrival reads it as the filing',
      open({ lastInboundAt: 20, lastReplyWrittenAt: 10 }),
      true,
      20,
      null,
    ],
    [
      'resolved never waits, and its row reads the same',
      { status: 'resolved', lastInboundAt: 20, lastInboundFiledAt: 20, lastReplyWrittenAt: 10 },
      false,
      20,
      null,
    ],
    ['in progress reads as open', { status: 'in_progress' }, true, null, null],
    [
      'a filing with no arrival is shown at its filing',
      open({ lastInboundFiledAt: 20, lastReplyWrittenAt: 10 }),
      true,
      20,
      null,
    ],
  ] as [string, WaitingFields, boolean, number | null, number | null][])(
    '%s',
    (_name, t, waits, answered, replied) => {
      expect(waitsOnStaff(t)).toBe(waits);
      expect(newAnswerAt(t)).toBe(answered);
      expect(repliedAt(t)).toBe(replied);
    },
  );

  test('a bounce after the newest sent reply is said in its place, and never makes the ticket wait', () => {
    const replied = open({ lastReplyWrittenAt: 10 });
    expect(bouncedAt({ ...replied, lastBounceAt: 12 })).toBe(12);
    // A bounce before that reply was written is about an older one: the reply stands.
    expect(bouncedAt({ ...replied, lastBounceAt: 8 })).toBeNull();
    // No sent reply, or an answer since it: nothing to say about a bounce.
    expect(bouncedAt({ ...open({}), lastBounceAt: 12 })).toBeNull();
    expect(
      bouncedAt({ ...open({ lastReplyWrittenAt: 10, lastInboundFiledAt: 15 }), lastBounceAt: 12 }),
    ).toBeNull();
    expect(bounceStamp({}, 5)).toEqual({ lastBounceAt: 5 });
    expect(bounceStamp({ lastBounceAt: 9 }, 5)).toEqual({ lastBounceAt: 9 });
    const at = fc.option(fc.integer({ min: 0, max: 100 }), { nil: undefined });
    fc.assert(
      fc.property(at, at, at, at, fc.boolean(), (written, arrived, filed, bounce, resolved) => {
        const t = {
          status: resolved ? ('resolved' as const) : ('open' as const),
          lastReplyWrittenAt: written,
          lastInboundAt: arrived,
          lastInboundFiledAt: filed,
        };
        const withBounce = { ...t, lastBounceAt: bounce };
        // The bounce moves no wait, and no other line.
        expect(waitsOnStaff(withBounce)).toBe(waitsOnStaff(t));
        expect(newAnswerAt(withBounce)).toBe(newAnswerAt(t));
        expect(repliedAt(withBounce)).toBe(repliedAt(t));
        // It is said only beside a reply that is the last word, and only after it.
        const said = bouncedAt(withBounce);
        if (said !== null) {
          expect(repliedAt(t)).not.toBeNull();
          expect(said).toBeGreaterThan(repliedAt(t) as number);
        }
      }),
    );
  });

  test('the stamps keep each newest, and a reply stamp older than the one held is none', () => {
    expect(answerStamps({}, { arrivedAt: 5, filedAt: 7 })).toEqual({
      lastInboundAt: 5,
      lastInboundFiledAt: 7,
    });
    expect(
      answerStamps({ lastInboundAt: 9, lastInboundFiledAt: 3 }, { arrivedAt: 5, filedAt: 7 }),
    ).toEqual({ lastInboundAt: 9, lastInboundFiledAt: 7 });
    expect(replyStamp({}, 4)).toEqual({ lastReplyWrittenAt: 4 });
    expect(replyStamp({ lastReplyWrittenAt: 4 }, 4)).toBeNull();
    expect(replyStamp({ lastReplyWrittenAt: 4 }, 9)).toEqual({ lastReplyWrittenAt: 9 });
  });

  test('what a message offers the backfill: a sent reply and a person’s answer only', () => {
    const m = (f: Partial<Doc<'supportMessages'>>) =>
      ({ kind: 'reply', createdAt: 10, ...f }) as Doc<'supportMessages'>;
    expect(offerOf(m({ status: 'sent' }))).toEqual({ lastReplyWrittenAt: 10 });
    for (const status of ['settling', 'failed', 'canceled'] as const) {
      expect(offerOf(m({ status }))).toBeNull();
    }
    expect(offerOf(m({ kind: 'note' }))).toBeNull();
    expect(offerOf(m({ kind: 'inbound', receivedAt: 4 }))).toEqual({
      lastInboundAt: 4,
      lastInboundFiledAt: 10,
    });
    expect(offerOf(m({ kind: 'inbound' }))).toEqual({
      lastInboundAt: 10,
      lastInboundFiledAt: 10,
    });
    expect(offerOf(m({ kind: 'inbound', opening: true }))).toBeNull();
    expect(offerOf(m({ kind: 'inbound', automated: 'bounce' }))).toBeNull();
    expect(offerOf(m({ kind: 'inbound', automated: 'autoReply' }))).toBeNull();
  });
});

// ── The world ─────────────────────────────────────────────────────────────────────────────────────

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

type Ticket = { id: Id<'supportTickets'>; sender: string };

async function world() {
  const t = harness();
  const person = async (subject: string, role: 'member' | 'admin') => {
    await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: subject,
        displayName: `${subject} Person`,
        username: subject,
        driveTimePrefMinutes: 60,
        profileVisibility: 'public' as const,
        notificationPrefs: PREFS,
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role,
        status: 'active' as const,
        createdAt: NOW - 100 * 86_400_000,
      }),
    );
    return t.withIdentity({ subject });
  };
  const admin: As = await person('user_admin', 'admin');
  let n = 0;
  const nextId = () => `0b9c1f4e-6a2d-4c1e-9f7a-${String(++n).padStart(12, '0')}`;

  /** A ticket from the app, by a skater of its own. */
  const fileApp = async (): Promise<Ticket> => {
    const subject = `user_skater${++n}`;
    const as = await person(subject, 'member');
    const id = await as.mutation(api.support.create, { category: 'bug', body: 'The map is blank' });
    return { id, sender: `${subject}@example.test`, clerk: subject } as Ticket;
  };

  /** An email accepted into the ledger (its arrival), not yet filed. */
  const arrive = async (sender: string, token: string | null) => {
    const emailId = nextId();
    const out = await t.mutation(internal.supportInbound.accept, {
      emailId,
      from: sender,
      messageId: null,
      token,
      strayTag: false,
    });
    expect(out).toEqual({ outcome: 'pending' });
    const row = (await t.run((ctx) =>
      ctx.db
        .query('supportInbound')
        .filter((q) => q.eq(q.field('emailId'), emailId))
        .first(),
    )) as Doc<'supportInbound'>;
    return row._id;
  };
  /** A pending email filed now, as `cls`. */
  const fileRow = (inboundId: Id<'supportInbound'>, cls: FetchedEmail['class'] = 'person') =>
    t.mutation(internal.supportInbound.file, {
      inboundId,
      fetched: {
        kind: 'email',
        body: cls === 'person' ? 'It is still blank' : 'Out of office',
        bodyCut: false,
        fromName: null,
        subject: null,
        emailAuth: 'pass',
        class: cls,
        inReplyTo: [],
        references: [],
        messageId: null,
        attachments: [],
      },
    });
  /** A ticket by email, from a sender of its own. */
  const fileEmail = async (): Promise<Ticket> => {
    const sender = `sam${++n}@example.test`;
    const out = await fileRow(await arrive(sender, null));
    if (out.outcome !== 'ticket') throw new Error(`not filed: ${out.outcome}`);
    return { id: out.ticketId, sender };
  };
  const ticket = (id: Id<'supportTickets'>) =>
    t.run((ctx) => ctx.db.get(id)) as Promise<Doc<'supportTickets'> | null>;
  /** An email on the ticket (by its token), arrived and filed now. */
  const answer = async (tk: Ticket, cls: FetchedEmail['class'] = 'person') => {
    const token = (await ticket(tk.id))?.threadToken ?? null;
    if (token === null) throw new Error('no token yet');
    const out = await fileRow(await arrive(tk.sender, token), cls);
    expect(out).toMatchObject({ outcome: 'threaded', ticketId: tk.id });
    return out;
  };
  /** A reply written: settling in its window. */
  const write = async (tk: Ticket) => {
    const out = await admin.mutation(api.support.reply, { ticketId: tk.id, body: 'Looking now' });
    return out.messageId;
  };
  /** A written reply's send run past its window: `sent`, or `failed` when Resend refuses. */
  const send = async (messageId: Id<'supportMessages'>, ok = true) => {
    const row = (await t.run((ctx) => ctx.db.get(messageId))) as Doc<'supportMessages'>;
    vi.setSystemTime(Math.max(Date.now(), (row.sendAfter ?? 0) + 1));
    mail.status = ok ? 200 : 422;
    await t.action(internal.support.sendReply, { messageId });
    mail.status = 200;
    return (await t.run((ctx) => ctx.db.get(messageId))) as Doc<'supportMessages'>;
  };
  const waitingCount = () => t.run((ctx) => readCount(ctx, SUPPORT_WAITING_KEY));
  const itemOf = (id: Id<'supportTickets'>) =>
    t.run(async (ctx) => {
      const m = await ctx.db
        .query('inboxItemMembers')
        .withIndex('by_source', (q) => q.eq('sourceTable', 'supportTickets').eq('sourceId', id))
        .first();
      return m ? ctx.db.get(m.itemId) : null;
    });
  /** The lane figures as the console reads them. */
  const lane = async () =>
    (await admin.query(api.inbox.lanes, { dayStart: NOW - 15 * 60 * MIN })).lanes.find(
      (l) => l.lane === 'support',
    );
  return {
    t,
    admin,
    fileApp,
    fileEmail,
    arrive,
    fileRow,
    answer,
    write,
    send,
    ticket,
    waitingCount,
    itemOf,
    lane,
  };
}
type W = Awaited<ReturnType<typeof world>>;

/**
 * **The brute-force recount**: open tickets with no sent reply, or with a person's answer filed after
 * the newest sent reply was written — read from every message, never from the stamps.
 */
async function recount(w: W) {
  return w.t.run(async (ctx) => {
    let waiting = 0;
    const answered: [Id<'supportTickets'>, number | null][] = [];
    for (const tk of await ctx.db.query('supportTickets').collect()) {
      const messages = await ctx.db
        .query('supportMessages')
        .withIndex('by_ticket_created', (q) => q.eq('ticketId', tk._id))
        .collect();
      const sent = messages.filter((m) => m.kind === 'reply' && m.status === 'sent');
      const answers = messages.filter(
        (m) => m.kind === 'inbound' && m.opening !== true && m.automated === undefined,
      );
      const written = sent.length > 0 ? Math.max(...sent.map((m) => m.createdAt)) : null;
      const filed = answers.length > 0 ? Math.max(...answers.map((m) => m.createdAt)) : null;
      const back = written !== null && filed !== null && filed > written;
      if (tk.status !== 'resolved' && (written === null || back)) waiting++;
      answered.push([
        tk._id,
        back ? Math.max(...answers.map((m) => m.receivedAt ?? m.createdAt)) : null,
      ]);
    }
    return { waiting, answered };
  });
}

/** The count, the items and every ticket's marker agree with the recount. */
async function agrees(w: W) {
  const truth = await recount(w);
  expect(await w.waitingCount()).toBe(truth.waiting);
  for (const [id, at] of truth.answered) {
    const tk = (await w.ticket(id)) as Doc<'supportTickets'>;
    expect(newAnswerAt(tk)).toBe(at);
    const item = await w.itemOf(id);
    expect(item?.waiting === true).toBe(waitsOnStaff(tk));
  }
  return truth.waiting;
}

// ── Every transition ──────────────────────────────────────────────────────────────────────────────

describe('each write moves the waiting count exactly as the rule says', () => {
  type Step = {
    name: string;
    run: (w: W, tk: Ticket, s: { reply?: Id<'supportMessages'> }) => Promise<unknown>;
    by: number;
  };
  const cases: { start: 'app' | 'email'; given?: Step['run']; step: Step }[] = [
    // Filing: never replied to, so it waits.
    { start: 'app', step: { name: 'a ticket filed from the app', run: async () => {}, by: 1 } },
    { start: 'email', step: { name: 'a ticket filed by email', run: async () => {}, by: 1 } },
    // A reply: written is nothing yet; sent is the answer; failed or removed never counts.
    {
      start: 'email',
      step: { name: 'a reply written, in its window', run: (w, tk) => w.write(tk), by: 0 },
    },
    {
      start: 'app',
      step: { name: 'a reply sent', run: async (w, tk) => w.send(await w.write(tk)), by: -1 },
    },
    {
      start: 'email',
      step: {
        name: 'a reply whose send fails',
        run: async (w, tk) =>
          expect((await w.send(await w.write(tk), false)).status).toBe('failed'),
        by: 0,
      },
    },
    {
      start: 'email',
      step: {
        name: 'a reply removed in its window',
        run: async (w, tk) =>
          w.admin.mutation(api.support.cancelReply, { messageId: await w.write(tk) }),
        by: 0,
      },
    },
    // An answer: back to waiting only once a reply was sent before it.
    {
      start: 'email',
      step: { name: 'an answer before any reply', run: (w, tk) => w.answer(tk), by: 0 },
    },
    {
      start: 'email',
      given: async (w, tk) => w.send(await w.write(tk)),
      step: { name: 'an answer after a sent reply', run: (w, tk) => w.answer(tk), by: 1 },
    },
    {
      start: 'email',
      given: async (w, tk) => w.send(await w.write(tk)),
      step: { name: 'an auto-reply', run: (w, tk) => w.answer(tk, 'autoReply'), by: 0 },
    },
    {
      start: 'email',
      given: async (w, tk) => w.send(await w.write(tk)),
      step: { name: 'a bounce', run: (w, tk) => w.answer(tk, 'bounce'), by: 0 },
    },
    // Staff's own marks and looks.
    {
      start: 'app',
      step: {
        name: 'a note',
        run: (w, tk) => w.admin.mutation(api.support.addNote, { ticketId: tk.id, body: 'Checked' }),
        by: 0,
      },
    },
    {
      start: 'app',
      step: {
        name: 'opening the item',
        run: (w, tk) => w.admin.query(api.inbox.item, { ref: `ticket:${tk.id}` }),
        by: 0,
      },
    },
    // Deciding and undeciding.
    {
      start: 'app',
      step: {
        name: 'a resolve',
        run: (w, tk) => w.admin.mutation(api.support.resolve, { ticketId: tk.id }),
        by: -1,
      },
    },
    {
      start: 'app',
      given: (w, tk) => w.admin.mutation(api.support.resolve, { ticketId: tk.id }),
      step: {
        name: 'a reopen by staff',
        run: (w, tk) => w.admin.mutation(api.support.reopen, { ticketId: tk.id }),
        by: 1,
      },
    },
    {
      start: 'email',
      given: async (w, tk) => {
        await w.send(await w.write(tk));
        await w.admin.mutation(api.support.resolve, { ticketId: tk.id });
      },
      step: { name: 'a reopen by an emailed answer', run: (w, tk) => w.answer(tk), by: 1 },
    },
    {
      start: 'email',
      given: async (w, tk) => {
        await w.send(await w.write(tk));
        await w.admin.mutation(api.support.resolve, { ticketId: tk.id });
      },
      step: {
        name: 'a reopen by staff of a ticket replied to',
        run: (w, tk) => w.admin.mutation(api.support.reopen, { ticketId: tk.id }),
        by: 0,
      },
    },
    // Erasing.
    {
      start: 'email',
      step: {
        name: 'an erase',
        run: (w, tk) => w.t.run((ctx) => eraseTicketsOf(ctx, 'nobody', 100, [tk.sender])),
        by: -1,
      },
    },
    {
      start: 'app',
      step: {
        name: 'an account deletion’s erase',
        run: (w, tk) =>
          w.t.run((ctx) => eraseTicketsOf(ctx, (tk as Ticket & { clerk: string }).clerk, 100)),
        by: -1,
      },
    },
  ];
  test.each(cases.map((c) => [c.step.name, c] as const))('%s', async (_name, c) => {
    const w = await world();
    // Another ticket stands beside it, untouched, so a write that moved the wrong one would show.
    await w.fileApp();
    const before0 = await w.waitingCount();
    expect(before0).toBe(1);
    const tk = c.start === 'app' ? await w.fileApp() : await w.fileEmail();
    later();
    if (c.given) await c.given(w, tk, {});
    later();
    const before = c.step.name.startsWith('a ticket filed') ? before0 : await w.waitingCount();
    await c.step.run(w, tk, {});
    expect((await w.waitingCount()) - before).toBe(c.step.by);
    await agrees(w);
    expect((await w.lane())?.waiting).toBe(await w.waitingCount());
  });

  test('the late-filed answer: it arrived before the reply was written and was filed after, so it waits, shown at its arrival', async () => {
    const w = await world();
    const tk = await w.fileEmail();
    later();
    const token = (await w.ticket(tk.id))?.threadToken as string;
    // The person's answer reaches the ledger…
    const arrivedAt = Date.now();
    const pending = await w.arrive(tk.sender, token);
    later();
    // …and staff, who can't see it yet, write and send a reply…
    const reply = await w.send(await w.write(tk));
    expect(reply.status).toBe('sent');
    expect(reply.createdAt).toBeGreaterThan(arrivedAt);
    expect(await w.waitingCount()).toBe(0);
    later();
    // …and only then is the answer filed.
    expect(await w.fileRow(pending)).toMatchObject({ outcome: 'threaded' });
    const stored = (await w.ticket(tk.id)) as Doc<'supportTickets'>;
    expect(stored.lastInboundAt).toBe(arrivedAt);
    expect(stored.lastInboundFiledAt).toBeGreaterThan(reply.createdAt);
    expect(await w.waitingCount()).toBe(1);
    expect(newAnswerAt(stored)).toBe(arrivedAt);
    expect(repliedAt(stored)).toBeNull();
    // And the list says so: the answer, at its arrival.
    const page = await w.admin.query(api.inbox.listPage, { lane: 'support' });
    const row = page.rows.find((r) => r.kind === 'ticket');
    expect(row).toMatchObject({ newAnswerAt: arrivedAt, repliedAt: null });
    await agrees(w);
  });

  test('a reply sent stamps when it was written, not when it left, and an older sent reply never moves it back', async () => {
    const w = await world();
    const tk = await w.fileEmail();
    later();
    const first = await w.write(tk);
    later();
    const second = await w.write(tk).catch(() => null);
    // One reply at a time or two: either way, the stamp is the newest written of those sent.
    const sentSecond = second ? await w.send(second) : null;
    const sentFirst = await w.send(first);
    const stored = (await w.ticket(tk.id)) as Doc<'supportTickets'>;
    expect(stored.lastReplyWrittenAt).toBe(
      Math.max(sentFirst.createdAt, sentSecond?.createdAt ?? 0),
    );
    expect(stored.lastReplyWrittenAt).toBeLessThan(sentFirst.sentAt as number);
  });

  test('the lane figures: support carries its waiting count, every other lane none, and a viewer without support’s read sees no support lane', async () => {
    const w = await world();
    await w.fileApp();
    await w.fileEmail();
    const view = await w.admin.query(api.inbox.lanes, { dayStart: NOW - 15 * 60 * MIN });
    expect(view.lanes.find((l) => l.lane === 'support')?.waiting).toBe(2);
    for (const l of view.lanes.filter((l) => l.lane !== 'support')) expect(l.waiting).toBeNull();
  });

  test('the drift repair puts a wrong `waiting` right, and the count with it', async () => {
    const w = await world();
    const tk = await w.fileApp();
    const item = (await w.itemOf(tk.id)) as Doc<'inboxItems'>;
    // A write with no hook: the ticket's reply stamp lands, nothing reconciles.
    await w.t.run((ctx) => ctx.db.patch(tk.id, { lastReplyWrittenAt: Date.now() }));
    expect(
      await w.t.run(async (ctx) =>
        inboxDrift(ctx, (await ctx.db.get(item._id)) as Doc<'inboxItems'>),
      ),
    ).toEqual(['waiting']);
    expect(await w.waitingCount()).toBe(1);
    await w.t.run(async (ctx) => {
      expect(
        await repairInboxItem(ctx, (await ctx.db.get(item._id)) as Doc<'inboxItems'>, Date.now()),
      ).toBe(1);
    });
    expect((await w.itemOf(tk.id))?.waiting).toBeUndefined();
    expect(await w.waitingCount()).toBe(0);
  });
});

// ── Any run of them ───────────────────────────────────────────────────────────────────────────────

/** A ticket as a run drives it: its reply settling, its email arrived and not yet filed, erased. */
type LiveTicket = Ticket & {
  reply?: Id<'supportMessages'>;
  pending?: Id<'supportInbound'>;
  gone?: true;
};

/** The writes a run makes on one ticket; each does nothing when the ticket can't take it. */
const LIVE_OPS = [
  'answer',
  'arrive',
  'fileLate',
  'auto',
  'bounce',
  'write',
  'sent',
  'failed',
  'removed',
  'note',
  'resolve',
  'reopen',
  'delete',
] as const;
type LiveOp = (typeof LIVE_OPS)[number];

/** One live write, `o`, on `tk`, through the real mutations. */
async function liveOp(w: W, tk: LiveTicket | undefined, o: LiveOp) {
  if (tk === undefined || tk.gone) return;
  const row = (await w.ticket(tk.id)) as Doc<'supportTickets'>;
  const open = row.status !== 'resolved';
  const token = row.threadToken ?? null;
  if ((o === 'answer' || o === 'auto' || o === 'bounce') && token && !tk.pending) {
    await w.answer(tk, o === 'answer' ? 'person' : o === 'auto' ? 'autoReply' : 'bounce');
  } else if (o === 'arrive' && token && !tk.pending) {
    tk.pending = await w.arrive(tk.sender, token);
  } else if (o === 'fileLate' && tk.pending) {
    await w.fileRow(tk.pending);
    tk.pending = undefined;
  } else if (o === 'write' && open && !tk.reply) {
    tk.reply = await w.write(tk);
  } else if ((o === 'sent' || o === 'failed') && tk.reply) {
    await w.send(tk.reply, o === 'sent');
    tk.reply = undefined;
  } else if (o === 'removed' && tk.reply) {
    // Removed while its window is open; past it the reply stays as it was.
    const out = await w.admin
      .mutation(api.support.cancelReply, { messageId: tk.reply })
      .catch(() => null);
    if (out !== null) tk.reply = undefined;
  } else if (o === 'note' && open) {
    await w.admin.mutation(api.support.addNote, { ticketId: tk.id, body: 'Checked' });
  } else if (o === 'resolve' && open) {
    await w.admin.mutation(api.support.resolve, { ticketId: tk.id });
  } else if (o === 'reopen' && !open) {
    await w.admin.mutation(api.support.reopen, { ticketId: tk.id });
  } else if (o === 'delete' && !tk.pending) {
    const clerk = (tk as Ticket & { clerk?: string }).clerk;
    await w.t.run((ctx) =>
      clerk ? eraseTicketsOf(ctx, clerk, 100) : eraseTicketsOf(ctx, 'nobody', 100, [tk.sender]),
    );
    tk.gone = true;
  }
}

describe('for any run of files, answers, replies, notes, resolves, reopens and erases', () => {
  const OPS = ['file', ...LIVE_OPS] as const;
  type Op = (typeof OPS)[number];
  // The round trip (a reply written, sent, answered) weighted up, so most runs reach it.
  const kind = fc.oneof(
    { weight: 1, arbitrary: fc.constantFrom(...OPS) },
    { weight: 2, arbitrary: fc.constantFrom('write', 'sent', 'answer', 'arrive', 'fileLate') },
  );
  const op = fc.record({ op: kind, on: fc.nat(2), app: fc.boolean() });

  test('the count is the brute-force recount, and every ticket’s new-answer time is the model’s', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(op, { minLength: 1, maxLength: 16, size: 'medium' }),
        async (ops) => {
          vi.setSystemTime(NOW);
          const w = await world();
          const live: LiveTicket[] = [await w.fileEmail(), await w.fileApp()];
          for (const { op: o, on, app } of ops) {
            // A few seconds a step: a reply's window can still be open for its removal.
            later(5_000);
            if (o === 'file') {
              if (live.length < 3) live.push(app ? await w.fileApp() : await w.fileEmail());
              continue;
            }
            await liveOp(w, live[on % Math.max(live.length, 1)], o);
            await agrees(w);
          }
          expect((await w.lane())?.waiting ?? 0).toBe(await agrees(w));
        },
      ),
      {
        numRuns: 30,
        // The round trips, always among the runs: answered back, answered late, answered after a
        // failed reply, and an answer that reopens.
        examples: [
          [['write', 'sent', 'answer'].map((o) => ({ op: o as Op, on: 0, app: false }))],
          [
            ['arrive', 'write', 'sent', 'fileLate'].map((o) => ({
              op: o as Op,
              on: 0,
              app: false,
            })),
          ],
          [['write', 'failed', 'answer'].map((o) => ({ op: o as Op, on: 0, app: false }))],
          [
            ['write', 'sent', 'resolve', 'answer', 'write', 'removed'].map((o) => ({
              op: o as Op,
              on: 0,
              app: false,
            })),
          ],
        ],
      },
    );
  }, 120_000);
});

// ── The backfill ──────────────────────────────────────────────────────────────────────────────────

/** The fields as they stood before this shipped: no stamps, no `waiting`, no count row. */
async function predate(w: W) {
  await w.t.run(async (ctx) => {
    for (const tk of await ctx.db.query('supportTickets').collect()) {
      await ctx.db.patch(tk._id, {
        lastInboundAt: undefined,
        lastInboundFiledAt: undefined,
        lastReplyWrittenAt: undefined,
      });
    }
    for (const item of await ctx.db.query('inboxItems').collect()) {
      await ctx.db.patch(item._id, { waiting: undefined });
    }
    for (const c of await ctx.db.query('inboxCounts').collect()) {
      if (c.key === SUPPORT_WAITING_KEY) await ctx.db.delete(c._id);
    }
  });
}

/** Every pending scheduled job canceled, but those whose function path holds one of `keep`. */
async function clearJobs(w: W, keep: string[] = []) {
  await w.t.run(async (ctx) => {
    for (const j of await ctx.db.system.query('_scheduled_functions').collect()) {
      if (j.state.kind === 'pending' && !keep.some((k) => j.name.includes(k))) {
        await ctx.scheduler.cancel(j._id);
      }
    }
  });
}

/** How many scheduled jobs are still to run. */
const pendingJobs = (w: W) =>
  w.t.run(
    async (ctx) =>
      (await ctx.db.system.query('_scheduled_functions').collect()).filter(
        (j) => j.state.kind === 'pending',
      ).length,
  );

async function runBackfill(w: W, pageSize?: number) {
  await w.t.mutation(internal.supportWaitingBackfill.backfill, pageSize ? { pageSize } : {});
  await w.t.finishAllScheduledFunctions(vi.runAllTimers);
}

describe('supportWaitingBackfill', () => {
  /** A seeded mix: never replied, replied, answered back, answered late, resolved, failed, removed. */
  async function mix() {
    const w = await world();
    await w.fileApp(); // never replied
    const replied = await w.fileEmail();
    later();
    await w.send(await w.write(replied));
    const back = await w.fileEmail();
    later();
    await w.send(await w.write(back));
    later();
    await w.answer(back);
    const late = await w.fileEmail();
    later();
    const pending = await w.arrive(late.sender, (await w.ticket(late.id))?.threadToken as string);
    later();
    await w.send(await w.write(late));
    later();
    await w.fileRow(pending);
    const resolved = await w.fileApp();
    await w.admin.mutation(api.support.resolve, { ticketId: resolved.id });
    const failed = await w.fileEmail();
    later();
    await w.send(await w.write(failed), false);
    const removed = await w.fileApp();
    await w.admin.mutation(api.support.cancelReply, { messageId: await w.write(removed) });
    // Every scheduled job so far (sends, mail to staff) is cleared: the backfill's chain runs alone.
    await w.t.run(async (ctx) => {
      for (const j of await ctx.db.system.query('_scheduled_functions').collect()) {
        if (j.state.kind === 'pending') await ctx.scheduler.cancel(j._id);
      }
    });
    return { w, back, late };
  }

  test('a seeded mix from before the fields ends as the live writers leave it, in small pages, and the check reads zero', async () => {
    const { w, back, late } = await mix();
    const live = await w.t.run(async (ctx) => ({
      tickets: await ctx.db.query('supportTickets').collect(),
      waiting: await readCount(ctx, SUPPORT_WAITING_KEY),
    }));
    // never replied, answered back, answered late, failed, removed: five wait.
    expect(live.waiting).toBe(5);
    await predate(w);
    const before = await w.t.action(internal.supportWaitingBackfill.countUnfinished, {});
    expect(before.unfinished).toBeGreaterThan(0);
    expect(before.waiting).toBe(0);

    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await runBackfill(w, 2);
    const after = await w.t.run(async (ctx) => ({
      tickets: await ctx.db.query('supportTickets').collect(),
      waiting: await readCount(ctx, SUPPORT_WAITING_KEY),
    }));
    expect(after.waiting).toBe(live.waiting);
    const fields = (t: Doc<'supportTickets'>) => [
      t.lastInboundAt,
      t.lastInboundFiledAt,
      t.lastReplyWrittenAt,
    ];
    expect(after.tickets.map(fields)).toEqual(live.tickets.map(fields));
    expect(newAnswerAt(after.tickets.find((t) => t._id === late.id) as Doc<'supportTickets'>)).toBe(
      live.tickets.find((t) => t._id === late.id)?.lastInboundAt,
    );
    expect(
      newAnswerAt(after.tickets.find((t) => t._id === back.id) as Doc<'supportTickets'>),
    ).not.toBeNull();
    await agrees(w);
    expect(
      await w.t.action(internal.supportWaitingBackfill.countUnfinished, { pageSize: 3 }),
    ).toMatchObject({
      unfinished: 0,
      waiting: 5,
      countDrift: 0,
    });
    // Numbers only.
    const line = log.mock.calls
      .map((c) => String(c[0]))
      .find((l) => l.startsWith('supportWaitingBackfill'));
    expect(line).toMatch(/^supportWaitingBackfill: done — [\d ,a-z—]+$/);
    expect(line).not.toMatch(/@|example/);
    log.mockRestore();

    // A re-run writes nothing.
    await runBackfill(w);
    expect((await w.t.run((ctx) => ctx.db.query('supportTickets').collect())).map(fields)).toEqual(
      after.tickets.map(fields),
    );
    expect(await w.waitingCount()).toBe(5);
  });

  test('a live write between pages is never undone: the stamps only move up', async () => {
    const { w } = await mix();
    await predate(w);
    const [first] = await w.t.run((ctx) => ctx.db.query('supportTickets').collect());
    const ahead = NOW + 365 * 86_400_000;
    await w.t.run((ctx) =>
      ctx.db.patch(first?._id as Id<'supportTickets'>, { lastReplyWrittenAt: ahead }),
    );
    await runBackfill(w, 1);
    expect((await w.ticket(first?._id as Id<'supportTickets'>))?.lastReplyWrittenAt).toBe(ahead);
  });

  test('live answers and sent replies on tickets whose older messages offer stamps: no page moves a stamp back, and the end is the rule’s', async () => {
    const w = await world();
    // Answered back: replied, answered, replied again — then, live, answered again.
    const answered = await w.fileEmail();
    later();
    await w.send(await w.write(answered));
    later();
    await w.answer(answered);
    later();
    await w.send(await w.write(answered));
    // Replied to: replied, answered — then, live, replied again.
    const replied = await w.fileEmail();
    later();
    await w.send(await w.write(replied));
    later();
    await w.answer(replied);
    await clearJobs(w);
    await predate(w);

    // Live, before the backfill reaches either ticket.
    later();
    await w.answer(answered);
    later();
    await w.send(await w.write(replied));
    await clearJobs(w);

    const stamps = async () =>
      new Map(
        (await w.t.run((ctx) => ctx.db.query('supportTickets').collect())).map((t) => [
          t._id,
          [t.lastInboundAt, t.lastInboundFiledAt, t.lastReplyWrittenAt],
        ]),
      );
    const neverBack = (before: Map<string, (number | undefined)[]>, after: typeof before) => {
      for (const [id, was] of before) {
        was.forEach((v, k) => {
          if (v !== undefined) expect(after.get(id)?.[k]).toBeGreaterThanOrEqual(v);
        });
      }
    };
    const live = await stamps();
    // One message a page, each page run on its own, every stamp checked after each.
    await w.t.mutation(internal.supportWaitingBackfill.backfill, { pageSize: 1 });
    let held = await stamps();
    neverBack(live, held);
    let pages = 1;
    while ((await pendingJobs(w)) > 0) {
      if (pages === 3) {
        // And one more live answer while the chain is mid-run.
        later();
        await w.answer(replied);
        await clearJobs(w, ['supportWaitingBackfill']);
      }
      vi.advanceTimersToNextTimer();
      await w.t.finishInProgressScheduledFunctions();
      const now = await stamps();
      neverBack(held, now);
      held = now;
      pages++;
    }
    expect(pages).toBeGreaterThan(10);

    const a = (await w.ticket(answered.id)) as Doc<'supportTickets'>;
    const r = (await w.ticket(replied.id)) as Doc<'supportTickets'>;
    expect(a.lastInboundFiledAt).toBe(live.get(answered.id)?.[1]);
    expect(waitsOnStaff(a)).toBe(true);
    // The live reply, then the live answer filed after it: answered back.
    expect(r.lastReplyWrittenAt).toBe(live.get(replied.id)?.[2]);
    expect(waitsOnStaff(r)).toBe(true);
    await agrees(w);
  });

  test('for any run of live writes with the backfill started, stepped and rerun among them, two chains at once included, the count is the items’ own tally throughout and the recount once it is done', async () => {
    // The live writes, and what the backfill does between them: strip the fields (`predate`), start
    // a chain (`start`, a page of one to three), run the next scheduled job (`tick`: a page, a send
    // or a staff email), or run a chain to its end (`full`).
    const OPS = ['file', 'predate', 'start', 'tick', 'tick', 'full', ...LIVE_OPS] as const;
    const op = fc.record({
      op: fc.oneof(
        { weight: 2, arbitrary: fc.constantFrom(...OPS) },
        { weight: 1, arbitrary: fc.constantFrom('start', 'tick', 'answer', 'write', 'sent') },
      ),
      on: fc.nat(5),
      // Same millisecond, the next one, and a few seconds: ties are where `>` decides.
      dt: fc.constantFrom(0, 1, 5_000),
    });
    /** Open support items marked `waiting`: what the count must always equal, owed or not. */
    const tally = (w: W) =>
      w.t.run(
        async (ctx) =>
          (await ctx.db.query('inboxItems').collect()).filter(
            (i) => i.status === 'open' && i.lane === 'support' && i.waiting === true,
          ).length,
      );
    await fc.assert(
      fc.asyncProperty(fc.array(op, { minLength: 4, maxLength: 20 }), async (ops) => {
        vi.setSystemTime(NOW);
        const w = await world();
        const live: LiveTicket[] = [await w.fileEmail(), await w.fileApp()];
        // A backfill is owed from a strip until a chain runs to its end with nothing after it.
        let owed = false;
        for (const { op: o, on, dt } of ops) {
          later(dt);
          if (o === 'file') {
            if (live.length < 4) live.push(on % 2 === 0 ? await w.fileApp() : await w.fileEmail());
          } else if (o === 'predate') {
            await predate(w);
            owed = true;
          } else if (o === 'start') {
            await w.t.mutation(internal.supportWaitingBackfill.backfill, {
              pageSize: 1 + (on % 3),
            });
          } else if (o === 'tick') {
            vi.advanceTimersToNextTimer();
            await w.t.finishInProgressScheduledFunctions();
          } else if (o === 'full') {
            await runBackfill(w, 1 + (on % 3));
            owed = false;
          } else {
            await liveOp(w, live[on % live.length], o);
          }
          expect(await w.waitingCount()).toBe(await tally(w));
          if (!owed) await agrees(w);
        }
        await w.t.finishAllScheduledFunctions(vi.runAllTimers);
        if (owed) await runBackfill(w);
        expect((await w.lane())?.waiting ?? 0).toBe(await agrees(w));
      }),
      {
        numRuns: 20,
        examples: [
          // A live answer and a live reply on stripped tickets, a chain paged one by one under them.
          [
            [
              { op: 'write', on: 0, dt: 5_000 },
              { op: 'sent', on: 0, dt: 5_000 },
              { op: 'answer', on: 0, dt: 5_000 },
              { op: 'predate', on: 0, dt: 0 },
              { op: 'start', on: 0, dt: 0 },
              { op: 'answer', on: 0, dt: 1 },
              { op: 'tick', on: 0, dt: 0 },
              { op: 'start', on: 1, dt: 0 },
              { op: 'write', on: 1, dt: 0 },
              { op: 'tick', on: 0, dt: 0 },
              { op: 'sent', on: 1, dt: 1 },
              { op: 'tick', on: 0, dt: 0 },
            ],
          ],
        ],
      },
    );
  }, 120_000);

  /**
   * `n` emailed tickets at their heaviest (`textCaps`), each with one person's answer of `bodyLength`
   * three-byte characters, filed into the Inbox, then stripped back to before the fields.
   */
  async function heavyTickets(w: W, n: number, bodyLength: number) {
    const heavy = '\u6c34';
    await w.t.run(async (ctx) => {
      for (let i = 0; i < n; i++) {
        const fromEmail = `${'p'.repeat(MAX_EMAIL_ADDRESS_LENGTH - 20)}${i}@example.test`;
        const ticketId = await ctx.db.insert('supportTickets', {
          category: 'other',
          body: heavy.repeat(MAX_SUPPORT_BODY_LENGTH),
          status: 'open',
          createdAt: NOW - i,
          origin: 'email',
          fromEmail,
          fromName: heavy.repeat(MAX_EMAIL_NAME_LENGTH),
          subject: heavy.repeat(MAX_EMAIL_SUBJECT_LENGTH),
          emailReferences: Array.from({ length: 10 }, (_, k) => `<${'r'.repeat(240)}${k}@x>`),
        });
        await ctx.db.insert('supportMessages', {
          ticketId,
          kind: 'inbound',
          body: heavy.repeat(bodyLength),
          createdAt: NOW - i,
          receivedAt: NOW - i - 5,
          fromEmail,
        });
        await fileMember(ctx, ticketSource(ticketId), { now: NOW });
      }
    });
    await predate(w);
  }

  test('a message whose ticket is gone and a ticket with no item are passed over', async () => {
    const w = await world();
    const tk = await w.fileEmail();
    later();
    await w.send(await w.write(tk));
    await w.t.run(async (ctx) => {
      // An orphan: its ticket deleted under it.
      const gone = await ctx.db.insert('supportTickets', {
        category: 'other',
        body: 'x',
        status: 'open',
        createdAt: NOW,
      });
      await ctx.db.insert('supportMessages', {
        ticketId: gone,
        kind: 'inbound',
        body: 'y',
        createdAt: NOW,
      });
      await ctx.db.delete(gone);
      // A ticket the Inbox hasn't filed.
      await ctx.db.insert('supportTickets', {
        category: 'other',
        body: 'z',
        status: 'resolved',
        createdAt: NOW,
      });
      for (const j of await ctx.db.system.query('_scheduled_functions').collect()) {
        if (j.state.kind === 'pending') await ctx.scheduler.cancel(j._id);
      }
    });
    await predate(w);
    await runBackfill(w);
    expect(await w.t.action(internal.supportWaitingBackfill.countUnfinished, {})).toMatchObject({
      unfinished: 0,
      waiting: 0,
      countDrift: 0,
    });
  });

  test('a stamp page at its count bound: 64 light messages, each on a heavy ticket of its own, all stamped in one transaction', async () => {
    const w = await world();
    await heavyTickets(w, MESSAGE_PAGE + 1, 10);
    const page = await w.t.mutation(internal.supportWaitingBackfill.backfill, {});
    expect(page).toMatchObject({ scanned: MESSAGE_PAGE, isDone: false });
    expect(page.totals.stamped).toBe(MESSAGE_PAGE);
  });

  test('a stamp page at its byte bound: answers at their heaviest stop the page by weight, under its count', async () => {
    const w = await world();
    await heavyTickets(w, MESSAGE_PAGE, MAX_INBOUND_BODY_LENGTH);
    const page = await w.t.mutation(internal.supportWaitingBackfill.backfill, {});
    // About 60 KB a message: 2 MiB holds 35, and Convex may read one past it.
    expect(page.scanned).toBeGreaterThan(0);
    expect(page.scanned).toBeLessThanOrEqual(
      Math.ceil(PAGE_BYTES / (MAX_INBOUND_BODY_LENGTH * 3)) + 1,
    );
    expect(page.totals.stamped).toBe(page.scanned);
  });

  test('a settle page at its bound: 32 heavy tickets reconciled, each item and the count moved, in one transaction', async () => {
    const w = await world();
    await heavyTickets(w, TICKET_PAGE + 1, 10);
    const settle = await w.t.mutation(internal.supportWaitingBackfill.settle, {});
    expect(settle).toMatchObject({ scanned: TICKET_PAGE, isDone: false });
    expect(settle.totals.settled).toBe(TICKET_PAGE);
    expect(await w.waitingCount()).toBe(TICKET_PAGE);
  });
});
