/**
 * **The console's emailed states** (B06, plan §4, §5.1, §5.3; D430): what the Inbox serves of an
 * emailed ticket and of every answer emailed into a thread, each fact beside its contrary case.
 *
 * - The head: an emailed ticket's sender, name, subject, sender check and stray mark — an app
 *   ticket's head carries none of it — and the account hint, read at view time and never stored:
 *   present, absent, ambiguous, on a suspended and on a banned account.
 * - Each inbound message: its own sender check, and whether it came from the conversation's address
 *   (`same`, `different`, `unknown`) — never the address a reply went to.
 * - The dock's facts: whether answers come back by email, whether the sender looks automated.
 * - The levers: a ticket from the viewer's own address, and a reply to our own domain, refused in the
 *   writes' own words, so the console never draws a lever its write refuses.
 * - The list row: the subject and who it is from.
 * - A viewer without the support read gets nothing, and no returned value ever carries a reply's
 *   recorded recipient or a departing account's kept key.
 * - The thread's budget with a full thread and the hint's reads, under the harness's limits.
 */

import {
  CAPABILITIES,
  MAX_EMAIL_ADDRESS_LENGTH,
  MAX_INBOUND_BODY_LENGTH,
  MAX_STORED_MESSAGE_ID_LENGTH,
  MAX_SUPPORT_REPLY_LENGTH,
  mintThreadToken,
  SUPPORT_STAFF_REFUSAL_MESSAGES,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { fileMember, ticketSource } from './lib/inboxItems';
import { HINT_PROFILES } from './lib/inboxViews';
import { CHARGED_QUERY_BUDGET, ROW_MAX } from './lib/readBudget';
import { insertStaffMessage, THREAD_MESSAGES } from './lib/supportThread';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

const SUPPORT = 'support+dev@skate.report';
const NOW = Date.parse('2026-12-14T15:00:00Z');
const OWN_ADDRESS = SUPPORT_STAFF_REFUSAL_MESSAGES.support_own_address;
const OWN_DOMAIN = SUPPORT_STAFF_REFUSAL_MESSAGES.support_reply_own_domain;
/** Values that must never leave the server, whatever they sit on. */
const RECIPIENT = 'recorded-recipient@example.test';
const KEPT_KEY = 'kept-for-the-erase@example.test';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.stubEnv('SUPPORT_INBOUND_EMAIL', SUPPORT);
  vi.stubEnv('SUPPORT_FROM_EMAIL', 'Gli Support <support@skate.report>');
  vi.stubEnv('RESEND_API_KEY', 're_test_placeholder');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const token = (n: number) => mintThreadToken(new Uint8Array(16).fill(n));
/** `€`: one UTF-16 unit, three bytes of UTF-8 — the heaviest a character counted by length gets. */
const heavy = (n: number) => '€'.repeat(n);

async function world() {
  const t = convexTest(schema, modules);
  let seq = 0;
  const person = async (
    subject: string,
    role: 'member' | 'moderator' | 'admin' = 'member',
    extra: Partial<Doc<'profiles'>> = {},
  ) => {
    seq++;
    const id = await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: subject,
        displayName: `${subject} Test-Person`,
        username: subject,
        driveTimePrefMinutes: 60,
        profileVisibility: 'public' as const,
        notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role,
        status: 'active' as const,
        createdAt: NOW - seq,
        ...extra,
      }),
    );
    return { id, subject, as: t.withIdentity({ subject }) };
  };
  const admin = await person('admin', 'admin', { email: 'admin@example.test' });
  const emailedTicket = (over: Partial<Doc<'supportTickets'>> = {}) =>
    t.run(async (ctx) => {
      const id = await ctx.db.insert('supportTickets', {
        category: 'other',
        body: 'Hello from my mail program',
        status: 'open',
        createdAt: Date.now(),
        origin: 'email',
        fromEmail: 'pat@example.test',
        fromName: 'Pat',
        subject: 'Lost my password',
        emailAuth: 'pass',
        threadToken: token(1),
        inboundCount: 1,
        ...over,
      });
      await ctx.db.insert('supportMessages', {
        ticketId: id,
        kind: 'inbound',
        body: 'Hello from my mail program',
        createdAt: Date.now(),
        fromEmail: over.fromEmail ?? 'pat@example.test',
        emailAuth: over.emailAuth ?? 'pass',
        via: 'token',
        opening: true,
      });
      await fileMember(ctx, ticketSource(id), { now: Date.now() });
      return id;
    });
  const inbound = (
    ticketId: Id<'supportTickets'>,
    at: number,
    over: Partial<Doc<'supportMessages'>> = {},
  ) =>
    t.run((ctx) =>
      ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: 'Thanks, that fixed it.',
        createdAt: at,
        fromEmail: 'pat@example.test',
        via: 'token',
        emailAuth: 'pass',
        ...over,
      }),
    );
  /** A sent reply whose recipient was recorded, as an answerable one on an app ticket is. */
  const sentReply = (ticketId: Id<'supportTickets'>, at: number, recipientEmail?: string) =>
    t.run((ctx) =>
      ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'reply',
        authorId: admin.id,
        body: 'Here is what we found.',
        createdAt: at,
        sendAfter: at + 60_000,
        status: 'sent',
        sentAt: at + 61_000,
        ...(recipientEmail !== undefined ? { recipientEmail } : {}),
      }),
    );
  const item = async (ticketId: Id<'supportTickets'>, as = admin.as) => {
    const read = await as.query(api.inbox.item, { ref: `ticket:${ticketId}`, now: Date.now() });
    if (read.item?.kind !== 'ticket') throw new Error('not a ticket');
    return read.item;
  };
  const itemIdOf = (ticketId: Id<'supportTickets'>) =>
    t.run(async (ctx) => {
      const member = await ctx.db
        .query('inboxItemMembers')
        .withIndex('by_source', (q) =>
          q.eq('sourceTable', 'supportTickets').eq('sourceId', ticketId),
        )
        .first();
      return member?.itemId as Id<'inboxItems'>;
    });
  return { t, person, admin, emailedTicket, inbound, sentReply, item, itemIdOf };
}

// ── The head ─────────────────────────────────────────────────────────────────────────────────

describe('an emailed ticket’s head', () => {
  test('the sender, the name beside it, the subject, the check and the stray mark', async () => {
    const w = await world();
    const id = await w.emailedTicket({ emailAuth: 'fail', strayToken: true });
    const view = await w.item(id);
    expect(view.ticket.email).toEqual({
      fromEmail: 'pat@example.test',
      fromName: 'Pat',
      subject: 'Lost my password',
      emailAuth: 'fail',
      stray: true,
      account: null,
    });
  });

  test('a bare one: no name, no subject, no check read, no stray mark', async () => {
    const w = await world();
    const id = await w.emailedTicket({
      fromName: undefined,
      subject: undefined,
      emailAuth: undefined,
    });
    expect((await w.item(id)).ticket.email).toEqual({
      fromEmail: 'pat@example.test',
      fromName: null,
      subject: null,
      emailAuth: 'unknown',
      stray: false,
      account: null,
    });
  });

  test('an app ticket’s head carries none of it', async () => {
    const w = await world();
    const skater = await w.person('skater', 'member', {
      email: 'pat@example.test',
      emailKey: 'pat@example.test',
    });
    const id = await skater.as.mutation(api.support.create, { category: 'bug', body: 'Map blank' });
    const view = await w.item(id);
    expect(view.ticket.email).toBeNull();
    expect(view.person?.person.userId).toBe(skater.id);
  });
});

describe('the account hint, read at view time and never stored', () => {
  test('present: the one live account holding the address, regardless of case', async () => {
    const w = await world();
    const sam = await w.person('sam', 'member', {
      email: 'PAT@Example.test',
      emailKey: 'pat@example.test',
    });
    const id = await w.emailedTicket();
    const before = await w.t.run((ctx) => ctx.db.get(id));
    expect((await w.item(id)).ticket.email?.account).toEqual({
      profileId: sam.id,
      username: 'sam',
      standing: 'active',
    });
    // Nothing about the match was written: the ticket is as it was, still nobody's.
    const after = await w.t.run((ctx) => ctx.db.get(id));
    expect(after).toEqual(before);
    expect(after?.userId).toBeUndefined();
    expect(after?.clerkUserId).toBeUndefined();
  });

  test('absent: no account holds it, and an app ticket beside it never answers', async () => {
    const w = await world();
    await w.person('other', 'member', {
      email: 'other@example.test',
      emailKey: 'other@example.test',
    });
    // Profiles with no address sit in the key's index under `undefined`: never a match.
    await w.person('blank');
    const id = await w.emailedTicket();
    expect((await w.item(id)).ticket.email?.account).toBeNull();
  });

  test('ambiguous: an address on two accounts is no hint at all', async () => {
    const w = await world();
    await w.person('one', 'member', { email: 'pat@example.test', emailKey: 'pat@example.test' });
    await w.person('two', 'member', { email: 'Pat@example.test', emailKey: 'pat@example.test' });
    const id = await w.emailedTicket();
    expect((await w.item(id)).ticket.email?.account).toBeNull();
  });

  test('on a suspended account, and on a banned one, it says so', async () => {
    const w = await world();
    const sam = await w.person('sam', 'member', {
      email: 'pat@example.test',
      emailKey: 'pat@example.test',
      status: 'suspended',
      suspendedUntil: NOW + 86_400_000,
    });
    const id = await w.emailedTicket();
    expect((await w.item(id)).ticket.email?.account?.standing).toBe('suspended');
    await w.t.run((ctx) => ctx.db.patch(sam.id, { status: 'banned', suspendedUntil: undefined }));
    expect((await w.item(id)).ticket.email?.account?.standing).toBe('banned');
  });

  test('never a deletion-pending account, and its kept key never leaves', async () => {
    const w = await world();
    await w.person('leaving', 'member', {
      email: 'pat@example.test',
      emailKey: 'pat@example.test',
      deletionRequestedAt: NOW - 1,
      deletionEmailKey: KEPT_KEY,
    });
    const id = await w.emailedTicket();
    const view = await w.item(id);
    expect(view.ticket.email?.account).toBeNull();
    expect(JSON.stringify(view)).not.toContain(KEPT_KEY);
  });
});

describe('a viewer without the support read gets nothing', () => {
  const floor = CAPABILITIES['inbox.support.read'].role;
  afterEach(() => {
    (CAPABILITIES['inbox.support.read'] as { role: string }).role = floor;
  });

  test('the item and the lane are refused, and a skater reads no Inbox at all', async () => {
    const w = await world();
    await w.person('sam', 'member', { email: 'pat@example.test', emailKey: 'pat@example.test' });
    const mod = await w.person('mod', 'moderator');
    const id = await w.emailedTicket();
    // A moderator holds the read today (D429): served.
    expect((await w.item(id, mod.as)).ticket.email?.account).not.toBeNull();
    // The read's floor raised back to admin: the moderator is refused, the hint with it.
    (CAPABILITIES['inbox.support.read'] as { role: string }).role = 'admin';
    await expect(w.item(id, mod.as)).rejects.toBeInstanceOf(ConvexError);
    await expect(
      mod.as.query(api.inbox.listPage, { lane: 'support', now: Date.now() }),
    ).rejects.toBeInstanceOf(ConvexError);
    const skater = await w.person('skater');
    await expect(w.item(id, skater.as)).rejects.toThrow();
  });
});

// ── Each message ─────────────────────────────────────────────────────────────────────────────

describe('each inbound message', () => {
  test('on an emailed ticket: its own check, and whether it came from the conversation’s address', async () => {
    const w = await world();
    const id = await w.emailedTicket();
    await w.inbound(id, NOW + 1, { emailAuth: 'fail' });
    await w.inbound(id, NOW + 2, { fromEmail: 'stranger@example.test', emailAuth: 'unknown' });
    await w.inbound(id, NOW + 3, { fromEmail: 'PAT@example.test', automated: 'bounce' });
    const view = await w.item(id);
    expect(view.messages.map((m) => [m.inbound?.emailAuth, m.inbound?.sender])).toEqual([
      ['pass', 'same'],
      ['fail', 'same'],
      ['unknown', 'different'],
      ['pass', 'same'],
    ]);
    // The opening message is still marked, the answers are not.
    expect(view.messages.map((m) => m.inbound?.opening)).toEqual([true, false, false, false]);
  });

  test('on an app ticket: unknown before any reply said where it went, then same or different', async () => {
    const w = await world();
    const skater = await w.person('skater', 'member', { email: 'sam@example.test' });
    const id = await skater.as.mutation(api.support.create, { category: 'bug', body: 'Map blank' });
    await w.inbound(id, NOW + 1, { fromEmail: 'sam@example.test' });
    await w.sentReply(id, NOW + 2, 'sam@example.test');
    await w.inbound(id, NOW + 3, { fromEmail: 'SAM@example.test' });
    await w.inbound(id, NOW + 4, { fromEmail: 'someone@example.test' });
    const view = await w.item(id);
    expect(view.messages.filter((m) => m.kind === 'inbound').map((m) => m.inbound?.sender)).toEqual(
      ['unknown', 'same', 'different'],
    );
    expect(view.messages.filter((m) => m.kind !== 'inbound').map((m) => m.inbound)).toEqual([null]);
  });
});

// ── The dock ─────────────────────────────────────────────────────────────────────────────────

describe('the reply dock’s facts', () => {
  test('answers come back by email only while the support address is set and is one address', async () => {
    const w = await world();
    const id = await w.emailedTicket();
    expect((await w.item(id)).answersByEmail).toBe(true);
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', '');
    expect((await w.item(id)).answersByEmail).toBe(false);
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', 'not an address');
    expect((await w.item(id)).answersByEmail).toBe(false);
  });

  test('the sender looks automated: from its opening or its newest email, and an app ticket not', async () => {
    const w = await world();
    const id = await w.emailedTicket();
    expect((await w.item(id)).senderAutomated).toBe(false);
    await w.inbound(id, NOW + 1, { automated: 'autoReply' });
    expect((await w.item(id)).senderAutomated).toBe(true);
    // A person writes again: the newest is theirs, and the opening was a person's.
    await w.inbound(id, NOW + 2);
    expect((await w.item(id)).senderAutomated).toBe(false);
    const skater = await w.person('skater');
    const app = await skater.as.mutation(api.support.create, { category: 'bug', body: 'x' });
    expect((await w.item(app)).senderAutomated).toBe(false);
  });
});

// ── The levers ───────────────────────────────────────────────────────────────────────────────

describe('a lever the write would refuse is refused in the item, in the write’s words', () => {
  test('a ticket from the viewer’s own address: reply, note and resolve, then reopen', async () => {
    const w = await world();
    const mod = await w.person('mod', 'moderator', { email: ' PAT@Example.TEST' });
    const id = await w.emailedTicket();
    const mine = await w.item(id, mod.as);
    expect(mine.can).toEqual({ reply: OWN_ADDRESS, note: OWN_ADDRESS, resolve: OWN_ADDRESS });
    // The write says exactly the same.
    const err = await mod.as
      .mutation(api.support.reply, { ticketId: id, body: 'Hi' })
      .catch((e: unknown) => e);
    expect((err as ConvexError<{ message: string }>).data.message).toBe(mine.can.reply);
    // Anyone else on staff may.
    expect((await w.item(id)).can).toEqual({ reply: null, note: null, resolve: null });
    await w.admin.as.mutation(api.support.resolve, { ticketId: id });
    expect((await w.item(id, mod.as)).can).toEqual({ reopen: OWN_ADDRESS });
    expect((await w.item(id)).can).toEqual({ reopen: null });
  });

  test('a reply to our own domain: the reply alone, from an emailed sender or an app filer’s mirror', async () => {
    const w = await world();
    const ours = await w.emailedTicket({
      fromEmail: 'someone@skate.report',
      threadToken: token(2),
    });
    expect((await w.item(ours)).can).toEqual({ reply: OWN_DOMAIN, note: null, resolve: null });
    const insider = await w.person('insider', 'member', { email: 'insider@post.skate.report' });
    const app = await insider.as.mutation(api.support.create, { category: 'bug', body: 'x' });
    const view = await w.item(app);
    expect(view.can.reply).toBe(OWN_DOMAIN);
    const err = await w.admin.as
      .mutation(api.support.reply, { ticketId: app, body: 'Hi' })
      .catch((e: unknown) => e);
    expect((err as ConvexError<{ message: string }>).data.message).toBe(view.can.reply);
    // Our own address first, as the write asks it first.
    const mod = await w.person('mod', 'moderator', { email: 'someone@skate.report' });
    expect((await w.item(ours, mod.as)).can.reply).toBe(OWN_ADDRESS);
  });
});

// ── The list row ─────────────────────────────────────────────────────────────────────────────

describe('a ticket’s row in the list', () => {
  test('emailed: its subject, and the name else the address; an app ticket’s carries neither', async () => {
    const w = await world();
    const named = await w.emailedTicket();
    const bare = await w.emailedTicket({
      fromName: undefined,
      subject: '   ',
      threadToken: token(3),
    });
    const skater = await w.person('skater');
    const app = await skater.as.mutation(api.support.create, { category: 'bug', body: 'x' });
    const page = await w.admin.as.query(api.inbox.listPage, { lane: 'support', now: Date.now() });
    const byItem = new Map(page.rows.map((r) => [r.itemId, r]));
    const rowOf = async (id: Id<'supportTickets'>) => {
      const r = byItem.get(await w.itemIdOf(id));
      if (r?.kind !== 'ticket') throw new Error('no ticket row');
      return r;
    };
    expect((await rowOf(named)).email).toEqual({ subject: 'Lost my password', from: 'Pat' });
    expect((await rowOf(bare)).email).toEqual({ subject: null, from: 'pat@example.test' });
    expect((await rowOf(bare)).snippet).toBe('Hello from my mail program');
    expect((await rowOf(app)).email).toBeNull();
  });
});

// ── Never served ─────────────────────────────────────────────────────────────────────────────

describe('what never leaves the server', () => {
  test('a reply’s recorded recipient and a departing account’s kept key, in the item and the list', async () => {
    const w = await world();
    const skater = await w.person('skater', 'member', {
      email: 'sam@example.test',
      deletionEmailKey: KEPT_KEY,
    });
    const app = await skater.as.mutation(api.support.create, { category: 'bug', body: 'x' });
    await w.sentReply(app, NOW + 1, RECIPIENT);
    await w.inbound(app, NOW + 2, { fromEmail: RECIPIENT });
    const emailed = await w.emailedTicket();
    await w.sentReply(emailed, NOW + 3, RECIPIENT);
    for (const id of [app, emailed]) {
      const served = JSON.stringify(await w.item(id));
      expect(served).not.toContain('recipientEmail');
      expect(served).not.toContain('deletionEmailKey');
      expect(served).not.toContain(KEPT_KEY);
    }
    // The answer from the recorded recipient reads `same`, without the recipient being served.
    const answer = (await w.item(app)).messages.find((m) => m.kind === 'inbound');
    expect(answer?.inbound?.sender).toBe('same');
    expect(answer?.inbound?.fromEmail).toBe(RECIPIENT);
    const page = JSON.stringify(
      await w.admin.as.query(api.inbox.listPage, { lane: 'support', now: Date.now() }),
    );
    expect(page).not.toContain('recipientEmail');
    expect(page).not.toContain(KEPT_KEY);
  });
});

// ── The budget ───────────────────────────────────────────────────────────────────────────────

describe('the item’s reads: a full thread and the hint, inside the limits', () => {
  test('the arithmetic: an app ticket’s whole thread fits at every profile’s worst, as before', () => {
    // The thread keeps one profile back for the authors after it. An app ticket reads its filer and
    // its resolver first; at their 1 MiB worst the newest 101 messages still fit.
    const before = ROW_MAX.supportTicket + ROW_MAX.inboxMember + 2 * ROW_MAX.profile;
    const room = Math.floor(
      (CHARGED_QUERY_BUDGET - before - ROW_MAX.profile) / ROW_MAX.supportMessage,
    );
    expect(room).toBeGreaterThanOrEqual(THREAD_MESSAGES + 1);
    // An emailed ticket reads the viewer and the hint's two profiles instead of a filer: at every
    // profile's 1 MiB worst an open one's thread is cut to 93 and says so — never past the budget.
    const emailed =
      ROW_MAX.supportTicket + ROW_MAX.inboxMember + (1 + HINT_PROFILES) * ROW_MAX.profile;
    expect(
      Math.floor((CHARGED_QUERY_BUDGET - emailed - ROW_MAX.profile) / ROW_MAX.supportMessage),
    ).toBe(93);
  });

  test('50 emails at the row maximum and 50 staff replies, with the hint and a resolver: whole', async () => {
    const w = await world();
    await w.person('sam', 'member', { email: 'pat@example.test', emailKey: 'pat@example.test' });
    const id = await w.emailedTicket({ body: heavy(5_000) });
    await w.t.run(async (ctx) => {
      const opening = await ctx.db
        .query('supportMessages')
        .withIndex('by_ticket_created', (q) => q.eq('ticketId', id))
        .first();
      if (opening) await ctx.db.delete(opening._id);
      for (let i = 0; i < THREAD_MESSAGES; i++) {
        const at = NOW + i;
        if (i % 2 === 1) {
          await insertStaffMessage(ctx, {
            ticketId: id,
            kind: 'reply',
            authorId: w.admin.id,
            body: heavy(MAX_SUPPORT_REPLY_LENGTH),
            createdAt: at,
            sendAfter: at + 60_000,
            status: 'sent',
            sentAt: at + 61_000,
          });
          continue;
        }
        await ctx.db.insert('supportMessages', {
          ticketId: id,
          kind: 'inbound',
          body: `${String(i).padStart(4, '0')}${heavy(MAX_INBOUND_BODY_LENGTH - 4)}`,
          createdAt: at,
          fromEmail: heavy(MAX_EMAIL_ADDRESS_LENGTH),
          emailMessageId: `<${'m'.repeat(MAX_STORED_MESSAGE_ID_LENGTH - 2)}>`,
          bodyCut: true,
          emailAuth: 'pass',
          ...(i === 0 ? { opening: true } : {}),
        });
      }
      await ctx.db.patch(id, { status: 'resolved', resolvedAt: NOW, resolvedByUserId: w.admin.id });
    });
    const view = await w.item(id);
    expect(view.messages).toHaveLength(THREAD_MESSAGES);
    expect(view.messagesCut).toBe(false);
    expect(view.ticket.email?.account?.username).toBe('sam');
    expect(view.ticket.resolvedBy?.userId).toBe(w.admin.id);
    for (const m of view.messages) {
      if (m.kind === 'reply') expect(m.author?.userId).toBe(w.admin.id);
      else expect(m.inbound?.sender).toBe('different');
    }
  });

  test('profiles near the document limit: the thread is cut and says so, and nothing throws', async () => {
    const w = await world();
    const big = 'x'.repeat(1_000_000);
    await w.person('sam', 'member', {
      email: 'pat@example.test',
      emailKey: 'pat@example.test',
      displayName: big,
    });
    const mod = await w.person('mod', 'moderator', { displayName: big });
    await w.t.run((ctx) => ctx.db.patch(w.admin.id, { displayName: big }));
    const id = await w.emailedTicket();
    await w.t.run(async (ctx) => {
      for (let i = 1; i <= THREAD_MESSAGES; i++) {
        await ctx.db.insert('supportMessages', {
          ticketId: id,
          kind: 'inbound',
          body: heavy(MAX_INBOUND_BODY_LENGTH),
          createdAt: NOW + i,
          fromEmail: 'pat@example.test',
          emailAuth: 'pass',
        });
      }
      await ctx.db.patch(id, { status: 'resolved', resolvedAt: NOW, resolvedByUserId: w.admin.id });
    });
    const view = await w.item(id, mod.as);
    expect(view.ticket.email?.account?.username).toBe('sam');
    expect(view.messagesCut).toBe(true);
    expect(view.messages.length).toBeGreaterThan(80);
    expect(view.messages.length).toBeLessThan(THREAD_MESSAGES);
  });
});
