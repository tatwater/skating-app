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
 * - A cut app thread's replies by fix instant, read for its answers' senders: the read, when it is
 *   made, and its floor at the bound.
 */

import {
  CAPABILITIES,
  INBOUND_PER_TICKET_TOTAL,
  MAX_EMAIL_ADDRESS_LENGTH,
  MAX_INBOUND_BODY_LENGTH,
  MAX_STORED_MESSAGE_ID_LENGTH,
  MAX_SUPPORT_REPLY_LENGTH,
  mintThreadToken,
  SUPPORT_STAFF_BEFORE_SEND,
  SUPPORT_STAFF_REFUSAL_MESSAGES,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { fileMember, ticketSource } from './lib/inboxItems';
import { HINT_PROFILES, InboxReader, itemOfRef, itemView } from './lib/inboxViews';
import { CHARGED_QUERY_BUDGET, ReadBudget, ROW_MAX } from './lib/readBudget';
import { ACCOUNT_MATCH_READ } from './lib/supportAccountMatch';
import { repliesFixedNewest } from './lib/supportLookups';
import { insertStaffMessage, THREAD_FIXED_REPLIES, THREAD_MESSAGES } from './lib/supportThread';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

const SUPPORT = 'support+dev@skate.report';
const NOW = Date.parse('2026-12-14T15:00:00Z');
const OWN_ADDRESS = SUPPORT_STAFF_REFUSAL_MESSAGES.support_own_address;
/** The own-domain refusal as the item says it in place, before anything is written. */
const OWN_DOMAIN = SUPPORT_STAFF_BEFORE_SEND.support_reply_own_domain;
/** Erase, to a staffer who isn't an admin. */
const ADMIN_ONLY = SUPPORT_STAFF_REFUSAL_MESSAGES.support_erase_admin_only;
const HOLD_ADMIN_ONLY = SUPPORT_STAFF_REFUSAL_MESSAGES.support_hold_admin_only;
/** And as the reply write refuses an attempted send. */
const OWN_DOMAIN_SENT = SUPPORT_STAFF_REFUSAL_MESSAGES.support_reply_own_domain;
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
        // Recorded together, as every writer records them: the recipient and when it was fixed.
        ...(recipientEmail !== undefined ? { recipientEmail, recipientFixedAt: at } : {}),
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
  /**
   * A kept image on `messageId`, as the keep run leaves one: its row, its file, and its entry on
   * the message (stored at 40 × 30, turned by `orientation` when given).
   */
  const keptImage = (
    messageId: Id<'supportMessages'>,
    ticketId: Id<'supportTickets'>,
    over: { name?: string; orientation?: number; pending?: number } = {},
  ) =>
    t.run(async (ctx) => {
      const imageId = await ctx.db.insert('emailImages', {
        lane: 'support',
        messageId,
        parentId: ticketId,
        ordinal: 0,
        state: 'kept',
        createdAt: Date.now(),
        runs: 1,
        emailId: 'em_never_served_image',
        attachmentId: 'att_never_served',
        fromEmail: 'pat@example.test',
        filename: 'never-served-original.png',
      });
      const storageId = await ctx.storage.store(new Blob(['x'], { type: 'image/png' }));
      await ctx.db.patch(imageId, { storageId, keptAt: Date.now(), bytes: 1 });
      const message = await ctx.db.get(messageId);
      await ctx.db.patch(messageId, {
        images: [
          ...(message?.images ?? []),
          {
            imageId,
            storageId,
            type: 'png' as const,
            bytes: 2_202_010,
            name: over.name ?? 'shore.png',
            width: 40,
            height: 30,
            ...(over.orientation !== undefined ? { orientation: over.orientation } : {}),
          },
        ],
        ...(over.pending !== undefined ? { imagesPending: over.pending } : {}),
      });
      return { imageId, storageId };
    });
  /** A ticket's opening message (`emailedTicket` writes one). */
  const openingOf = (ticketId: Id<'supportTickets'>) =>
    t.run(async (ctx) => {
      const m = await ctx.db
        .query('supportMessages')
        .withIndex('by_ticket_created', (q) => q.eq('ticketId', ticketId))
        .first();
      return m?._id as Id<'supportMessages'>;
    });
  return {
    t,
    person,
    admin,
    emailedTicket,
    inbound,
    sentReply,
    item,
    itemIdOf,
    keptImage,
    openingOf,
  };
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

  test('a suspension whose end has passed reads as over, as the sign-in gate reads it, swept or not', async () => {
    const w = await world();
    await w.person('sam', 'member', {
      email: 'pat@example.test',
      emailKey: 'pat@example.test',
      status: 'suspended',
      suspendedUntil: NOW - 1,
    });
    const id = await w.emailedTicket();
    expect((await w.item(id)).ticket.email?.account?.standing).toBe('active');
  });

  test('its read is the match’s own count, stated once', () => {
    expect(HINT_PROFILES).toBe(ACCOUNT_MATCH_READ);
    expect(ACCOUNT_MATCH_READ).toBe(2);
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

describe('the sidebar’s matched account (D480): shown with a passed check, never an identity', () => {
  /** The one account the address is on, active. */
  const sam = (w: Awaited<ReturnType<typeof world>>, extra: Partial<Doc<'profiles'>> = {}) =>
    w.person('sam', 'member', {
      email: 'pat@example.test',
      emailKey: 'pat@example.test',
      ...extra,
    });

  test('a passed check and one account: its User block, and the ticket still nobody’s', async () => {
    const w = await world();
    const account = await sam(w);
    const id = await w.emailedTicket();
    const before = await w.t.run((ctx) => ctx.db.get(id));
    const view = await w.item(id);
    expect(view.matchedPerson?.person.userId).toBe(account.id);
    expect(view.matchedPerson?.person.username).toBe('sam');
    expect(view.matchedPerson?.standing).toEqual({ status: 'active', until: null, by: null });
    // Shown, never owned: no author, nothing hung off one, and nothing written.
    expect(view.person).toBeNull();
    expect(view.personTickets).toBeNull();
    expect(view.related).toEqual({ flags: [], capped: false });
    expect(await w.t.run((ctx) => ctx.db.get(id))).toEqual(before);
  });

  test('a check that failed, or said nothing: no account, though the head’s hint still names it', async () => {
    const w = await world();
    await sam(w);
    for (const emailAuth of ['fail', 'unknown', undefined] as const) {
      const id = await w.emailedTicket({ emailAuth });
      const view = await w.item(id);
      expect(view.ticket.email?.account?.username).toBe('sam');
      expect(view.matchedPerson).toBeNull();
    }
  });

  test('no account, or two: none', async () => {
    const w = await world();
    const none = await w.emailedTicket();
    expect((await w.item(none)).matchedPerson).toBeNull();
    await w.person('one', 'member', { email: 'pat@example.test', emailKey: 'pat@example.test' });
    await w.person('two', 'member', { email: 'Pat@example.test', emailKey: 'pat@example.test' });
    const two = await w.emailedTicket();
    expect((await w.item(two)).matchedPerson).toBeNull();
  });

  test('a suspended account shows its suspension and its end; a banned one, the ban', async () => {
    const w = await world();
    const until = NOW + 86_400_000;
    const account = await sam(w, { status: 'suspended', suspendedUntil: until });
    const id = await w.emailedTicket();
    expect((await w.item(id)).matchedPerson?.standing).toEqual({
      status: 'suspended',
      until,
      by: null,
    });
    await w.t.run((ctx) =>
      ctx.db.patch(account.id, { status: 'banned', suspendedUntil: undefined }),
    );
    expect((await w.item(id)).matchedPerson?.standing.status).toBe('banned');
  });

  test('a deleted account, or one leaving, is never shown', async () => {
    const w = await world();
    const account = await sam(w, { status: 'deleted' });
    const id = await w.emailedTicket();
    expect((await w.item(id)).matchedPerson).toBeNull();
    await w.t.run((ctx) =>
      ctx.db.patch(account.id, { status: 'active', deletionRequestedAt: NOW - 1 }),
    );
    expect((await w.item(id)).matchedPerson).toBeNull();
  });

  test('an app ticket has none: its filer is its person', async () => {
    const w = await world();
    const account = await sam(w);
    const id = await account.as.mutation(api.support.create, {
      category: 'bug',
      body: 'Map blank',
    });
    const view = await w.item(id);
    expect(view.matchedPerson).toBeNull();
    expect(view.person?.person.userId).toBe(account.id);
  });

  test('the account’s own counts never take in the emailed ticket', async () => {
    const w = await world();
    const account = await sam(w);
    await w.emailedTicket();
    const own = await account.as.mutation(api.support.create, {
      category: 'bug',
      body: 'Map blank',
    });
    // One ticket of their own, open: the emailed one is not theirs to count.
    expect((await w.item(own)).personTickets).toEqual({ total: 1, resolved: 0, capped: false });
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
    // An answer with no address of its own: unknown, never "a different address" with none to show.
    await w.inbound(id, NOW + 4, { fromEmail: undefined });
    const view = await w.item(id);
    expect(view.messages.map((m) => [m.inbound?.emailAuth, m.inbound?.sender])).toEqual([
      ['pass', 'same'],
      ['fail', 'same'],
      ['unknown', 'different'],
      ['pass', 'same'],
      ['pass', 'unknown'],
    ]);
    // The opening message is still marked, the answers are not.
    expect(view.messages.map((m) => m.inbound?.opening)).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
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

  test('the sender looks automated: an emailed ticket whose newest email is an automatic reply', async () => {
    const w = await world();
    const id = await w.emailedTicket();
    expect((await w.item(id)).senderAutomated).toBe(false);
    await w.inbound(id, NOW + 1, { automated: 'autoReply' });
    expect((await w.item(id)).senderAutomated).toBe(true);
    // A person writes again after the auto-reply: the newest is theirs.
    await w.inbound(id, NOW + 2);
    expect((await w.item(id)).senderAutomated).toBe(false);
    // A bounce of our reply is the newest: the thread says it bounced; the person isn't automated.
    await w.inbound(id, NOW + 3, { automated: 'bounce', fromEmail: 'mailer-daemon@example.test' });
    expect((await w.item(id)).senderAutomated).toBe(false);
    // An app ticket whose reply drew an auto-reply: its sender is a signed-in person.
    const skater = await w.person('skater', 'member', { email: 'sam@example.test' });
    const app = await skater.as.mutation(api.support.create, { category: 'bug', body: 'x' });
    expect((await w.item(app)).senderAutomated).toBe(false);
    await w.sentReply(app, NOW + 4, 'sam@example.test');
    await w.inbound(app, NOW + 5, { fromEmail: 'sam@example.test', automated: 'autoReply' });
    expect((await w.item(app)).senderAutomated).toBe(false);
  });
});

// ── The levers ───────────────────────────────────────────────────────────────────────────────

describe('a lever the write would refuse is refused in the item, in the write’s words', () => {
  test('a ticket from the viewer’s own address: every answer is theirs; its Erase and legal hold are another admin’s (D505)', async () => {
    const w = await world();
    const mod = await w.person('mod', 'moderator', { email: ' PAT@Example.TEST' });
    const id = await w.emailedTicket();
    // A moderator's levers on their own are the ones they have on anyone's.
    expect((await w.item(id, mod.as)).can).toEqual({
      reply: null,
      note: null,
      resolve: null,
      erase: ADMIN_ONLY,
      hold: HOLD_ADMIN_ONLY,
    });
    await mod.as.mutation(api.support.addNote, { ticketId: id, body: 'Mine' });
    // An admin's own: Erase and the legal hold refused in the write's words, everything else theirs.
    const boss = await w.person('boss', 'admin', { email: 'boss@example.test' });
    const theirs = await w.emailedTicket({ fromEmail: 'boss@example.test', threadToken: token(3) });
    const mine = await w.item(theirs, boss.as);
    expect(mine.can).toEqual({
      reply: null,
      note: null,
      resolve: null,
      erase: OWN_ADDRESS,
      hold: OWN_ADDRESS,
    });
    const err = await boss.as
      .mutation(api.supportErase.erase, { ticketId: theirs })
      .catch((e: unknown) => e);
    expect((err as ConvexError<{ message: string }>).data.message).toBe(mine.can.erase);
    // Another admin may.
    expect((await w.item(theirs)).can).toEqual({
      reply: null,
      note: null,
      resolve: null,
      erase: null,
      hold: null,
    });
    await w.admin.as.mutation(api.support.resolve, { ticketId: id });
    expect((await w.item(id, mod.as)).can).toEqual({
      reopen: null,
      erase: ADMIN_ONLY,
      hold: HOLD_ADMIN_ONLY,
    });
    expect((await w.item(id)).can).toEqual({ reopen: null, erase: null, hold: null });
  });

  test('a reply to our own domain: the reply alone, from an emailed sender or an app filer’s mirror', async () => {
    const w = await world();
    const ours = await w.emailedTicket({
      fromEmail: 'someone@skate.report',
      threadToken: token(2),
    });
    expect((await w.item(ours)).can).toEqual({
      reply: OWN_DOMAIN,
      note: null,
      resolve: null,
      erase: null,
      hold: null,
    });
    const insider = await w.person('insider', 'member', { email: 'insider@post.skate.report' });
    const app = await insider.as.mutation(api.support.create, { category: 'bug', body: 'x' });
    const view = await w.item(app);
    expect(view.can.reply).toBe(OWN_DOMAIN);
    // The write refuses an attempted send in its own words, from the same source: that, and that
    // nothing was sent — which the item, saying it before anything is written, does not claim.
    const err = await w.admin.as
      .mutation(api.support.reply, { ticketId: app, body: 'Hi' })
      .catch((e: unknown) => e);
    expect((err as ConvexError<{ code: string; message: string }>).data).toEqual({
      code: 'support_reply_own_domain',
      message: OWN_DOMAIN_SENT,
    });
    expect(OWN_DOMAIN_SENT).toBe(`${view.can.reply} Nothing was sent.`);
    // From the viewer's own address too: their reply is theirs (D505), so the own domain answers.
    const mod = await w.person('mod', 'moderator', { email: 'someone@skate.report' });
    expect((await w.item(ours, mod.as)).can.reply).toBe(OWN_DOMAIN);
  });
});

// ── The list row ─────────────────────────────────────────────────────────────────────────────

describe('a ticket’s row in the list', () => {
  test('emailed: its subject, its address and the name beside it; an app ticket’s carries none', async () => {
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
    expect((await rowOf(named)).email).toEqual({
      subject: 'Lost my password',
      fromName: 'Pat',
      fromEmail: 'pat@example.test',
    });
    expect((await rowOf(bare)).email).toEqual({
      subject: null,
      fromName: null,
      fromEmail: 'pat@example.test',
    });
    expect((await rowOf(bare)).snippet).toBe('Hello from my mail program');
    expect((await rowOf(app)).email).toBeNull();
  });
});

// ── Kept images ──────────────────────────────────────────────────────────────────────────────

describe('an emailed message’s kept images', () => {
  test('each with its id, name, type, size and the shape it is shown at, and how many are pending', async () => {
    const w = await world();
    const id = await w.emailedTicket();
    const opening = await w.openingOf(id);
    const side = await w.keptImage(opening, id, { name: 'side.png', orientation: 6, pending: 2 });
    const before = await w.keptImage(opening, id, { name: 'before.png' });
    const answer = await w.inbound(id, NOW + 1);
    const item = await w.item(id);
    const first = item.messages.find((m) => m.messageId === opening);
    expect(first?.inbound?.images).toEqual([
      // Stored 40 × 30 and turned a quarter: shown 30 wide and 40 high.
      {
        imageId: side.imageId,
        type: 'png',
        bytes: 2_202_010,
        name: 'side.png',
        width: 30,
        height: 40,
        orientation: 6,
      },
      // Kept before orientation was stored: upright, as stored.
      {
        imageId: before.imageId,
        type: 'png',
        bytes: 2_202_010,
        name: 'before.png',
        width: 40,
        height: 30,
        orientation: 1,
      },
    ]);
    expect(first?.inbound?.imagesPending).toBe(2);
    // An answer with none: an empty list and nothing pending, never absent.
    const next = item.messages.find((m) => m.messageId === answer);
    expect(next?.inbound?.images).toEqual([]);
    expect(next?.inbound?.imagesPending).toBe(0);
  });

  test('Delete is drawn only beside a kept image, open or resolved, and refused in the write’s words', async () => {
    const w = await world();
    const mod = await w.person('mod', 'moderator', { email: 'PAT@example.test' });
    const plain = await w.emailedTicket();
    // No image shown: no Delete at all.
    expect((await w.item(plain)).can).toEqual({
      reply: null,
      note: null,
      resolve: null,
      erase: null,
      hold: null,
    });
    const id = await w.emailedTicket({ fromEmail: 'pat@example.test' });
    const { imageId } = await w.keptImage(await w.openingOf(id), id);
    expect((await w.item(id)).can).toEqual({
      reply: null,
      note: null,
      resolve: null,
      deleteImage: null,
      erase: null,
      hold: null,
    });
    // A moderator may delete, as an admin may — on an email from their own address too (D505).
    expect((await w.item(id, mod.as)).can.deleteImage).toBeNull();
    // Resolved, it is still drawn: deleting an image decides nothing.
    await w.admin.as.mutation(api.support.resolve, { ticketId: id });
    expect((await w.item(id)).can).toEqual({
      reopen: null,
      deleteImage: null,
      erase: null,
      hold: null,
    });
    expect((await w.item(id, mod.as)).can).toEqual({
      reopen: null,
      deleteImage: null,
      erase: ADMIN_ONLY,
      hold: HOLD_ADMIN_ONLY,
    });
    await mod.as.mutation(api.support.deleteImage, { imageId });
    // Gone, the item draws no Delete again, and the image is listed in its place.
    const after = await w.item(id);
    expect(after.can).toEqual({ reopen: null, erase: null, hold: null });
    expect(after.messages[0]?.inbound?.images).toEqual([]);
    expect(after.messages[0]?.inbound?.attachmentsDropped).toEqual([
      { filename: 'shore.png', contentType: 'image/png', size: 2_202_010, why: 'removed' },
    ]);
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

  test('no thread token, message id, references, account key or ledger field, in the item or the list', async () => {
    const w = await world();
    const TOKEN = token(9);
    const MESSAGE_ID = '<never-served-opening@mail.example.test>';
    const ANSWER_ID = '<never-served-answer@mail.example.test>';
    // The address is on an account, so the hint reads a profile holding its key.
    await w.person('sam', 'member', { email: 'pat@example.test', emailKey: 'pat@example.test' });
    const id = await w.emailedTicket({
      threadToken: TOKEN,
      emailMessageId: MESSAGE_ID,
      emailReferences: [MESSAGE_ID, ANSWER_ID],
    });
    const answer = await w.inbound(id, NOW + 1, { emailMessageId: ANSWER_ID });
    await w.sentReply(id, NOW + 2);
    // A kept image on the answer (B06-6): its id is served, never its file's or the email's.
    const image = await w.keptImage(answer, id);
    // The ledger's row for the answer, pointing at the ticket.
    await w.t.run((ctx) =>
      ctx.db.insert('supportInbound', {
        emailId: 'em_never_served',
        receivedAt: NOW + 1,
        fromEmail: 'pat@example.test',
        messageId: ANSWER_ID,
        token: TOKEN,
        strayTag: true,
        outcome: 'threaded',
        ticketId: id,
        accepted: true,
        attempts: 1,
        deferrals: 0,
        fetchGen: 1,
      }),
    );
    const NEVER_KEYS = [
      'recipientEmail',
      'deletionEmailKey',
      'threadToken',
      'emailKey',
      'emailMessageId',
      'emailReferences',
      // The ledger's own fields.
      'emailId',
      'receivedAt',
      'token',
      'strayTag',
      'outcome',
      'dropWhy',
      'accepted',
      'attempts',
      'deferrals',
      'fetchGen',
      // A kept image's file: the one unserved field on the message's own list of its images. The view
      // reads that list, never the image's row (whose email ids and original name it never sees), and
      // the list's served shape is pinned exactly in "an emailed message’s kept images" above.
      'storageId',
    ];
    const keysOf = (value: unknown, into = new Set<string>()): Set<string> => {
      if (Array.isArray(value)) for (const v of value) keysOf(v, into);
      else if (value !== null && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) {
          into.add(k);
          keysOf(v, into);
        }
      }
      return into;
    };
    const item = await w.item(id);
    const page = await w.admin.as.query(api.inbox.listPage, { lane: 'support', now: Date.now() });
    // The read was a real one: the hint, the answer and the row are all there.
    expect(item.ticket.email?.account?.username).toBe('sam');
    expect(item.messages).toHaveLength(3);
    expect(item.messages.some((m) => m.inbound?.images[0]?.imageId === image.imageId)).toBe(true);
    expect(page.rows.some((r) => r.kind === 'ticket' && r.email !== null)).toBe(true);
    for (const served of [item, page]) {
      const keys = keysOf(JSON.parse(JSON.stringify(served)));
      for (const key of NEVER_KEYS) expect(keys.has(key), key).toBe(false);
      const text = JSON.stringify(served);
      for (const value of [TOKEN, MESSAGE_ID, ANSWER_ID, 'em_never_served', image.storageId]) {
        expect(text).not.toContain(value);
      }
    }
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
    // profile's 1 MiB worst an open one's thread is cut to 92 and says so — never past the budget.
    const emailed =
      ROW_MAX.supportTicket + ROW_MAX.inboxMember + (1 + HINT_PROFILES) * ROW_MAX.profile;
    expect(
      Math.floor((CHARGED_QUERY_BUDGET - emailed - ROW_MAX.profile) / ROW_MAX.supportMessage),
    ).toBe(92);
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
    // The side's account (D480) is read before the thread: a full one never crowds it out.
    expect(view.matchedPerson?.person.username).toBe('sam');
    expect(view.ticket.resolvedBy?.userId).toBe(w.admin.id);
    for (const m of view.messages) {
      if (m.kind === 'reply') expect(m.author?.userId).toBe(w.admin.id);
      else expect(m.inbound?.sender).toBe('different');
    }
  });

  test('staff authors near the document limit: the thread stops at the first it can’t read, newest kept', async () => {
    const w = await world();
    const big = 'x'.repeat(1_000_000);
    // Three staffers near the document limit wrote the thread, and a fourth reads it.
    const staff = await Promise.all(
      ['s1', 's2', 's3'].map((n) => w.person(n, 'moderator', { displayName: big })),
    );
    const viewer = await w.person('viewer', 'moderator', { displayName: big });
    const skater = await w.person('skater', 'member', { email: 'sam@example.test' });
    const id = await skater.as.mutation(api.support.create, { category: 'bug', body: 'Map blank' });
    await w.t.run(async (ctx) => {
      for (let i = 0; i < THREAD_MESSAGES; i++) {
        const author = staff[i % staff.length];
        if (!author) throw new Error('no author');
        await insertStaffMessage(ctx, {
          ticketId: id,
          kind: 'note',
          authorId: author.id,
          body: `note ${i}`,
          createdAt: NOW + i,
        });
      }
    });
    const view = await w.item(id, viewer.as);
    expect(view.messagesCut).toBe(true);
    expect(view.messages.length).toBeGreaterThan(0);
    expect(view.messages.length).toBeLessThan(THREAD_MESSAGES);
    // What is shown is the newest, oldest first, each with its author read.
    expect(view.messages.at(-1)?.body).toBe(`note ${THREAD_MESSAGES - 1}`);
    const bodies = view.messages.map((m) => m.body);
    expect(bodies).toEqual(
      Array.from(
        { length: bodies.length },
        (_, k) => `note ${THREAD_MESSAGES - bodies.length + k}`,
      ),
    );
    for (const m of view.messages) expect(m.author).not.toBeNull();
  });

  test('a cut app thread (its authors near the document limit): the reply cut away is still read for its answers', async () => {
    const w = await world();
    const big = 'x'.repeat(1_000_000);
    const [a, b, c] = await Promise.all(
      ['s1', 's2', 's3'].map((n) => w.person(n, 'moderator', { displayName: big })),
    );
    if (!a || !b || !c) throw new Error('no staff');
    const viewer = await w.person('viewer', 'moderator', { displayName: big });
    const skater = await w.person('skater', 'member', { email: 'sam@example.test' });
    const id = await skater.as.mutation(api.support.create, { category: 'bug', body: 'Map blank' });
    await w.t.run(async (ctx) => {
      // The oldest: the reply that recorded where replies went, by a staffer whose row is read last.
      await ctx.db.insert('supportMessages', {
        ticketId: id,
        kind: 'reply',
        authorId: a.id,
        body: 'Here is what we found.',
        createdAt: NOW,
        sendAfter: NOW + 60_000,
        status: 'sent',
        sentAt: NOW + 61_000,
        recipientEmail: 'sam@example.test',
        recipientFixedAt: NOW,
      });
      // Then a full thread: notes by two other staffers, and the person's answers from that address.
      for (let i = 1; i < THREAD_MESSAGES; i++) {
        if (i % 2 === 1) {
          await insertStaffMessage(ctx, {
            ticketId: id,
            kind: 'note',
            authorId: ((i >> 1) % 2 === 0 ? b : c).id,
            body: `note ${i}`,
            createdAt: NOW + i,
          });
        } else {
          await ctx.db.insert('supportMessages', {
            ticketId: id,
            kind: 'inbound',
            body: `answer ${i}`,
            createdAt: NOW + i,
            fromEmail: 'sam@example.test',
            via: 'token',
            emailAuth: 'pass',
          });
        }
      }
    });
    const sendersOf = (view: Awaited<ReturnType<typeof w.item>>) =>
      view.messages.filter((m) => m.kind === 'inbound').map((m) => m.inbound?.sender);
    // Read whole (a viewer whose own row is small), every answer is from where the reply went.
    const whole = await w.item(id);
    expect(whole.messagesCut).toBe(false);
    expect(whole.messages[0]?.kind).toBe('reply');
    expect(new Set(sendersOf(whole))).toEqual(new Set(['same']));
    // Cut before the reply (the authors' budget, `keptCount`): what is left of the budget still reads
    // the ticket's replies by fix instant, so the answers shown are read against the one cut away.
    const cut = await w.item(id, viewer.as);
    expect(cut.messagesCut).toBe(true);
    expect(cut.messages.some((m) => m.kind === 'reply')).toBe(false);
    expect(sendersOf(cut).length).toBeGreaterThan(0);
    expect(new Set(sendersOf(cut))).toEqual(new Set(['same']));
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
    // Cut thread or not, the side still shows the account the hint names (D480).
    expect(view.matchedPerson?.person.username).toBe('sam');
    expect(view.messagesCut).toBe(true);
    expect(view.messages.length).toBeGreaterThan(80);
    expect(view.messages.length).toBeLessThan(THREAD_MESSAGES);
  });
});

// ── A cut thread's replies by fix instant ────────────────────────────────────────────────────

describe('a cut app thread reads its replies by fix instant for its answers', () => {
  /** An app ticket filed by Sam, and a writer of its messages: `createdAt` at `NOW + 10 × i`. */
  async function appThread() {
    const w = await world();
    const skater = await w.person('skater', 'member', { email: 'sam@example.test' });
    const id = await skater.as.mutation(api.support.create, { category: 'bug', body: 'Map blank' });
    const at = (i: number) => NOW + 10 * i;
    const put = (
      rows: [number, 'note' | 'answer' | 'reply', Partial<Omit<Doc<'supportMessages'>, 'kind'>>?][],
    ) =>
      w.t.run(async (ctx) => {
        for (const [i, kind, over] of rows) {
          if (kind === 'note') {
            await insertStaffMessage(ctx, {
              ticketId: id,
              kind: 'note',
              authorId: w.admin.id,
              body: `note ${i}`,
              createdAt: at(i),
            });
          } else if (kind === 'reply') {
            await insertStaffMessage(ctx, {
              ticketId: id,
              kind: 'reply',
              authorId: w.admin.id,
              body: `reply ${i}`,
              createdAt: at(i),
              sendAfter: at(i) + 1,
              status: 'sent',
              sentAt: at(i) + 1,
              recipientEmail: 'sam@example.test',
              recipientFixedAt: at(i) + 1,
              ...over,
            });
          } else {
            await ctx.db.insert('supportMessages', {
              ticketId: id,
              kind: 'inbound',
              body: `answer ${i}`,
              createdAt: at(i),
              fromEmail: 'sam@example.test',
              via: 'token',
              emailAuth: 'pass',
              ...over,
            });
          }
        }
      });
    const notes = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, k) => [from + k, 'note'] as [number, 'note']);
    const answersIn = async (as = w.admin.as) => {
      const view = await w.item(id, as);
      return {
        view,
        answers: view.messages.flatMap((m) =>
          m.kind === 'inbound' && m.inbound ? [{ body: m.body, ...m.inbound }] : [],
        ),
      };
    };
    return { w, id, at, put, notes, answersIn };
  }

  test('the read: only replies whose recipient was fixed, newest fixed first — never a note, an answer or an unfixed reply', async () => {
    const { w, id, at, put } = await appThread();
    await put([
      [0, 'note'],
      [1, 'answer'],
      [2, 'reply', { recipientFixedAt: at(2) + 500 }],
      // A reply whose send is known not to have left: its recipient and instant both cleared.
      [3, 'reply', { status: 'failed', recipientEmail: undefined, recipientFixedAt: undefined }],
      [4, 'reply'],
      // Still waiting out its window: nothing recorded yet.
      [5, 'reply', { status: 'settling', recipientEmail: undefined, recipientFixedAt: undefined }],
    ]);
    const read = (limit: number) =>
      w.t.run(async (ctx) => {
        const got = await repliesFixedNewest(ctx, id, limit);
        return { bodies: got.replies.map((m) => m.body), cut: got.cut };
      });
    expect(await read(5)).toEqual({ bodies: ['reply 2', 'reply 4'], cut: false });
    expect(await read(2)).toEqual({ bodies: ['reply 2', 'reply 4'], cut: false });
    // One past the limit came back: more may remain.
    expect(await read(1)).toEqual({ bodies: ['reply 2', 'reply 4'], cut: true });
    expect(await read(0)).toEqual({ bodies: ['reply 2'], cut: true });
    // Asked for none: nothing read, and nothing known.
    expect(await read(-1)).toEqual({ bodies: [], cut: true });
  });

  test('the common case: the reply an answer is read against is older than the window, and still read', async () => {
    const { put, notes, answersIn } = await appThread();
    // The reply that fixed where replies went, then 111 more: the window is the newest 100.
    const rows: Parameters<typeof put>[0] = [[0, 'reply'], ...notes(1, 11)];
    for (let i = 12; i <= 111; i++) rows.push([i, i % 2 === 0 ? 'answer' : 'note']);
    await put(rows);
    const { view, answers } = await answersIn();
    expect(view.messagesCut).toBe(true);
    expect(view.messages).toHaveLength(THREAD_MESSAGES);
    expect(view.messages.some((m) => m.kind === 'reply')).toBe(false);
    expect(answers).toHaveLength(50);
    // Each from where the reply went, by its token, its check passed: the facts the console marks
    // "Answered from this address" (`ticketModel.inboundView`).
    for (const a of answers)
      expect([a.sender, a.via, a.emailAuth]).toEqual(['same', 'token', 'pass']);
  });

  test('the rare case: a reply in the window written later but fixed earlier yields to the one fixed after it', async () => {
    const { at, put, notes, answersIn } = await appThread();
    await put([
      // Written first and cut from the window, but its recipient fixed last.
      [0, 'reply', { recipientFixedAt: at(70) }],
      ...notes(1, 49),
      // In the window: written later, fixed earlier, to an older address.
      [50, 'reply', { recipientEmail: 'old@example.test' }],
      ...notes(51, 59),
      [60, 'answer', { fromEmail: 'old@example.test' }],
      ...notes(61, 79),
      [80, 'answer'],
      ...notes(81, 111),
    ]);
    const { view, answers } = await answersIn();
    expect(view.messagesCut).toBe(true);
    expect(view.messages.some((m) => m.body === 'reply 0')).toBe(false);
    // Between the two fixes, the shown reply governs; after both, the one cut away does.
    expect(answers.map((a) => [a.body, a.sender])).toEqual([
      ['answer 60', 'same'],
      ['answer 80', 'same'],
    ]);
  });

  test('at the edge: 100+ messages, 50 answers at their caps and the read cut at its bound — inside the limits, unknown only at the floor', async () => {
    const { put, notes, answersIn } = await appThread();
    const answer = { body: heavy(MAX_INBOUND_BODY_LENGTH), bodyCut: true as const };
    const reply = { body: heavy(MAX_SUPPORT_REPLY_LENGTH) };
    // 42 fixed replies (the bound and one past it, and one more the read never reaches), 50
    // answers, 20 notes: 112 messages, the window the newest 100.
    const rows: Parameters<typeof put>[0] = [[0, 'reply', reply], ...notes(1, 11)];
    rows.push([12, 'reply', reply], [13, 'answer', answer]);
    for (let k = 2; k <= THREAD_FIXED_REPLIES + 1; k++) {
      rows.push([10 + 2 * k, 'reply', reply], [11 + 2 * k, 'answer', answer]);
    }
    for (let i = 94; i <= 102; i++) rows.push([i, 'answer', answer]);
    rows.push(...notes(103, 111));
    expect(rows).toHaveLength(112);
    expect(rows.filter(([, kind]) => kind === 'answer')).toHaveLength(INBOUND_PER_TICKET_TOTAL);
    expect(rows.filter(([, kind]) => kind === 'reply')).toHaveLength(THREAD_FIXED_REPLIES + 2);
    await put(rows);
    const { view, answers } = await answersIn();
    expect(view.messagesCut).toBe(true);
    expect(view.messages).toHaveLength(THREAD_MESSAGES);
    expect(answers).toHaveLength(INBOUND_PER_TICKET_TOTAL);
    // The read stops at `reply 12`, the floor: the answer read against it may have a tie never read.
    expect(answers[0]?.sender).toBe('unknown');
    expect(new Set(answers.slice(1).map((a) => a.sender))).toEqual(new Set(['same']));
  });

  test('the arithmetic: the read fits beside a full window, and 50 would not', () => {
    const window = (THREAD_MESSAGES + 1) * ROW_MAX.supportMessage;
    const left = CHARGED_QUERY_BUDGET - window;
    expect(left).toBe(3_572_809);
    expect(left - (THREAD_FIXED_REPLIES + 1) * ROW_MAX.supportMessage).toBe(340_902);
    expect(51 * ROW_MAX.supportMessage).toBeGreaterThan(left);
  });

  test('read only when it can matter: an app ticket’s cut window, never a whole one, never an emailed ticket’s', async () => {
    const { w, id, put, notes } = await appThread();
    /** `itemView` over a ctx whose queries record the index each reads by. */
    const indexesOf = (ticketId: Id<'supportTickets'>) =>
      w.t.run(async (ctx) => {
        const used: string[] = [];
        const db = new Proxy(ctx.db, {
          get(target, p) {
            const v = Reflect.get(target, p, target);
            if (p !== 'query') return typeof v === 'function' ? v.bind(target) : v;
            return (table: never) => {
              const q = target.query(table);
              return new Proxy(q, {
                get(qt, qp) {
                  const qv = Reflect.get(qt, qp, qt) as (...a: unknown[]) => unknown;
                  if (qp !== 'withIndex') return typeof qv === 'function' ? qv.bind(qt) : qv;
                  return (name: string, range?: unknown) => {
                    used.push(`${table}.${name}`);
                    return qv.call(qt, name, range);
                  };
                },
              });
            };
          },
        });
        const item = await itemOfRef(ctx, `ticket:${ticketId}`);
        if (!item) throw new Error('no item');
        const r = new InboxReader(
          { ...ctx, db } as typeof ctx,
          new ReadBudget(CHARGED_QUERY_BUDGET),
          NOW,
          w.admin.id,
          true,
        );
        expect(await itemView(r, item)).not.toBeNull();
        return used.filter((u) => u === 'supportMessages.by_ticket_fixed').length;
      });
    // A whole thread holds every reply it is read against.
    await put([[0, 'reply'], [1, 'answer'], ...notes(2, 50)]);
    expect(await indexesOf(id)).toBe(0);
    // Past the window: read once.
    await put([[51, 'answer'], ...notes(52, 111)]);
    expect(await indexesOf(id)).toBe(1);
    // Past the window with no answer shown (notes and replies only): no verdict to read, nothing read.
    const kim = await w.person('kim', 'member', { email: 'kim@example.test' });
    const quiet = await kim.as.mutation(api.support.create, { category: 'bug', body: 'No map' });
    await w.t.run(async (ctx) => {
      for (let i = 0; i <= THREAD_MESSAGES + 10; i++) {
        if (i % 2 === 0) {
          await insertStaffMessage(ctx, {
            ticketId: quiet,
            kind: 'note',
            authorId: w.admin.id,
            body: `note ${i}`,
            createdAt: NOW + i,
          });
          continue;
        }
        // A sent reply with its recipient recorded, written as a row (the helper takes none).
        await ctx.db.insert('supportMessages', {
          ticketId: quiet,
          kind: 'reply',
          authorId: w.admin.id,
          body: `reply ${i}`,
          createdAt: NOW + i,
          sendAfter: NOW + i + 1,
          status: 'sent',
          sentAt: NOW + i + 1,
          recipientEmail: 'kim@example.test',
          recipientFixedAt: NOW + i + 1,
        });
      }
    });
    expect(await indexesOf(quiet)).toBe(0);
    // An emailed ticket's replies go to its `fromEmail`: past the window, still nothing read.
    const emailed = await w.emailedTicket();
    await w.t.run(async (ctx) => {
      for (let i = 1; i <= THREAD_MESSAGES + 10; i++) {
        await ctx.db.insert('supportMessages', {
          ticketId: emailed,
          kind: 'inbound',
          body: `answer ${i}`,
          createdAt: NOW + i,
          fromEmail: 'pat@example.test',
          emailAuth: 'pass',
        });
      }
    });
    expect(await indexesOf(emailed)).toBe(0);
  });
});
