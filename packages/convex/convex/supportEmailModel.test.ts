/**
 * **The email lane's data model** (B06): the widened `supportTickets` and `supportMessages`, the
 * `supportInbound` ledger and `profiles.emailKey` — before any feature writes them.
 *
 * - Every lookup through an index on an optional field (`lib/supportLookups`) reads only `eq` on a
 *   concrete value: an app ticket, a profile with no address and a ledger row lacking the field sit
 *   beside each lookup and are never returned.
 * - A note or a reply is never written without its author (`insertStaffMessage`), and every writer
 *   of one goes through it.
 * - Every existing reader of a ticket or a message reads an emailed ticket (no person) and an
 *   inbound message (no author) for what they are: never a staffer, never "a former staffer", never
 *   in a person's counts, export or erasure by subject, never removed, canceled, claimed or watched.
 * - A ticket and a message with every field at its cap fit their row budgets, and a full thread of
 *   inbound messages at the cap reads inside the transaction's limits.
 */

import {
  IMAGE_CLEAN_DETAILS,
  IMAGE_NOT_KEPT_REASONS,
  MAX_ATTACHMENT_FILENAME_LENGTH,
  MAX_ATTACHMENT_TYPE_LENGTH,
  MAX_DROPPED_ATTACHMENTS,
  MAX_EMAIL_ADDRESS_LENGTH,
  MAX_EMAIL_NAME_LENGTH,
  MAX_EMAIL_REFERENCES,
  MAX_EMAIL_SUBJECT_LENGTH,
  MAX_INBOUND_BODY_LENGTH,
  MAX_KEPT_IMAGES,
  MAX_STORED_MESSAGE_ID_LENGTH,
  MAX_SUPPORT_BODY_LENGTH,
  MAX_SUPPORT_CONTEXT_LABEL_LENGTH,
  MAX_SUPPORT_ROUTE_LENGTH,
  MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH,
  mintThreadToken,
} from '@skating/core';
import { getDocumentSize } from 'convex/values';
import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { fileMember, ticketSource } from './lib/inboxItems';
import { IMAGE_FACTS, IMAGE_FIELDS, ROW_MAX, TX_BUDGET } from './lib/readBudget';
import { WINDOW_READ_LIMIT } from './lib/supportDigest';
import {
  EMAILED_TICKET_CATEGORY,
  inboundByEmailId,
  inboundByMessageId,
  inboundFromBetween,
  inboundFromSince,
  inboundOfTicket,
  inboundReceivedBefore,
  inboundWithOutcomeSince,
  inboundWithTokenSince,
  profilesByEmailKey,
  ticketByThreadToken,
  ticketOrigin,
  ticketsFromEmail,
} from './lib/supportLookups';
import {
  eraseTicketsOf,
  exportTicketsOf,
  INBOUND_KEPT_REFUSAL,
  insertStaffMessage,
  STAFF_MESSAGE_AUTHOR_ERROR,
  type StaffMessageRow,
  SUPPORT_REASONS,
  supportUndoRefusal,
  THREAD_MESSAGES,
} from './lib/supportThread';
import { REOPEN_UNDO_ACTOR_ERROR, reopenTicketImpl } from './lib/supportWrites';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);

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

/** `€`: one UTF-16 unit, three bytes of UTF-8 — the heaviest a character counted by length gets. */
const HEAVY = '€';
const heavy = (n: number) => HEAVY.repeat(n);
/** A `Message-ID` of exactly `n` characters of visible ASCII, `<…>` included. */
const messageId = (n: number, seed = 'a') => `<${seed.repeat(n - 2)}>`;
const token = (n: number) => mintThreadToken(new Uint8Array(16).fill(n));

async function world() {
  const t = harness();
  const person = async (
    subject: string,
    role: 'member' | 'moderator' | 'admin' = 'member',
    extra: Partial<Doc<'profiles'>> = {},
  ) => {
    const id = await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: subject,
        displayName: `${subject} Test-Person`,
        username: subject,
        driveTimePrefMinutes: 60,
        profileVisibility: 'public' as const,
        notificationPrefs: PREFS,
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role,
        status: 'active' as const,
        createdAt: Date.now(),
        ...extra,
      }),
    );
    return { id, subject, as: t.withIdentity({ subject }) };
  };
  const admin = await person('admin', 'admin');
  const skater = await person('skater', 'member', {
    email: 'Sam@Example.test',
    emailKey: 'sam@example.test',
  });
  /** An app ticket from `skater`, as `support.create` files it: no email field at all. */
  const appTicket = (body = 'The map is blank') =>
    skater.as.mutation(api.support.create, { category: 'bug', body });
  /** An emailed ticket as the ingest will write it: no person, and its Inbox item filed. */
  const emailedTicket = (over: Partial<Doc<'supportTickets'>> = {}) =>
    t.run(async (ctx) => {
      const now = Date.now();
      const id = await ctx.db.insert('supportTickets', {
        category: EMAILED_TICKET_CATEGORY,
        body: 'Hello from my mail program',
        status: 'open',
        createdAt: now,
        origin: 'email',
        fromEmail: 'sam@example.test',
        fromName: 'Sam',
        subject: 'Lost my password',
        emailAuth: 'pass',
        threadToken: token(1),
        emailMessageId: messageId(40),
        ...over,
      });
      await fileMember(ctx, ticketSource(id), { now });
      return id;
    });
  const inbound = (ticketId: Id<'supportTickets'>, over: Partial<Doc<'supportMessages'>> = {}) =>
    t.run((ctx) =>
      ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: 'Thanks, that fixed it.',
        createdAt: Date.now(),
        fromEmail: 'sam@example.test',
        via: 'token',
        emailMessageId: messageId(40, 'b'),
        ...over,
      }),
    );
  const item = async (ticketId: Id<'supportTickets'>) => {
    const read = await admin.as.query(api.inbox.item, { ref: `ticket:${ticketId}` });
    if (read.item?.kind !== 'ticket') throw new Error('not a ticket');
    return read.item;
  };
  return { t, person, admin, skater, appTicket, emailedTicket, inbound, item };
}

// ── The not-sparse lookups ─────────────────────────────────────────────────────────────────────

describe('a lookup through an optional field never returns a row that lacks it', () => {
  test('by reply token: the emailed ticket, never the app ticket beside it', async () => {
    const w = await world();
    const app = await w.appTicket();
    const mail = await w.emailedTicket({ threadToken: token(7) });
    await w.t.run(async (ctx) => {
      expect((await ticketByThreadToken(ctx, token(7)))?._id).toBe(mail);
      // Another well-formed token, an empty one and a malformed one find nothing — the app ticket
      // (no token, so `undefined` in the index) least of all.
      expect(await ticketByThreadToken(ctx, token(8))).toBeNull();
      expect(await ticketByThreadToken(ctx, '')).toBeNull();
      expect(await ticketByThreadToken(ctx, token(7).toUpperCase())).toBeNull();
      expect(await ticketByThreadToken(ctx, `${token(7)}x`)).toBeNull();
      expect((await ctx.db.get(app))?.threadToken).toBeUndefined();
    });
  });

  test('only a well-formed token or a non-empty address is ever looked up, whatever a bad row holds', async () => {
    const w = await world();
    // Rows a careless writer might leave: a token no mint makes, an empty address, an empty key.
    await w.emailedTicket({ threadToken: 'NOT-A-TOKEN', fromEmail: '' });
    await w.emailedTicket({ threadToken: '', fromEmail: '   ' });
    await w.person('blank', 'member', { email: '', emailKey: '' });
    await w.t.run(async (ctx) => {
      expect(await ticketByThreadToken(ctx, 'NOT-A-TOKEN')).toBeNull();
      expect(await ticketByThreadToken(ctx, '')).toBeNull();
      expect(await ticketsFromEmail(ctx, '', { limit: 10 })).toEqual([]);
      expect(await ticketsFromEmail(ctx, '   ', { limit: 10 })).toEqual([]);
      expect(await profilesByEmailKey(ctx, '')).toEqual([]);
    });
  });

  test('by sender: their emailed tickets regardless of case, never an app ticket', async () => {
    const w = await world();
    await w.appTicket();
    await w.appTicket('A second one');
    const first = await w.emailedTicket({ createdAt: 1_000 });
    const second = await w.emailedTicket({ createdAt: 2_000, threadToken: token(2) });
    await w.emailedTicket({ fromEmail: 'someone@else.test', threadToken: token(3) });
    await w.t.run(async (ctx) => {
      const ids = async (email: string, opts: Parameters<typeof ticketsFromEmail>[2]) =>
        (await ticketsFromEmail(ctx, email, opts)).map((r) => r._id);
      expect(await ids('sam@example.test', { limit: 10 })).toEqual([first, second]);
      expect(await ids('  SAM@Example.TEST ', { limit: 10, order: 'desc' })).toEqual([
        second,
        first,
      ]);
      expect(await ids('sam@example.test', { limit: 10, since: 1_500 })).toEqual([second]);
      expect(await ids('sam@example.test', { limit: 1 })).toEqual([first]);
      // Nothing for an address with nothing in it, or for no room: never the app tickets, which
      // sit in the index under `undefined`.
      expect(await ids('', { limit: 10 })).toEqual([]);
      expect(await ids('   ', { limit: 10 })).toEqual([]);
      expect(await ids('sam@example.test', { limit: 0 })).toEqual([]);
    });
  });

  test('by mirrored address: the profile regardless of case, never one with no address', async () => {
    const w = await world();
    await w.person('noaddress');
    await w.person('another', 'member', { email: 'b@example.test', emailKey: 'b@example.test' });
    await w.t.run(async (ctx) => {
      const ids = async (email: string, limit?: number) =>
        (await profilesByEmailKey(ctx, email, limit)).map((p) => p._id);
      expect(await ids('sam@example.test')).toEqual([w.skater.id]);
      expect(await ids(' SAM@EXAMPLE.test')).toEqual([w.skater.id]);
      expect(await ids('nobody@example.test')).toEqual([]);
      expect(await ids('')).toEqual([]);
      expect(await ids('sam@example.test', 0)).toEqual([]);
    });
  });

  test('the ledger: by email id, message id, sender and ticket — never a row lacking the field', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket();
    const row = (over: Partial<Doc<'supportInbound'>>) =>
      w.t.run((ctx) =>
        ctx.db.insert('supportInbound', {
          emailId: `em_${Math.random()}`,
          receivedAt: 1_000,
          outcome: 'pending',
          attempts: 0,
          ...over,
        }),
      );
    // A row with none of the optional fields: a sender that could not be read, dropped.
    const bare = await row({ emailId: 'em_bare', outcome: 'dropped', dropWhy: 'badSender' });
    const opened = await row({
      emailId: 'em_opened',
      fromEmail: 'sam@example.test',
      messageId: messageId(30, 'c'),
      outcome: 'ticket',
      ticketId,
      receivedAt: 2_000,
    });
    const later = await row({
      emailId: 'em_later',
      fromEmail: 'sam@example.test',
      outcome: 'threaded',
      ticketId,
      receivedAt: 3_000,
    });
    await w.t.run(async (ctx) => {
      expect((await inboundByEmailId(ctx, 'em_bare'))?._id).toBe(bare);
      expect(await inboundByEmailId(ctx, '')).toBeNull();
      expect(await inboundByEmailId(ctx, 'em_missing')).toBeNull();

      const byId = async (id: string, limit?: number, from = 'sam@example.test') =>
        (await inboundByMessageId(ctx, id, from, limit)).map((r) => r._id);
      expect(await byId(messageId(30, 'c'))).toEqual([opened]);
      expect(await byId(messageId(30, 'c'), 10)).toEqual([opened]);
      expect(await byId(` ${messageId(30, 'c')} `)).toEqual([opened]);
      // The sender in its stored form, whatever its case; another sender's, or none, reads nothing.
      expect(await byId(messageId(30, 'c'), 10, ' SAM@Example.test ')).toEqual([opened]);
      expect(await byId(messageId(30, 'c'), 10, 'pat@example.test')).toEqual([]);
      expect(await byId(messageId(30, 'c'), 10, '')).toEqual([]);
      expect(await byId('')).toEqual([]);
      expect(await byId('not an id')).toEqual([]);
      expect(await byId(messageId(30, 'c'), 0)).toEqual([]);

      const from = async (email: string, since: number, limit = 10) =>
        (await inboundFromSince(ctx, email, since, limit)).map((r) => r._id);
      expect(await from('SAM@example.test', 0)).toEqual([opened, later]);
      expect(await from('sam@example.test', 2_500)).toEqual([later]);
      expect(await from('', 0)).toEqual([]);
      expect(await from('sam@example.test', 0, 0)).toEqual([]);

      // Between two arrival times, both inclusive: the sender-order read; the bare row never.
      const between = async (email: string, since: number, through: number, limit = 10) =>
        (await inboundFromBetween(ctx, email, since, through, limit)).map((r) => r._id);
      expect(await between(' Sam@Example.test', 0, 3_000)).toEqual([opened, later]);
      expect(await between('sam@example.test', 2_000, 2_000)).toEqual([opened]);
      expect(await between('sam@example.test', 2_001, 2_999)).toEqual([]);
      expect(await between('sam@example.test', 0, 3_000, 1)).toEqual([opened]);
      expect(await between('', 0, 3_000)).toEqual([]);
      expect(await between('   ', 0, 3_000)).toEqual([]);
      expect(await between('sam@example.test', 0, 3_000, 0)).toEqual([]);

      const of = async (opts: Parameters<typeof inboundOfTicket>[2]) =>
        (await inboundOfTicket(ctx, ticketId, opts)).map((r) => r._id);
      expect(await of({ limit: 10 })).toEqual([opened, later]);
      expect(await of({ limit: 10, since: 2_500 })).toEqual([later]);
      expect(await of({ limit: 0 })).toEqual([]);
    });
  });

  test('the ledger by reply token: from `since` on, never a row with no token or another one', async () => {
    const w = await world();
    const row = (emailId: string, receivedAt: number, over: Partial<Doc<'supportInbound'>> = {}) =>
      w.t.run((ctx) =>
        ctx.db.insert('supportInbound', {
          emailId,
          receivedAt,
          outcome: 'pending',
          attempts: 0,
          ...over,
        }),
      );
    // Rows with no token sit in the index under `undefined`, first: the read must never reach them.
    await row('em_none', 2_000);
    await row('em_other', 2_000, { token: token(8) });
    const early = await row('em_early', 1_000, { token: token(7) });
    const atSince = await row('em_at', 2_000, { token: token(7), outcome: 'threaded' });
    const late = await row('em_late', 3_000, { token: token(7) });
    await w.t.run(async (ctx) => {
      const of = async (tok: string, since: number, limit = 10) =>
        (await inboundWithTokenSince(ctx, tok, since, limit)).map((r) => r._id);
      expect(await of(token(7), 0)).toEqual([early, atSince, late]);
      expect(await of(token(7), 2_000)).toEqual([atSince, late]);
      expect(await of(token(7), 2_001)).toEqual([late]);
      expect(await of(token(7), 0, 2)).toEqual([early, atSince]);
      expect(await of(token(7), 0, 0)).toEqual([]);
      expect(await of(token(9), 0)).toEqual([]);
      // A token no mint makes reads nothing, an empty one least of all.
      expect(await of('', 0)).toEqual([]);
      expect(await of(token(7).toUpperCase(), 0)).toEqual([]);
    });
  });

  test('the ledger by outcome and by age: each bound holds, a row outside it beside one inside', async () => {
    const w = await world();
    const row = (emailId: string, outcome: Doc<'supportInbound'>['outcome'], receivedAt: number) =>
      w.t.run((ctx) =>
        ctx.db.insert('supportInbound', {
          emailId,
          receivedAt,
          outcome,
          attempts: 0,
          ...(outcome === 'dropped' ? { dropWhy: 'bulk' as const } : {}),
        }),
      );
    const early = await row('em_early', 'ticket', 1_000);
    const atSince = await row('em_at', 'ticket', 2_000);
    const dropped = await row('em_dropped', 'dropped', 2_500);
    const late = await row('em_late', 'ticket', 3_000);
    const negative = await row('em_negative', 'ticket', -5);
    await w.t.run(async (ctx) => {
      const outcome = async (o: Doc<'supportInbound'>['outcome'], since: number, limit = 10) =>
        (await inboundWithOutcomeSince(ctx, o, since, limit)).map((r) => r._id);
      // From `since` on, inclusive; never another outcome in the same window; oldest first.
      expect(await outcome('ticket', 2_000)).toEqual([atSince, late]);
      expect(await outcome('ticket', 2_001)).toEqual([late]);
      expect(await outcome('dropped', 0)).toEqual([dropped]);
      expect(await outcome('threaded', 0)).toEqual([]);
      expect(await outcome('ticket', 2_000, 1)).toEqual([atSince]);
      expect(await outcome('ticket', 0, 0)).toEqual([]);

      const olderThan = async (at: number, limit = 10) =>
        (await inboundReceivedBefore(ctx, at, limit)).map((r) => r._id);
      // Before `before`, exclusive, and never below zero; oldest first.
      expect(await olderThan(2_500)).toEqual([early, atSince]);
      expect(await olderThan(2_000)).toEqual([early]);
      expect(await olderThan(3_001)).toEqual([early, atSince, dropped, late]);
      expect(await olderThan(3_001, 2)).toEqual([early, atSince]);
      expect(await olderThan(3_001, 0)).toEqual([]);
      expect(await olderThan(Number.POSITIVE_INFINITY)).not.toContain(negative);
    });
  });
});

describe('a reopen nobody on staff makes', () => {
  test('an emailed answer reopens a resolved ticket: no actor, no text, said as by email', async () => {
    const w = await world();
    const ticketId = await w.appTicket('My secret account question');
    await w.admin.as.mutation(api.support.resolve, { ticketId });
    const now = Date.now();
    const actionId = await w.t.run((ctx) =>
      reopenTicketImpl(ctx, null, { ticketId, now, via: 'inboundEmail' }),
    );
    await w.t.run(async (ctx) => {
      const ticket = (await ctx.db.get(ticketId)) as Doc<'supportTickets'>;
      expect(ticket.status).toBe('open');
      expect(ticket.resolvedAt).toBeUndefined();
      expect(ticket.resolvedByUserId).toBeUndefined();
      const row = (await ctx.db.get(actionId)) as Doc<'moderationActions'>;
      expect(row).toMatchObject({
        action: 'reopen_ticket',
        targetType: 'supportTicket',
        targetId: ticketId,
        reason: SUPPORT_REASONS.reopen_ticket,
        createdAt: now,
      });
      expect(row.actorId).toBeUndefined();
      expect(row.metadata).toMatchObject({ via: 'inboundEmail', prev: { status: 'resolved' } });
      expect(JSON.stringify(row)).not.toContain('secret account question');
    });
  });

  test('an undo with no actor is a bug, and throws before anything is written', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    await w.admin.as.mutation(api.support.resolve, { ticketId });
    await expect(
      w.t.run((ctx) => reopenTicketImpl(ctx, null, { ticketId, now: Date.now(), asUndo: true })),
    ).rejects.toThrow(REOPEN_UNDO_ACTOR_ERROR);
    await w.t.run(async (ctx) => {
      expect((await ctx.db.get(ticketId))?.status).toBe('resolved');
      const reopens = await ctx.db
        .query('moderationActions')
        .filter((q) => q.eq(q.field('action'), 'reopen_ticket'))
        .collect();
      expect(reopens).toEqual([]);
    });
  });
});

describe('a ticket’s origin', () => {
  test('is `email` only when it says so: absent, every ticket before email in, is the app', () => {
    expect(ticketOrigin({})).toBe('app');
    expect(ticketOrigin({ origin: 'app' })).toBe('app');
    expect(ticketOrigin({ origin: 'email' })).toBe('email');
  });

  test('an app ticket from `create` stores no email field; an emailed one is filed `other`', async () => {
    const w = await world();
    const row = await w.t.run(async (ctx) => ctx.db.get(await w.appTicket()));
    for (const field of [
      'origin',
      'fromEmail',
      'fromName',
      'subject',
      'emailAuth',
      'threadToken',
      'emailMessageId',
      'emailReferences',
      'strayToken',
      'inboundCount',
    ] as const) {
      expect(row?.[field]).toBeUndefined();
    }
    expect(ticketOrigin(row as Doc<'supportTickets'>)).toBe('app');
    expect(EMAILED_TICKET_CATEGORY).toBe('other');
  });
});

// ── A note or a reply always has its author ────────────────────────────────────────────────────

describe('a note or a reply is never written without its author', () => {
  test('the one writer refuses a note or reply with no author, and any other kind', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    const base = { ticketId, body: 'Words', createdAt: Date.now() };
    await w.t.run(async (ctx) => {
      for (const row of [
        { ...base, kind: 'note' },
        { ...base, kind: 'reply', status: 'settling', sendAfter: Date.now() },
        { ...base, kind: 'note', authorId: '' },
        { ...base, kind: 'note', authorId: undefined },
        { ...base, kind: 'inbound', authorId: w.admin.id },
      ]) {
        await expect(insertStaffMessage(ctx, row as unknown as StaffMessageRow)).rejects.toThrow(
          STAFF_MESSAGE_AUTHOR_ERROR,
        );
      }
      expect(await ctx.db.query('supportMessages').collect()).toEqual([]);
      const id = await insertStaffMessage(ctx, { ...base, kind: 'note', authorId: w.admin.id });
      expect((await ctx.db.get(id))?.authorId).toBe(w.admin.id);
    });
  });

  test('every writer of a note or a reply stamps its author', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    const note = await w.admin.as.mutation(api.support.addNote, { ticketId, body: 'Staff only' });
    const reply = await w.admin.as.mutation(api.support.reply, { ticketId, body: 'Hello' });
    await w.t.run(async (ctx) => {
      for (const id of [note.messageId, reply.messageId]) {
        expect((await ctx.db.get(id))?.authorId).toBe(w.admin.id);
      }
    });
  });
});

// ── Every existing reader, with a ticket that names nobody and a message with no author ────────

describe('the readers of a ticket with no person', () => {
  test('the Inbox item: no filer, no person, no counts, no related flags — and staff may decide it', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket();
    const view = await w.item(ticketId);
    expect(view.ticket.body).toBe('Hello from my mail program');
    expect(view.person).toBeNull();
    expect(view.personTickets).toBeNull();
    expect(view.related).toEqual({ flags: [], capped: false });
    // Nobody filed it, so nobody's own-filing rule refuses them.
    expect(view.can.resolve).toBeNull();
    const member = await w.t.run((ctx) =>
      ctx.db
        .query('inboxItemMembers')
        .withIndex('by_source', (q) =>
          q.eq('sourceTable', 'supportTickets').eq('sourceId', ticketId),
        )
        .first(),
    );
    expect(member?.filedByUserId).toBeUndefined();
    const item = await w.t.run((ctx) => ctx.db.get(member?.itemId as Id<'inboxItems'>));
    expect(item?.subjectUserId).toBeUndefined();
  });

  test('a person’s rate limit, export and erasure by subject never reach an emailed ticket from their address', async () => {
    const w = await world();
    // Five emailed tickets from the skater's own address: none is theirs (D430).
    for (let i = 0; i < 5; i++) await w.emailedTicket({ threadToken: token(10 + i) });
    const app = await w.appTicket(); // the limit counts their own tickets only
    await w.t.run(async (ctx) => {
      const exported = await exportTicketsOf(ctx, w.skater.subject);
      expect(exported.tickets.map((x) => x.ticketId)).toEqual([app]);
    });
    await w.t.run(async (ctx) => {
      const erased = await eraseTicketsOf(ctx, w.skater.subject, 100);
      expect(erased).toEqual({ deleted: 1, more: false, kept: 0 });
      expect(await ctx.db.query('supportTickets').collect()).toHaveLength(5);
    });
  });
});

describe('the readers of an inbound message', () => {
  test('the thread: the sender’s, with no author, no lever and its own facts', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket();
    await w.admin.as.mutation(api.support.addNote, { ticketId, body: 'Asked about it' });
    await w.inbound(ticketId, {
      fromEmail: 'other@example.test',
      via: 'chain',
      automated: 'bounce',
      bodyCut: true,
      attachmentsDropped: [{ filename: 'notes.pdf', contentType: 'application/pdf', size: 2_100 }],
    });
    const [note, answer] = (await w.item(ticketId)).messages;
    expect(note?.author?.userId).toBe(w.admin.id);
    expect(note?.inbound).toBeNull();
    expect(answer).toMatchObject({
      kind: 'inbound',
      author: null,
      body: 'Thanks, that fixed it.',
      remove: INBOUND_KEPT_REFUSAL,
      reply: null,
      inbound: {
        fromEmail: 'other@example.test',
        via: 'chain',
        automated: 'bounce',
        opening: false,
        bodyCut: true,
        attachmentsDropped: [
          { filename: 'notes.pdf', contentType: 'application/pdf', size: 2_100 },
        ],
      },
    });
  });

  test('a bare inbound message reads with every fact at its empty', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket();
    await w.t.run((ctx) =>
      ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: 'Plain',
        createdAt: Date.now(),
      }),
    );
    const [answer] = (await w.item(ticketId)).messages;
    expect(answer?.inbound).toEqual({
      fromEmail: null,
      via: null,
      automated: null,
      opening: false,
      bodyCut: false,
      attachmentsDropped: [],
      images: [],
      imagesPending: 0,
      emailAuth: 'unknown',
      // No sender on it: nothing to compare with where replies go, so it says neither.
      sender: 'unknown',
    });
  });

  test('an emailed ticket’s opening message says it is one; an answer says it is not', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket();
    await w.inbound(ticketId, { body: 'The whole first email', opening: true });
    await w.inbound(ticketId, { body: 'A later answer' });
    const [opening, answer] = (await w.item(ticketId)).messages;
    expect(opening?.inbound?.opening).toBe(true);
    expect(answer?.inbound?.opening).toBe(false);
  });

  test('no staff verb lands on one: remove, cancel, the undo rule, the send’s claim, its watch', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket();
    const messageId = await w.inbound(ticketId);
    await expect(w.admin.as.mutation(api.support.removeNote, { messageId })).rejects.toThrow(
      INBOUND_KEPT_REFUSAL,
    );
    await expect(w.admin.as.mutation(api.support.cancelReply, { messageId })).rejects.toThrow(
      INBOUND_KEPT_REFUSAL,
    );
    expect(await w.t.mutation(internal.support.claimReply, { messageId })).toBeNull();
    await w.t.mutation(internal.support.watchReply, { messageId, attempt: 1 });
    await w.t.run(async (ctx) => {
      const viewer = (await ctx.db.get(w.admin.id)) as Doc<'profiles'>;
      const ticket = await ctx.db.get(ticketId);
      const message = await ctx.db.get(messageId);
      for (const verb of ['removeNote', 'restoreNote', 'cancelReply'] as const) {
        expect(supportUndoRefusal(viewer, verb, { ticket, message, now: Date.now() })).toBe(
          INBOUND_KEPT_REFUSAL,
        );
      }
      // Untouched by all of it.
      expect(await ctx.db.get(messageId)).toMatchObject({ kind: 'inbound' });
      expect((await ctx.db.get(messageId))?.status).toBeUndefined();
      expect((await ctx.db.get(messageId))?.removedAt).toBeUndefined();
    });
  });

  test('a client key never answers with one, so a staff write is never mistaken for it', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket();
    await w.inbound(ticketId, { clientKey: 'key-0000001' });
    await expect(
      w.admin.as.mutation(api.support.addNote, {
        ticketId,
        body: 'A note',
        clientKey: 'key-0000001',
      }),
    ).rejects.toThrow('That request key was already used for something else.');
  });

  test('the export skips one no reply recorded the address of, and erasure takes it with the ticket', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    await w.inbound(ticketId);
    await w.t.run(async (ctx) => {
      const { tickets } = await exportTicketsOf(ctx, w.skater.subject);
      expect(tickets).toHaveLength(1);
      expect(tickets[0]?.replies).toEqual([]);
      // No reply said where it went, so nothing says the answer is theirs (`supportEraseExport`).
      expect(tickets[0]?.answers).toEqual([]);
    });
    await w.t.run(async (ctx) => {
      expect(await eraseTicketsOf(ctx, w.skater.subject, 10)).toEqual({
        deleted: 2,
        more: false,
        kept: 0,
      });
      expect(await ctx.db.query('supportMessages').collect()).toEqual([]);
    });
  });
});

// ── Every field at its cap fits the row budgets ────────────────────────────────────────────────

const ATTACHMENTS = Array.from({ length: MAX_DROPPED_ATTACHMENTS }, () => ({
  filename: heavy(MAX_ATTACHMENT_FILENAME_LENGTH),
  contentType: heavy(MAX_ATTACHMENT_TYPE_LENGTH),
  size: Number.MAX_SAFE_INTEGER,
}));
/** The longest reason an attachment can be listed with: what a worst-case row carries on each. */
const LONGEST_WHY = [...IMAGE_NOT_KEPT_REASONS].sort((a, b) => b.length - a.length)[0] as string;
/** The longest rule a cleaning's refusal may name (core's closed list), as a not-kept row stores it. */
const LONGEST_DETAIL = [...IMAGE_CLEAN_DETAILS].sort((a, b) => b.length - a.length)[0] as string;
const REFERENCES = Array.from({ length: MAX_EMAIL_REFERENCES }, (_, i) =>
  messageId(MAX_STORED_MESSAGE_ID_LENGTH, String.fromCharCode(0x61 + i)),
);

describe('the row budgets hold every field at its cap', () => {
  test('a kept image’s facts, both at their widest, measured as Convex measures a document, fit their share', () => {
    const facts = {
      takenAt: { local: '2026-12-03T14:14:00', offsetMinutes: -Number.MAX_SAFE_INTEGER },
      position: {
        lat: -Number.MAX_VALUE,
        lon: -Number.MAX_VALUE,
        altitudeMeters: -Number.MAX_VALUE,
      },
    };
    // What the two fields add to an entry: the entry with them, less the entry without.
    const entry = { name: 'a.png', width: 1 };
    const measured = getDocumentSize({ ...entry, ...facts }) - getDocumentSize(entry);
    expect(measured).toBe(121);
    expect(measured).toBeLessThanOrEqual(IMAGE_FACTS);
    expect(IMAGE_FACTS).toBe(128);
  });

  test('any ticket: an emailed one with every field at its cap, and an app one’s context besides', async () => {
    const w = await world();
    const id = await w.emailedTicket({
      // An emailed ticket's own body is an opening excerpt at the app form's cap (B06-2).
      body: heavy(MAX_SUPPORT_BODY_LENGTH),
      fromEmail: heavy(MAX_EMAIL_ADDRESS_LENGTH),
      fromName: heavy(MAX_EMAIL_NAME_LENGTH),
      subject: heavy(MAX_EMAIL_SUBJECT_LENGTH),
      emailMessageId: messageId(MAX_STORED_MESSAGE_ID_LENGTH),
      emailReferences: REFERENCES,
      strayToken: true,
      inboundCount: 50,
      heldForLane: true,
      context: {
        route: `/${heavy(MAX_SUPPORT_ROUTE_LENGTH - 1)}`,
        viewport: '99999x99999',
        appVersion: heavy(MAX_SUPPORT_CONTEXT_LABEL_LENGTH),
        platform: heavy(MAX_SUPPORT_CONTEXT_LABEL_LENGTH),
        deviceModel: heavy(MAX_SUPPORT_CONTEXT_LABEL_LENGTH),
        sentryEventId: heavy(MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH),
      },
      resolvedByUserId: w.admin.id,
      resolvedAt: Date.now(),
    });
    const row = (await w.t.run((ctx) => ctx.db.get(id))) as Doc<'supportTickets'>;
    expect(getDocumentSize(row)).toBeLessThanOrEqual(ROW_MAX.supportTicket);
    // Honest, not padded: the slack is the row's ids, literals and numbers, under 8 KiB.
    expect(ROW_MAX.supportTicket - getDocumentSize(row)).toBeLessThan(8 * 1024);
  });

  test('an app ticket at its caps, with the token and chain an emailed answer gives it', async () => {
    const w = await world();
    const id = await w.skater.as.mutation(api.support.create, {
      category: 'account',
      body: heavy(MAX_SUPPORT_BODY_LENGTH),
      context: {
        route: `/${heavy(MAX_SUPPORT_ROUTE_LENGTH - 1)}`,
        viewport: '99999x99999',
        appVersion: heavy(MAX_SUPPORT_CONTEXT_LABEL_LENGTH),
        platform: heavy(MAX_SUPPORT_CONTEXT_LABEL_LENGTH),
        deviceModel: heavy(MAX_SUPPORT_CONTEXT_LABEL_LENGTH),
        sentryEventId: heavy(MAX_SUPPORT_SENTRY_EVENT_ID_LENGTH),
      },
    });
    await w.t.run((ctx) =>
      ctx.db.patch(id, {
        threadToken: token(9),
        emailReferences: REFERENCES,
        resolvedByUserId: w.admin.id,
        resolvedAt: Date.now(),
        status: 'resolved',
      }),
    );
    const row = (await w.t.run((ctx) => ctx.db.get(id))) as Doc<'supportTickets'>;
    // One kind since B06-2: an app ticket's worst is a ticket's, less the email's own few fields.
    expect(getDocumentSize(row)).toBeLessThanOrEqual(ROW_MAX.supportTicket);
    expect(ROW_MAX.supportTicket - getDocumentSize(row)).toBeLessThan(12 * 1024);
  });

  test('a message: an inbound one with every field at its cap', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket();
    const id = await w.inbound(ticketId, {
      body: heavy(MAX_INBOUND_BODY_LENGTH),
      fromEmail: heavy(MAX_EMAIL_ADDRESS_LENGTH),
      emailMessageId: messageId(MAX_STORED_MESSAGE_ID_LENGTH),
      bodyCut: true,
      opening: true,
      automated: 'autoReply',
      emailAuth: 'unknown',
      receivedAt: Date.now(),
      attachmentsDropped: ATTACHMENTS,
      clientKey: 'k'.repeat(64),
      removedAt: Date.now(),
    });
    const row = (await w.t.run((ctx) => ctx.db.get(id))) as Doc<'supportMessages'>;
    expect(getDocumentSize(row)).toBeLessThanOrEqual(ROW_MAX.supportMessage);
    expect(ROW_MAX.supportMessage - getDocumentSize(row)).toBeLessThan(8 * 1024);
  });

  test('a message listing ten attachments, each with the longest reason, every field at its cap', async () => {
    // An auto-reply's images are listed with a reason too (`automated`), so all ten can carry one.
    const w = await world();
    const ticketId = await w.emailedTicket();
    const id = await w.inbound(ticketId, {
      body: heavy(MAX_INBOUND_BODY_LENGTH),
      fromEmail: heavy(MAX_EMAIL_ADDRESS_LENGTH),
      emailMessageId: messageId(MAX_STORED_MESSAGE_ID_LENGTH),
      bodyCut: true,
      opening: true,
      automated: 'autoReply',
      emailAuth: 'unknown',
      attachmentsDropped: ATTACHMENTS.map((a) => ({ ...a, why: LONGEST_WHY as never })),
      clientKey: 'k'.repeat(64),
      removedAt: Date.now(),
      imagesPending: MAX_KEPT_IMAGES,
    });
    const row = (await w.t.run((ctx) => ctx.db.get(id))) as Doc<'supportMessages'>;
    expect(row.attachmentsDropped).toHaveLength(MAX_DROPPED_ATTACHMENTS);
    expect(row.attachmentsDropped?.every((a) => a.why === LONGEST_WHY)).toBe(true);
    expect(getDocumentSize(row)).toBeLessThanOrEqual(ROW_MAX.supportMessage);
  });

  test('a message with images: its ten slots shared by kept images and reasons, every field at its cap', async () => {
    // B06-6: a message describes at most ten attachments in all (core's `sortAttachments`): here
    // five listed with their reasons, and five kept images whose names are at their cap.
    const w = await world();
    const ticketId = await w.emailedTicket();
    const id = await w.inbound(ticketId, {
      body: heavy(MAX_INBOUND_BODY_LENGTH),
      fromEmail: heavy(MAX_EMAIL_ADDRESS_LENGTH),
      emailMessageId: messageId(MAX_STORED_MESSAGE_ID_LENGTH),
      bodyCut: true,
      opening: true,
      automated: 'autoReply',
      emailAuth: 'unknown',
      attachmentsDropped: ATTACHMENTS.slice(0, MAX_DROPPED_ATTACHMENTS - MAX_KEPT_IMAGES).map(
        (a) => ({ ...a, why: 'notCleaned' as const }),
      ),
      clientKey: 'k'.repeat(64),
      removedAt: Date.now(),
      imagesPending: MAX_KEPT_IMAGES,
    });
    await w.t.run(async (ctx) => {
      const images = [];
      for (let i = 0; i < MAX_KEPT_IMAGES; i++) {
        const imageId = await ctx.db.insert('emailImages', {
          lane: 'support',
          messageId: id,
          parentId: ticketId,
          ordinal: i,
          state: 'kept',
          createdAt: Date.now(),
          runs: 1,
        });
        const storageId = await ctx.storage.store(new Blob(['x']));
        images.push({
          imageId,
          storageId,
          type: 'heic' as const,
          bytes: Number.MAX_SAFE_INTEGER,
          name: heavy(MAX_ATTACHMENT_FILENAME_LENGTH),
          width: Number.MAX_SAFE_INTEGER,
          height: Number.MAX_SAFE_INTEGER,
          // Since 2026-12-14: the turn its EXIF orientation asks for, a number inside the slack.
          orientation: 8,
          // Since 2026-12-15: its place in the email, a number, and every fact a lane may keep, at
          // its widest (support keeps the first).
          ordinal: Number.MAX_SAFE_INTEGER,
          takenAt: { local: '2026-12-03T14:14:00', offsetMinutes: -Number.MAX_SAFE_INTEGER },
          position: {
            lat: -Number.MAX_VALUE,
            lon: -Number.MAX_VALUE,
            altitudeMeters: -Number.MAX_VALUE,
          },
        });
      }
      await ctx.db.patch(id, { images });
    });
    const row = (await w.t.run((ctx) => ctx.db.get(id))) as Doc<'supportMessages'>;
    expect(row.images).toHaveLength(MAX_KEPT_IMAGES);
    // Each entry's own fields, its name and facts aside, inside their share.
    const entry = row.images?.[0] as NonNullable<Doc<'supportMessages'>['images']>[number];
    const { name, takenAt, position, ...fields } = entry;
    const bare = { name, takenAt, position };
    // (Its optional facts are present here, so both are documents; the casts only say so.)
    const measured =
      getDocumentSize({ ...bare, ...fields } as never) - getDocumentSize(bare as never);
    expect(measured).toBeLessThanOrEqual(IMAGE_FIELDS);
    expect(getDocumentSize(row)).toBeLessThanOrEqual(ROW_MAX.supportMessage);
  });

  test('an emailed image’s row with every field at its cap', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket();
    const messageId_ = await w.inbound(ticketId);
    const id = await w.t.run(async (ctx) =>
      ctx.db.insert('emailImages', {
        lane: 'support',
        messageId: messageId_,
        parentId: ticketId,
        ordinal: MAX_KEPT_IMAGES - 1,
        state: 'notKept',
        createdAt: Date.now(),
        emailId: 'e'.repeat(128),
        attachmentId: 'a'.repeat(128),
        fromEmail: heavy(MAX_EMAIL_ADDRESS_LENGTH),
        filename: heavy(MAX_ATTACHMENT_FILENAME_LENGTH),
        contentType: heavy(MAX_ATTACHMENT_TYPE_LENGTH),
        size: Number.MAX_SAFE_INTEGER,
        runs: 2,
        claimedAt: Date.now(),
        scanFrom: Date.now(),
        storageId: await ctx.storage.store(new Blob(['x'])),
        keptAt: Date.now(),
        bytes: Number.MAX_SAFE_INTEGER,
        why: LONGEST_WHY as never,
        detail: LONGEST_DETAIL,
        erased: true,
        nextTryAt: Date.now(),
        tries: Number.MAX_SAFE_INTEGER,
      }),
    );
    const row = (await w.t.run((ctx) => ctx.db.get(id))) as Doc<'emailImages'>;
    expect(getDocumentSize(row)).toBeLessThanOrEqual(ROW_MAX.emailImage);
    expect(ROW_MAX.emailImage - getDocumentSize(row)).toBeLessThan(2 * 1024);
  });

  test('the hourly staff email’s close reads its whole ticket rows inside the transaction’s budget', () => {
    // `windowTally` reads up to `WINDOW_READ_LIMIT` whole ticket rows in one mutation, not Inbox
    // items. That is safe only while a ticket row stays small (an emailed ticket's full text lives on
    // its opening message, not its row): a ticket row grown back toward an email's size, or a larger
    // read, would push the close past Convex's read limit on a busy hour, and this fails first.
    expect(WINDOW_READ_LIMIT * ROW_MAX.supportTicket).toBeLessThanOrEqual(TX_BUDGET);
  });

  test('a full thread of inbound messages at the cap reads inside the limits, authors and all', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket({ body: heavy(MAX_SUPPORT_BODY_LENGTH) });
    const N = THREAD_MESSAGES + 20;
    await w.t.run(async (ctx) => {
      for (let i = 0; i < N; i++) {
        const body = `${String(i).padStart(4, '0')}${heavy(MAX_INBOUND_BODY_LENGTH - 4)}`;
        if (i % 10 === 9) {
          // A staff note now and then, so the authors are read after the budget is spent.
          await insertStaffMessage(ctx, {
            ticketId,
            kind: 'note',
            authorId: w.admin.id,
            body: body.slice(0, 2_000),
            createdAt: Date.now() + i,
          });
          continue;
        }
        await ctx.db.insert('supportMessages', {
          ticketId,
          kind: 'inbound',
          body,
          createdAt: Date.now() + i,
          fromEmail: heavy(MAX_EMAIL_ADDRESS_LENGTH),
          emailMessageId: messageId(MAX_STORED_MESSAGE_ID_LENGTH),
          bodyCut: true,
          attachmentsDropped: ATTACHMENTS,
        });
      }
    });
    const view = await w.item(ticketId);
    expect(view.messagesCut).toBe(true);
    expect(view.messages).toHaveLength(THREAD_MESSAGES);
    expect(view.messages.map((m) => Number(m.body?.slice(0, 4)))).toEqual(
      Array.from({ length: THREAD_MESSAGES }, (_, i) => N - THREAD_MESSAGES + i),
    );
    for (const m of view.messages) {
      if (m.kind === 'note') expect(m.author?.userId).toBe(w.admin.id);
      else expect(m.author).toBeNull();
    }
  });
});
