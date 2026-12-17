/**
 * **What an account's export and erasure do with email** (B06, plan §10.3; D439, §12.3 items 6 and 8):
 *
 * - The export carries, for the person's own app tickets, the replies that reached them and the
 *   answers they emailed back (from where the reply went, never automated), body text only — and
 *   never an emailed ticket, even one from their own address. A ticket at its fullest fits the
 *   export's read even at every message's worst, each page settled at its real size, and what
 *   doesn't fit is said.
 * - Account deletion's erase takes the app tickets by Clerk subject **and** every emailed ticket from
 *   any address the account's consent records name, regardless of case, with their messages and
 *   ledger rows, leaving their Inbox items as an erased app ticket always has — and nobody else's.
 * - The erase is bounded: each pass charges its reads at their worst against
 *   `SUPPORT_ERASE_BUDGET` and converges across passes, under the harness's real transaction limits.
 */

import {
  KNOW_BEFORE_YOU_GO,
  KNOW_BEFORE_YOU_GO_SHA256,
  MAX_ATTACHMENT_FILENAME_LENGTH,
  MAX_ATTACHMENT_TYPE_LENGTH,
  MAX_DROPPED_ATTACHMENTS,
  MAX_EMAIL_ADDRESS_LENGTH,
  MAX_INBOUND_BODY_LENGTH,
  MAX_STORED_MESSAGE_ID_LENGTH,
  MAX_SUPPORT_REPLY_LENGTH,
  mintThreadToken,
  TERMS,
  TERMS_SHA256,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { fileMember, ticketSource } from './lib/inboxItems';
import { ROW_MAX } from './lib/readBudget';
import { accountForEmail } from './lib/supportAccountMatch';
import {
  EXPORT_SUPPORT_BUDGET,
  eraseTicketsOf,
  exportTicketsOf,
  SUPPORT_ERASE_BUDGET,
} from './lib/supportThread';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const NOW = Date.parse('2026-12-14T15:00:00Z');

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
const heavy = (n: number) => '€'.repeat(n);
/** An address of exactly the cap, in visible ASCII, as a real one would be. */
const LONG_ADDRESS = `${'a'.repeat(MAX_EMAIL_ADDRESS_LENGTH - '@example.test'.length)}@example.test`;
const ATTACHMENTS = Array.from({ length: MAX_DROPPED_ATTACHMENTS }, () => ({
  filename: heavy(MAX_ATTACHMENT_FILENAME_LENGTH),
  contentType: heavy(MAX_ATTACHMENT_TYPE_LENGTH),
  size: Number.MAX_SAFE_INTEGER,
}));
const messageId = (n: number, seed: string) => `<${seed.repeat(n - 2)}>`;
const token = (n: number) => mintThreadToken(new Uint8Array(16).fill(n));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv('CLERK_SECRET_KEY', '');
  vi.stubEnv('RESEND_API_KEY', '');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function world() {
  const t = convexTest(schema, modules);
  const person = async (subject: string, extra: Partial<Doc<'profiles'>> = {}) => {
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
        role: 'member' as const,
        status: 'active' as const,
        createdAt: NOW,
        ...extra,
      }),
    );
    return { id, subject, as: t.withIdentity({ subject }) };
  };
  const skater = await person('skater', { email: 'sam@example.test' });
  const other = await person('other', { email: 'kim@example.test' });
  const appTicket = (who = skater, body = 'The map is blank') =>
    who.as.mutation(api.support.create, { category: 'bug', body });
  const emailedTicket = (fromEmail: string, n: number) =>
    t.run(async (ctx) => {
      const id = await ctx.db.insert('supportTickets', {
        category: 'other',
        body: 'Hello from my mail program',
        status: 'open',
        createdAt: Date.now(),
        origin: 'email',
        fromEmail,
        subject: 'Hi',
        emailAuth: 'pass',
        threadToken: token(n),
        inboundCount: 1,
      });
      await fileMember(ctx, ticketSource(id), { now: Date.now() });
      return id;
    });
  const insertMessage = (row: Omit<Doc<'supportMessages'>, '_id' | '_creationTime'>) =>
    t.run((ctx) => ctx.db.insert('supportMessages', row));
  const ledger = (ticketId: Id<'supportTickets'>, fromEmail: string, i: number) =>
    t.run((ctx) =>
      ctx.db.insert('supportInbound', {
        emailId: `em_${ticketId}_${i}`,
        receivedAt: Date.now(),
        fromEmail,
        messageId: `<${i}@${ticketId}.test>`,
        outcome: 'threaded',
        ticketId,
        attempts: 1,
      }),
    );
  const consent = (
    profileId: Id<'profiles'>,
    email: string | undefined,
    kind: Doc<'consentRecords'>['kind'] = 'terms',
  ) =>
    t.run((ctx) =>
      ctx.db.insert('consentRecords', {
        kind,
        profileId,
        clerkUserId: 'skater',
        identity: {
          fullName: 'Sam Test-Person',
          ...(email !== undefined ? { email } : {}),
          dateOfBirth: Date.UTC(1990, 0, 1),
        },
        version: kind === 'terms' ? TERMS.version : KNOW_BEFORE_YOU_GO.version,
        contentHash: kind === 'terms' ? TERMS_SHA256 : KNOW_BEFORE_YOU_GO_SHA256,
        context: 'first_run',
        recordedAt: Date.now(),
        surface: { value: 'web', source: 'client_reported' },
        ipStatus: 'unavailable',
      } as Omit<Doc<'consentRecords'>, '_id' | '_creationTime'>),
    );
  /** The staged deletion run to its end, `pageSize` rows a page. */
  const finalize = async (pageSize?: number) => {
    await t.run((ctx) =>
      // The request scrubbed the mirrored address on day 0: the consent records still hold it.
      ctx.db.patch(skater.id, { deletionRequestedAt: Date.now() - 1, email: undefined }),
    );
    await t.mutation(internal.accountDeletion.finalizeAccount, {
      userId: skater.id,
      ...(pageSize !== undefined ? { pageSize } : {}),
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  };
  return {
    t,
    person,
    skater,
    other,
    appTicket,
    emailedTicket,
    insertMessage,
    ledger,
    consent,
    finalize,
  };
}

type World = Awaited<ReturnType<typeof world>>;

const reply = (ticketId: Id<'supportTickets'>, authorId: Id<'profiles'>, over = {}) => ({
  ticketId,
  kind: 'reply' as const,
  authorId,
  body: 'Could you try again?',
  createdAt: Date.now(),
  status: 'sent' as const,
  sentAt: Date.now(),
  recipientEmail: 'sam@example.test',
  ...over,
});
const answer = (ticketId: Id<'supportTickets'>, over = {}) => ({
  ticketId,
  kind: 'inbound' as const,
  body: 'That worked, thanks',
  createdAt: Date.now(),
  fromEmail: 'sam@example.test',
  via: 'token' as const,
  emailMessageId: '<answer-1@mail.example.test>',
  ...over,
});

// ── The export ──────────────────────────────────────────────────────────────────────────────────

describe('the export carries their emailed answers on their own app tickets, and nothing else', () => {
  test('answers from where the reply went, in order, body only; never automated, never another sender', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    const later = (ms: number) => Date.now() + ms;
    await w.insertMessage(reply(ticketId, w.other.id, { createdAt: later(1) }));
    await w.insertMessage(answer(ticketId, { createdAt: later(2), body: 'First answer' }));
    await w.insertMessage(
      answer(ticketId, { createdAt: later(3), body: 'Out of office', automated: 'autoReply' }),
    );
    await w.insertMessage(
      answer(ticketId, { createdAt: later(4), body: 'A stranger', fromEmail: 'x@elsewhere.test' }),
    );
    await w.insertMessage({
      ticketId,
      kind: 'note',
      authorId: w.other.id,
      body: 'Staff only',
      createdAt: later(5),
    });
    await w.insertMessage(answer(ticketId, { createdAt: later(6), body: 'Second answer' }));
    // An emailed ticket from their own address: never theirs to export (D430).
    const mailed = await w.emailedTicket('sam@example.test', 1);
    await w.insertMessage(answer(mailed, { body: 'Emailed straight in' }));

    const bundle = await w.t.query(internal.dataExport.collect, { userId: w.skater.id });
    expect(bundle.supportTickets).toHaveLength(1);
    const [exported] = bundle.supportTickets;
    expect(exported?.ticketId).toBe(ticketId);
    expect(exported?.replies).toEqual([
      { body: 'Could you try again?', sentAt: NOW, delivery: 'sent' },
    ]);
    expect(exported?.answers).toEqual([
      { body: 'First answer', receivedAt: later(2), images: [] },
      { body: 'Second answer', receivedAt: later(6), images: [] },
    ]);
    const text = JSON.stringify(bundle.supportTickets);
    expect(text).not.toContain('@');
    expect(text).not.toContain('Emailed straight in');
    expect(text).not.toContain('Staff only');
    expect(text).not.toContain('Out of office');
    expect(bundle.supportTicketsCapped).toBeUndefined();
  });

  test('without emailed answers — or with one no reply recorded the address of — none', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    await w.insertMessage(reply(ticketId, w.other.id, { recipientEmail: undefined }));
    await w.insertMessage(answer(ticketId));
    const [exported] = (await w.t.query(internal.dataExport.collect, { userId: w.skater.id }))
      .supportTickets;
    expect(exported?.answers).toEqual([]);
    expect(exported?.replies).toHaveLength(1);
  });

  test('a ticket at its fullest — 50 emailed answers and 50 replies at their caps — fits whole', async () => {
    const w = await world();
    const ticketId = await w.appTicket();
    await w.t.run((ctx) => ctx.db.patch(ticketId, { threadToken: token(2) }));
    await fullThread(w, ticketId, LONG_ADDRESS);
    const { tickets, capped } = await w.t.run((ctx) => exportTicketsOf(ctx, 'skater'));
    expect(capped).toBe(false);
    expect(tickets[0]?.replies).toHaveLength(50);
    expect(tickets[0]?.answers).toHaveLength(50);
    // The budget's own arithmetic, as `EXPORT_SUPPORT_BUDGET` says it: after one ticket settled at
    // its worst, a page is reserved for 106 messages at theirs — 105 and the probe — so a thread of
    // 100 is read whole even if every message weighed its cap; and 200 tickets at their worst leave
    // 30 messages and the probe.
    const room = (tickets: number) =>
      Math.floor(
        (EXPORT_SUPPORT_BUDGET - tickets * ROW_MAX.supportTicket) / ROW_MAX.supportMessage,
      ) - 1;
    expect(room(1)).toBe(105);
    expect(room(200)).toBe(30);
    // And the real query, under the harness's transaction limits.
    const bundle = await w.t.query(internal.dataExport.collect, { userId: w.skater.id });
    expect(bundle.supportTicketsCapped).toBeUndefined();
  });

  test('two full tickets don’t both fit: the newest whole, the older cut past the worst case, and the bundle says so', async () => {
    const w = await world();
    const a = await w.appTicket(w.skater, 'One');
    const b = await w.appTicket(w.skater, 'Two');
    await fullThread(w, a, LONG_ADDRESS);
    await fullThread(w, b, LONG_ADDRESS);
    const { tickets, capped } = await w.t.run((ctx) => exportTicketsOf(ctx, 'skater'));
    expect(capped).toBe(true);
    expect(tickets.map((t) => t.body)).toEqual(['Two', 'One']);
    // The newest is read whole.
    expect(tickets[0]?.replies).toHaveLength(50);
    expect(tickets[0]?.answers).toHaveLength(50);
    // The older ticket's thread was cut, its emailed answers with its replies…
    const older = (tickets[1]?.replies.length ?? 0) + (tickets[1]?.answers.length ?? 0);
    expect(tickets[1]?.answers.length).toBeLessThan(50);
    // …but each page is settled at what it really read (a reply here weighs about a fifth of a
    // message's worst), so it carries far more than charging every message at its worst would leave
    // room for after the newest: 3, where this reads 88.
    const worstCaseRoom =
      Math.floor(
        (EXPORT_SUPPORT_BUDGET - 2 * ROW_MAX.supportTicket - 101 * ROW_MAX.supportMessage) /
          ROW_MAX.supportMessage,
      ) - 1;
    expect(worstCaseRoom).toBe(3);
    expect(older).toBeGreaterThan(20 * worstCaseRoom);
    const bundle = await w.t.query(internal.dataExport.collect, { userId: w.skater.id });
    // …so the bundle's words name both, in the export's own voice.
    expect(bundle.supportTicketsCapped).toBe(
      'Your newest support tickets are here; older ones, or some of the replies and what you emailed back, did not fit this bundle.',
    );
  });
});

/** 50 emailed answers and 50 staff replies on a ticket, every field at its cap, interleaved. */
async function fullThread(w: World, ticketId: Id<'supportTickets'>, address: string) {
  for (let batch = 0; batch < 5; batch++) {
    await w.t.run(async (ctx) => {
      for (let i = batch * 10; i < batch * 10 + 10; i++) {
        await ctx.db.insert('supportMessages', {
          ...reply(ticketId, w.other.id, {
            body: heavy(MAX_SUPPORT_REPLY_LENGTH),
            createdAt: NOW + 2 * i,
            recipientEmail: address,
          }),
        });
        await ctx.db.insert('supportMessages', {
          ...answer(ticketId, {
            body: heavy(MAX_INBOUND_BODY_LENGTH),
            createdAt: NOW + 2 * i + 1,
            fromEmail: address,
            emailMessageId: messageId(
              MAX_STORED_MESSAGE_ID_LENGTH,
              String.fromCharCode(97 + (i % 26)),
            ),
            bodyCut: true,
            attachmentsDropped: ATTACHMENTS,
          }),
        });
      }
    });
  }
}

// ── The erase ───────────────────────────────────────────────────────────────────────────────────

describe('account deletion erases the emailed tickets from the account’s addresses', () => {
  async function account() {
    const w = await world();
    // Two addresses on the consent records — one in another case, which emailed tickets match, and
    // one that sent nothing — and a record with none.
    await w.consent(w.skater.id, 'Sam@Example.TEST');
    await w.consent(w.skater.id, 'old@example.test', 'questions');
    await w.consent(w.skater.id, undefined);
    const app = await w.appTicket();
    await w.insertMessage(reply(app, w.other.id));
    await w.insertMessage(answer(app));
    const mailed: Id<'supportTickets'>[] = [];
    for (let i = 0; i < 3; i++) {
      const id = await w.emailedTicket('sam@example.test', 10 + i);
      mailed.push(id);
      for (let j = 0; j < 4; j++) {
        await w.insertMessage(answer(id, { body: `Message ${j}` }));
        await w.ledger(id, 'sam@example.test', j);
      }
    }
    // Nobody else's: another person's emailed ticket and app ticket, with their own rows.
    const theirs = await w.emailedTicket('kim@example.test', 20);
    await w.insertMessage(answer(theirs, { fromEmail: 'kim@example.test' }));
    await w.ledger(theirs, 'kim@example.test', 0);
    const theirApp = await w.appTicket(w.other, 'Theirs');
    return { ...w, app, mailed, theirs, theirApp };
  }

  async function left(w: World) {
    return w.t.run(async (ctx) => ({
      tickets: (await ctx.db.query('supportTickets').collect()).map((r) => r._id),
      messages: (await ctx.db.query('supportMessages').collect()).map((r) => r.ticketId),
      ledger: (await ctx.db.query('supportInbound').collect()).map((r) => r.ticketId),
      members: (await ctx.db.query('inboxItemMembers').collect()).map((r) => r.sourceId),
      items: (await ctx.db.query('inboxItems').collect()).filter((i) => i.kind === 'ticket').length,
    }));
  }

  for (const pageSize of [undefined, 3]) {
    test(`tickets, messages, ledger rows and Inbox items go — nobody else's (page ${pageSize ?? 'default'})`, async () => {
      const w = await account();
      expect((await left(w)).items).toBe(6);
      await w.finalize(pageSize);
      const after = await left(w);
      expect(after.tickets.sort()).toEqual([w.theirs, w.theirApp].sort());
      expect(after.messages).toEqual([w.theirs]);
      expect(after.ledger).toEqual([w.theirs]);
      expect(after.members.sort()).toEqual([w.theirs, w.theirApp].sort());
      // No phantom open item counts an erased ticket.
      expect(after.items).toBe(2);
    });
  }

  test('an account with no consent address still erases its app tickets, and no emailed one', async () => {
    const w = await world();
    await w.appTicket();
    const mailed = await w.emailedTicket('sam@example.test', 30);
    await w.finalize();
    const after = await left(w);
    expect(after.tickets).toEqual([mailed]);
  });
});

describe('account deletion erases the ledger’s rows from the account’s addresses', () => {
  /** A ledger row on no ticket: mail set aside at the door, or still pending its fetch. */
  const loose = (
    w: World,
    fromEmail: string | undefined,
    i: number,
    over: Partial<Doc<'supportInbound'>> = {},
  ) =>
    w.t.run((ctx) =>
      ctx.db.insert('supportInbound', {
        emailId: `em_loose_${fromEmail}_${i}`,
        receivedAt: Date.now() + i,
        ...(fromEmail !== undefined ? { fromEmail } : {}),
        outcome: 'dropped',
        dropWhy: 'senderCap',
        attempts: 0,
        ...over,
      }),
    );

  test('dropped and pending mail, and mail on a ticket not theirs, go — nobody else’s', async () => {
    const w = await world();
    await w.consent(w.skater.id, 'Sam@Example.TEST');
    await w.consent(w.skater.id, 'old@example.test', 'questions');
    await loose(w, 'sam@example.test', 0);
    await loose(w, 'sam@example.test', 1, {
      outcome: 'pending',
      accepted: true,
      dropWhy: undefined,
    });
    await loose(w, 'old@example.test', 2, { dropWhy: 'automated' });
    // Sam answered into someone else's emailed ticket: the ticket and its message stay theirs, the
    // record of Sam's email goes.
    const theirs = await w.emailedTicket('kim@example.test', 50);
    await w.ledger(theirs, 'sam@example.test', 0);
    const kims = await w.ledger(theirs, 'kim@example.test', 1);
    const kimsLoose = await loose(w, 'kim@example.test', 3);
    const nobodys = await loose(w, undefined, 4, { dropWhy: 'badSender' });
    await w.finalize();
    const left = await w.t.run(async (ctx) => ({
      ledger: (await ctx.db.query('supportInbound').collect()).map((r) => r._id).sort(),
      tickets: (await ctx.db.query('supportTickets').collect()).map((r) => r._id),
    }));
    expect(left.ledger).toEqual([kims, kimsLoose, nobodys].sort());
    expect(left.tickets).toEqual([theirs]);
  });

  test('a pending row erased under its fetch leaves the fetch nothing to file', async () => {
    const w = await world();
    const id = await loose(w, 'sam@example.test', 0, {
      outcome: 'pending',
      accepted: true,
      dropWhy: undefined,
    });
    const out = await w.t.run((ctx) => eraseTicketsOf(ctx, 'nobody', 10, ['sam@example.test']));
    expect(out).toEqual({ deleted: 1, more: false, kept: 0 });
    expect(await w.t.run((ctx) => ctx.db.get(id))).toBeNull();
  });

  for (const size of [200, 1_000]) {
    test(`the rows go across passes, each inside its budget and \`size\` (${size}), and the erase converges`, async () => {
      const w = await world();
      await w.t.run(async (ctx) => {
        for (let i = 0; i < 1_000; i++) {
          await ctx.db.insert('supportInbound', {
            emailId: `em_many_${i}`,
            receivedAt: Date.now() + i,
            fromEmail: LONG_ADDRESS,
            messageId: messageId(MAX_STORED_MESSAGE_ID_LENGTH, String(i % 10)),
            token: token(i % 200),
            outcome: 'dropped',
            dropWhy: 'senderCap',
            attempts: 0,
          });
        }
      });
      // At most this many rows a pass: each charged read and delete at the small row's worst.
      const most = Math.floor(SUPPORT_ERASE_BUDGET / (2 * ROW_MAX.small));
      const counts: number[] = [];
      let more = true;
      while (more) {
        const out = await w.t.run((ctx) => eraseTicketsOf(ctx, 'nobody', size, [LONG_ADDRESS]));
        expect(out.deleted).toBeGreaterThan(0);
        expect(out.deleted).toBeLessThanOrEqual(Math.min(most, size));
        counts.push(out.deleted);
        more = out.more;
        expect(counts.length).toBeLessThan(20);
      }
      expect(counts.reduce((a, b) => a + b, 0)).toBe(1_000);
      // `size` binds at 200; the budget, under 400 rows a pass, at 1,000.
      expect(counts.length).toBe(size === 200 ? 5 : 3);
      expect(await w.t.run((ctx) => ctx.db.query('supportInbound').collect())).toEqual([]);
    });
  }

  test('the same, through the deletion stage under the harness’s transaction limits', async () => {
    const w = await world();
    await w.consent(w.skater.id, LONG_ADDRESS);
    await w.t.run(async (ctx) => {
      for (let i = 0; i < 1_000; i++) {
        await ctx.db.insert('supportInbound', {
          emailId: `em_stage_${i}`,
          receivedAt: Date.now() + i,
          fromEmail: LONG_ADDRESS,
          outcome: 'dropped',
          dropWhy: 'automated',
          attempts: 0,
        });
      }
    });
    await w.finalize();
    expect(await w.t.run((ctx) => ctx.db.query('supportInbound').collect())).toEqual([]);
  });
});

describe('a deletion request keeps the mirrored address’s key for the erase alone', () => {
  /** Through the real writers: the Clerk mirror's sync, then the person's own request. */
  async function switchedThenRequested() {
    const w = await world();
    // Their only consent record names an address they have since moved off.
    await w.consent(w.skater.id, 'sam@example.test');
    await w.t.mutation(internal.profiles.applyClerkMirrors, {
      clerkUserId: 'skater',
      email: '  Sam.New@Example.TEST ',
    });
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', 'support+dev@skate.report');
    const mailed = await w.emailedTicket('sam.new@example.test', 40);
    await w.insertMessage(answer(mailed, { fromEmail: 'sam.new@example.test' }));
    await w.ledger(mailed, 'sam.new@example.test', 0);
    const theirs = await w.emailedTicket('kim@example.test', 41);
    await w.skater.as.mutation(api.accountDeletion.requestDeletion, {});
    return { ...w, mailed, theirs };
  }
  const profileOf = (w: World) =>
    w.t.run((ctx) => ctx.db.get(w.skater.id)) as Promise<Doc<'profiles'>>;

  test('the request scrubs the mirror and keeps its key, in the account’s key form', async () => {
    const w = await switchedThenRequested();
    const profile = await profileOf(w);
    expect(profile.email).toBeUndefined();
    expect(profile.emailKey).toBeUndefined();
    expect(profile.deletionEmailKey).toBe('sam.new@example.test');
  });

  test('an address switched to after the newest consent record has its emailed tickets erased', async () => {
    const w = await switchedThenRequested();
    await w.t.mutation(internal.accountDeletion.finalizeAccount, { userId: w.skater.id });
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    const after = await w.t.run(async (ctx) => ({
      tickets: (await ctx.db.query('supportTickets').collect()).map((r) => r._id),
      messages: (await ctx.db.query('supportMessages').collect()).map((r) => r.ticketId),
      ledger: (await ctx.db.query('supportInbound').collect()).map((r) => r.ticketId),
    }));
    expect(after).toEqual({ tickets: [w.theirs], messages: [], ledger: [] });
    // And the tombstone keeps no copy.
    const gone = await profileOf(w);
    expect(gone.status).toBe('deleted');
    expect(gone.deletionEmailKey).toBeUndefined();
  });

  test('a request with no plausible mirrored address keeps nothing', async () => {
    const w = await world();
    await w.t.mutation(internal.profiles.applyClerkMirrors, {
      clerkUserId: 'skater',
      email: 'Sam <sam@example.test>',
    });
    await w.skater.as.mutation(api.accountDeletion.requestDeletion, {});
    expect('deletionEmailKey' in (await profileOf(w))).toBe(false);
  });

  test('a cancel clears it; the mirror and its key come back by the ordinary sync', async () => {
    const w = await switchedThenRequested();
    // While the request stands, the sync writes nothing back.
    await w.t.mutation(internal.profiles.applyClerkMirrors, {
      clerkUserId: 'skater',
      email: 'Sam.New@Example.TEST',
    });
    expect((await profileOf(w)).email).toBeUndefined();
    await w.skater.as.mutation(api.accountDeletion.cancelDeletion, {});
    expect('deletionEmailKey' in (await profileOf(w))).toBe(false);
    await w.t.mutation(internal.profiles.applyClerkMirrors, {
      clerkUserId: 'skater',
      email: 'Sam.New@Example.TEST',
    });
    const back = await profileOf(w);
    expect(back.email).toBe('Sam.New@Example.TEST');
    expect(back.emailKey).toBe('sam.new@example.test');
    expect(back.deletionEmailKey).toBeUndefined();
  });

  test('no export carries it, and no client is served it', async () => {
    const w = await switchedThenRequested();
    const bundle = JSON.stringify(
      await w.t.query(internal.dataExport.collect, { userId: w.skater.id }),
    );
    expect(bundle).not.toContain('deletionEmailKey');
    expect(bundle.toLowerCase()).not.toContain('sam.new@example.test');
    const served = await w.skater.as.query(api.profiles.current, {});
    expect(served).not.toBeNull();
    expect('deletionEmailKey' in (served ?? {})).toBe(false);
  });

  test('no match is made on it: an account holding only the deletion’s copy matches nothing', async () => {
    const w = await world();
    // A row the writers never leave (the copy on a live, unrequested account), so nothing but the
    // match's own reads can make it fail.
    await w.t.run((ctx) =>
      ctx.db.patch(w.skater.id, {
        email: undefined,
        emailKey: undefined,
        deletionEmailKey: 'sam.new@example.test',
      }),
    );
    expect(await w.t.run((ctx) => accountForEmail(ctx, 'Sam.New@Example.TEST'))).toBeNull();
  });
});

describe('the erase by address keys an account’s address as every reader does', () => {
  /** An email through the webhook's own `accept` (which parses `from`), then filed: a new ticket. */
  async function mailedIn(w: World, from: string, n: number) {
    vi.stubEnv('SUPPORT_INBOUND_EMAIL', 'support+dev@skate.report');
    await w.t.mutation(internal.supportInbound.accept, {
      emailId: `em_in_${n}`,
      from,
      messageId: `<in-${n}@mail.example.test>`,
      token: null,
      strayTag: false,
    });
    const [row] = await w.t.run((ctx) =>
      ctx.db
        .query('supportInbound')
        .filter((q) => q.eq(q.field('emailId'), `em_in_${n}`))
        .collect(),
    );
    if (row === undefined) throw new Error('not accepted');
    const filed = await w.t.mutation(internal.supportInbound.file, {
      inboundId: row._id,
      fetched: {
        kind: 'email',
        body: 'Hello',
        bodyCut: false,
        fromName: null,
        subject: 'Hi',
        emailAuth: 'pass',
        class: 'person',
        inReplyTo: [],
        references: [],
        messageId: `<in-${n}@mail.example.test>`,
        attachments: [],
      },
    });
    if (filed.outcome !== 'ticket') throw new Error('not filed');
    return filed.ticketId;
  }

  test('a mixed-case, space-padded consent address erases the ticket email in filed from it', async () => {
    const w = await world();
    await w.consent(w.skater.id, '  Sam.Lee@Example.TEST ');
    const app = await w.appTicket();
    const mailed = await mailedIn(w, 'Sam Lee <SAM.LEE@example.TEST>', 1);
    const theirs = await mailedIn(w, 'kim@example.test', 2);
    expect((await w.t.run((ctx) => ctx.db.get(mailed)))?.fromEmail).toBe('sam.lee@example.test');
    await w.finalize();
    const after = await w.t.run(async (ctx) => ({
      tickets: (await ctx.db.query('supportTickets').collect()).map((r) => r._id),
      messages: (await ctx.db.query('supportMessages').collect()).map((r) => r.ticketId),
      ledger: (await ctx.db.query('supportInbound').collect()).map((r) => r.ticketId),
    }));
    expect(after).toEqual({ tickets: [theirs], messages: [theirs], ledger: [theirs] });
    expect(after.tickets).not.toContain(app);
  });

  test('an account told of its emailed tickets: the erase takes tickets, messages and ledger rows, and the erase stage’s notifications drain takes the notice', async () => {
    const w = await world();
    await w.consent(w.skater.id, 'sam@example.test');
    // Matched and told: the mirror keyed, the toggle on.
    await w.t.run((ctx) =>
      ctx.db.patch(w.skater.id, {
        emailKey: 'sam@example.test',
        notificationPrefs: { ...PREFS, supportEmailReceived: true },
      }),
    );
    const first = await mailedIn(w, 'sam@example.test', 4);
    vi.setSystemTime(NOW + 60_000);
    const second = await mailedIn(w, 'Sam <SAM@example.test>', 5);
    const notices = () =>
      w.t.run((ctx) =>
        ctx.db
          .query('notifications')
          .withIndex('by_user', (q) => q.eq('userId', w.skater.id))
          .collect(),
      );
    expect((await notices()).map((n) => n.type)).toEqual([
      'support_email_received',
      'support_email_received',
    ]);
    await w.finalize();
    const after = await w.t.run(async (ctx) => ({
      tickets: (await ctx.db.query('supportTickets').collect()).map((r) => r._id),
      messages: (await ctx.db.query('supportMessages').collect()).length,
      ledger: (await ctx.db.query('supportInbound').collect()).length,
    }));
    expect(after.tickets).not.toContain(first);
    expect(after.tickets).not.toContain(second);
    expect(after).toEqual({ tickets: [], messages: 0, ledger: 0 });
    expect(await notices()).toEqual([]);
  });

  test('an account whose only recorded address keys to nothing erases no emailed ticket, and its app tickets still go', async () => {
    const w = await world();
    // A display-name form is not one plausible bare address: it keys to nothing, as a profile's
    // mirror of it would.
    await w.consent(w.skater.id, 'Sam Lee <sam.lee@example.test>');
    const app = await w.appTicket();
    const mailed = await mailedIn(w, 'sam.lee@example.test', 3);
    await w.finalize();
    const tickets = (await w.t.run((ctx) => ctx.db.query('supportTickets').collect())).map(
      (r) => r._id,
    );
    expect(tickets).toEqual([mailed]);
    expect(tickets).not.toContain(app);
  });
});

describe('the erase is bounded', () => {
  test('a pass reads at most its budget, and a full ticket goes across passes', async () => {
    const w = await world();
    const id = await w.emailedTicket(LONG_ADDRESS, 40);
    await fullThread(w, id, LONG_ADDRESS);
    for (let j = 0; j < 50; j++) await w.ledger(id, 'sam@example.test', j);
    // At most this many messages a pass: each charged read and delete at its worst.
    const most = Math.floor(SUPPORT_ERASE_BUDGET / (2 * ROW_MAX.supportMessage));
    let passes = 0;
    let more = true;
    while (more) {
      const out = await w.t.run((ctx) => eraseTicketsOf(ctx, 'nobody', 200, [LONG_ADDRESS]));
      expect(out.deleted).toBeGreaterThan(0);
      expect(out.deleted).toBeLessThanOrEqual(most + 51);
      more = out.more;
      passes++;
      expect(passes).toBeLessThan(10);
    }
    expect(passes).toBeGreaterThanOrEqual(3);
    const rows = await w.t.run(async (ctx) => ({
      tickets: await ctx.db.query('supportTickets').collect(),
      messages: await ctx.db.query('supportMessages').collect(),
      ledger: await ctx.db.query('supportInbound').collect(),
    }));
    expect(rows).toEqual({ tickets: [], messages: [], ledger: [] });
  });

  test('the same, through the deletion stage under the harness’s transaction limits', async () => {
    const w = await world();
    await w.consent(w.skater.id, LONG_ADDRESS);
    const id = await w.emailedTicket(LONG_ADDRESS, 41);
    await fullThread(w, id, LONG_ADDRESS);
    const app = await w.appTicket();
    await fullThread(w, app, 'sam@example.test');
    await w.finalize();
    const after = await w.t.run(async (ctx) => ({
      tickets: (await ctx.db.query('supportTickets').collect()).length,
      messages: (await ctx.db.query('supportMessages').collect()).length,
    }));
    expect(after).toEqual({ tickets: 0, messages: 0 });
  });

  test('`size` still bounds the rows a pass deletes, and a size of one still moves on', async () => {
    const w = await world();
    const id = await w.emailedTicket('sam@example.test', 42);
    for (let j = 0; j < 3; j++) await w.insertMessage(answer(id));
    await w.ledger(id, 'sam@example.test', 0);
    const passes: { deleted: number; more: boolean }[] = [];
    for (let i = 0; i < 10; i++) {
      const out = await w.t.run((ctx) => eraseTicketsOf(ctx, 'nobody', 1, ['SAM@example.test']));
      passes.push(out);
      if (!out.more) break;
    }
    expect(passes.map((p) => p.deleted)).toEqual([1, 1, 1, 1, 1, 0]);
    expect(passes[passes.length - 1]?.more).toBe(false);
  });

  test('an address is read only through its own door: never an app ticket, never a blank one', async () => {
    const w = await world();
    const app = await w.appTicket();
    // Mail set aside for a sender it couldn't read: no `fromEmail`, and the ledger's address index
    // is not sparse, so a blank address read as a bare range would take it.
    const senderless = await w.t.run((ctx) =>
      ctx.db.insert('supportInbound', {
        emailId: 'em_senderless',
        receivedAt: Date.now(),
        outcome: 'dropped',
        dropWhy: 'badSender',
        attempts: 0,
      }),
    );
    const out = await w.t.run((ctx) => eraseTicketsOf(ctx, 'nobody', 50, ['', '   ']));
    expect(out).toEqual({ deleted: 0, more: false, kept: 0 });
    expect((await w.t.run((ctx) => ctx.db.get(app)))?._id).toBe(app);
    expect((await w.t.run((ctx) => ctx.db.get(senderless)))?._id).toBe(senderless);
  });

  test('two addresses’ ledger rows together past `size`: no pass deletes more than `size`', async () => {
    const w = await world();
    // Mail from each address that never became a ticket: only the ledger's door reaches it.
    const loose = (fromEmail: string, i: number) =>
      w.t.run((ctx) =>
        ctx.db.insert('supportInbound', {
          emailId: `em_room_${fromEmail}_${i}`,
          receivedAt: Date.now() + i,
          fromEmail,
          outcome: 'dropped',
          dropWhy: 'senderCap',
          attempts: 0,
        }),
      );
    for (let i = 0; i < 3; i++) await loose('sam@example.test', i);
    for (let i = 0; i < 3; i++) await loose('kim@example.test', i);
    const size = 4;
    const passes: { deleted: number; more: boolean }[] = [];
    for (let i = 0; i < 10; i++) {
      const out = await w.t.run((ctx) =>
        eraseTicketsOf(ctx, 'nobody', size, ['sam@example.test', 'kim@example.test']),
      );
      passes.push(out);
      if (!out.more) break;
    }
    for (const pass of passes) expect(pass.deleted).toBeLessThanOrEqual(size);
    expect(passes).toEqual([
      { deleted: 4, more: true, kept: 0 },
      { deleted: 2, more: false, kept: 0 },
    ]);
    expect(
      await w.t.run(async (ctx) => (await ctx.db.query('supportInbound').collect()).length),
    ).toBe(0);
  });
});
