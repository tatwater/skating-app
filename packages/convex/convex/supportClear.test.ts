/**
 * The July clear of support conversations (D434): resolved tickets before the season's cutoff go
 * whole through the shared erase; open tickets and standing appeals stay; a page of held appeals
 * never stalls the run, and a ticket the budget ran out on is finished before the cursor moves on.
 */
import {
  MAX_EMAIL_ADDRESS_LENGTH,
  MAX_INBOUND_BODY_LENGTH,
  MAX_SUPPORT_REPLY_LENGTH,
  RETENTION_COUNTS,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { countKept, imageTotals } from './lib/emailImageTotals';
import { fileMember, ticketSource } from './lib/inboxItems';
import { appealsBudget, readWaitingAppeals } from './lib/peopleFigures';
import schema from './schema';
import * as clearModule from './supportClear';
import {
  CLEAR_PAGE,
  CLEAR_ROWS,
  CLEAR_SUPPORT_JOB,
  clearPass,
  strayFailedReason,
  strayFinishedLog,
  strayPass,
} from './supportClear';

const modules = import.meta.glob('./**/*.*s');
type T = ReturnType<typeof convexTest>;

/** The first July 1 a ticket resolved in May 2027 goes at. */
const JULY = Date.UTC(2027, 6, 1);
const DAY = 86_400_000;
/** Resolved well before the cutoff (1 June 2027) that JULY reads. */
const OLD = Date.UTC(2027, 1, 1);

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

const heavy = (n: number) => '€'.repeat(n);

async function person(t: T, subject: string, over: Partial<Doc<'profiles'>> = {}) {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: OLD - 30 * DAY,
      ...over,
    }),
  );
}

/** A ticket, filed in the Inbox, resolved at `resolvedAt` unless it says otherwise. */
async function ticket(
  t: T,
  resolvedAt: number | null,
  over: Partial<Doc<'supportTickets'>> = {},
): Promise<Id<'supportTickets'>> {
  return t.run(async (ctx) => {
    const id = await ctx.db.insert('supportTickets', {
      category: 'bug',
      body: 'The map is blank',
      status: resolvedAt === null ? 'open' : 'resolved',
      createdAt: (resolvedAt ?? OLD) - DAY,
      ...(resolvedAt === null ? {} : { resolvedAt }),
      ...over,
    });
    await fileMember(ctx, ticketSource(id), { now: (resolvedAt ?? OLD) - DAY });
    return id;
  });
}

/** The clear's runs, oldest first. */
async function clearRuns(t: T) {
  return t.run(async (ctx) =>
    (await ctx.db.query('cronRuns').collect())
      .filter((r) => r.job === CLEAR_SUPPORT_JOB)
      .sort((a, b) => a.startedAt - b.startedAt),
  );
}

/** An emailed answer with `kept` images on it, each a real file counted in the lane's totals. */
async function answerWithImages(t: T, ticketId: Id<'supportTickets'>, kept: number, bytes = 1000) {
  return t.run(async (ctx) => {
    const messageId = await ctx.db.insert('supportMessages', {
      ticketId,
      kind: 'inbound',
      body: 'Here is a photo',
      createdAt: OLD,
      fromEmail: 'sam@example.test',
    });
    const images: Doc<'supportMessages'>['images'] = [];
    for (let i = 0; i < kept; i++) {
      const storageId = await ctx.storage.store(new Blob([new Uint8Array(bytes)]));
      const imageId = await ctx.db.insert('emailImages', {
        lane: 'support',
        messageId,
        parentId: ticketId,
        ordinal: i,
        state: 'kept',
        createdAt: OLD,
        runs: 1,
        storageId,
        keptAt: OLD,
        bytes,
      });
      await countKept(ctx, 'support', bytes);
      images.push({
        imageId,
        storageId,
        type: 'png',
        bytes,
        name: `photo-${i}.png`,
        width: 4,
        height: 4,
      });
    }
    await ctx.db.patch(messageId, { images });
    return messageId;
  });
}

/** One ledger row for `ticketId`'s email. */
const ledger = (t: T, ticketId: Id<'supportTickets'>, i: number) =>
  t.run((ctx) =>
    ctx.db.insert('supportInbound', {
      emailId: `em_${ticketId}_${i}`,
      receivedAt: OLD,
      fromEmail: 'sam@example.test',
      messageId: `<${i}@${ticketId}.test>`,
      outcome: 'threaded',
      ticketId,
      attempts: 1,
    }),
  );

/** 50 emailed answers and 50 staff replies at their caps: a ticket past one pass's budget. */
async function worstThread(t: T, ticketId: Id<'supportTickets'>, author: Id<'profiles'>) {
  const address = `${'x'.repeat(MAX_EMAIL_ADDRESS_LENGTH - '@example.test'.length)}@example.test`;
  for (let batch = 0; batch < 5; batch++) {
    await t.run(async (ctx) => {
      for (let i = batch * 10; i < batch * 10 + 10; i++) {
        await ctx.db.insert('supportMessages', {
          ticketId,
          kind: 'reply',
          authorId: author,
          body: heavy(MAX_SUPPORT_REPLY_LENGTH),
          createdAt: OLD + 2 * i,
          status: 'sent',
          sentAt: OLD + 2 * i,
          recipientEmail: address,
        });
        await ctx.db.insert('supportMessages', {
          ticketId,
          kind: 'inbound',
          body: heavy(MAX_INBOUND_BODY_LENGTH),
          createdAt: OLD + 2 * i + 1,
          fromEmail: address,
        });
      }
    });
  }
}

/** The run to its end, pass by pass, with what each counted: from `from`, a pass's cursor, if given. */
async function run(t: T, now: number, from: string | null = null) {
  let cursor: string | null = from;
  let erased = 0;
  let held = 0;
  let passes = 0;
  for (;;) {
    const pass: Awaited<ReturnType<typeof clearPass>> = await t.run((ctx) =>
      clearPass(ctx, { now, cursor }),
    );
    passes++;
    erased += pass.erased;
    held += pass.held;
    if (!pass.more) break;
    cursor = pass.next;
    if (passes > 200) throw new Error('the run did not converge');
  }
  return { erased, held, passes };
}

const SAM = 'sam@example.test';

/**
 * A resolved emailed conversation from before the cutoff, with `n` answers at their cap: past one
 * pass (29 of them fit one), and at 40 inside two.
 */
async function bigEmailed(t: T, token: string, n = 60) {
  const id = await ticket(t, OLD, {
    category: 'other',
    origin: 'email',
    fromEmail: SAM,
    emailAuth: 'pass',
    threadToken: token,
  });
  await t.run(async (ctx) => {
    for (let i = 0; i < n; i++) {
      await ctx.db.insert('supportMessages', {
        ticketId: id,
        kind: 'inbound',
        body: heavy(MAX_INBOUND_BODY_LENGTH),
        createdAt: OLD - DAY + i,
        fromEmail: SAM,
      });
    }
  });
  await ledger(t, id, 0);
  return id;
}

/** `n` emailed answers at their cap on `ticketId`: at 40, a ticket two passes take. */
async function heavyAnswers(t: T, ticketId: Id<'supportTickets'>, n: number) {
  await t.run(async (ctx) => {
    for (let i = 0; i < n; i++) {
      await ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: heavy(MAX_INBOUND_BODY_LENGTH),
        createdAt: OLD - DAY + i,
        fromEmail: SAM,
      });
    }
  });
}

/** An email from Sam aimed at `token`, filed through the real inbound path. */
async function mailByToken(t: T, token: string, emailId: string, cls: 'person' | 'bounce') {
  const inboundId = await t.run((ctx) =>
    ctx.db.insert('supportInbound', {
      emailId,
      receivedAt: Date.now(),
      fromEmail: SAM,
      token,
      outcome: 'pending',
      accepted: true,
      attempts: 1,
    }),
  );
  return t.mutation(internal.supportInbound.file, {
    inboundId,
    fetched: {
      kind: 'email',
      body: 'Did this reach you?',
      bodyCut: false,
      fromName: null,
      subject: null,
      emailAuth: 'pass',
      class: cls,
      inReplyTo: [],
      references: [],
      messageId: `<${emailId}@example.test>`,
      attachments: [],
    },
  });
}

async function left(t: T) {
  return t.run(async (ctx) => ({
    tickets: (await ctx.db.query('supportTickets').collect()).map((r) => r._id),
    messages: (await ctx.db.query('supportMessages').collect()).length,
    ledger: (await ctx.db.query('supportInbound').collect()).length,
    images: (await ctx.db.query('emailImages').collect()).filter((r) => !r.erased).length,
    files: (await ctx.db.system.query('_storage').collect()).length,
    members: (await ctx.db.query('inboxItemMembers').collect()).map((m) => m.sourceId),
    totals: await imageTotals(ctx, 'support'),
  }));
}

describe('the July clear of support conversations (D434)', () => {
  test('resolved before the cutoff goes whole; resolved after it, or open, stays; totals back to the byte', async () => {
    const t = convexTest(schema, modules);
    const gone = await ticket(t, OLD);
    await answerWithImages(t, gone, 3, 1234);
    await ledger(t, gone, 0);
    await ledger(t, gone, 1);
    // Resolved on 1 June 00:00 exactly: next July's. Resolved a millisecond before: this one's.
    const june = await ticket(t, Date.UTC(2027, 5, 1));
    await answerWithImages(t, june, 2, 500);
    const may = await ticket(t, Date.UTC(2027, 5, 1) - 1);
    const open = await ticket(t, null);
    await answerWithImages(t, open, 1, 77);
    await ledger(t, open, 0);
    const before = await left(t);
    expect(before.totals).toEqual({ bytes: 3 * 1234 + 2 * 500 + 77, count: 6 });

    const counts = await run(t, JULY);
    expect(counts).toMatchObject({ erased: 2, held: 0 });
    const after = await left(t);
    expect(after.tickets.sort()).toEqual([june, open].sort());
    // A resolved ticket is no open question, so only the open one has an Inbox member.
    expect(after.members).toEqual([open]);
    expect(after.ledger).toBe(1);
    expect(after.images).toBe(3);
    // The erased ticket's three files went in the same transaction, and the totals with them.
    expect(after.files).toBe(3);
    expect(after.totals).toEqual({ bytes: 2 * 500 + 77, count: 3 });
    expect(after.tickets).not.toContain(may);
    expect(after.tickets).not.toContain(gone);
  });

  test('a ticket resolved by staff keeps its item in the decided history until the clear, which takes item and member with it', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(OLD);
      const t = convexTest(schema, modules);
      await person(t, 'staff', { role: 'moderator', email: 'staff@example.test' });
      const filer = await person(t, 'filer');
      const id = await ticket(t, null, { userId: filer, clerkUserId: 'filer' });
      const keep = await ticket(t, null, { userId: filer, clerkUserId: 'filer' });
      const as = t.withIdentity({ subject: 'staff' });
      await as.mutation(api.support.resolve, { ticketId: id });
      await as.mutation(api.support.resolve, { ticketId: keep });
      await t.run((ctx) => ctx.db.patch(keep, { resolvedAt: Date.UTC(2027, 5, 2) }));
      const itemOf = (ticketId: Id<'supportTickets'>) =>
        t.run(async (ctx) => {
          const member = await ctx.db
            .query('inboxItemMembers')
            .collect()
            .then((ms) => ms.find((m) => m.sourceId === ticketId));
          return { member: member ?? null, item: member ? await ctx.db.get(member.itemId) : null };
        });
      const decided = await itemOf(id);
      expect(decided.member).not.toBeNull();
      expect(decided.item).toMatchObject({ status: 'decided' });
      const itemId = decided.item?._id as Id<'inboxItems'>;
      expect(await run(t, JULY)).toMatchObject({ erased: 1 });
      // Gone from the Inbox, its decided history included; the one resolved after the cutoff stays.
      expect(await itemOf(id)).toEqual({ member: null, item: null });
      expect(await t.run((ctx) => ctx.db.get(itemId))).toBeNull();
      expect((await itemOf(keep)).item).toMatchObject({ status: 'decided' });
    } finally {
      vi.useRealTimers();
    }
  });

  test('the last instant of June still reads last season’s cutoff; 1 July 00:00 reads this one’s', async () => {
    const t = convexTest(schema, modules);
    const may = await ticket(t, Date.UTC(2027, 4, 15));
    expect(await run(t, JULY - 1)).toMatchObject({ erased: 0 });
    expect((await left(t)).tickets).toEqual([may]);
    expect(await run(t, JULY)).toMatchObject({ erased: 1 });
    expect((await left(t)).tickets).toEqual([]);
  });

  test('a standing appeal is held, counted once, never erased; lifted, the next daily run takes it', async () => {
    const t = convexTest(schema, modules);
    const banned = await person(t, 'banned', { status: 'banned' });
    const suspended = await person(t, 'susp', {
      status: 'suspended',
      suspendedUntil: JULY + 10 * DAY,
    });
    await person(t, 'dana', { status: 'banned', emailKey: 'dana@example.test' });
    const appApp = await ticket(t, OLD, { category: 'account', userId: banned });
    const susApp = await ticket(t, OLD, { category: 'account', userId: suspended });
    const mailed = await ticket(t, OLD, {
      category: 'other',
      origin: 'email',
      fromEmail: 'dana@example.test',
      emailAuth: 'pass',
    });
    // The same email with a check that didn't pass is no appeal: it goes.
    const unchecked = await ticket(t, OLD, {
      category: 'other',
      origin: 'email',
      fromEmail: 'dana@example.test',
      emailAuth: 'unknown',
    });
    const plain = await ticket(t, OLD);

    expect(await run(t, JULY)).toMatchObject({ erased: 2, held: 3 });
    expect((await left(t)).tickets.sort()).toEqual([appApp, susApp, mailed].sort());
    expect((await left(t)).tickets).not.toContain(unchecked);
    expect((await left(t)).tickets).not.toContain(plain);

    // The suspension runs its course: the daily run after it takes that appeal, from before the same
    // cutoff; the ban still holds the other two.
    expect(await run(t, JULY + 11 * DAY)).toMatchObject({ erased: 1, held: 2 });
    expect((await left(t)).tickets.sort()).toEqual([appApp, mailed].sort());
  });

  test('an emailed appeal from a suspended (not banned) account is held and listed, until the suspension ends', async () => {
    const t = convexTest(schema, modules);
    const lee = await person(t, 'lee', {
      status: 'suspended',
      suspendedUntil: JULY + 10 * DAY,
      emailKey: 'lee@example.test',
    });
    const mailed = { category: 'other', origin: 'email', fromEmail: 'lee@example.test' } as const;
    const resolved = await ticket(t, OLD, { ...mailed, emailAuth: 'pass' });
    const open = await ticket(t, null, { ...mailed, emailAuth: 'pass' });
    const listed = (now: number) =>
      t.run(async (ctx) =>
        (await readWaitingAppeals(ctx, now, appealsBudget())).appeals.map((a) => [
          a.ticket._id,
          a.appeal.userId,
        ]),
      );
    expect(await listed(JULY)).toEqual([[open, lee]]);
    expect(await run(t, JULY)).toMatchObject({ erased: 0, held: 1 });
    expect((await left(t)).tickets.sort()).toEqual([resolved, open].sort());
    // The suspension ends: no longer listed, and the next run takes the resolved one.
    expect(await listed(JULY + 11 * DAY)).toEqual([]);
    expect(await run(t, JULY + 11 * DAY)).toMatchObject({ erased: 1, held: 0 });
    expect((await left(t)).tickets).toEqual([open]);
  });

  test('a page of held appeals ahead of erasable tickets doesn’t stall the run, and each is counted once', async () => {
    const t = convexTest(schema, modules);
    const banned = await person(t, 'banned', { status: 'banned' });
    const heldIds: Id<'supportTickets'>[] = [];
    for (let i = 0; i < CLEAR_PAGE + 3; i++) {
      heldIds.push(await ticket(t, OLD + i, { category: 'account', userId: banned }));
    }
    const erasable: Id<'supportTickets'>[] = [];
    for (let i = 0; i < 4; i++) erasable.push(await ticket(t, OLD + 1_000 + i));
    const counts = await run(t, JULY);
    expect(counts).toMatchObject({ erased: 4, held: CLEAR_PAGE + 3 });
    expect((await left(t)).tickets.sort()).toEqual(heldIds.sort());
  });

  test('a ticket at its worst is split across passes and finished before the cursor moves past it', async () => {
    const t = convexTest(schema, modules);
    const staff = await person(t, 'staff', { role: 'admin' });
    const banned = await person(t, 'banned', { status: 'banned' });
    // A held appeal first, then the worst ticket, then another the cursor must still reach.
    const heldId = await ticket(t, OLD, { category: 'account', userId: banned });
    const worst = await ticket(t, OLD + 1);
    await worstThread(t, worst, staff);
    await answerWithImages(t, worst, 5, 4321);
    for (let i = 0; i < 3; i++) await ledger(t, worst, i);
    const after = await ticket(t, OLD + 2);
    await answerWithImages(t, after, 1, 10);

    const counts = await run(t, JULY);
    expect(counts.passes).toBeGreaterThan(2);
    // Counted once each, however many passes asked the held one again.
    expect(counts).toMatchObject({ erased: 2, held: 1 });
    const end = await left(t);
    expect(end.tickets).toEqual([heldId]);
    expect(end.messages).toBe(0);
    expect(end.ledger).toBe(0);
    expect(end.files).toBe(0);
    expect(end.totals).toEqual({ bytes: 0, count: 0 });
    expect(end.members).toEqual([]);
  });

  test('a ticket split across passes is marked, so mail between them opens a new conversation and the next pass still finishes it', async () => {
    const t = convexTest(schema, modules);
    await person(t, 'admin', { role: 'admin' });
    const TOKEN = `${'c'.repeat(25)}a`;
    const big = await bigEmailed(t, TOKEN);

    const first = await t.run((ctx) => clearPass(ctx, { now: JULY, cursor: null }));
    expect(first).toMatchObject({ erased: 0, held: 0, more: true });
    const mid = await t.run(async (ctx) => ({
      ticket: await ctx.db.get(big),
      messages: (await ctx.db.query('supportMessages').collect()).length,
    }));
    // Part of its history is gone, and it is marked as being erased at the run's clock.
    expect(mid.messages).toBeGreaterThan(0);
    expect(mid.messages).toBeLessThan(60);

    // Between the passes: a person's answer and a bounce, both by its token, and an admin's Erase.
    const answered = await mailByToken(t, TOKEN, 'em_answer', 'person');
    const bounced = await mailByToken(t, TOKEN, 'em_bounce', 'bounce');
    const pressed = await t
      .withIdentity({ subject: 'admin' })
      .mutation(api.supportErase.erase, { ticketId: big })
      .then(
        () => 'erased',
        (e: unknown) => String(e),
      );
    const rest = await run(t, JULY, first.next);
    const end = await t.run(async (ctx) => ({
      tickets: (await ctx.db.query('supportTickets').collect()).map((r) => ({
        old: r._id === big,
        status: r.status,
        fromEmail: r.fromEmail,
        strayToken: r.strayToken === true,
      })),
      // The old history's answers by count, the rest by their words.
      messages: (await ctx.db.query('supportMessages').collect()).map((m) =>
        m.body.length > 100 ? 'an old answer' : m.body,
      ),
    }));
    expect({
      marked: mid.ticket?.erasingAt,
      answered: answered.outcome,
      bounced,
      pressed: pressed.includes('This conversation is being erased.'),
      erased: first.erased + rest.erased,
      end,
    }).toEqual({
      marked: JULY,
      // Read as a conversation no longer here: the answer opens its own, the bounce is dropped.
      answered: 'ticket',
      bounced: { outcome: 'dropped', dropWhy: 'automated' },
      pressed: true,
      // Counted once, by the pass that deleted it.
      erased: 1,
      end: {
        tickets: [{ old: false, status: 'open', fromEmail: SAM, strayToken: true }],
        messages: ['Did this reach you?'],
      },
    });
  });

  test.each([
    ['too few bytes to ask the next one’s hold', 27, 0],
    ['no rows left to delete', 0, CLEAR_ROWS - 1],
  ])(
    'a ticket the pass has no room left to start is left unmarked, untouched, for the next pass: %s',
    async (_, answers, rows) => {
      const t = convexTest(schema, modules);
      // A conversation that fits one pass and leaves too little room to start another.
      const first = await bigEmailed(t, `${'f'.repeat(25)}a`, answers);
      await t.run(async (ctx) => {
        for (let i = 1; i < rows; i++) {
          await ctx.db.insert('supportInbound', {
            emailId: `em_rows_${i}`,
            receivedAt: OLD,
            fromEmail: SAM,
            messageId: `<rows${i}@example.test>`,
            outcome: 'threaded',
            ticketId: first,
            attempts: 1,
          });
        }
      });
      const next = await ticket(t, OLD + 1);
      await answerWithImages(t, next, 1, 10);
      const pass = await t.run((ctx) => clearPass(ctx, { now: JULY, cursor: null }));
      expect(pass).toMatchObject({ erased: 1, more: true, next: null });
      const after = await t.run((ctx) => ctx.db.get(next));
      expect(after?.erasingAt).toBeUndefined();
      expect((await left(t)).tickets).toEqual([next]);
      expect((await left(t)).tickets).not.toContain(first);
      expect(await run(t, JULY)).toMatchObject({ erased: 1 });
      expect((await left(t)).tickets).toEqual([]);
    },
  );

  test('a ticket the clear leaves half erased leaves its Inbox item in the same pass', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(OLD);
      const t = convexTest(schema, modules);
      await person(t, 'staff', { role: 'moderator', email: 'staff@example.test' });
      const filer = await person(t, 'filer');
      const id = await ticket(t, null, { userId: filer, clerkUserId: 'filer' });
      await t.withIdentity({ subject: 'staff' }).mutation(api.support.resolve, { ticketId: id });
      await heavyAnswers(t, id, 40);
      const memberOf = () =>
        t.run(
          async (ctx) =>
            (await ctx.db.query('inboxItemMembers').collect()).find((m) => m.sourceId === id) ??
            null,
        );
      // Resolved by staff, it sits in the decided history until the clear.
      expect(await memberOf()).not.toBeNull();
      const first = await t.run((ctx) => clearPass(ctx, { now: JULY, cursor: null }));
      expect(first).toMatchObject({ erased: 0, more: true });
      expect((await t.run((ctx) => ctx.db.get(id)))?.erasingAt).toBe(JULY);
      expect(await memberOf()).toBeNull();
      expect(await run(t, JULY, first.next)).toMatchObject({ erased: 1 });
      expect(await left(t)).toMatchObject({ tickets: [], messages: 0, members: [] });
    } finally {
      vi.useRealTimers();
    }
  });

  test('a ticket the clear has marked is never held as an appeal, even if its filer is suspended between passes', async () => {
    const t = convexTest(schema, modules);
    const filer = await person(t, 'filer');
    // An account question from someone in good standing: no appeal when the clear starts on it.
    const id = await ticket(t, OLD, { category: 'account', userId: filer, clerkUserId: 'filer' });
    await heavyAnswers(t, id, 40);
    const first = await t.run((ctx) => clearPass(ctx, { now: JULY, cursor: null }));
    expect(first).toMatchObject({ erased: 0, held: 0, more: true });
    // Suspended before the next pass: the ticket would now be an appeal, were it not being erased.
    await t.run((ctx) =>
      ctx.db.patch(filer, { status: 'suspended', suspendedUntil: JULY + 30 * DAY }),
    );
    expect(await run(t, JULY, first.next)).toMatchObject({ erased: 1, held: 0 });
    expect((await left(t)).tickets).toEqual([]);
    // The same ticket unmarked would be held: the rule the mark switches off is live.
    const control = await ticket(t, OLD, {
      category: 'account',
      userId: filer,
      clerkUserId: 'filer',
    });
    expect(await run(t, JULY)).toMatchObject({ erased: 0, held: 1 });
    expect((await left(t)).tickets).toEqual([control]);
  });

  test('a July chain that dies with a ticket half erased: the next day’s run finishes it, counted once', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(JULY);
      const t = convexTest(schema, modules);
      const big = await bigEmailed(t, `${'d'.repeat(25)}a`, 40);
      // One pass, and its continuation never runs.
      expect(await t.run((ctx) => clearPass(ctx, { now: JULY, cursor: null }))).toMatchObject({
        more: true,
      });
      expect((await t.run((ctx) => ctx.db.get(big)))?.erasingAt).toBe(JULY);

      vi.setSystemTime(JULY + DAY);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const tick = await t.mutation(internal.supportClear.clear, { now: JULY + DAY });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      // The day's own July pass reaches it first (it is still resolved) and finishes it: erased, not
      // also finished as a stray, and nothing logged as an erase that stopped part-way.
      expect(tick).toMatchObject({ erased: 1, held: 0, finished: 0, truncated: false });
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
      const runs = await clearRuns(t);
      expect(runs.reduce((sum, r) => sum + (r.counts?.finished ?? 0), 0)).toBe(0);
      expect(await left(t)).toMatchObject({ tickets: [], messages: 0, ledger: 0, members: [] });
    } finally {
      vi.useRealTimers();
    }
  });

  test('a half-erased ticket whose run can’t reach it again is finished by the stray chain after its grace', async () => {
    const t = convexTest(schema, modules);
    const big = await bigEmailed(t, `${'e'.repeat(25)}a`, 40);
    expect(await t.run((ctx) => clearPass(ctx, { now: JULY, cursor: null }))).toMatchObject({
      more: true,
    });
    // Within the hour, the stray pass leaves it to the chain that may still be running.
    expect(await t.run((ctx) => strayPass(ctx, JULY + 60_000))).toEqual({
      finished: 0,
      more: false,
    });
    expect(await t.run((ctx) => strayPass(ctx, JULY + 2 * 60 * 60_000))).toEqual({
      finished: 1,
      more: false,
    });
    expect((await left(t)).tickets).not.toContain(big);
    expect(await left(t)).toMatchObject({ tickets: [], messages: 0, ledger: 0 });
  });

  test('a resolved ticket with no resolution time is never read (the index is not sparse)', async () => {
    const t = convexTest(schema, modules);
    const id = await t.run((ctx) =>
      ctx.db.insert('supportTickets', {
        category: 'bug',
        body: 'x',
        status: 'resolved',
        createdAt: OLD,
      }),
    );
    expect(await run(t, JULY)).toMatchObject({ erased: 0, held: 0 });
    expect((await left(t)).tickets).toEqual([id]);
  });

  test('an Erase that stopped part-way is finished by its own chain beside the July work', async () => {
    vi.useFakeTimers();
    try {
      const t = convexTest(schema, modules);
      // Marked by a press two hours before the run, its Inbox item already left: its chain died.
      const stray = await t.run((ctx) =>
        ctx.db.insert('supportTickets', {
          category: 'bug',
          body: 'Please erase this',
          status: 'open',
          createdAt: JULY - DAY,
          erasingAt: JULY - 2 * 60 * 60 * 1000,
        }),
      );
      await answerWithImages(t, stray, 2, 600);
      await ledger(t, stray, 0);
      // Marked by a press minutes ago: a chain that may still be running, left alone.
      const running = await t.run((ctx) =>
        ctx.db.insert('supportTickets', {
          category: 'bug',
          body: 'Me too',
          status: 'open',
          createdAt: JULY - DAY,
          erasingAt: JULY - 60_000,
        }),
      );
      // Due for July: the tick's own pass takes it.
      await ticket(t, OLD);
      const open = await ticket(t, null);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const tick = await t.mutation(internal.supportClear.clear, { now: JULY });
      // The July pass ran in the tick; the stray waits for its own pass, which the tick's run owes.
      expect(tick).toMatchObject({ erased: 1, finished: 0, truncated: false });
      expect(tick.cronReport?.pendingPass).toBeDefined();
      expect((await left(t)).tickets.sort()).toEqual([stray, running, open].sort());
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(warn).toHaveBeenCalledWith(strayFinishedLog(1));
      warn.mockRestore();
      const end = await left(t);
      expect(end.tickets.sort()).toEqual([running, open].sort());
      expect(end).toMatchObject({ messages: 0, ledger: 0, files: 0, members: [open] });
      expect(end.totals).toEqual({ bytes: 0, count: 0 });
      // The stray pass went to the tick's run (opened here: no dispatcher in this test).
      const runs = await clearRuns(t);
      expect(runs.map((r) => r.counts)).toEqual([{ finished: 1, passes: 1 }]);
      expect(runs[0]?.pendingPass).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  test('a stray whose erase always throws never blocks the July work, is recorded failed, and is tried again the next day', async () => {
    vi.useFakeTimers();
    try {
      // Before the rows: the harness never goes back, so once that July is past they'd all be dated after it.
      vi.setSystemTime(JULY - DAY);
      const t = convexTest(schema, modules);
      const stray = await t.run((ctx) =>
        ctx.db.insert('supportTickets', {
          category: 'bug',
          body: 'Please erase this',
          status: 'open',
          createdAt: JULY - DAY,
          erasingAt: JULY - 2 * 60 * 60 * 1000,
        }),
      );
      const due = await ticket(t, OLD);
      const open = await ticket(t, null);
      const poisoned = vi
        .spyOn(clearModule.strayPages, 'strayPass')
        .mockRejectedValue(new Error('This stray cannot be erased'));
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        vi.setSystemTime(JULY);
        const tick = await t.mutation(internal.supportClear.clear, { now: JULY });
        expect(tick).toMatchObject({ erased: 1, truncated: false });
        await t.finishAllScheduledFunctions(vi.runAllTimers);
        expect(poisoned).toHaveBeenCalledTimes(1);
      } finally {
        poisoned.mockRestore();
        error.mockRestore();
      }
      // The July ticket went; the stray still stands, marked, and the run says why it failed.
      const afterFirst = (await left(t)).tickets;
      expect(afterFirst).not.toContain(due);
      expect(afterFirst.sort()).toEqual([stray, open].sort());
      const [failed] = await clearRuns(t);
      expect(failed).toMatchObject({
        outcome: 'failed',
        counts: { passes: 1 },
        error: strayFailedReason(new Error('This stray cannot be erased')),
      });
      expect(failed?.error).toBe(
        'Finishing an erase that stopped part-way failed and was rolled back; the next run tries again: This stray cannot be erased',
      );
      expect(failed?.pendingPass).toBeUndefined();
      // The next day's run tries the stray again, and, the fault gone, finishes it.
      vi.setSystemTime(JULY + DAY);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await t.mutation(internal.supportClear.clear, { now: JULY + DAY });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      warn.mockRestore();
      expect((await left(t)).tickets).toEqual([open]);
      const runs = await clearRuns(t);
      expect(runs.map((r) => [r.outcome, r.counts])).toEqual([
        ['failed', { passes: 1 }],
        ['ok', { finished: 1, passes: 1 }],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a stray past one pass is finished by the next stray pass', async () => {
    vi.useFakeTimers();
    try {
      const t = convexTest(schema, modules);
      const stray = await t.run((ctx) =>
        ctx.db.insert('supportTickets', {
          category: 'bug',
          body: 'Please erase this',
          status: 'open',
          createdAt: JULY - DAY,
          erasingAt: JULY - 2 * 60 * 60 * 1000,
        }),
      );
      await t.run(async (ctx) => {
        for (let i = 0; i < CLEAR_ROWS + 20; i++) {
          await ctx.db.insert('supportMessages', {
            ticketId: stray,
            kind: 'inbound',
            body: 'More',
            createdAt: JULY - DAY + i,
            fromEmail: 'sam@example.test',
          });
        }
      });
      vi.setSystemTime(JULY);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const passes = vi.spyOn(clearModule.strayPages, 'strayPass');
      try {
        await t.mutation(internal.supportClear.clear, { now: JULY });
        await t.finishAllScheduledFunctions(vi.runAllTimers);
        // Each pass's read budget holds a few dozen messages: several passes, chained.
        expect(passes.mock.calls.length).toBeGreaterThan(1);
      } finally {
        passes.mockRestore();
        warn.mockRestore();
      }
      expect(await left(t)).toMatchObject({ tickets: [], messages: 0 });
      // The passes that finished no ticket opened no run here (no dispatcher in this test); the
      // last, which did, opened it.
      expect((await clearRuns(t)).map((r) => r.counts)).toEqual([{ finished: 1, passes: 1 }]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a stray pass that died outside its catch is closed cut off by the next tick', async () => {
    vi.useFakeTimers();
    try {
      const t = convexTest(schema, modules);
      await t.run((ctx) =>
        ctx.db.insert('supportTickets', {
          category: 'bug',
          body: 'Please erase this',
          status: 'open',
          createdAt: JULY - DAY,
          erasingAt: JULY - 2 * 60 * 60 * 1000,
        }),
      );
      vi.setSystemTime(JULY);
      const tick = await t.mutation(internal.supportClear.clear, { now: JULY });
      const owed = tick.cronReport?.pendingPass as Id<'_scheduled_functions'>;
      // The dispatcher's run keeps the owed pass; the pass is then lost (canceled here).
      await t.run(async (ctx) => {
        await ctx.db.insert('cronRuns', {
          job: CLEAR_SUPPORT_JOB,
          startedAt: JULY,
          finishedAt: JULY,
          outcome: 'ok',
          trigger: 'cron',
          pendingPass: owed,
          keepUntil: JULY + 30 * DAY,
        });
        await ctx.scheduler.cancel(owed);
      });
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.setSystemTime(JULY + DAY);
      await t.mutation(internal.supportClear.clear, { now: JULY + DAY });
      error.mockRestore();
      const [cut] = await clearRuns(t);
      expect(cut).toMatchObject({ outcome: 'killed' });
      expect(cut?.pendingPass).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  test('the cron and its continuations: the tick reports its pass, the chain finishes the rest', async () => {
    vi.useFakeTimers();
    try {
      const t = convexTest(schema, modules);
      for (let i = 0; i < CLEAR_PAGE + 5; i++) await ticket(t, OLD + i);
      const tick = await t.mutation(internal.supportClear.clear, { now: JULY });
      expect(tick.truncated).toBe(true);
      expect(tick.erased).toBe(CLEAR_PAGE);
      expect('cronReport' in tick ? tick.cronReport : null).toEqual(
        expect.objectContaining({
          counts: expect.objectContaining({ erased: CLEAR_PAGE, held: 0 }),
        }),
      );
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect((await left(t)).tickets).toEqual([]);
      expect(RETENTION_COUNTS[CLEAR_SUPPORT_JOB].keys).toEqual([
        'erased',
        'held',
        'legalHolds',
        'finished',
        'holdRecords',
        'passes',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
