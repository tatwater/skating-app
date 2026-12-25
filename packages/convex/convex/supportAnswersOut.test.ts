/**
 * **Answers out** (B06, plan §5.1, §5.3, §6.1, §9; D431): a staff reply the person can simply
 * answer, and who may not answer.
 *
 * - With `SUPPORT_INBOUND_EMAIL` set, every reply — an app ticket's too — carries the ticket's reply
 *   address (an app ticket's token minted once, at its first reply's claim), its subject and threading
 *   headers, and the footer that says to just reply. Unset, the reply is exactly the one before email
 *   in: D284's footer, the fixed subject and `SUPPORT_REPLY_TO_EMAIL`.
 * - The app ticket's round trip: a reply, the person's answer by email to its reply address, another
 *   reply — one ticket, its messages in order, the answer told "from this address" against where the
 *   reply went.
 * - Who may not answer: a staff member whose own address sent an emailed ticket (D289 read by
 *   address), and nobody to an address at our own domain; staff and operator mail never goes to the
 *   support address.
 *
 * No test reaches a provider: `fetch` is stubbed (Resend's sends, Clerk's users).
 */

import {
  EMAIL_REF_PATTERN,
  INBOUND_PER_TICKET_TOTAL,
  mintThreadToken,
  replyAddressFor,
} from '@skating/core';
import { hudStamp, hudWhen } from '@skating/email';
import { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { fileMember, ticketSource } from './lib/inboxItems';
import { DECIDED_REFUSAL } from './lib/inboxRules';
import { profileEmailFields, profileEmailKeyOf } from './lib/profileEmail';
import { inboundByEmailId } from './lib/supportLookups';
import {
  fixedHistory,
  inboundSenders,
  ownAddressRefusal,
  SEND_ACTION_LIMIT_MS,
  SUPPORT_REPLY_FOOTER,
  SUPPORT_REPLY_FOOTER_ANSWERABLE,
  SUPPORT_REPLY_SUBJECT,
  senderLooksAutomated,
  supportUndoRefusal,
} from './lib/supportThread';
import { reopenTicketImpl, resolveTicketImpl } from './lib/supportWrites';
import { undoState } from './lib/undo';
import type { UndoViewer } from './lib/undoTypes';
import { atSupportAddress, SUPPORT_ADDRESS_SKIPPED_LOG } from './operatorAlerts';
import schema from './schema';
import { REPLY_OWN_DOMAIN_LOG } from './support';

const modules = import.meta.glob('./**/*.*s');

const SUPPORT = 'support+dev@skate.report';
const SUPPORT_FROM = 'Gli Support <support@skate.report>';
const NOW = Date.parse('2026-12-14T15:00:00Z');
const OWN_ADDRESS = 'This came from your own email address.';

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

/** A Resend send as it left: the JSON body and the request's headers. */
type Sent = {
  to: string;
  from: string;
  subject: string;
  text: string;
  html: string;
  reply_to?: string;
  headers?: Record<string, string>;
  tags?: Array<{ name: string; value: string }>;
};
const sent: Sent[] = [];
let clerkAddresses: Record<string, string> = {};
/** Run as a send reaches Resend, before it is answered: what the row says while the email leaves. */
let beforeSend: ((mail: Sent) => Promise<void>) | null = null;
/** Resend's answer to a send: accepted unless a test says otherwise. */
let resendStatus = 200;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  sent.length = 0;
  clerkAddresses = {};
  beforeSend = null;
  resendStatus = 200;
  vi.stubEnv('RESEND_API_KEY', 're_test_placeholder');
  vi.stubEnv('RESEND_FROM_EMAIL', 'gli@example.test');
  vi.stubEnv('SUPPORT_FROM_EMAIL', SUPPORT_FROM);
  vi.stubEnv('SUPPORT_INBOUND_EMAIL', SUPPORT);
  vi.stubEnv('CLERK_SECRET_KEY', 'sk_test_fake');
  vi.stubEnv('OPERATOR_ALERT_EMAIL', '');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === 'https://api.resend.com/emails') {
        await beforeSend?.(JSON.parse(String(init?.body)) as Sent);
        if (resendStatus !== 200) return new Response('{}', { status: resendStatus });
        sent.push(JSON.parse(String(init?.body)) as Sent);
        return new Response('{"id":"x"}', { status: 200 });
      }
      if (url.startsWith('https://api.clerk.com/v1/users/')) {
        const address = clerkAddresses[url.slice('https://api.clerk.com/v1/users/'.length)];
        if (address === undefined) return new Response('{}', { status: 404 });
        return Response.json({
          primary_email_address_id: 'e1',
          email_addresses: [{ id: 'e1', email_address: address }],
        });
      }
      if (url.startsWith('https://exp.host/')) {
        const messages = JSON.parse(String(init?.body)) as unknown[];
        return Response.json({ data: messages.map((_, i) => ({ status: 'ok', id: `r${i}` })) });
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

const token = (n: number) => mintThreadToken(new Uint8Array(16).fill(n));

async function world() {
  const t = convexTest(schema, modules);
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
        createdAt: NOW,
        ...extra,
      }),
    );
    return { id, subject, as: t.withIdentity({ subject }) };
  };
  const admin = await person('admin', 'admin', { email: 'admin@example.test' });
  const skater = await person('skater', 'member', { email: 'Sam@Example.test' });
  const appTicket = (body = 'The map is blank') =>
    skater.as.mutation(api.support.create, { category: 'bug', body });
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
        emailMessageId: '<open@mail.example.test>',
        emailReferences: ['<older@mail.example.test>', '<open@mail.example.test>'],
        inboundCount: 1,
        ...over,
      });
      await ctx.db.insert('supportMessages', {
        ticketId: id,
        kind: 'inbound',
        body: 'Hello from my mail program',
        createdAt: Date.now(),
        fromEmail: over.fromEmail ?? 'pat@example.test',
        opening: true,
      });
      await fileMember(ctx, ticketSource(id), { now: Date.now() });
      return id;
    });
  /** A reply written, its window run, and its send run: what it stored and what left. */
  const reply = async (
    ticketId: Id<'supportTickets'>,
    body = 'Thanks for writing in.',
    as = admin.as,
  ) => {
    const out = await as.mutation(api.support.reply, { ticketId, body });
    vi.setSystemTime(out.sendAfter + 1);
    await t.action(internal.support.sendReply, { messageId: out.messageId });
    const row = (await t.run((ctx) => ctx.db.get(out.messageId))) as Doc<'supportMessages'>;
    const replies = sent.filter((m) => m.from === SUPPORT_FROM);
    return { out, row, mail: replies[replies.length - 1] };
  };
  const ticket = (id: Id<'supportTickets'>) =>
    t.run((ctx) => ctx.db.get(id)) as Promise<Doc<'supportTickets'>>;
  const messages = (ticketId: Id<'supportTickets'>) =>
    t.run((ctx) =>
      ctx.db
        .query('supportMessages')
        .withIndex('by_ticket_created', (q) => q.eq('ticketId', ticketId))
        .collect(),
    );
  /** An email answered in to `to` (its token), accepted and filed as the ingest would. */
  const answer = async (opts: {
    emailId: string;
    from: string;
    to: string;
    messageId: string;
    references?: string[];
    body?: string;
    cls?: 'person' | 'autoReply' | 'bounce';
  }) => {
    const tokenOf = opts.to.match(/-t-([a-z2-7]{26})@/)?.[1] ?? null;
    await t.mutation(internal.supportInbound.accept, {
      emailId: opts.emailId,
      from: opts.from,
      messageId: opts.messageId,
      token: tokenOf,
      strayTag: false,
    });
    const row = await t.run((ctx) => inboundByEmailId(ctx, opts.emailId));
    if (row === null) throw new Error('not accepted');
    return t.mutation(internal.supportInbound.file, {
      inboundId: row._id,
      fetched: {
        kind: 'email',
        body: opts.body ?? 'That worked, thanks!',
        bodyCut: false,
        fromName: null,
        subject: null,
        emailAuth: 'pass',
        class: opts.cls ?? 'person',
        inReplyTo: [],
        references: opts.references ?? [],
        messageId: opts.messageId,
        attachments: [],
      },
    });
  };
  clerkAddresses = { skater: 'sam@example.test', admin: 'admin@example.test' };
  return { t, person, admin, skater, appTicket, emailedTicket, reply, ticket, messages, answer };
}

/** Every character that may never reach a header value. */
const UNSAFE = /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u;

// ── The reply ───────────────────────────────────────────────────────────────────────────────────

describe('a reply with email in on: answerable, for every ticket', () => {
  test('an app ticket gets its token at its first reply’s claim, and the reply carries it', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    expect((await w.ticket(ticketId)).threadToken).toBeUndefined();
    const { row, mail } = await w.reply(ticketId);
    const stored = (await w.ticket(ticketId)).threadToken as string;
    expect(stored).toMatch(/^[a-z2-7]{26}$/);
    expect(row.status).toBe('sent');
    expect(mail).toMatchObject({
      to: 'Sam@Example.test',
      from: 'Gli Support <support@skate.report>',
      subject: SUPPORT_REPLY_SUBJECT,
      reply_to: replyAddressFor(SUPPORT, stored),
    });
    expect(mail?.text).toContain(SUPPORT_REPLY_FOOTER_ANSWERABLE);
    expect(mail?.text).not.toContain(SUPPORT_REPLY_FOOTER);
    expect(mail?.html).toContain('Just reply to this email and it’ll come straight back to us.');
    // An app ticket that has seen no email carries neither threading header.
    expect(mail?.headers).toBeUndefined();
    // Where it went is kept on the reply, in key form, to tell an answer's sender later.
    expect(row.recipientEmail).toBe('sam@example.test');
  });

  test('the token is minted once: a second reply, and a second claim, carry the same one', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    const first = await w.reply(ticketId, 'One');
    const minted = (await w.ticket(ticketId)).threadToken;
    const second = await w.reply(ticketId, 'Two');
    expect((await w.ticket(ticketId)).threadToken).toBe(minted);
    expect(first.mail?.reply_to).toBe(second.mail?.reply_to);
    // A claim of a reply already claimed is refused, and mints nothing.
    expect(
      await w.t.mutation(internal.support.claimReply, { messageId: second.out.messageId }),
    ).toBeNull();
    expect((await w.ticket(ticketId)).threadToken).toBe(minted);
  });

  test('the token the email carries is the one the claim stored, committed before the send starts', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    const out = await w.admin.as.mutation(api.support.reply, { ticketId, body: 'Hi' });
    vi.setSystemTime(out.sendAfter + 1);
    // What the ticket holds at the moment the email reaches Resend, and what the email carries.
    let storedWhileSending: string | undefined;
    beforeSend = async () => {
      storedWhileSending = (await w.ticket(ticketId)).threadToken;
    };
    await w.t.action(internal.support.sendReply, { messageId: out.messageId });
    const mail = sent.filter((m) => m.from === SUPPORT_FROM).at(-1);
    expect(storedWhileSending).toMatch(/^[a-z2-7]{26}$/);
    expect(mail?.reply_to).toBe(replyAddressFor(SUPPORT, storedWhileSending as string));
    // The send itself never mints: the ticket still holds that token after it.
    expect((await w.ticket(ticketId)).threadToken).toBe(storedWhileSending);
  });

  test('an emailed ticket: to its sender, `Re:` its subject, threaded on its chain, its token kept', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket();
    const { row, mail } = await w.reply(ticketId);
    expect((await w.ticket(ticketId)).threadToken).toBe(token(1));
    expect(mail).toMatchObject({
      to: 'pat@example.test',
      subject: 'Re: Lost my password',
      reply_to: replyAddressFor(SUPPORT, token(1)),
      headers: {
        'In-Reply-To': '<open@mail.example.test>',
        References: '<older@mail.example.test> <open@mail.example.test>',
      },
    });
    expect(mail?.text).toContain(SUPPORT_REPLY_FOOTER_ANSWERABLE);
    // Its address is the ticket's already: nothing more is kept on the reply.
    expect(row.recipientEmail).toBeUndefined();
  });

  test('an emailed ticket with no subject left takes the fixed one', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket({ subject: undefined });
    expect((await w.reply(ticketId)).mail?.subject).toBe(SUPPORT_REPLY_SUBJECT);
  });

  test('what a stranger typed never reaches a header raw, and no header we did not intend goes', async () => {
    const w = await world();
    // Rows a careless writer might leave: a subject and a chain with every injection in them.
    const ticketId = await w.emailedTicket({
      subject: `Hi\r\nBcc: victim@example.test\u0000\u202e`,
      fromName: 'Pat\r\nX-Evil: 1',
      emailReferences: ['<a@x>\r\nBcc: b@c', '<ok@mail.example.test>'],
    });
    const { mail } = await w.reply(ticketId);
    expect(mail?.subject).toBe('Re: Hi Bcc: victim@example.test');
    expect(Object.keys(mail?.headers ?? {}).sort()).toEqual(['In-Reply-To', 'References']);
    for (const value of [mail?.subject, mail?.reply_to, ...Object.values(mail?.headers ?? {})]) {
      expect(value).not.toMatch(UNSAFE);
    }
    expect(mail?.headers?.References).toBe('<ok@mail.example.test>');
    expect(JSON.stringify(mail)).not.toContain('X-Evil');
  });
});

describe('the reply’s frame (B08): who signs, what they wrote, its REF and its log row', () => {
  const sentRows = (w: Awaited<ReturnType<typeof world>>) =>
    w.t.run((ctx) => ctx.db.query('sentEmails').collect());
  const refOf = (mail: Sent | undefined) => mail?.tags?.find((tag) => tag.name === 'ref')?.value;

  test('an app ticket: signed by the author’s first name, its words quoted as written in the app, logged to the account', async () => {
    const w = await world();
    const ticketId = await w.appTicket('The map is blank');
    const filedAt = (await w.ticket(ticketId)).createdAt;
    // The dock closes the words with the sign-off it offered: the admin's display name is
    // "admin Test-Person", so its first word. No heading: the email opens on the letter.
    const { mail } = await w.reply(ticketId, 'Thanks — try a refresh.\n\nadmin');
    expect(mail?.text).not.toContain('A REPLY FROM');
    expect(mail?.text).toContain('Thanks — try a refresh.\n\nadmin');
    expect(mail?.html).not.toContain('<h1');
    expect(mail?.text).toContain(
      `YOU WROTE IN THE APP · ${hudWhen(filedAt, 'America/New_York').toUpperCase()}\n> The map is blank`,
    );
    expect(mail?.text.split('\n')).toContain('Thanks — try a refresh.');
    const ref = refOf(mail);
    expect(ref).toMatch(EMAIL_REF_PATTERN);
    expect(mail?.tags).toEqual([
      { name: 'ref', value: ref },
      { name: 'kind', value: 'supportReply' },
    ]);
    expect(mail?.text).toContain(`REF ${ref}`);
    expect(await sentRows(w)).toMatchObject([
      {
        kind: 'supportReply',
        refCode: ref,
        profileId: w.skater.id,
        outcome: 'accepted',
        resendId: 'x',
      },
    ]);
  });

  test('the stamp and the quote’s time are in the skater’s own zone', async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.patch(w.skater.id, { timezone: 'America/Los_Angeles' }));
    const ticketId = await w.appTicket();
    const filedAt = (await w.ticket(ticketId)).createdAt;
    const out = await w.admin.as.mutation(api.support.reply, { ticketId, body: 'Hi' });
    const sendAt = out.sendAfter + 1;
    vi.setSystemTime(sendAt);
    await w.t.action(internal.support.sendReply, { messageId: out.messageId });
    const mail = sent.filter((m) => m.from === SUPPORT_FROM).at(-1);
    expect(mail?.text).toContain(hudStamp(sendAt, 'America/Los_Angeles'));
    expect(mail?.text).toMatch(/P[SD]T/);
    expect(mail?.text).toContain(
      `YOU WROTE IN THE APP · ${hudWhen(filedAt, 'America/Los_Angeles').toUpperCase()}`,
    );
  });

  test('an emailed ticket: the newest answer they sent is quoted, a removed one skipped, and the row has no account', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket();
    // Their first email (the opening message) is quoted under the first reply.
    const first = await w.reply(ticketId, 'One');
    expect(first.mail?.text).toContain('YOU WROTE · ');
    expect(first.mail?.text).toContain('> Hello from my mail program');
    expect(first.mail?.text).not.toContain('YOU WROTE IN THE APP');
    // Two answers by email since, the newer one taken down.
    const at = Date.now() + 1_000;
    await w.t.run(async (ctx) => {
      await ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: 'Still locked out, sadly.',
        createdAt: at,
        receivedAt: at - 500,
        fromEmail: 'pat@example.test',
      });
      await ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: 'Something removed',
        createdAt: at + 1,
        removedAt: at + 2,
        fromEmail: 'pat@example.test',
      });
      // More staff notes after it than any fixed lookback of the thread: their answer still wins.
      for (let i = 0; i < 25; i++) {
        await ctx.db.insert('supportMessages', {
          ticketId,
          kind: 'note',
          authorId: w.admin.id,
          body: `Note ${i}`,
          createdAt: at + 3 + i,
        });
      }
    });
    vi.setSystemTime(at + 100);
    const second = await w.reply(ticketId, 'Two');
    expect(second.mail?.text).toContain(
      `YOU WROTE · ${hudWhen(at - 500, 'America/New_York').toUpperCase()}\n> Still locked out, sadly.`,
    );
    expect(second.mail?.text).not.toContain('Something removed');
    expect(second.mail?.text).not.toContain('Hello from my mail program');
    const rows = await sentRows(w);
    expect(rows.map((r) => r.kind)).toEqual(['supportReply', 'supportReply']);
    for (const row of rows) expect(row.profileId).toBeUndefined();
  });

  test('only the recipient’s own answers are quoted as theirs, never another sender’s on the thread', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket();
    const at = Date.now() + 1_000;
    await w.t.run(async (ctx) => {
      // Theirs (the case and spaces of the address forgiven), then someone else with the token.
      await ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: 'Pat again: still locked out.',
        createdAt: at,
        fromEmail: ' PAT@Example.test ',
      });
      await ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: 'Mallory here, chiming in.',
        createdAt: at + 1,
        fromEmail: 'mallory@example.test',
      });
    });
    vi.setSystemTime(at + 10);
    const { mail } = await w.reply(ticketId, 'Two');
    expect(mail?.text).toContain('> Pat again: still locked out.');
    expect(mail?.text).not.toContain('Mallory');
  });

  test('an app ticket with no address known at the claim quotes no emailed answer, only its own words', async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.patch(w.skater.id, { email: undefined }));
    const ticketId = await w.appTicket('The map is blank');
    await w.t.run((ctx) =>
      ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: 'Someone else entirely.',
        createdAt: Date.now() + 1,
        fromEmail: 'sam@example.test',
      }),
    );
    vi.setSystemTime(Date.now() + 10);
    const { mail } = await w.reply(ticketId, 'Hi');
    expect(mail?.text).toContain('YOU WROTE IN THE APP');
    expect(mail?.text).toContain('> The map is blank');
    expect(mail?.text).not.toContain('Someone else entirely');
  });

  test('no words to quote: the reply carries no quote', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket();
    await w.t.run(async (ctx) => {
      const opening = await ctx.db
        .query('supportMessages')
        .withIndex('by_ticket_created', (q) => q.eq('ticketId', ticketId))
        .first();
      if (opening) await ctx.db.patch(opening._id, { body: '   ' });
      await ctx.db.patch(ticketId, { body: '' });
    });
    const { mail } = await w.reply(ticketId);
    expect(mail?.text).not.toContain('YOU WROTE');
  });

  test('a reply Resend refuses is logged as rejected, with no Resend id', async () => {
    const w = await world();
    resendStatus = 422;
    const ticketId = await w.appTicket();
    const { row } = await w.reply(ticketId);
    expect(row.status).toBe('failed');
    const rows = await sentRows(w);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'supportReply', outcome: 'rejected' });
    expect(rows[0]?.resendId).toBeUndefined();
  });
});

describe('a reply with email in off: exactly the reply before it', () => {
  test('D284’s footer, the fixed subject, `SUPPORT_REPLY_TO_EMAIL` — and no token minted', async () => {
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', '');
    vi.stubEnv('SUPPORT_REPLY_TO_EMAIL', 'help@example.test');
    const w = await world();
    const ticketId = await w.appTicket();
    const { row, mail } = await w.reply(ticketId, 'Hello');
    expect(mail).toMatchObject({
      to: 'Sam@Example.test',
      from: 'Gli Support <support@skate.report>',
      subject: 'A reply to your message to Gli support',
      reply_to: 'help@example.test',
    });
    // No threading headers, and the HUD letter: the words, then D284's note.
    expect(mail?.headers).toBeUndefined();
    expect(mail?.text.split('\n')).toContain('Hello');
    expect(mail?.text).toContain(
      'Replies to this email aren’t read. Write back from the app: Settings → Help.',
    );
    expect(mail?.html).toContain('Hello');
    expect(mail?.html).toContain('Write back from the app: Settings → Help.');
    expect((await w.ticket(ticketId)).threadToken).toBeUndefined();
    expect(row.recipientEmail).toBeUndefined();
  });

  test('without `SUPPORT_REPLY_TO_EMAIL` either: no reply-to at all, as before', async () => {
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', '');
    const w = await world();
    const { mail } = await w.reply(await w.appTicket());
    expect(mail?.reply_to).toBeUndefined();
    expect(mail?.text).toContain(SUPPORT_REPLY_FOOTER);
    expect(mail?.text).not.toContain(SUPPORT_REPLY_FOOTER_ANSWERABLE);
  });

  test('an emailed ticket still goes to its own sender', async () => {
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', '');
    const w = await world();
    const { mail } = await w.reply(await w.emailedTicket());
    expect(mail?.to).toBe('pat@example.test');
    expect(mail?.subject).toBe(SUPPORT_REPLY_SUBJECT);
    expect(mail?.headers).toBeUndefined();
  });

  test('a support address that is not one address reads as off', async () => {
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', 'not an address');
    const w = await world();
    const ticketId = await w.appTicket();
    const { mail } = await w.reply(ticketId);
    expect(mail?.text).toContain(SUPPORT_REPLY_FOOTER);
    expect(mail?.text).not.toContain(SUPPORT_REPLY_FOOTER_ANSWERABLE);
    expect((await w.ticket(ticketId)).threadToken).toBeUndefined();
  });

  test('a seeded ticket mints nothing (it is never mailed)', async () => {
    const w = await world();
    const seed = await w.person('seed_inbox_ada', 'member');
    const ticketId = await seed.as.mutation(api.support.create, { category: 'bug', body: 'x' });
    // The write refuses to queue it at all…
    const out = await w.admin.as.mutation(api.support.reply, { ticketId, body: 'Hi' });
    expect(out.failedWhy).toBe('seed');
    // …and the claim, where the token is minted, holds the same line for a reply that reached it
    // settling anyway: it claims, mints nothing, and the send records it unsent.
    const settling = await w.t.run((ctx) =>
      ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'reply',
        authorId: w.admin.id,
        body: 'Hi again',
        createdAt: Date.now(),
        status: 'settling',
      }),
    );
    await w.t.action(internal.support.sendReply, { messageId: settling });
    expect((await w.ticket(ticketId)).threadToken).toBeUndefined();
    expect(sent).toEqual([]);
    expect(await w.t.run((ctx) => ctx.db.get(settling))).toMatchObject({
      status: 'failed',
      failedWhy: 'seed',
    });
  });
});

// ── The app ticket's round trip ─────────────────────────────────────────────────────────────────

describe('an app ticket answered by email', () => {
  test('reply → the answer to its reply address → another reply: one ticket, in order', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    const first = await w.reply(ticketId, 'Could you try again?');
    const replyTo = first.mail?.reply_to as string;
    expect(replyTo).toMatch(/^support\+dev-t-[a-z2-7]{26}@skate\.report$/);

    vi.setSystemTime(Date.now() + 60_000);
    const filed = await w.answer({
      emailId: 'em_answer_1',
      from: 'Sam Skater <SAM@example.test>',
      to: replyTo,
      messageId: '<answer-1@mail.example.test>',
      references: ['<resend-reply@skate.report>'],
    });
    expect(filed).toEqual({ outcome: 'threaded', ticketId, reopened: false });

    vi.setSystemTime(Date.now() + 60_000);
    const second = await w.reply(ticketId, 'Great, glad it works.');
    // The second reply threads under the answer.
    expect(second.mail?.headers).toEqual({
      'In-Reply-To': '<answer-1@mail.example.test>',
      References: '<resend-reply@skate.report> <answer-1@mail.example.test>',
    });
    expect(second.mail?.reply_to).toBe(replyTo);

    const thread = await w.messages(ticketId);
    expect(thread.map((m) => m.kind)).toEqual(['reply', 'inbound', 'reply']);
    expect(thread[1]).toMatchObject({ fromEmail: 'sam@example.test', via: 'token' });
    expect(await w.t.run((ctx) => ctx.db.query('supportTickets').collect())).toHaveLength(1);
    const after = await w.ticket(ticketId);
    expect(after.inboundCount).toBe(1);
    // Against where the reply went: from this address.
    expect(inboundSenders(after, thread).get(thread[1]?._id as Id<'supportMessages'>)).toBe('same');
  });

  test('a resolved app ticket reopens on an answer, as an emailed one does; an auto-reply does not', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    const { mail } = await w.reply(ticketId);
    await w.admin.as.mutation(api.support.resolve, { ticketId });
    const auto = await w.answer({
      emailId: 'em_auto',
      from: 'sam@example.test',
      to: mail?.reply_to as string,
      messageId: '<ooo@mail.example.test>',
      cls: 'autoReply',
    });
    expect(auto).toMatchObject({ outcome: 'threaded', reopened: false });
    expect((await w.ticket(ticketId)).status).toBe('resolved');
    const person = await w.answer({
      emailId: 'em_person',
      from: 'sam@example.test',
      to: mail?.reply_to as string,
      messageId: '<p@mail.example.test>',
    });
    expect(person).toMatchObject({ outcome: 'threaded', reopened: true });
    expect((await w.ticket(ticketId)).status).toBe('open');
  });

  test('an answer from another address joins, flagged against where the reply went', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    const { mail } = await w.reply(ticketId);
    await w.answer({
      emailId: 'em_other',
      from: 'someone@elsewhere.test',
      to: mail?.reply_to as string,
      messageId: '<o@elsewhere.test>',
    });
    const thread = await w.messages(ticketId);
    const senders = inboundSenders(await w.ticket(ticketId), thread);
    expect(senders.get(thread[1]?._id as Id<'supportMessages'>)).toBe('different');
  });

  test('a reply queued before an answer and sent after the address changed leaves that answer as it was', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    // Reply A goes to the account's address as it is now.
    const first = await w.reply(ticketId, 'Could you try again?');
    expect(first.row.recipientEmail).toBe('sam@example.test');
    // Reply B is written, and waits out its window.
    vi.setSystemTime(Date.now() + 60_000);
    const second = await w.admin.as.mutation(api.support.reply, {
      ticketId,
      body: 'Any luck?',
    });
    // Inside B's window, the person answers A from where A went.
    vi.setSystemTime(Date.now() + 10_000);
    await w.answer({
      emailId: 'em_answer_a',
      from: 'sam@example.test',
      to: first.mail?.reply_to as string,
      messageId: '<answer-a@mail.example.test>',
      body: 'Trying now',
    });
    // Then the account moves to another address, and B goes there.
    await w.t.mutation(internal.profiles.applyClerkMirrors, {
      clerkUserId: 'skater',
      email: 'sam.new@example.test',
    });
    vi.setSystemTime(second.sendAfter + 1);
    await w.t.action(internal.support.sendReply, { messageId: second.messageId });
    const thread = await w.messages(ticketId);
    const b = thread.find((m) => m._id === second.messageId) as Doc<'supportMessages'>;
    expect(b).toMatchObject({ status: 'sent', recipientEmail: 'sam.new@example.test' });
    // The answer to A is still from where A went, and still theirs.
    const answer = thread.find((m) => m.kind === 'inbound') as Doc<'supportMessages'>;
    expect(inboundSenders(await w.ticket(ticketId), thread).get(answer._id)).toBe('same');
    const bundle = await w.t.query(internal.dataExport.collect, { userId: w.skater.id });
    expect(bundle.supportTickets[0]?.answers).toEqual([
      { body: 'Trying now', receivedAt: answer.receivedAt, images: [] },
    ]);
  });

  test('an answer exports when it arrived; one written before that was recorded, when it was filed', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    const { row } = await w.reply(ticketId);
    const at = row.recipientFixedAt as number;
    // Hand-built: one filed long after it arrived, and one from before the field.
    await w.t.run(async (ctx) => {
      for (const m of [
        { body: 'Arrived early', createdAt: at + 100_000, receivedAt: at + 10_000 },
        { body: 'An older row', createdAt: at + 200_000 },
      ]) {
        await ctx.db.insert('supportMessages', {
          ticketId,
          kind: 'inbound',
          fromEmail: 'sam@example.test',
          ...m,
        });
      }
    });
    const bundle = await w.t.query(internal.dataExport.collect, { userId: w.skater.id });
    expect(bundle.supportTickets[0]?.answers).toEqual([
      { body: 'Arrived early', receivedAt: at + 10_000, images: [] },
      { body: 'An older row', receivedAt: at + 200_000, images: [] },
    ]);
  });

  test('at 49 an answer joins; at 50 the person’s next email opens an emailed ticket, and the app ticket is untouched', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    const { mail } = await w.reply(ticketId, 'Could you try again?');
    const replyTo = mail?.reply_to as string;
    // One real answer, then the thread brought to one short of its cap.
    await w.answer({
      emailId: 'em_a1',
      from: 'sam@example.test',
      to: replyTo,
      messageId: '<a1@m.test>',
    });
    await w.t.run((ctx) => ctx.db.patch(ticketId, { inboundCount: INBOUND_PER_TICKET_TOTAL - 1 }));
    const at49 = await w.answer({
      emailId: 'em_a49',
      from: 'Sam <SAM@example.test>',
      to: replyTo,
      messageId: '<a49@m.test>',
    });
    expect(at49).toEqual({ outcome: 'threaded', ticketId, reopened: false });
    expect((await w.ticket(ticketId)).inboundCount).toBe(INBOUND_PER_TICKET_TOTAL);
    // Staff answer again on the full thread: still its reply address, threaded under the answer.
    const again = await w.reply(ticketId, 'Thanks, one more thing?');
    expect(again.mail?.reply_to).toBe(replyTo);
    expect(again.mail?.headers?.['In-Reply-To']).toBe('<a49@m.test>');
    const before = await w.ticket(ticketId);
    const beforeThread = await w.messages(ticketId);

    // An automated reply to the full thread is dropped; the person's email opens a ticket of its own.
    await w.answer({
      emailId: 'em_auto50',
      from: 'sam@example.test',
      to: replyTo,
      messageId: '<ooo50@m.test>',
      cls: 'autoReply',
    });
    expect(await w.t.run((ctx) => inboundByEmailId(ctx, 'em_auto50'))).toMatchObject({
      outcome: 'dropped',
      dropWhy: 'threadFull',
    });
    const at50 = await w.answer({
      emailId: 'em_a50',
      from: 'sam@example.test',
      to: replyTo,
      messageId: '<a50@m.test>',
    });
    if (at50.outcome !== 'ticket') throw new Error('not a new ticket');
    const opened = await w.ticket(at50.ticketId);
    // An emailed ticket from that address — a hint, never the account's: no subject, no profile.
    expect(opened).toMatchObject({
      origin: 'email',
      fromEmail: 'sam@example.test',
      inboundCount: 1,
    });
    expect(opened.userId).toBeUndefined();
    expect(opened.clerkUserId).toBeUndefined();
    expect(opened.strayToken).toBeUndefined();
    expect(opened.threadToken).not.toBe(before.threadToken);
    // The app ticket: not a field or a message changed.
    expect(await w.ticket(ticketId)).toEqual(before);
    expect(await w.messages(ticketId)).toEqual(beforeThread);
  });

  test('a staff reply on an emailed ticket whose sender is on an account goes to the ticket’s address, and writes no notice', async () => {
    const w = await world();
    // The skater's mirror, keyed, in another case — and their toggle on, so the filing tells them.
    await w.t.mutation(internal.profiles.applyClerkMirrors, {
      clerkUserId: 'skater',
      email: 'SAM@Example.TEST',
    });
    await w.t.run((ctx) =>
      ctx.db.patch(w.skater.id, { notificationPrefs: { ...PREFS, supportEmailReceived: true } }),
    );
    const filed = await w.answer({
      emailId: 'em_matched',
      from: 'Sam <sam@example.test>',
      to: SUPPORT,
      messageId: '<matched@m.test>',
    });
    if (filed.outcome !== 'ticket') throw new Error('not filed');
    const notes = () =>
      w.t.run((ctx) =>
        ctx.db
          .query('notifications')
          .withIndex('by_user', (q) => q.eq('userId', w.skater.id))
          .collect(),
      );
    expect((await notes()).map((n) => n.type)).toEqual(['support_email_received']);
    const { mail, row } = await w.reply(filed.ticketId, 'We can help with that.');
    expect(mail?.to).toBe('sam@example.test');
    expect(row.status).toBe('sent');
    // An emailed ticket's reply records no recipient: it always goes to `fromEmail`.
    expect(row.recipientEmail).toBeUndefined();
    expect((await notes()).map((n) => n.type)).toEqual(['support_email_received']);
    expect((await w.ticket(filed.ticketId)).userId).toBeUndefined();
  });
});

describe('inboundSenders and senderLooksAutomated (pure)', () => {
  const id = (n: number) => `m${n}` as Id<'supportMessages'>;
  const m = (n: number, over: Partial<Doc<'supportMessages'>>) =>
    ({ _id: id(n), kind: 'inbound', createdAt: n, ...over }) as Doc<'supportMessages'>;

  test('an emailed ticket compares against its own sender, regardless of case', () => {
    const senders = inboundSenders({ origin: 'email', fromEmail: 'pat@example.test' }, [
      m(1, { fromEmail: 'PAT@example.test ' }),
      m(2, { fromEmail: 'kim@example.test' }),
      m(3, {}),
      m(4, { fromEmail: '  ' }),
    ]);
    // An answer with no address of its own is unknown: never "a different address" with none to show.
    expect([...senders.values()]).toEqual(['same', 'different', 'unknown', 'unknown']);
  });

  test('an app ticket against the newest reply’s recipient before each answer; unknown before any (rows with no instant: from their writing)', () => {
    const senders = inboundSenders({}, [
      m(5, { fromEmail: 'a@example.test' }),
      m(10, { kind: 'reply', recipientEmail: 'a@example.test' }),
      m(20, { fromEmail: 'a@example.test' }),
      m(30, { kind: 'reply', recipientEmail: 'b@example.test' }),
      m(40, { fromEmail: 'a@example.test' }),
      m(50, { kind: 'reply' }),
      m(60, { fromEmail: 'b@example.test' }),
    ]);
    expect(senders.get(id(5))).toBe('unknown');
    expect(senders.get(id(20))).toBe('same');
    expect(senders.get(id(40))).toBe('different');
    expect(senders.get(id(60))).toBe('same');
  });

  test('read in thread order whatever order they arrive in', () => {
    const senders = inboundSenders({}, [
      m(20, { fromEmail: 'a@example.test' }),
      m(10, { kind: 'reply', recipientEmail: 'a@example.test' }),
    ]);
    expect(senders.get(id(20))).toBe('same');
  });

  test('a reply counts from when its recipient was fixed for its send, never from when it was written', () => {
    const senders = inboundSenders({}, [
      m(10, { kind: 'reply', recipientEmail: 'a@example.test', recipientFixedAt: 15 }),
      // Written at 20, waiting out its window; fixed to another address at 40.
      m(20, { kind: 'reply', recipientEmail: 'b@example.test', recipientFixedAt: 40 }),
      m(30, { fromEmail: 'a@example.test' }),
      m(50, { fromEmail: 'a@example.test' }),
      m(60, { fromEmail: 'B@example.test' }),
    ]);
    expect(senders.get(id(30))).toBe('same');
    expect(senders.get(id(50))).toBe('different');
    expect(senders.get(id(60))).toBe('same');
  });

  test('before any recipient was fixed, unknown: a reply written but not yet fixed says nothing', () => {
    const senders = inboundSenders({}, [
      m(5, { fromEmail: 'a@example.test' }),
      m(10, { kind: 'reply', recipientEmail: 'a@example.test', recipientFixedAt: 30 }),
      m(20, { fromEmail: 'a@example.test' }),
      m(31, { fromEmail: 'a@example.test' }),
    ]);
    expect(senders.get(id(5))).toBe('unknown');
    expect(senders.get(id(20))).toBe('unknown');
    expect(senders.get(id(31))).toBe('same');
  });

  test('a recipient cleared (known not to have left) counts for nothing; an unknown outcome’s counts', () => {
    const senders = inboundSenders({}, [
      m(10, {
        kind: 'reply',
        status: 'sent',
        recipientEmail: 'a@example.test',
        recipientFixedAt: 11,
      }),
      m(20, { kind: 'reply', status: 'failed', failedWhy: 'sendFailed' }),
      m(30, { fromEmail: 'a@example.test' }),
      m(40, {
        kind: 'reply',
        status: 'failed',
        failedWhy: 'outcomeUnknown',
        recipientEmail: 'c@example.test',
        recipientFixedAt: 41,
      }),
      m(50, { fromEmail: 'c@example.test' }),
      m(60, { fromEmail: 'a@example.test' }),
      m(70, {}),
    ]);
    expect(senders.get(id(30))).toBe('same');
    expect(senders.get(id(50))).toBe('same');
    expect(senders.get(id(60))).toBe('different');
    // No address of its own: unknown, never a different address with none to show.
    expect(senders.get(id(70))).toBe('unknown');
  });

  test('ties: an answer at a recipient’s instant reads the one before; one instant orders by written, then id', () => {
    const at = (n: number, ms: number, over: Partial<Doc<'supportMessages'>>) =>
      ({ ...m(n, over), createdAt: ms }) as Doc<'supportMessages'>;
    const thread = [
      at(1, 10, { kind: 'reply', recipientEmail: 'a@example.test', recipientFixedAt: 10 }),
      at(2, 12, { kind: 'reply', recipientEmail: 'b@example.test', recipientFixedAt: 20 }),
      at(3, 20, { fromEmail: 'a@example.test' }),
      // Three fixed at one instant: two written at once (the higher id is newest), and one written
      // earlier whose id is higher still (when it was written decides before its id).
      at(9, 25, { kind: 'reply', recipientEmail: 'x@example.test', recipientFixedAt: 30 }),
      at(6, 26, { kind: 'reply', recipientEmail: 'z@example.test', recipientFixedAt: 30 }),
      at(5, 26, { kind: 'reply', recipientEmail: 'y@example.test', recipientFixedAt: 30 }),
      at(7, 31, { fromEmail: 'z@example.test' }),
      // An answer at the very instant its own ticket's first recipient was fixed: none before it.
      at(8, 10, { fromEmail: 'a@example.test' }),
    ];
    for (const order of [thread, [...thread].reverse()]) {
      const senders = inboundSenders({}, order);
      expect(senders.get(id(3))).toBe('same');
      expect(senders.get(id(7))).toBe('same');
      expect(senders.get(id(8))).toBe('unknown');
    }
  });

  test('an answer counts from when it arrived, not when it was filed; one with no arrival, from its filing', () => {
    const senders = inboundSenders({}, [
      m(10, { kind: 'reply', recipientEmail: 'a@example.test', recipientFixedAt: 10 }),
      m(20, { kind: 'reply', recipientEmail: 'b@example.test', recipientFixedAt: 50 }),
      // Arrived at 30, filed at 100 (its fetch put off): read against a@, fixed before it arrived.
      m(100, { fromEmail: 'a@example.test', receivedAt: 30 }),
      // Arrived at the very instant b@ was fixed: still a@'s.
      m(101, { fromEmail: 'a@example.test', receivedAt: 50 }),
      // No arrival recorded: read from its filing, as before.
      m(102, { fromEmail: 'a@example.test' }),
    ]);
    expect(senders.get(id(100))).toBe('same');
    expect(senders.get(id(101))).toBe('same');
    expect(senders.get(id(102))).toBe('different');
  });

  test('a row from before the instant was recorded counts from its writing, beside rows that have it', () => {
    const senders = inboundSenders({}, [
      m(10, { kind: 'reply', recipientEmail: 'a@example.test' }),
      m(20, { kind: 'reply', recipientEmail: 'b@example.test', recipientFixedAt: 50 }),
      m(30, { fromEmail: 'a@example.test' }),
      m(60, { fromEmail: 'b@example.test' }),
    ]);
    expect(senders.get(id(30))).toBe('same');
    expect(senders.get(id(60))).toBe('same');
  });

  test('property: no order of reading, and no recipient fixed after an answer, changes its verdict', () => {
    const addresses = ['a@example.test', 'b@example.test', 'c@example.test'];
    const row = fc.oneof(
      fc.record({
        kind: fc.constant('reply' as const),
        createdAt: fc.integer({ min: 0, max: 40 }),
        recipientEmail: fc.option(fc.constantFrom(...addresses), { nil: undefined }),
        fixedAfter: fc.option(fc.integer({ min: 0, max: 20 }), { nil: undefined }),
      }),
      fc.record({
        kind: fc.constant('inbound' as const),
        createdAt: fc.integer({ min: 0, max: 60 }),
        fromEmail: fc.option(fc.constantFrom(...addresses), { nil: undefined }),
      }),
    );
    fc.assert(
      fc.property(
        fc.array(row, { maxLength: 12 }),
        fc.integer({ min: 0, max: 60 }),
        fc.constantFrom(...addresses),
        fc.integer(),
        (rows, laterAt, laterTo, seed) => {
          const thread = rows.map((r, i) =>
            r.kind === 'reply'
              ? ({
                  _id: id(i),
                  kind: 'reply',
                  createdAt: r.createdAt,
                  ...(r.recipientEmail !== undefined
                    ? {
                        recipientEmail: r.recipientEmail,
                        ...(r.fixedAfter !== undefined
                          ? { recipientFixedAt: r.createdAt + r.fixedAfter }
                          : {}),
                      }
                    : {}),
                } as Doc<'supportMessages'>)
              : ({
                  _id: id(i),
                  kind: 'inbound',
                  createdAt: r.createdAt,
                  ...(r.fromEmail !== undefined ? { fromEmail: r.fromEmail } : {}),
                } as Doc<'supportMessages'>),
          );
          const before = inboundSenders({}, thread);
          // An answer with no address of its own is unknown, whatever was sent before it.
          for (const t of thread) {
            if (t.kind === 'inbound' && t.fromEmail === undefined) {
              expect(before.get(t._id)).toBe('unknown');
            }
          }
          // Any order of reading.
          const shuffled = thread
            .map((t, i) => ({ t, k: Math.imul(i + 1, seed | 1) >>> 0 }))
            .sort((a, b) => a.k - b.k)
            .map(({ t }) => t);
          expect(inboundSenders({}, shuffled)).toEqual(before);
          // A reply written earlier but fixed at `laterAt`: answers before then read as they did.
          const later = {
            _id: id(99),
            kind: 'reply',
            createdAt: 0,
            recipientEmail: laterTo,
            recipientFixedAt: laterAt,
          } as Doc<'supportMessages'>;
          const after = inboundSenders({}, [...thread, later]);
          for (const t of thread) {
            if (t.kind === 'inbound' && t.createdAt <= laterAt) {
              expect(after.get(t._id)).toBe(before.get(t._id));
            }
          }
        },
      ),
    );
  });

  // ── A window of the newest messages, and the replies by fix instant read beside it ──

  const fixedTo = (n: number, to: string | undefined, at: number) =>
    m(n, {
      kind: 'reply',
      ...(to !== undefined ? { recipientEmail: to } : {}),
      recipientFixedAt: at,
    });

  test('a window short of its ticket: the reply it cut away is read from the history, and a reply in both the window and the history reads as the whole ticket does', () => {
    const governing = fixedTo(10, 'a@example.test', 11);
    const window = [m(50, { kind: 'note' }), m(60, { fromEmail: 'a@example.test' })];
    // The window alone can't say where replies went.
    expect(inboundSenders({}, window).get(id(60))).toBe('unknown');
    expect(inboundSenders({}, window, { fixedReplies: [governing], floor: null }).get(id(60))).toBe(
      'same',
    );
    // A reply in both the window and the history: the verdict is the whole ticket's, the newer
    // reply governing.
    const shown = fixedTo(55, 'b@example.test', 56);
    const whole = inboundSenders({}, [governing, shown, ...window]).get(id(60));
    expect(whole).toBe('different');
    expect(
      inboundSenders({}, [shown, ...window], {
        fixedReplies: [shown, governing],
        floor: null,
      }).get(id(60)),
    ).toBe(whole);
    // An emailed ticket reads no history: its replies always go to its `fromEmail`.
    expect(
      inboundSenders({ origin: 'email', fromEmail: 'a@example.test' }, window, {
        fixedReplies: [fixedTo(10, 'b@example.test', 11)],
        floor: Number.POSITIVE_INFINITY,
      }).get(id(60)),
    ).toBe('same');
  });

  test('a reply in the window written later but fixed earlier yields to the one fixed after it, cut away', () => {
    // Written first and cut from the window, but fixed last (it waited out its send).
    const early = fixedTo(10, 'a@example.test', 70);
    const window = [
      fixedTo(50, 'b@example.test', 51),
      m(60, { fromEmail: 'b@example.test' }),
      m(80, { fromEmail: 'a@example.test' }),
    ];
    // The window alone reads the later answer against the shown reply, which was fixed first.
    expect(inboundSenders({}, window).get(id(80))).toBe('different');
    const senders = inboundSenders({}, window, {
      fixedReplies: [early, window[0] as Doc<'supportMessages'>],
      floor: null,
    });
    expect(senders.get(id(60))).toBe('same');
    expect(senders.get(id(80))).toBe('same');
  });

  test('a cut history: at or before its floor unknown, past it exact, a tie at the floor unknown', () => {
    const r10 = fixedTo(1, 'x@example.test', 10);
    const r20a = fixedTo(2, 'a@example.test', 20);
    // Fixed at the floor's very instant, written after `r20a`, and not read: the tie the read cut.
    const r20b = fixedTo(3, 'b@example.test', 20);
    const r30 = fixedTo(4, 'a@example.test', 30);
    const r40 = fixedTo(5, 'b@example.test', 40);
    const answers = [15, 20, 25, 31, 45].map((n) => m(n, { fromEmail: 'a@example.test' }));
    const whole = inboundSenders({}, [r10, r20a, r20b, r30, r40, ...answers]);
    // The whole ticket reads the answer at 25 against `r20b`, which the cut read never reached.
    expect(whole.get(id(25))).toBe('different');
    const senders = inboundSenders({}, answers, { fixedReplies: [r40, r30, r20a], floor: 20 });
    expect(senders.get(id(15))).toBe('unknown');
    // At the floor's instant: read against the one before it, which may be unread.
    expect(senders.get(id(20))).toBe('unknown');
    // Just after the floor, but its newest reply sits at the floor, tied with one unread: no guess.
    expect(senders.get(id(25))).toBe('unknown');
    // Just after a reply fixed past the floor, and later: exactly what the whole ticket reads.
    expect(senders.get(id(31))).toBe('same');
    expect(senders.get(id(45))).toBe('different');
    expect(senders.get(id(31))).toBe(whole.get(id(31)));
    expect(senders.get(id(45))).toBe(whole.get(id(45)));
    // The floor is the oldest instant read; a read whole has none.
    expect(fixedHistory({ replies: [r40, r30, r20a], cut: true }).floor).toBe(20);
    expect(fixedHistory({ replies: [r40, r30, r20a], cut: false }).floor).toBeNull();
    // A read that could start none knows nothing.
    const nothing = fixedHistory({ replies: [], cut: true });
    expect(nothing.floor).toBe(Number.POSITIVE_INFINITY);
    expect(new Set(inboundSenders({}, answers, nothing).values())).toEqual(new Set(['unknown']));
  });

  test('a cleared recipient in the history counts for nothing', () => {
    const senders = inboundSenders({}, [m(40, { fromEmail: 'a@example.test' })], {
      // Newest by its instant, but its recipient is gone: the one before it governs.
      fixedReplies: [fixedTo(5, undefined, 30), fixedTo(4, 'a@example.test', 20)],
      floor: null,
    });
    expect(senders.get(id(40))).toBe('same');
  });

  test('property: with its history, a window reads what the whole ticket reads, or unknown past a cut', () => {
    const addresses = ['a@example.test', 'b@example.test', 'c@example.test'];
    // Short spans of time, so instants tie often: a tie at the floor is the case the rule turns on.
    const row = fc.oneof(
      fc.record({
        kind: fc.constant('reply' as const),
        createdAt: fc.integer({ min: 0, max: 8 }),
        recipientEmail: fc.option(fc.constantFrom(...addresses), { nil: undefined }),
        fixedAfter: fc.integer({ min: 0, max: 4 }),
      }),
      fc.record({
        kind: fc.constant('inbound' as const),
        createdAt: fc.integer({ min: 0, max: 14 }),
        receivedBefore: fc.option(fc.integer({ min: 0, max: 3 }), { nil: undefined }),
        fromEmail: fc.option(fc.constantFrom(...addresses), { nil: undefined }),
      }),
    );
    fc.assert(
      fc.property(
        fc.array(fc.tuple(row, fc.boolean()), { maxLength: 14 }),
        fc.integer({ min: -1, max: 14 }),
        fc.boolean(),
        fc.integer(),
        (rows, limit, emailed, seed) => {
          const ticket = emailed ? { origin: 'email' as const, fromEmail: 'a@example.test' } : {};
          const thread = rows.map(([r], i) =>
            r.kind === 'reply'
              ? ({
                  _id: id(i),
                  kind: 'reply',
                  createdAt: r.createdAt,
                  // Recorded together, as every writer records them: a recipient and its instant.
                  ...(r.recipientEmail !== undefined
                    ? {
                        recipientEmail: r.recipientEmail,
                        recipientFixedAt: r.createdAt + r.fixedAfter,
                      }
                    : {}),
                } as Doc<'supportMessages'>)
              : ({
                  _id: id(i),
                  kind: 'inbound',
                  createdAt: r.createdAt,
                  ...(r.receivedBefore !== undefined
                    ? { receivedAt: r.createdAt - r.receivedBefore }
                    : {}),
                  ...(r.fromEmail !== undefined ? { fromEmail: r.fromEmail } : {}),
                } as Doc<'supportMessages'>),
          );
          // Any subset is a window (the newest, or the newest the authors' budget kept).
          const window = thread.filter((_, i) => rows[i]?.[1]);
          // The index's read: newest fix first, ties in any order, `limit + 1` of them.
          const byFix = thread
            .filter((t) => t.recipientFixedAt !== undefined)
            .map((t, i) => ({ t, k: Math.imul(i + 1, seed | 1) >>> 0 }))
            .sort((a, b) => (b.t.recipientFixedAt ?? 0) - (a.t.recipientFixedAt ?? 0) || a.k - b.k)
            .map(({ t }) => t);
          const read = limit < 0 ? [] : byFix.slice(0, limit + 1);
          const history = fixedHistory({ replies: read, cut: limit < 0 || read.length > limit });
          const { floor } = history;
          const whole = inboundSenders(ticket, thread);
          const shown = inboundSenders(ticket, window, history);
          for (const t of window) {
            if (t.kind !== 'inbound') continue;
            const got = shown.get(t._id);
            const arrived = t.receivedAt ?? t.createdAt;
            // A reply fixed past the floor and before the answer arrived: nothing it needs is unread.
            const known =
              floor === null ||
              thread.some(
                (r) =>
                  r.recipientEmail !== undefined &&
                  (r.recipientFixedAt ?? 0) > floor &&
                  (r.recipientFixedAt ?? 0) < arrived,
              );
            if (known || emailed) expect(got).toBe(whole.get(t._id));
            // Otherwise unknown: never `same` or `different` where the whole ticket may read otherwise.
            else expect(got).toBe('unknown');
          }
        },
      ),
      // Enough runs that a tie at the floor comes up every time, not most times.
      { numRuns: 2000 },
    );
  });

  test('automated: an emailed ticket whose newest email is an automatic reply, and nothing else', () => {
    const emailed = { origin: 'email' as const };
    expect(senderLooksAutomated(emailed, [])).toBe(false);
    expect(senderLooksAutomated(emailed, [m(1, { opening: true })])).toBe(false);
    // The newest email an auto-reply: shown, whatever came before it, a staff reply after it too.
    expect(
      senderLooksAutomated(emailed, [m(1, { opening: true }), m(2, { automated: 'autoReply' })]),
    ).toBe(true);
    expect(
      senderLooksAutomated(emailed, [
        m(2, { automated: 'autoReply' }),
        m(1, {}),
        m(3, { kind: 'reply' }),
      ]),
    ).toBe(true);
    // A bounce of our own reply says the reply bounced, not that the sender is automated.
    expect(
      senderLooksAutomated(emailed, [m(1, { opening: true }), m(2, { automated: 'bounce' })]),
    ).toBe(false);
    // A person wrote after the auto-reply: the newest is theirs.
    expect(senderLooksAutomated(emailed, [m(1, { automated: 'autoReply' }), m(2, {})])).toBe(false);
    // An app ticket's sender is a signed-in person, whatever came back to its reply.
    expect(senderLooksAutomated({}, [m(1, { automated: 'autoReply' })])).toBe(false);
    expect(
      senderLooksAutomated({ origin: 'app' as const }, [m(1, { automated: 'autoReply' })]),
    ).toBe(false);
  });
});

// ── Who may not answer ──────────────────────────────────────────────────────────────────────────

describe('a staff member answers a conversation from their own address like any other (D505)', () => {
  async function own() {
    const w = await world();
    // Their mirrored address differs from the ticket's only in case and spacing.
    const mod = await w.person('mod', 'moderator', { email: ' PAT@Example.TEST' });
    const ticketId = await w.emailedTicket();
    return { ...w, mod, ticketId };
  }

  test('reply, note, resolve and reopen are all theirs, and the item says so before a press', async () => {
    const w = await own();
    const read = await w.mod.as.query(api.inbox.item, { ref: `ticket:${w.ticketId}` });
    if (read.item?.kind !== 'ticket') throw new Error('not a ticket');
    expect(read.item.can).toMatchObject({ reply: null, note: null, resolve: null });
    await expect(
      w.mod.as.mutation(api.support.addNote, { ticketId: w.ticketId, body: 'Hm' }),
    ).resolves.toMatchObject({ messageId: expect.any(String) });
    await expect(
      w.mod.as.mutation(api.support.reply, { ticketId: w.ticketId, body: 'Hi' }),
    ).resolves.toMatchObject({ status: 'settling' });
    await w.mod.as.mutation(api.support.resolve, { ticketId: w.ticketId });
    expect((await w.ticket(w.ticketId)).status).toBe('resolved');
    await w.mod.as.mutation(api.support.reopen, { ticketId: w.ticketId });
    expect((await w.ticket(w.ticketId)).status).toBe('open');
  });

  test('their resolve says it was their own; another staff member’s carries no such mark', async () => {
    const w = await own();
    const theirs = await w.mod.as.mutation(api.support.resolve, { ticketId: w.ticketId });
    await w.admin.as.mutation(api.support.reopen, { ticketId: w.ticketId });
    const anothers = await w.admin.as.mutation(api.support.resolve, { ticketId: w.ticketId });
    await w.t.run(async (ctx) => {
      const mine = (await ctx.db.get(theirs.actionId)) as Doc<'moderationActions'>;
      expect(mine.actorId).toBe(w.mod.id);
      expect(mine.metadata).toMatchObject({ ownConversation: true, prev: { status: 'open' } });
      const row = (await ctx.db.get(anothers.actionId)) as Doc<'moderationActions'>;
      expect(row.metadata).not.toHaveProperty('ownConversation');
    });
  });

  test('an email that only claims their address is never recorded as their own', async () => {
    const w = await own();
    // Anyone can type a From (D430): without a passed sender check the address proves nothing.
    for (const emailAuth of ['fail', 'unknown', undefined] as const) {
      const forged = await w.emailedTicket({ emailAuth });
      const closed = await w.mod.as.mutation(api.support.resolve, { ticketId: forged });
      await w.t.run(async (ctx) => {
        const row = (await ctx.db.get(closed.actionId)) as Doc<'moderationActions'>;
        expect(row.metadata).not.toHaveProperty('ownConversation');
      });
    }
  });

  test('every undo is theirs too: a resolve another staff member made, a note’s removal, a reply’s cancel', async () => {
    const w = await own();
    const resolved = await w.admin.as.mutation(api.support.resolve, { ticketId: w.ticketId });
    await w.t.run(async (ctx) => {
      const viewer = (await ctx.db.get(w.mod.id)) as Doc<'profiles'>;
      const ticket = await ctx.db.get(w.ticketId);
      expect(supportUndoRefusal(viewer, 'reopen', { ticket, now: Date.now() })).toBeNull();
    });
    await w.mod.as.mutation(api.undo.run, { actionId: resolved.actionId });
    expect((await w.ticket(w.ticketId)).status).toBe('open');
    // Another staff member's reply, still settling: its cancel is theirs as well.
    const written = await w.admin.as.mutation(api.support.reply, {
      ticketId: w.ticketId,
      body: 'Hi',
    });
    await expect(
      w.mod.as.mutation(api.support.cancelReply, { messageId: written.messageId }),
    ).resolves.toMatchObject({ messageId: written.messageId });
  });

  test('an undo refusal inside the write stays the plain sentence it always was', async () => {
    const w = await own();
    await w.admin.as.mutation(api.support.resolve, { ticketId: w.ticketId });
    // Undoing the resolve (a reopen) from their own address goes through.
    await w.t.run(async (ctx) => {
      const actor = (await ctx.db.get(w.mod.id)) as Doc<'profiles'>;
      await reopenTicketImpl(ctx, actor, { ticketId: w.ticketId, now: Date.now(), asUndo: true });
    });
    await w.admin.as.mutation(api.support.resolve, { ticketId: w.ticketId });
    // Undoing a reopen onto a ticket decided again: the old plain refusal, uncoded.
    const plain = await w.t
      .run(async (ctx) => {
        const actor = (await ctx.db.get(w.admin.id)) as Doc<'profiles'>;
        await resolveTicketImpl(ctx, actor, {
          ticketId: w.ticketId,
          now: Date.now(),
          asUndo: true,
        });
      })
      .catch((e: unknown) => e);
    expect(plain).toBeInstanceOf(ConvexError);
    expect((plain as ConvexError<string>).data).toBe(DECIDED_REFUSAL);
  });

  test('a viewer built from parts must name its address: it type-checks only then', async () => {
    const w = await own();
    const resolved = await w.admin.as.mutation(api.support.resolve, { ticketId: w.ticketId });
    await w.t.run(async (ctx) => {
      const mod = (await ctx.db.get(w.mod.id)) as Doc<'profiles'>;
      const row = (await ctx.db.get(resolved.actionId)) as Doc<'moderationActions'>;
      const parts = {
        _id: mod._id,
        role: mod.role,
        canEditLedger: mod.canEditLedger,
        canRunExpensive: mod.canRunExpensive,
        deletionRequestedAt: mod.deletionRequestedAt,
      };
      // @ts-expect-error — a viewer with no address can't be passed off as one.
      const partial: UndoViewer = parts;
      expect(partial.role).toBe('moderator');
      const named: UndoViewer = { ...parts, email: mod.email };
      expect(await undoState(ctx, named, row, 'one', 'write')).toMatchObject({
        state: 'available',
      });
    });
  });

  test('whose address it is, is still read: the rule its Erase and legal hold keep', async () => {
    const w = await own();
    await w.t.run(async (ctx) => {
      const viewer = (await ctx.db.get(w.mod.id)) as Doc<'profiles'>;
      const ticket = (await ctx.db.get(w.ticketId)) as Doc<'supportTickets'>;
      expect(ownAddressRefusal(viewer, ticket)).toBe(OWN_ADDRESS);
    });
    expect(
      ownAddressRefusal({ email: 'pat@example.test' }, { fromEmail: 'pat@example.test' }),
    ).toBe(null);
    expect(ownAddressRefusal({}, { origin: 'email', fromEmail: 'pat@example.test' })).toBeNull();
    expect(
      ownAddressRefusal({ email: '  ' }, { origin: 'email', fromEmail: 'pat@example.test' }),
    ).toBeNull();
    expect(ownAddressRefusal({ email: 'pat@example.test' }, { origin: 'email' })).toBeNull();
  });
});

describe('one key for an account’s own address', () => {
  const coded = (err: unknown) =>
    err instanceof ConvexError &&
    (err.data as { code?: string }).code === 'support_own_address' &&
    (err.data as { message?: string }).message === OWN_ADDRESS;

  test('a mixed-case, space-padded mirror is the sender of the ticket email in filed from it', async () => {
    const w = await world();
    const mod = await w.person('mod_lee', 'moderator');
    await w.t.mutation(internal.profiles.applyClerkMirrors, {
      clerkUserId: 'mod_lee',
      email: '  Pat.Lee@Example.TEST ',
    });
    const filed = await w.answer({
      emailId: 'em_own_padded',
      from: 'Pat Lee <PAT.LEE@example.test>',
      to: SUPPORT,
      messageId: '<own-padded@mail.example.test>',
    });
    if (filed.outcome !== 'ticket') throw new Error('not filed');
    // Its Erase is the write the address still refuses (D505), coded.
    await w.t.run((ctx) => ctx.db.patch(mod.id, { role: 'admin' }));
    const err = await mod.as
      .mutation(api.supportErase.erase, { ticketId: filed.ticketId })
      .catch((e: unknown) => e);
    expect(coded(err)).toBe(true);
    // The rule and the stored key never disagree, whatever the spelling: refused exactly when the
    // address keys to the ticket's sender.
    const ticket = await w.ticket(filed.ticketId);
    expect(ticket.fromEmail).toBe('pat.lee@example.test');
    for (const email of [
      'Pat.Lee@example.test',
      '\tPAT.LEE@EXAMPLE.TEST\n',
      'Pat Lee <pat.lee@example.test>',
      'pat.lee@example.tes',
      'not an address',
      '',
    ]) {
      expect(ownAddressRefusal({ email }, ticket) !== null, email).toBe(
        profileEmailKeyOf(email) === ticket.fromEmail,
      );
    }
  });

  test('where an app ticket’s reply went is recorded by the same key', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    /** A reply claimed at `NOW` and still settling: what the send's answer lands on. */
    const settle = () =>
      w.t.run((ctx) =>
        ctx.db.insert('supportMessages', {
          ticketId,
          kind: 'reply',
          authorId: w.admin.id,
          body: 'Hi',
          createdAt: Date.now(),
          status: 'settling',
          sentAt: NOW,
        }),
      );
    const padded = await settle();
    await w.t.mutation(internal.support.replySent, {
      messageId: padded,
      claimedAt: NOW,
      recipient: '  Sam@Example.TEST ',
    });
    expect((await w.t.run((ctx) => ctx.db.get(padded)))?.recipientEmail).toBe('sam@example.test');
    // A recipient that keys to nothing records nothing, so no answer is claimed as theirs.
    const named = await settle();
    await w.t.mutation(internal.support.replySent, {
      messageId: named,
      claimedAt: NOW,
      recipient: 'Sam <sam@example.test>',
    });
    const row = await w.t.run((ctx) => ctx.db.get(named));
    expect(row?.status).toBe('sent');
    expect(row?.recipientEmail).toBeUndefined();
  });
});

describe('where an app ticket’s reply may have gone is on its row exactly while it may have', () => {
  /** A reply written and its window run, then claimed: the send's first step, alone. */
  const claimed = async (w: Awaited<ReturnType<typeof world>>, ticketId: Id<'supportTickets'>) => {
    const out = await w.admin.as.mutation(api.support.reply, {
      ticketId,
      body: 'Could you try again?',
    });
    vi.setSystemTime(out.sendAfter + 1);
    const claim = await w.t.mutation(internal.support.claimReply, { messageId: out.messageId });
    return { messageId: out.messageId, claim };
  };
  const rowOf = (w: Awaited<ReturnType<typeof world>>, id: Id<'supportMessages'>) =>
    w.t.run((ctx) => ctx.db.get(id)) as Promise<Doc<'supportMessages'>>;

  test('the claim records the mirror’s key, before any send starts', async () => {
    const w = await world();
    const { messageId } = await claimed(w, await w.appTicket());
    const row = await rowOf(w, messageId);
    expect(row.status).toBe('settling');
    expect(row.recipientEmail).toBe('sam@example.test');
  });

  test('where it may go is fixed with its instant, and keeps it: the claim’s, through the send’s answer', async () => {
    const w = await world();
    const { messageId, claim } = await claimed(w, await w.appTicket());
    const claimedAt = claim?.claimedAt as number;
    expect(await rowOf(w, messageId)).toMatchObject({
      recipientEmail: 'sam@example.test',
      recipientFixedAt: claimedAt,
    });
    vi.setSystemTime(claimedAt + 5_000);
    await w.t.mutation(internal.support.replySent, {
      messageId,
      claimedAt,
      recipient: 'Sam@Example.test',
    });
    expect(await rowOf(w, messageId)).toMatchObject({
      status: 'sent',
      sentAt: claimedAt + 5_000,
      recipientEmail: 'sam@example.test',
      recipientFixedAt: claimedAt,
    });
  });

  test('an address learned from Clerk is fixed when it is recorded, and an unknown outcome keeps that instant', async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.patch(w.skater.id, { email: undefined, emailKey: undefined }));
    const { messageId, claim } = await claimed(w, await w.appTicket());
    const claimedAt = claim?.claimedAt as number;
    expect((await rowOf(w, messageId)).recipientFixedAt).toBeUndefined();
    vi.setSystemTime(claimedAt + 800);
    await w.t.mutation(internal.support.replyRecipient, {
      messageId,
      claimedAt,
      recipient: 'sam@example.test',
    });
    vi.setSystemTime(claimedAt + 9_000);
    await w.t.mutation(internal.support.replyFailed, {
      messageId,
      claimedAt,
      why: 'outcomeUnknown',
      recipient: 'sam@example.test',
    });
    expect(await rowOf(w, messageId)).toMatchObject({
      status: 'failed',
      failedWhy: 'outcomeUnknown',
      recipientEmail: 'sam@example.test',
      recipientFixedAt: claimedAt + 800,
    });
  });

  test('a send’s answer naming another address than the one recorded fixes it anew, at that answer', async () => {
    const w = await world();
    const { messageId, claim } = await claimed(w, await w.appTicket());
    const claimedAt = claim?.claimedAt as number;
    vi.setSystemTime(claimedAt + 3_000);
    await w.t.mutation(internal.support.replySent, {
      messageId,
      claimedAt,
      recipient: 'sam.other@example.test',
    });
    expect(await rowOf(w, messageId)).toMatchObject({
      recipientEmail: 'sam.other@example.test',
      recipientFixedAt: claimedAt + 3_000,
    });
  });

  test.each([
    ['a display-name form', 'Sam <sam@example.test>'],
    ['not an address', 'not an address'],
    ['blank', '   '],
  ])(
    'an address from Clerk that is no usable one (%s) is never sent to: `noAddress`, nothing recorded',
    async (_, answer) => {
      const w = await world();
      await w.t.run((ctx) => ctx.db.patch(w.skater.id, profileEmailFields('not an address')));
      clerkAddresses = { skater: answer };
      const { row } = await w.reply(await w.appTicket());
      expect(row).toMatchObject({ status: 'failed', failedWhy: 'noAddress' });
      expect(row.recipientEmail).toBeUndefined();
      expect(row.recipientFixedAt).toBeUndefined();
      expect(sent.filter((m) => m.from === SUPPORT_FROM)).toEqual([]);
    },
  );

  test('an unknown outcome that is the first to record an address fixes it then: the watch marked first, the late answer records', async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.patch(w.skater.id, { email: undefined, emailKey: undefined }));
    const { messageId, claim } = await claimed(w, await w.appTicket());
    const claimedAt = claim?.claimedAt as number;
    vi.setSystemTime(claimedAt + SEND_ACTION_LIMIT_MS + 1);
    await w.t.mutation(internal.support.watchReply, { messageId, attempt: 1 });
    expect(await rowOf(w, messageId)).toMatchObject({
      status: 'failed',
      failedWhy: 'outcomeUnknown',
    });
    expect((await rowOf(w, messageId)).recipientEmail).toBeUndefined();
    const late = claimedAt + SEND_ACTION_LIMIT_MS + 5_000;
    vi.setSystemTime(late);
    await w.t.mutation(internal.support.replyFailed, {
      messageId,
      claimedAt,
      why: 'outcomeUnknown',
      recipient: 'Sam@Example.test',
    });
    expect(await rowOf(w, messageId)).toMatchObject({
      status: 'failed',
      failedWhy: 'outcomeUnknown',
      recipientEmail: 'sam@example.test',
      recipientFixedAt: late,
    });
  });

  test('an emailed ticket whose sender is no usable address fails `noAddress` and never asks Clerk', async () => {
    const w = await world();
    // No real path stores one (email in files a parsed address); built by hand.
    const ticketId = await w.emailedTicket({ fromEmail: 'Pat <pat@example.test>' });
    const { row } = await w.reply(ticketId);
    expect(row).toMatchObject({ status: 'failed', failedWhy: 'noAddress' });
    const calls = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
    expect(calls.filter((u) => u.startsWith('https://api.clerk.com/'))).toEqual([]);
    expect(sent.filter((m) => m.from === SUPPORT_FROM)).toEqual([]);
  });

  test('an address the send learns from Clerk is recorded before the email leaves', async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.patch(w.skater.id, { email: undefined, emailKey: undefined }));
    clerkAddresses = { skater: ' Sam@Example.TEST' };
    const ticketId = await w.appTicket();
    const out = await w.admin.as.mutation(api.support.reply, { ticketId, body: 'Hi' });
    vi.setSystemTime(out.sendAfter + 1);
    let whileLeaving: string | undefined;
    beforeSend = async () => {
      whileLeaving = (await rowOf(w, out.messageId)).recipientEmail;
    };
    await w.t.action(internal.support.sendReply, { messageId: out.messageId });
    expect(whileLeaving).toBe('sam@example.test');
    expect((await rowOf(w, out.messageId)).status).toBe('sent');
  });

  test('the send’s record of a Clerk address lands only on its own claim, and only for a plausible one', async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.patch(w.skater.id, { email: undefined, emailKey: undefined }));
    const { messageId, claim } = await claimed(w, await w.appTicket());
    const claimedAt = claim?.claimedAt as number;
    expect((await rowOf(w, messageId)).recipientEmail).toBeUndefined();
    // Another claim's stamp, and an address that keys to nothing: nothing recorded.
    await w.t.mutation(internal.support.replyRecipient, {
      messageId,
      claimedAt: claimedAt - 1,
      recipient: 'sam@example.test',
    });
    await w.t.mutation(internal.support.replyRecipient, {
      messageId,
      claimedAt,
      recipient: 'Sam <sam@example.test>',
    });
    expect((await rowOf(w, messageId)).recipientEmail).toBeUndefined();
    await w.t.mutation(internal.support.replyRecipient, {
      messageId,
      claimedAt,
      recipient: 'Sam@Example.test',
    });
    expect((await rowOf(w, messageId)).recipientEmail).toBe('sam@example.test');
  });

  test('the watch’s outcome-unknown keeps it, so the person’s answer to that reply is in their export', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    const { messageId, claim } = await claimed(w, ticketId);
    // The send never reports back; the watch gives up on it once no action could still be running.
    vi.setSystemTime(Date.now() + SEND_ACTION_LIMIT_MS + 1);
    await w.t.mutation(internal.support.watchReply, { messageId, attempt: 1 });
    const row = await rowOf(w, messageId);
    expect(row).toMatchObject({ status: 'failed', failedWhy: 'outcomeUnknown' });
    expect(row.recipientEmail).toBe('sam@example.test');
    // It reached them after all, and they answered it.
    vi.setSystemTime(Date.now() + 60_000);
    const filed = await w.answer({
      emailId: 'em_unknown_answer',
      from: 'SAM@example.test',
      to: claim?.threading?.replyTo as string,
      messageId: '<unknown-answer@mail.example.test>',
      body: 'Yes, that fixed it',
    });
    expect(filed).toMatchObject({ outcome: 'threaded', ticketId });
    const bundle = await w.t.query(internal.dataExport.collect, { userId: w.skater.id });
    const [exported] = bundle.supportTickets;
    expect(exported?.replies).toEqual([
      { body: 'Could you try again?', sentAt: null, delivery: 'unknown' },
    ]);
    expect(exported?.answers).toEqual([
      { body: 'Yes, that fixed it', receivedAt: expect.any(Number), images: [] },
    ]);
  });

  test('an outcome the send can’t know keeps it too', async () => {
    const w = await world();
    resendStatus = 500;
    const { row } = await w.reply(await w.appTicket());
    expect(row).toMatchObject({ status: 'failed', failedWhy: 'outcomeUnknown' });
    expect(row.recipientEmail).toBe('sam@example.test');
  });

  test('a send known not to have left clears it: refused by the provider, or unconfigured', async () => {
    const w = await world();
    resendStatus = 422;
    const refused = await w.reply(await w.appTicket());
    expect(refused.row).toMatchObject({ status: 'failed', failedWhy: 'sendFailed' });
    expect(refused.row.recipientEmail).toBeUndefined();
    expect(refused.row.recipientFixedAt).toBeUndefined();

    resendStatus = 200;
    const out = await w.admin.as.mutation(api.support.reply, {
      ticketId: await w.appTicket('Another'),
      body: 'Hi',
    });
    // The sender went away between the write and the send: the claim records, then nothing goes.
    vi.stubEnv('SUPPORT_FROM_EMAIL', '');
    vi.setSystemTime(out.sendAfter + 1);
    await w.t.action(internal.support.sendReply, { messageId: out.messageId });
    const unconfigured = await rowOf(w, out.messageId);
    expect(unconfigured).toMatchObject({ status: 'failed', failedWhy: 'unconfigured' });
    expect(unconfigured.recipientEmail).toBeUndefined();
    expect(unconfigured.recipientFixedAt).toBeUndefined();
  });

  test('a claim let go (Clerk couldn’t say) leaves nothing recorded', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    const out = await w.admin.as.mutation(api.support.reply, { ticketId, body: 'Hi' });
    vi.setSystemTime(out.sendAfter + 1);
    const claim = await w.t.mutation(internal.support.claimReply, { messageId: out.messageId });
    await w.t.mutation(internal.support.releaseClaim, {
      messageId: out.messageId,
      claimedAt: claim?.claimedAt as number,
    });
    const row = await rowOf(w, out.messageId);
    expect(row.status).toBe('settling');
    expect(row.sentAt).toBeUndefined();
    expect(row.recipientEmail).toBeUndefined();
    expect(row.recipientFixedAt).toBeUndefined();
  });

  /**
   * The send reaches Resend — the email leaves — and the action stops right there: nothing it would
   * have reported (sent, failed, unknown) ever lands, so the row says only what was written before
   * the email left. Then the watch, once no action could still be running.
   */
  const leavesAndDies = async (w: Awaited<ReturnType<typeof world>>, id: Id<'supportMessages'>) => {
    let left: { mail: Sent; row: Doc<'supportMessages'> } | null = null;
    beforeSend = async (mail) => {
      left = { mail, row: await rowOf(w, id) };
      return new Promise<void>(() => {});
    };
    void w.t.action(internal.support.sendReply, { messageId: id });
    await vi.waitFor(() => expect(left).not.toBeNull());
    vi.setSystemTime(Date.now() + SEND_ACTION_LIMIT_MS + 1);
    await w.t.mutation(internal.support.watchReply, { messageId: id, attempt: 1 });
    return left as unknown as { mail: Sent; row: Doc<'supportMessages'> };
  };

  test.each([
    ['absent', undefined],
    ['empty', ''],
    ['whitespace', ' \t '],
    ['a display-name form', 'Sam <sam@example.test>'],
    ['not an address', 'not an address'],
  ])(
    'a mirror with no usable address (%s) is Clerk’s to answer, recorded before the email leaves: a send that dies keeps it, and the answer is theirs',
    async (_, mirror) => {
      const w = await world();
      await w.t.run((ctx) => ctx.db.patch(w.skater.id, profileEmailFields(mirror)));
      clerkAddresses = { skater: ' Sam@Example.TEST' };
      const ticketId = await w.appTicket();
      const out = await w.admin.as.mutation(api.support.reply, {
        ticketId,
        body: 'Could you try again?',
      });
      vi.setSystemTime(out.sendAfter + 1);
      const { mail, row: leaving } = await leavesAndDies(w, out.messageId);
      // It went to the address Clerk holds (trimmed, by the claim's rule), never to the mirror.
      expect(mail.to).toBe('Sam@Example.TEST');
      const row = await rowOf(w, out.messageId);
      expect(row).toMatchObject({ status: 'failed', failedWhy: 'outcomeUnknown' });
      expect(row.recipientEmail).toBe('sam@example.test');
      // Fixed as the email left, and kept as that instant.
      expect(leaving.recipientEmail).toBe('sam@example.test');
      expect(leaving.recipientFixedAt).toBeGreaterThanOrEqual(out.sendAfter + 1);
      expect(row.recipientFixedAt).toBe(leaving.recipientFixedAt);

      vi.setSystemTime(Date.now() + 60_000);
      await w.answer({
        emailId: 'em_died_answer',
        from: 'sam@example.test',
        to: mail.reply_to as string,
        messageId: '<died-answer@mail.example.test>',
        body: 'Yes, that fixed it',
      });
      const thread = await w.messages(ticketId);
      const answer = thread.find((m) => m.kind === 'inbound') as Doc<'supportMessages'>;
      expect(inboundSenders(await w.ticket(ticketId), thread).get(answer._id)).toBe('same');
      const bundle = await w.t.query(internal.dataExport.collect, { userId: w.skater.id });
      expect(bundle.supportTickets[0]?.answers).toEqual([
        { body: 'Yes, that fixed it', receivedAt: answer.receivedAt, images: [] },
      ]);
    },
  );

  test('a usable mirror is the claim’s own: recorded at the claim, and carried trimmed', async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.patch(w.skater.id, profileEmailFields('  Sam@Example.test ')));
    clerkAddresses = {};
    const ticketId = await w.appTicket();
    const { messageId, claim } = await claimed(w, ticketId);
    expect(claim?.email).toBe('Sam@Example.test');
    expect((await rowOf(w, messageId)).recipientEmail).toBe('sam@example.test');
  });
});

describe('no reply goes to our own domain', () => {
  test('an emailed ticket from our domain is refused at the write, coded', async () => {
    const w = await world();
    const ticketId = await w.emailedTicket({ fromEmail: 'someone@skate.report' });
    const err = await w.admin.as
      .mutation(api.support.reply, { ticketId, body: 'Hi' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConvexError);
    expect((err as ConvexError<{ code: string }>).data.code).toBe('support_reply_own_domain');
    expect((await w.messages(ticketId)).filter((m) => m.kind === 'reply')).toEqual([]);
  });

  test('a profile whose mirror is at our domain is refused at the write too', async () => {
    const w = await world();
    const staffer = await w.person('insider', 'member', { email: 'insider@post.skate.report' });
    const ticketId = await staffer.as.mutation(api.support.create, {
      category: 'bug',
      body: 'x',
    });
    await expect(w.admin.as.mutation(api.support.reply, { ticketId, body: 'Hi' })).rejects.toThrow(
      'This address is one of ours',
    );
  });

  test('an address the send resolves from Clerk at our domain: not sent, `noAddress`', async () => {
    const w = await world();
    const noMirror = await w.person('nomirror', 'member');
    clerkAddresses.nomirror = 'Support@Skate.Report';
    const ticketId = await noMirror.as.mutation(api.support.create, {
      category: 'bug',
      body: 'x',
    });
    const { row } = await w.reply(ticketId);
    expect(sent.filter((m) => m.from === SUPPORT_FROM)).toEqual([]);
    expect(row).toMatchObject({ status: 'failed', failedWhy: 'noAddress' });
    expect(console.warn).toHaveBeenCalledWith(REPLY_OWN_DOMAIN_LOG);
  });

  test('with email in off there is no own domain to refuse: the reply goes as before', async () => {
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', '');
    const w = await world();
    const ticketId = await w.emailedTicket({ fromEmail: 'someone@skate.report' });
    const { mail } = await w.reply(ticketId);
    expect(mail?.to).toBe('someone@skate.report');
  });
});

describe('staff and operator mail never goes to the support address', () => {
  async function staff() {
    const w = await world();
    for (const [who, address] of [
      ['s1', 'support@skate.report'],
      ['s2', `support+dev-t-${token(3)}@skate.report`],
      ['s3', 'SUPPORT+dev@skate.report'],
      ['s4', 'kim@example.test'],
    ] as const) {
      await w.person(who, 'moderator');
      clerkAddresses[who] = address;
    }
    return w;
  }
  const broadcast = (w: Awaited<ReturnType<typeof world>>) =>
    w.t.action(internal.operatorAlerts.broadcastToStaff, {
      subject: 'Support: 1 new',
      heading: 'Support: 1 new',
      lines: ['One new ticket.'],
      deepLinkPath: '/admin/inbox',
      kind: 'supportDigest',
    });

  test('every form of it is skipped, logged by class; the others still get theirs', async () => {
    const w = await staff();
    const out = await broadcast(w);
    expect(sent.map((m) => m.to).sort()).toEqual(['admin@example.test', 'kim@example.test']);
    // Meant for the five staff but the three at the support address, who are never mailed.
    expect(out).toEqual({ recipients: 2, sent: 2 });
    const [record] = await w.t.run((ctx) => ctx.db.query('staffEmails').collect());
    expect(record).toMatchObject({ kind: 'supportDigest', recipients: 2, accepted: 2 });
    expect(console.warn).toHaveBeenCalledWith(SUPPORT_ADDRESS_SKIPPED_LOG);
    for (const call of vi.mocked(console.warn).mock.calls) {
      expect(String(call[0])).not.toContain('@');
    }
  });

  test('the test staff email is never sent to the support address; the presser’s push still goes, and its record counts no email', async () => {
    const w = await world();
    const pressTest = async (who: Awaited<ReturnType<typeof w.person>>) => {
      const { mailId } = await who.as.mutation(api.machineryNotifications.sendTest, {});
      await w.t.action(internal.machineryNotifications.deliverTest, { mailId, userId: who.id });
      return w.t.run((ctx) => ctx.db.get(mailId)) as Promise<Doc<'staffEmails'>>;
    };
    const looped = await w.person('admin_loop', 'admin', { email: ' Support+Dev@Skate.Report' });
    const record = await pressTest(looped);
    expect(sent).toEqual([]);
    expect(record).toMatchObject({ kind: 'test', recipients: 0, accepted: 0 });
    expect(record.pending).toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith(SUPPORT_ADDRESS_SKIPPED_LOG);
    // An address the test fetches from Clerk is held to the same rule.
    const fetched = await w.person('admin_fetch', 'admin');
    await w.t.run((ctx) =>
      ctx.db.insert('pushTokens', {
        userId: fetched.id,
        token: 'ExponentPushToken[test-admin-fetch]',
        platform: 'android',
        createdAt: Date.now(),
        lastSeenAt: Date.now(),
      }),
    );
    clerkAddresses.admin_fetch = `support+dev-t-${token(4)}@skate.report`;
    expect(await pressTest(fetched)).toMatchObject({
      recipients: 0,
      accepted: 0,
      pushes: 1,
      pushesOk: 1,
    });
    expect(sent).toEqual([]);
    // Anyone else's test reaches them.
    expect(await pressTest(w.admin)).toMatchObject({ recipients: 1, accepted: 1 });
    expect(sent.map((m) => m.to)).toEqual(['admin@example.test']);
  });

  test('with email in off, nothing is the support address', async () => {
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', '');
    const w = await staff();
    await broadcast(w);
    expect(sent).toHaveLength(5);
    expect(atSupportAddress('support@skate.report')).toBe(false);
  });

  test('the operator address is refused when it is the support address, and the fallback with it', async () => {
    vi.stubEnv('OPERATOR_ALERT_EMAIL', 'support@skate.report');
    const w = await world();
    clerkAddresses = { admin: 'support+t-abc@skate.report' };
    const out = await broadcast(w);
    expect(out).toEqual({ recipients: 0, sent: 0, operator: true });
    expect(sent).toEqual([]);
    await w.t.action(internal.operatorAlerts.send, {
      subject: 'x',
      heading: 'x',
      lines: [],
      deepLinkPath: '/admin',
      kind: 'safetyFlag',
    });
    expect(sent).toEqual([]);
    vi.stubEnv('OPERATOR_ALERT_EMAIL', 'ops@example.test');
    await w.t.action(internal.operatorAlerts.send, {
      subject: 'x',
      heading: 'x',
      lines: [],
      deepLinkPath: '/admin',
      kind: 'safetyFlag',
    });
    expect(sent.map((m) => m.to)).toEqual(['ops@example.test']);
  });
});
