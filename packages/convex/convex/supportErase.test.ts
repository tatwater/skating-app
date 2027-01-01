/**
 * An admin's Erase of a support conversation (B06): what one press takes (the conversation pressed;
 * asked for, and on email whose sender check passed, every conversation from its address and that
 * address's ledger rows), what it must have confirmed (an open one, an appeal the July clear keeps),
 * out of every list in the press, then erased whole in passes through the shared erase — the counts
 * moved once, the image totals back to the byte, and a second press or a write mid-erase refused or
 * a no-op.
 */
import {
  MAX_INBOUND_BODY_LENGTH,
  MAX_SUPPORT_REPLY_LENGTH,
  SUPPORT_STAFF_REFUSAL_MESSAGES,
} from '@skating/core';
import type { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { countKept, imageTotals } from './lib/emailImageTotals';
import { fileMember, readCount, SUPPORT_WAITING_KEY, ticketSource } from './lib/inboxItems';
import { OWN_TICKET_REFUSAL } from './lib/inboxRules';
import { appealsBudget, readWaitingAppeals } from './lib/peopleFigures';
import { mayBeAppeal } from './lib/supportAppeal';
import { ERASE_AHEAD, eraseSetOf, eraseSetPass } from './lib/supportErase';
import { inboundFromAddress } from './lib/supportLookups';
import { eraseTicketsOf, SUPPORT_REASONS, TICKET_GONE_REFUSAL } from './lib/supportThread';
import { undoState } from './lib/undo';
import { UNDO_POLICY } from './lib/undoPolicy';
import schema from './schema';
import { CLEAR_SUPPORT_JOB, ERASE_STRAY_AFTER_MS } from './supportClear';

const modules = import.meta.glob('./**/*.*s');

const NOW = Date.UTC(2026, 11, 16, 12);
const DAY = 86_400_000;
const PAT = 'pat@example.test';
const OTHER = 'other@example.test';
const heavy = (n: number) => '€'.repeat(n);
/** A press refused because what it would take needs a confirmation it didn't carry. */
const CHANGED = {
  code: 'support_erase_changed',
  message: 'This changed while you were looking. Check it and try again.',
};
/** A press that asked for the address on a ticket that can't offer it. */
const UNCONFIRMED = {
  code: 'support_erase_address_unconfirmed',
  message: 'We couldn’t confirm who sent this, so only this conversation can be erased.',
};
/** The confirm's flags: the address, and yes to every condition. */
const ADDRESS = { includeAddress: true, confirmOpen: true, confirmHeldAppeal: true } as const;
/** A scope's count of the address's conversations kept for a legal reason, none. */
const NONE_KEPT = { count: 0, capped: false };
/** A scope's conditions, none. */
const CLEAR = { open: false, heldAppeal: false };
/** A staff write on a conversation still being erased, as it is refused. */
const ERASING = {
  code: 'support_conversation_erasing',
  message: 'This conversation is being erased.',
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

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

async function world() {
  const t = convexTest(schema, modules);
  let seq = 0;
  const person = async (
    subject: string,
    role: Doc<'profiles'>['role'] = 'member',
    over: Partial<Doc<'profiles'>> = {},
  ) => {
    seq++;
    const id = await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: subject,
        displayName: subject,
        username: subject,
        driveTimePrefMinutes: 60,
        profileVisibility: 'public' as const,
        notificationPrefs: PREFS,
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role,
        status: 'active' as const,
        createdAt: NOW - DAY - seq,
        ...over,
      }),
    );
    return { id, subject, as: t.withIdentity({ subject }) };
  };
  const admin = await person('admin', 'admin', { email: 'admin@example.test' });
  const skater = await person('skater');
  let made = 0;
  /** A ticket, filed in the Inbox (an open one waits on staff: no reply sent). */
  const ticket = (over: Partial<Doc<'supportTickets'>> = {}) =>
    t.run(async (ctx) => {
      made++;
      const id = await ctx.db.insert('supportTickets', {
        category: 'bug',
        body: 'The map is blank',
        status: 'open',
        createdAt: NOW - DAY + made,
        userId: skater.id,
        clerkUserId: skater.subject,
        ...over,
      });
      await fileMember(ctx, ticketSource(id), { now: NOW - DAY + made });
      return id;
    });
  const emailed = (over: Partial<Doc<'supportTickets'>> = {}) =>
    ticket({
      origin: 'email',
      fromEmail: PAT,
      emailAuth: 'pass',
      userId: undefined,
      clerkUserId: undefined,
      ...over,
    });
  /** An emailed answer on `ticketId` with `kept` images, each a real file in the lane's totals. */
  const answer = (ticketId: Id<'supportTickets'>, kept = 0, bytes = 1000, from = PAT) =>
    t.run(async (ctx) => {
      const messageId = await ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: 'Here is a photo',
        createdAt: NOW - DAY,
        fromEmail: from,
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
          createdAt: NOW - DAY,
          runs: 1,
          storageId,
          keptAt: NOW - DAY,
          bytes,
        });
        await countKept(ctx, 'support', bytes);
        images.push({
          imageId,
          storageId,
          type: 'png',
          bytes,
          name: `p${i}.png`,
          width: 4,
          height: 4,
        });
      }
      await ctx.db.patch(messageId, { images });
      return messageId;
    });
  /** A ledger row from `from`, on `ticketId` or on none (set aside at the door). */
  let rows = 0;
  const ledger = (from: string, ticketId?: Id<'supportTickets'>) =>
    t.run((ctx) =>
      ctx.db.insert('supportInbound', {
        emailId: `em_${++rows}`,
        receivedAt: NOW - DAY,
        fromEmail: from,
        messageId: `<${rows}@example.test>`,
        outcome: ticketId ? 'threaded' : 'dropped',
        ...(ticketId ? { ticketId } : {}),
        attempts: 1,
      }),
    );
  /** Every scheduled pass, to the end. */
  const drain = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  /** What is left, read from the tables; the counts against the items they count. */
  const left = () =>
    t.run(async (ctx) => {
      const items = await ctx.db.query('inboxItems').collect();
      const open = items.filter((i) => i.lane === 'support' && i.status === 'open');
      return {
        tickets: (await ctx.db.query('supportTickets').collect()).map((r) => r._id),
        messages: (await ctx.db.query('supportMessages').collect()).length,
        ledger: (await ctx.db.query('supportInbound').collect()).map((r) => r.fromEmail),
        images: (await ctx.db.query('emailImages').collect()).filter((r) => !r.erased).length,
        files: (await ctx.db.system.query('_storage').collect()).length,
        members: (await ctx.db.query('inboxItemMembers').collect()).map((m) => m.sourceId),
        totals: await imageTotals(ctx, 'support'),
        open: await readCount(ctx, 'open:support'),
        waiting: await readCount(ctx, SUPPORT_WAITING_KEY),
        openItems: open.length,
        waitingItems: open.filter((i) => i.waiting === true).length,
      };
    });
  return { t, person, admin, skater, ticket, emailed, answer, ledger, drain, left };
}

/** A press's refusal: its code and its words. */
async function refusal(p: Promise<unknown>) {
  const err = (await p.catch((e: unknown) => e)) as ConvexError<
    string | { code: string; message: string }
  >;
  return err.data;
}

describe('an admin’s Erase of a support conversation', () => {
  test('an app ticket: that one alone, out of every list in the press, then erased whole', async () => {
    const w = await world();
    const id = await w.ticket({ category: 'account' });
    const other = await w.ticket();
    await w.answer(id, 2, 999);
    await w.ledger('skater@example.test', id);
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: id })).toEqual({
      pressed: { open: true, heldAppeal: false },
      others: null,
      othersNotOffered: false,
      othersKept: NONE_KEPT,
    });
    const before = await w.left();
    expect(before).toMatchObject({ open: 2, waiting: 2, openItems: 2, waitingItems: 2 });

    const answered = await w.admin.as.mutation(api.supportErase.erase, {
      ticketId: id,
      confirmOpen: true,
    });
    expect(answered).toMatchObject({
      ticketId: id,
      conversations: 1,
      capped: false,
      undoable: false,
    });
    // In the press: marked, its item left, the counts moved once — and nothing deleted yet.
    const pressed = await w.left();
    expect(pressed).toMatchObject({ open: 1, waiting: 1, openItems: 1, waitingItems: 1 });
    expect(pressed.members).toEqual([other]);
    expect(pressed.tickets).toEqual([id, other]);
    // Marked with the press's time, the audit row's.
    const marked = await w.t.run((ctx) => ctx.db.get(id));
    const audit = await w.t.run((ctx) => ctx.db.get(answered.actionId));
    expect(marked?.erasingAt).toBe(audit?.createdAt);
    // The item is gone; a reply or a resolve mid-erase is refused, coded, and files nothing again.
    expect((await w.admin.as.query(api.inbox.item, { ref: `ticket:${id}` })).item).toBeNull();
    expect(
      await refusal(w.admin.as.mutation(api.support.reply, { ticketId: id, body: 'Hi' })),
    ).toEqual(ERASING);
    expect(await refusal(w.admin.as.mutation(api.support.resolve, { ticketId: id }))).toEqual(
      ERASING,
    );
    // A second press (a stale tab) is refused, coded, before anything is written.
    expect(await refusal(w.admin.as.mutation(api.supportErase.erase, { ticketId: id }))).toEqual(
      ERASING,
    );
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: id })).toBeNull();
    expect((await w.left()).members).toEqual([other]);

    await w.drain();
    const after = await w.left();
    expect(after).toMatchObject({
      tickets: [other],
      messages: 0,
      ledger: [],
      images: 0,
      files: 0,
      members: [other],
      totals: { bytes: 0, count: 0 },
      open: 1,
      waiting: 1,
    });
    // The audit row stays, with no content: the verb's default reason and how many.
    const row = await w.t.run((ctx) => ctx.db.get(answered.actionId));
    expect(row).toMatchObject({
      action: 'erase_support_conversation',
      targetType: 'supportTicket',
      targetId: id,
      reason: SUPPORT_REASONS.erase_support_conversation,
      metadata: {
        scope: 'one',
        conversations: 1,
        pressedOpen: true,
        pressedHeldAppeal: false,
        reasonDefaulted: true,
      },
    });
    expect(SUPPORT_REASONS.erase_support_conversation).toBe('Erased a support conversation');
    // Its undo refuses, in its own words.
    expect(await refusal(w.admin.as.mutation(api.undo.run, { actionId: answered.actionId }))).toBe(
      'An erased conversation can’t be brought back.',
    );
    expect(UNDO_POLICY.erase_support_conversation.capability).toBe('inbox.support.erase');
  });

  test('an emailed ticket, the address asked for: every conversation from it, and its ledger rows with no ticket', async () => {
    const w = await world();
    const a = await w.emailed();
    const b = await w.emailed({ status: 'resolved', resolvedAt: NOW - 1000 });
    const c = await w.emailed({ fromEmail: 'PAT@Example.test'.toLowerCase(), emailAuth: 'fail' });
    const elsewhere = await w.emailed({ fromEmail: 'sam@example.test' });
    const app = await w.ticket();
    await w.answer(a, 3, 4321);
    await w.answer(b, 1, 10);
    await w.answer(elsewhere, 1, 7, 'sam@example.test');
    await w.ledger(PAT, a);
    for (let i = 0; i < 4; i++) await w.ledger(PAT);
    await w.ledger('sam@example.test');
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: b })).toEqual({
      pressed: CLEAR,
      others: { count: 2, capped: false, open: 2, heldAppeals: 0 },
      othersNotOffered: false,
      othersKept: NONE_KEPT,
    });
    // Pressed on the resolved one: it takes the open ones from that address too, once said yes to.
    expect(
      await refusal(
        w.admin.as.mutation(api.supportErase.erase, { ticketId: b, includeAddress: true }),
      ),
    ).toEqual(CHANGED);
    const answered = await w.admin.as.mutation(api.supportErase.erase, {
      ticketId: b,
      includeAddress: true,
      confirmOpen: true,
    });
    expect(answered).toMatchObject({ conversations: 3, capped: false });
    const pressed = await w.left();
    expect(pressed.members.sort()).toEqual([elsewhere, app].sort());
    expect(pressed).toMatchObject({ open: 2, waiting: 2, openItems: 2, waitingItems: 2 });
    await w.drain();
    const after = await w.left();
    expect(after.tickets.sort()).toEqual([elsewhere, app].sort());
    expect(after.ledger).toEqual(['sam@example.test']);
    expect(after).toMatchObject({
      messages: 1,
      images: 1,
      files: 1,
      totals: { bytes: 7, count: 1 },
      open: 2,
      waiting: 2,
    });
    expect(c).toBeDefined();
    const row = await w.t.run((ctx) => ctx.db.get(answered.actionId));
    expect(row?.metadata).toEqual({
      scope: 'address',
      conversations: 3,
      pressedOpen: false,
      pressedHeldAppeal: false,
      othersOpen: 2,
      othersHeldAppeals: 0,
      reasonDefaulted: true,
    });
  });

  test('the address takes what was filed in the app and answered there, whoever filed it; never one kept for a legal reason', async () => {
    const w = await world();
    const a = await w.emailed();
    const camera = await w.ticket({ replyToEmail: PAT });
    const kept = await w.ticket({ replyToEmail: PAT, legalHold: 'held' });
    const elsewhere = await w.ticket({ replyToEmail: OTHER });
    const plain = await w.ticket();
    const scope = await w.admin.as.query(api.supportErase.scope, { ticketId: a });
    expect(scope).toMatchObject({
      others: { count: 1, open: 1 },
      othersKept: { count: 1, capped: false },
    });
    // One pressed in the app is that one alone: nothing proves whose the address on it is.
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: camera })).toMatchObject({
      others: null,
      othersNotOffered: false,
    });
    const answered = await w.admin.as.mutation(api.supportErase.erase, { ticketId: a, ...ADDRESS });
    expect(answered).toMatchObject({ conversations: 2, capped: false });
    await w.drain();
    expect((await w.left()).tickets.sort()).toEqual([kept, elsewhere, plain].sort());
  });

  test('an account’s erase takes what was filed from another account and answered at its address', async () => {
    const w = await world();
    const camera = await w.ticket({ replyToEmail: PAT });
    const held = await w.ticket({ replyToEmail: PAT, legalHold: 'held' });
    const plain = await w.ticket();
    const erased = await w.t.run((ctx) => eraseTicketsOf(ctx, 'somebody else', 100, [PAT]));
    expect(erased).toMatchObject({ deleted: 1, more: false, kept: 1 });
    const left = await w.t.run((ctx) => ctx.db.query('supportTickets').collect());
    expect(left.map((t) => t._id).sort()).toEqual([held, plain].sort());
    expect(left.find((t) => t._id === held)?.legalHold).toBe('accountGone');
    expect(camera).toBeDefined();
  });

  test('an address erase leaves the ledger rows of a conversation outside it, and takes those with no ticket, a gone one, or one being erased', async () => {
    const w = await world();
    const pressed = await w.emailed();
    const sibling = await w.emailed();
    // Someone else's conversation the address wrote into, and one it opened after the press.
    const theirs = await w.ticket();
    const late = await w.emailed({ createdAt: NOW + 60_000 });
    const gone = await w.ticket();
    await w.t.run((ctx) => ctx.db.delete(gone));
    // Another press's, still being erased: its row goes with it either way.
    const going = await w.ticket({ erasingAt: NOW - 60_000 });
    for (const on of [pressed, sibling, theirs, theirs, late, gone, going, undefined]) {
      await w.ledger(PAT, on);
    }
    await w.ledger(OTHER, theirs);
    await w.admin.as.mutation(api.supportErase.erase, { ticketId: pressed, ...ADDRESS });
    await w.drain();
    const rows = await w.t.run((ctx) => ctx.db.query('supportInbound').collect());
    expect(rows.map((r) => [r.fromEmail, r.ticketId]).sort()).toEqual(
      [
        [PAT, theirs],
        [PAT, theirs],
        [PAT, late],
        [OTHER, theirs],
      ].sort(),
    );
    expect((await w.left()).tickets.sort()).toEqual([theirs, late, going].sort());
    // The account erase's door is unchanged: every row from the address goes, whatever it joined.
    await w.t.run((ctx) => eraseTicketsOf(ctx, 'nobody', 200, [PAT]));
    const after = await w.t.run((ctx) => ctx.db.query('supportInbound').collect());
    expect(after.map((r) => [r.fromEmail, r.ticketId])).toEqual([[OTHER, theirs]]);
  });

  test('rows it leaves are read once: past a pass of them, the next pass reads on and takes the row behind', async () => {
    const w = await world();
    const pressed = await w.emailed();
    const theirs = await w.ticket();
    // More rows on another conversation than one pass reads, all in one millisecond, then one with no
    // ticket: the press must read past the ones it leaves to reach it.
    const kept = 450;
    await w.t.run(async (ctx) => {
      for (let i = 0; i < kept; i++) {
        await ctx.db.insert('supportInbound', {
          emailId: `em_kept_${i}`,
          receivedAt: NOW - DAY,
          fromEmail: PAT,
          messageId: `<kept${i}@example.test>`,
          outcome: 'threaded',
          ticketId: theirs,
          attempts: 1,
        });
      }
    });
    await w.ledger(PAT);
    await w.admin.as.mutation(api.supportErase.erase, { ticketId: pressed, ...ADDRESS });
    const passes = vi.spyOn(console, 'log').mockImplementation(() => {});
    await w.drain();
    passes.mockRestore();
    const rows = await w.t.run((ctx) => ctx.db.query('supportInbound').collect());
    expect(rows).toHaveLength(kept);
    expect(rows.every((r) => r.ticketId === theirs)).toBe(true);
  });

  test('an address read past a row picks up in its own millisecond, then reads on, bounded or not', async () => {
    const w = await world();
    const ids: Id<'supportInbound'>[] = [];
    for (let i = 0; i < 3; i++) ids.push(await w.ledger(PAT));
    await w.t.run((ctx) =>
      ctx.db.insert('supportInbound', {
        emailId: 'em_after',
        receivedAt: NOW,
        fromEmail: PAT,
        messageId: '<after@example.test>',
        outcome: 'dropped',
        attempts: 1,
      }),
    );
    const first = (await w.t.run((ctx) =>
      ctx.db.get(ids[0] as Id<'supportInbound'>),
    )) as Doc<'supportInbound'>;
    const after = { receivedAt: first.receivedAt, creationTime: first._creationTime };
    const read = (through?: number) =>
      w.t.run(async (ctx) =>
        (await inboundFromAddress(ctx, PAT, 10, through, after)).map((r) => r.emailId),
      );
    expect(await read()).toEqual(['em_2', 'em_3', 'em_after']);
    expect(await read(NOW - 1)).toEqual(['em_2', 'em_3']);
  });

  test('the press is inclusive: a conversation opened and a row received at its very millisecond go; one a millisecond later stays', async () => {
    const w = await world();
    // Times set by hand: the press's own clock would sit a tick past anything written before it.
    const AT = NOW + 5_000;
    const pressed = await w.emailed({ createdAt: AT - 1 });
    // Opened at the press's very millisecond: taken.
    await w.emailed({ createdAt: AT });
    const after = await w.emailed({ createdAt: AT + 1 });
    const row = (emailId: string, receivedAt: number) =>
      w.t.run((ctx) =>
        ctx.db.insert('supportInbound', {
          emailId,
          receivedAt,
          fromEmail: PAT,
          messageId: `<${emailId}@example.test>`,
          outcome: 'dropped',
          attempts: 1,
        }),
      );
    await row('em_at', AT);
    await row('em_later', AT + 1);
    const ticket = (await w.t.run((ctx) => ctx.db.get(pressed))) as Doc<'supportTickets'>;
    const set = eraseSetOf(ticket, AT, true);
    for (let i = 0; ; i++) {
      const pass = await w.t.run((ctx) => eraseSetPass(ctx, set));
      if (!pass.more) break;
      if (i > 10) throw new Error('did not converge');
    }
    expect((await w.left()).tickets).toEqual([after]);
    const rows = await w.t.run((ctx) => ctx.db.query('supportInbound').collect());
    expect(rows.map((r) => r.emailId)).toEqual(['em_later']);
  });

  test("a conversation another press marked keeps that press's time: a later press never stamps it again", async () => {
    const w = await world();
    const earlier = NOW - 30 * 60 * 1000;
    const marked = await w.emailed({ erasingAt: earlier });
    const pressed = await w.emailed();
    await w.admin.as.mutation(api.supportErase.erase, { ticketId: pressed, ...ADDRESS });
    const [a, b] = await w.t.run(async (ctx) => [
      await ctx.db.get(marked),
      await ctx.db.get(pressed),
    ]);
    expect(a?.erasingAt).toBe(earlier);
    expect(b?.erasingAt).toBeGreaterThan(earlier);
    // And a pass that reaches it, after the press, leaves the earlier time too.
    await w.t.run((ctx) =>
      ctx.db.insert('supportMessages', {
        ticketId: pressed,
        kind: 'note',
        body: 'x',
        createdAt: NOW,
      }),
    );
    const set = eraseSetOf(b as Doc<'supportTickets'>, b?.erasingAt as number, true);
    await w.t.run((ctx) => eraseSetPass(ctx, set, 1));
    expect((await w.t.run((ctx) => ctx.db.get(marked)))?.erasingAt).toBe(earlier);
  });

  test('every staff write and undo on a conversation still being erased is refused in its own words, coded', async () => {
    const w = await world();
    const id = await w.ticket();
    const answerId = await w.answer(id, 1, 77);
    const imageId = await w.t.run(async (ctx) => {
      const m = await ctx.db.get(answerId);
      return m?.images?.[0]?.imageId as Id<'emailImages'>;
    });
    const mod = await w.person('mod', 'moderator', { email: 'mod@example.test' });
    const note = await mod.as.mutation(api.support.addNote, { ticketId: id, body: 'Seen' });
    const resolved = await mod.as.mutation(api.support.resolve, { ticketId: id });
    await w.admin.as.mutation(api.supportErase.erase, { ticketId: id });
    const writes: [string, Promise<unknown>][] = [
      ['reply', mod.as.mutation(api.support.reply, { ticketId: id, body: 'Hi' })],
      ['note', mod.as.mutation(api.support.addNote, { ticketId: id, body: 'Again' })],
      ['resolve', mod.as.mutation(api.support.resolve, { ticketId: id })],
      ['reopen', mod.as.mutation(api.support.reopen, { ticketId: id })],
      ['remove note', mod.as.mutation(api.support.removeNote, { messageId: note.messageId })],
      ['delete image', mod.as.mutation(api.support.deleteImage, { imageId })],
      // Undoing the resolve, or the note: never "something changed this since".
      ['undo resolve', mod.as.mutation(api.undo.run, { actionId: resolved.actionId })],
      ['undo note', mod.as.mutation(api.undo.run, { actionId: note.actionId })],
    ];
    for (const [what, write] of writes) {
      expect({ what, refused: await refusal(write) }).toEqual({ what, refused: ERASING });
    }
    // History says the same before a click.
    const modRow = (await w.t.run((ctx) => ctx.db.get(mod.id))) as Doc<'profiles'>;
    const state = await w.t.run(async (ctx) =>
      undoState(
        ctx,
        modRow,
        (await ctx.db.get(resolved.actionId)) as Doc<'moderationActions'>,
        'one',
      ),
    );
    expect(state).toEqual({ state: 'unavailable', why: ERASING.message });
    // Nothing was written: the note, the image and the resolve stand until the passes take them.
    expect((await w.t.run((ctx) => ctx.db.get(id)))?.status).toBe('resolved');
    expect((await w.left()).images).toBe(1);
    await w.drain();
    expect(await w.left()).toMatchObject({ tickets: [], messages: 0, files: 0, members: [] });
    // Once it is gone, the undo says so.
    expect(await refusal(mod.as.mutation(api.undo.run, { actionId: resolved.actionId }))).toBe(
      TICKET_GONE_REFUSAL,
    );
  });

  test.each([
    ['failed', 'fail'],
    ['unknown', 'unknown'],
    ['never recorded', undefined],
  ] as const)(
    'an emailed ticket whose sender check %s: the address is refused outright, that conversation alone goes, and the confirm says why',
    async (_, auth) => {
      const w = await world();
      const pressed = await w.emailed({ emailAuth: 'pass' });
      if (auth === undefined) {
        await w.t.run((ctx) => ctx.db.patch(pressed, { emailAuth: undefined }));
      } else {
        await w.t.run((ctx) => ctx.db.patch(pressed, { emailAuth: auth }));
      }
      await w.answer(pressed, 1, 90);
      await w.ledger(PAT, pressed);
      // The address's other conversation, its check passed, and its ledger row with no ticket.
      const sibling = await w.emailed();
      await w.answer(sibling, 1, 11);
      await w.ledger(PAT);
      const scope = await w.admin.as.query(api.supportErase.scope, { ticketId: pressed });
      expect(scope).toEqual({
        pressed: { open: true, heldAppeal: false },
        others: null,
        othersNotOffered: true,
        othersKept: NONE_KEPT,
      });
      // Asked for the address anyway (a stale or forged confirm): refused, never narrowed, and
      // nothing marked.
      expect(
        await refusal(
          w.admin.as.mutation(api.supportErase.erase, { ticketId: pressed, ...ADDRESS }),
        ),
      ).toEqual(UNCONFIRMED);
      expect((await w.left()).members.sort()).toEqual([pressed, sibling].sort());
      const answered = await w.admin.as.mutation(api.supportErase.erase, {
        ticketId: pressed,
        confirmOpen: true,
      });
      expect(answered).toMatchObject({ conversations: 1, capped: false });
      expect((await w.left()).members).toEqual([sibling]);
      await w.drain();
      const after = await w.left();
      expect(after).toMatchObject({
        tickets: [sibling],
        members: [sibling],
        ledger: [PAT],
        messages: 1,
        files: 1,
        totals: { bytes: 11, count: 1 },
        open: 1,
        waiting: 1,
      });
      const row = await w.t.run((ctx) => ctx.db.get(answered.actionId));
      expect(row?.metadata).toMatchObject({ scope: 'one', conversations: 1 });
    },
  );

  test('an emailed ticket whose sender check passed: every conversation from the address, failed and unknown checks included', async () => {
    const w = await world();
    const pressed = await w.emailed();
    const failed = await w.emailed({ emailAuth: 'fail' });
    const unknown = await w.emailed({ emailAuth: 'unknown' });
    const app = await w.ticket();
    const open = { open: true, heldAppeal: false };
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: pressed })).toEqual({
      pressed: open,
      others: { count: 2, capped: false, open: 2, heldAppeals: 0 },
      othersNotOffered: false,
      othersKept: NONE_KEPT,
    });
    // From the unconfirmed one, the same address isn't offered, and the confirm says why.
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: failed })).toEqual({
      pressed: open,
      others: null,
      othersNotOffered: true,
      othersKept: NONE_KEPT,
    });
    // An app ticket has no address to offer and no sender to doubt.
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: app })).toEqual({
      pressed: open,
      others: null,
      othersNotOffered: false,
      othersKept: NONE_KEPT,
    });
    expect(
      await refusal(w.admin.as.mutation(api.supportErase.erase, { ticketId: app, ...ADDRESS })),
    ).toEqual(UNCONFIRMED);
    await w.admin.as.mutation(api.supportErase.erase, { ticketId: pressed, ...ADDRESS });
    await w.drain();
    expect((await w.left()).tickets).toEqual([app]);
    expect([failed, unknown]).toHaveLength(2);
  });

  test('refused, coded, to a moderator, on a ticket gone, and on the admin’s own', async () => {
    const w = await world();
    const mod = await w.person('mod', 'moderator', { email: 'mod@example.test' });
    const id = await w.emailed();
    expect(await refusal(mod.as.mutation(api.supportErase.erase, { ticketId: id }))).toEqual({
      code: 'support_erase_admin_only',
      message: 'Only admins can erase a conversation.',
    });
    expect(await mod.as.query(api.supportErase.scope, { ticketId: id })).toBeNull();
    // The item says the same before a click.
    const asMod = await mod.as.query(api.inbox.item, { ref: `ticket:${id}` });
    expect(asMod.item?.can.erase).toBe(SUPPORT_STAFF_REFUSAL_MESSAGES.support_erase_admin_only);
    // A skater can't even ask.
    await expect(w.skater.as.mutation(api.supportErase.erase, { ticketId: id })).rejects.toThrow();
    // Gone.
    const gone = await w.emailed({ fromEmail: 'gone@example.test' });
    await w.t.run((ctx) => ctx.db.delete(gone));
    expect(await refusal(w.admin.as.mutation(api.supportErase.erase, { ticketId: gone }))).toEqual(
      expect.objectContaining({ code: 'support_conversation_gone' }),
    );
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: gone })).toBeNull();
    // From the admin's own address, or filed by them: another admin erases it.
    const mine = await w.emailed({ fromEmail: 'admin@example.test' });
    expect(await refusal(w.admin.as.mutation(api.supportErase.erase, { ticketId: mine }))).toEqual(
      expect.objectContaining({ code: 'support_own_address' }),
    );
    const filed = await w.ticket({ userId: w.admin.id, clerkUserId: w.admin.subject });
    expect(await refusal(w.admin.as.mutation(api.supportErase.erase, { ticketId: filed }))).toBe(
      OWN_TICKET_REFUSAL,
    );
    expect(OWN_TICKET_REFUSAL).toBe('You filed this.');
    // Nothing was marked by any refusal.
    const marked = await w.t.run(async (ctx) =>
      (await ctx.db.query('supportTickets').collect()).filter((r) => r.erasingAt !== undefined),
    );
    expect(marked).toEqual([]);
  });

  test('an appeal still standing is erased once the press says so, and leaves the Appeals lane in the press', async () => {
    const w = await world();
    const banned = await w.person('banned', 'member', { status: 'banned' });
    const id = await w.ticket({
      category: 'account',
      userId: banned.id,
      clerkUserId: banned.subject,
    });
    const lane = () =>
      w.t.run(async (ctx) =>
        (await readWaitingAppeals(ctx, Date.now(), appealsBudget())).appeals.map(
          (a) => a.ticket._id,
        ),
      );
    const ticketRow = () => w.t.run((ctx) => ctx.db.get(id));
    expect(await lane()).toEqual([id]);
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: id })).toEqual({
      pressed: { open: true, heldAppeal: true },
      others: null,
      othersNotOffered: false,
      othersKept: NONE_KEPT,
    });
    // Each condition needs its own yes: one without the other is refused, and nothing moves.
    for (const flags of [{}, { confirmOpen: true }, { confirmHeldAppeal: true }]) {
      expect(
        await refusal(w.admin.as.mutation(api.supportErase.erase, { ticketId: id, ...flags })),
      ).toEqual(CHANGED);
    }
    expect(await lane()).toEqual([id]);
    const answered = await w.admin.as.mutation(api.supportErase.erase, {
      ticketId: id,
      confirmOpen: true,
      confirmHeldAppeal: true,
    });
    expect((await w.t.run((ctx) => ctx.db.get(answered.actionId)))?.metadata).toEqual({
      scope: 'one',
      conversations: 1,
      pressedOpen: true,
      pressedHeldAppeal: true,
      reasonDefaulted: true,
    });
    expect(mayBeAppeal((await ticketRow()) as Doc<'supportTickets'>)).toBe(false);
    expect(await lane()).toEqual([]);
    await w.drain();
    expect((await w.left()).tickets).toEqual([]);
  });

  test('the worst ticket takes several passes, each starting at the first row left, and ends with nothing', async () => {
    const w = await world();
    const id = await w.ticket();
    await w.t.run(async (ctx) => {
      for (let i = 0; i < 40; i++) {
        await ctx.db.insert('supportMessages', {
          ticketId: id,
          kind: 'reply',
          authorId: w.admin.id,
          body: heavy(MAX_SUPPORT_REPLY_LENGTH),
          createdAt: NOW - DAY + 2 * i,
          status: 'sent',
          sentAt: NOW - DAY + 2 * i,
        });
        await ctx.db.insert('supportMessages', {
          ticketId: id,
          kind: 'inbound',
          body: heavy(MAX_INBOUND_BODY_LENGTH),
          createdAt: NOW - DAY + 2 * i + 1,
          fromEmail: PAT,
        });
      }
    });
    await w.answer(id, 5, 4321);
    for (let i = 0; i < 3; i++) await w.ledger(PAT, id);
    const ticket = (await w.t.run((ctx) => ctx.db.get(id))) as Doc<'supportTickets'>;
    await w.admin.as.mutation(api.supportErase.erase, { ticketId: id, confirmOpen: true });
    const set = eraseSetOf(ticket, NOW);
    let passes = 0;
    let deleted = 0;
    for (;;) {
      const pass = await w.t.run((ctx) => eraseSetPass(ctx, set));
      passes++;
      deleted += pass.deleted;
      if (!pass.more) break;
      if (passes > 20) throw new Error('did not converge');
    }
    expect(passes).toBeGreaterThan(1);
    // 80 messages, the answer, its 3 ledger rows, the ticket.
    expect(deleted).toBe(80 + 1 + 3 + 1);
    expect(await w.left()).toMatchObject({
      tickets: [],
      messages: 0,
      ledger: [],
      images: 0,
      files: 0,
      members: [],
      totals: { bytes: 0, count: 0 },
      open: 0,
      waiting: 0,
    });
    // A pass after the end finds nothing and changes nothing.
    expect(await w.t.run((ctx) => eraseSetPass(ctx, set))).toEqual({ deleted: 0, more: false });
    await w.drain();
  });

  test('past the window: the confirm says “and more” and asks both outright, the press marks the one pressed, and a second press on the tail is a no-op on the counts', async () => {
    const w = await world();
    const ids: Id<'supportTickets'>[] = [];
    for (let i = 0; i < ERASE_AHEAD + 5; i++) ids.push(await w.emailed());
    const last = ids[ids.length - 1] as Id<'supportTickets'>;
    const tail = ids[ERASE_AHEAD + 1] as Id<'supportTickets'>;
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: last })).toEqual({
      pressed: { open: true, heldAppeal: false },
      others: { count: ERASE_AHEAD, capped: true, open: ERASE_AHEAD, heldAppeals: 0 },
      othersNotOffered: false,
      othersKept: NONE_KEPT,
    });
    // Past what one read checks, no appeal was seen, but the kept-appeal yes is asked all the same.
    expect(
      await refusal(
        w.admin.as.mutation(api.supportErase.erase, {
          ticketId: last,
          includeAddress: true,
          confirmOpen: true,
        }),
      ),
    ).toEqual(CHANGED);
    const answered = await w.admin.as.mutation(api.supportErase.erase, {
      ticketId: last,
      ...ADDRESS,
    });
    expect((await w.t.run((ctx) => ctx.db.get(answered.actionId)))?.metadata).toEqual({
      scope: 'address',
      conversations: ERASE_AHEAD,
      capped: true,
      pressedOpen: true,
      pressedHeldAppeal: false,
      othersBeyondBound: true,
      reasonDefaulted: true,
    });
    expect(answered).toMatchObject({ conversations: ERASE_AHEAD, capped: true });
    const pressed = await w.left();
    // The window and the one pressed are out; the tail between waits for a pass to reach it.
    expect(pressed.members.sort()).toEqual(ids.slice(ERASE_AHEAD, -1).sort());
    expect(pressed).toMatchObject({ open: 4, waiting: 4, openItems: 4, waitingItems: 4 });
    // A second admin presses one in the tail before the passes reach it: allowed, a second chain.
    const other = await w.person('other', 'admin', { email: 'other@example.test' });
    await other.as.mutation(api.supportErase.erase, { ticketId: tail, confirmOpen: true });
    await w.drain();
    expect(await w.left()).toMatchObject({
      tickets: [],
      members: [],
      open: 0,
      waiting: 0,
      openItems: 0,
      waitingItems: 0,
    });
    const rows = await w.t.run(async (ctx) =>
      (await ctx.db.query('moderationActions').collect()).filter(
        (r) => r.action === 'erase_support_conversation',
      ),
    );
    expect(rows).toHaveLength(2);
  });

  test('a conversation past the marked window is marked and out of the Inbox before a pass starts erasing it', async () => {
    const w = await world();
    // The press marks the one pressed and the address's first ERASE_AHEAD; one pass erases far more
    // light tickets than that, so it reaches the heavy one past the window before any pass marks it.
    const light: Id<'supportTickets'>[] = [];
    for (let i = 0; i <= ERASE_AHEAD; i++) light.push(await w.emailed());
    const heavyId = await w.emailed();
    await w.t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert('supportMessages', {
          ticketId: heavyId,
          kind: 'inbound',
          body: heavy(MAX_INBOUND_BODY_LENGTH),
          createdAt: NOW - DAY + i,
          fromEmail: PAT,
        });
      }
    });
    const pressedId = light[0] as Id<'supportTickets'>;
    await w.admin.as.mutation(api.supportErase.erase, { ticketId: pressedId, ...ADDRESS });
    // Past the window: not yet marked, still in the Inbox.
    expect((await w.t.run((ctx) => ctx.db.get(heavyId)))?.erasingAt).toBeUndefined();
    expect((await w.left()).members).toEqual([heavyId]);
    const pressed = (await w.t.run((ctx) => ctx.db.get(pressedId))) as Doc<'supportTickets'>;
    const set = eraseSetOf(pressed, pressed.erasingAt as number, true);
    expect(await w.t.run((ctx) => eraseSetPass(ctx, set))).toMatchObject({ more: true });
    // The pass reached it and stopped part-way on it: marked, out of the Inbox, the counts moved once.
    const after = await w.left();
    expect(after.tickets).toEqual([heavyId]);
    expect(after.messages).toBeGreaterThan(0);
    expect(after.messages).toBeLessThan(60);
    expect((await w.t.run((ctx) => ctx.db.get(heavyId)))?.erasingAt).toBe(pressed.erasingAt);
    expect(after).toMatchObject({ members: [], open: 0, waiting: 0, openItems: 0 });
    await w.drain();
    expect(await w.left()).toMatchObject({ tickets: [], messages: 0, open: 0, waiting: 0 });
  });

  test('only what existed at the press: mail from the address landing between passes stays', async () => {
    const w = await world();
    const a = await w.emailed();
    // Heavy enough that the erase takes more than one pass.
    await w.t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert('supportMessages', {
          ticketId: a,
          kind: 'inbound',
          body: heavy(MAX_INBOUND_BODY_LENGTH),
          createdAt: NOW - DAY + i,
          fromEmail: PAT,
        });
      }
    });
    await w.ledger(PAT);
    const ticket = (await w.t.run((ctx) => ctx.db.get(a))) as Doc<'supportTickets'>;
    await w.admin.as.mutation(api.supportErase.erase, { ticketId: a, ...ADDRESS });
    const set = eraseSetOf(ticket, NOW, true);
    expect(await w.t.run((ctx) => eraseSetPass(ctx, set))).toMatchObject({ more: true });
    // A minute on, the address writes again: a new conversation and a row set aside at the door.
    vi.setSystemTime(NOW + 60_000);
    const later = await w.emailed({ createdAt: NOW + 60_000 });
    const laterRow = await w.t.run((ctx) =>
      ctx.db.insert('supportInbound', {
        emailId: 'em_later',
        receivedAt: NOW + 60_000,
        fromEmail: PAT,
        messageId: '<later@example.test>',
        outcome: 'dropped',
        attempts: 1,
      }),
    );
    await w.drain();
    const after = await w.left();
    expect(after.tickets).toEqual([later]);
    expect(after.members).toEqual([later]);
    expect(after).toMatchObject({ messages: 0, ledger: [PAT], open: 1, waiting: 1 });
    expect(await w.t.run((ctx) => ctx.db.get(laterRow))).not.toBeNull();
    expect((await w.t.run((ctx) => ctx.db.get(later)))?.erasingAt).toBeUndefined();
  });

  test('the ticket pressed always goes, even where its address’s door can’t find it', async () => {
    const w = await world();
    // A sender stored in a form the address door doesn't read (not its key form).
    const odd = await w.emailed({ fromEmail: 'Pat@Example.TEST' });
    const plain = await w.emailed();
    await w.answer(odd, 1, 55);
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: odd })).toEqual({
      pressed: { open: true, heldAppeal: false },
      others: { count: 1, capped: false, open: 1, heldAppeals: 0 },
      othersNotOffered: false,
      othersKept: NONE_KEPT,
    });
    await w.admin.as.mutation(api.supportErase.erase, { ticketId: odd, ...ADDRESS });
    expect((await w.left()).members).toEqual([]);
    await w.drain();
    expect(await w.left()).toMatchObject({
      tickets: [],
      messages: 0,
      files: 0,
      totals: { bytes: 0, count: 0 },
      open: 0,
      waiting: 0,
    });
    expect(plain).toBeDefined();
  });

  test('the press’s own chain drains an erase of several passes, each scheduling the next', async () => {
    const w = await world();
    const id = await w.emailed();
    await w.t.run(async (ctx) => {
      for (let i = 0; i < 80; i++) {
        await ctx.db.insert('supportMessages', {
          ticketId: id,
          kind: 'inbound',
          body: heavy(MAX_INBOUND_BODY_LENGTH),
          createdAt: NOW - DAY + i,
          fromEmail: PAT,
        });
      }
    });
    await w.answer(id, 2, 321);
    await w.ledger(PAT, id);
    await w.ledger(PAT);
    const other = await w.ticket();
    await w.admin.as.mutation(api.supportErase.erase, { ticketId: id, ...ADDRESS });
    let passes = 0;
    await w.t.finishAllScheduledFunctions(() => {
      passes++;
      vi.runAllTimers();
    });
    expect(passes).toBeGreaterThan(1);
    expect(await w.left()).toMatchObject({
      tickets: [other],
      messages: 0,
      ledger: [],
      images: 0,
      files: 0,
      members: [other],
      totals: { bytes: 0, count: 0 },
      open: 1,
      waiting: 1,
    });
  });

  test('a chain that dies after its first pass: mail aimed at it joins nothing, and the daily clear finishes it', async () => {
    const w = await world();
    // A token the inbound path accepts as one (`isThreadToken`), so the mail below is really aimed at it.
    const TOKEN = `${'b'.repeat(25)}a`;
    const a = await w.emailed({ status: 'resolved', resolvedAt: NOW - 1000, threadToken: TOKEN });
    await w.t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert('supportMessages', {
          ticketId: a,
          kind: 'inbound',
          body: heavy(MAX_INBOUND_BODY_LENGTH),
          createdAt: NOW - DAY + i,
          fromEmail: PAT,
        });
      }
    });
    await w.answer(a, 2, 300);
    await w.ledger(PAT, a);
    const b = await w.emailed();
    await w.answer(b, 1, 40);
    await w.ledger(PAT);
    const other = await w.ticket();
    expect(await w.left()).toMatchObject({ open: 2, waiting: 2, totals: { bytes: 640, count: 3 } });

    await w.admin.as.mutation(api.supportErase.erase, { ticketId: a, ...ADDRESS });
    const pressed = (await w.t.run((ctx) => ctx.db.get(a))) as Doc<'supportTickets'>;
    // Its chain dies after the first pass: the scheduled pass canceled, one pass run by hand.
    await w.t.run(async (ctx) => {
      for (const job of await ctx.db.system.query('_scheduled_functions').collect()) {
        if (job.state.kind === 'pending') await ctx.scheduler.cancel(job._id);
      }
    });
    const set = eraseSetOf(pressed, pressed.erasingAt as number, true);
    expect(await w.t.run((ctx) => eraseSetPass(ctx, set))).toMatchObject({ more: true });
    await w.drain();
    const stranded = await w.left();
    expect(stranded.tickets.sort()).toEqual([a, b, other].sort());
    expect(stranded).toMatchObject({ members: [other], open: 1, waiting: 1 });

    // Mail arrives for it: a bounce and a person's answer, both by its token.
    vi.setSystemTime(NOW + 10 * 60_000);
    const mail = (emailId: string, cls: 'person' | 'bounce') =>
      w.t
        .run(async (ctx) =>
          ctx.db.insert('supportInbound', {
            emailId,
            receivedAt: Date.now(),
            fromEmail: PAT,
            token: TOKEN,
            outcome: 'pending',
            accepted: true,
            attempts: 1,
          }),
        )
        .then((inboundId) =>
          w.t.mutation(internal.supportInbound.file, {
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
          }),
        );
    expect(await mail('em_bounce', 'bounce')).toEqual({ outcome: 'dropped', dropWhy: 'automated' });
    const answered = await mail('em_person', 'person');
    expect(answered.outcome).toBe('ticket');
    const fresh = await w.t.run(async (ctx) =>
      (await ctx.db.query('supportTickets').collect()).find((r) => ![a, b, other].includes(r._id)),
    );
    expect(fresh).toMatchObject({ strayToken: true, status: 'open', fromEmail: PAT });
    const freshId = fresh?._id as Id<'supportTickets'>;
    // Nothing joined or reopened the one being erased: still resolved, still out of every list.
    expect((await w.t.run((ctx) => ctx.db.get(a)))?.status).toBe('resolved');
    expect((await w.left()).members.sort()).toEqual([other, freshId].sort());

    // Within the hour, the daily clear leaves a chain that may still be running alone.
    const beforeEarly = await w.left();
    const early = await w.t.mutation(internal.supportClear.clear, {});
    expect(early).toMatchObject({ finished: 0, truncated: false });
    expect(await w.left()).toEqual(beforeEarly);

    // An hour on, the daily clear finishes it: both tickets the press marked, the counts unmoved.
    vi.setSystemTime((pressed.erasingAt as number) + ERASE_STRAY_AFTER_MS + 1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tick = await w.t.mutation(internal.supportClear.clear, {});
    // The tick's own July pass finishes nothing; its stray chain reports to the tick's run.
    expect(tick.cronReport?.pendingPass).toBeDefined();
    await w.drain();
    const run = await w.t.run(async (ctx) =>
      (await ctx.db.query('cronRuns').collect()).filter((r) => r.job === CLEAR_SUPPORT_JOB),
    );
    const finished = run.reduce(
      (n, r) => n + ((r.counts as Record<string, number> | undefined)?.finished ?? 0),
      0,
    );
    expect(finished).toBe(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('whose erase stopped part-way'));
    warn.mockRestore();
    const after = await w.left();
    expect(after.tickets.sort()).toEqual([other, freshId].sort());
    expect(after.members.sort()).toEqual([other, freshId].sort());
    expect(after).toMatchObject({
      // The fresh ticket's opening message, and nothing of the two erased.
      messages: 1,
      images: 0,
      files: 0,
      totals: { bytes: 0, count: 0 },
      open: 2,
      waiting: 2,
      openItems: 2,
      waitingItems: 2,
    });
    // The address's ledger row that never became a ticket waits for the 30-day purge; the two new
    // emails' rows stand.
    expect(after.ledger).toEqual([PAT, PAT, PAT]);
    // A run with nothing marked finishes nothing.
    expect(await w.t.mutation(internal.supportClear.clear, {})).toMatchObject({ finished: 0 });
  });

  test('one press by default: the conversation pressed alone — the address’s others and its rows with no ticket stay', async () => {
    const w = await world();
    const pressed = await w.emailed({ status: 'resolved', resolvedAt: NOW - 1000 });
    const sibling = await w.emailed();
    await w.answer(pressed, 2, 50);
    await w.answer(sibling, 1, 9);
    await w.ledger(PAT, pressed);
    await w.ledger(PAT, sibling);
    await w.ledger(PAT);
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: pressed })).toEqual({
      pressed: CLEAR,
      others: { count: 1, capped: false, open: 1, heldAppeals: 0 },
      othersNotOffered: false,
      othersKept: NONE_KEPT,
    });
    // A confirmed sender alone at its address: nothing else to offer.
    const alone = await w.emailed({ fromEmail: OTHER, status: 'resolved', resolvedAt: NOW - 1000 });
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: alone })).toEqual({
      pressed: CLEAR,
      others: null,
      othersNotOffered: false,
      othersKept: NONE_KEPT,
    });
    // The sibling is open, but it isn't asked for: nothing to confirm.
    const answered = await w.admin.as.mutation(api.supportErase.erase, { ticketId: pressed });
    expect(answered).toMatchObject({ conversations: 1, capped: false });
    expect((await w.t.run((ctx) => ctx.db.get(sibling)))?.erasingAt).toBeUndefined();
    await w.drain();
    const after = await w.left();
    expect(after).toMatchObject({
      tickets: [sibling, alone],
      members: [sibling],
      // The sibling's row and the address's row with no ticket; the pressed one's own row went.
      ledger: [PAT, PAT],
      messages: 1,
      files: 1,
      totals: { bytes: 9, count: 1 },
    });
    const rows = await w.t.run((ctx) => ctx.db.query('supportInbound').collect());
    expect(rows.map((r) => r.ticketId).sort()).toEqual([sibling, undefined].sort());
    expect((await w.t.run((ctx) => ctx.db.get(answered.actionId)))?.metadata).toEqual({
      scope: 'one',
      conversations: 1,
      pressedOpen: false,
      pressedHeldAppeal: false,
      reasonDefaulted: true,
    });
  });

  test('a condition among the others needs its yes too: an open one, and appeals the clear keeps', async () => {
    const w = await world();
    // The address's one account is banned: every conversation from it whose check passed is an appeal.
    await w.person('pat', 'member', { email: PAT, emailKey: PAT, status: 'banned' });
    const pressed = await w.emailed({ status: 'resolved', resolvedAt: NOW - 1000 });
    const kept = await w.emailed({ status: 'resolved', resolvedAt: NOW - 1000 });
    const open = await w.emailed({ emailAuth: 'fail' });
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: pressed })).toEqual({
      pressed: { open: false, heldAppeal: true },
      others: { count: 2, capped: false, open: 1, heldAppeals: 1 },
      othersNotOffered: false,
      othersKept: NONE_KEPT,
    });
    const press = (flags: { confirmOpen?: boolean; confirmHeldAppeal?: boolean }) =>
      w.admin.as.mutation(api.supportErase.erase, {
        ticketId: pressed,
        includeAddress: true,
        ...flags,
      });
    for (const flags of [{}, { confirmOpen: true }, { confirmHeldAppeal: true }]) {
      expect(await refusal(press(flags))).toEqual(CHANGED);
    }
    // Nothing was marked by any refusal.
    expect((await w.left()).members.sort()).toEqual([open].sort());
    const answered = await press({ confirmOpen: true, confirmHeldAppeal: true });
    expect((await w.t.run((ctx) => ctx.db.get(answered.actionId)))?.metadata).toEqual({
      scope: 'address',
      conversations: 3,
      pressedOpen: false,
      pressedHeldAppeal: true,
      othersOpen: 1,
      othersHeldAppeals: 1,
      reasonDefaulted: true,
    });
    await w.drain();
    expect((await w.left()).tickets).toEqual([]);
    expect(kept).toBeDefined();
  });

  test('a reopen after the confirm was read is caught at the press, and nothing is erased', async () => {
    const w = await world();
    const pressed = await w.emailed({ status: 'resolved', resolvedAt: NOW - 1000 });
    const sibling = await w.emailed({ status: 'resolved', resolvedAt: NOW - 1000 });
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: pressed })).toEqual({
      pressed: CLEAR,
      others: { count: 1, capped: false, open: 0, heldAppeals: 0 },
      othersNotOffered: false,
      othersKept: NONE_KEPT,
    });
    // The confirm showed nothing open; then a staffer reopened the one pressed.
    await w.admin.as.mutation(api.support.reopen, { ticketId: pressed });
    expect(
      await refusal(w.admin.as.mutation(api.supportErase.erase, { ticketId: pressed })),
    ).toEqual(CHANGED);
    // And, with the address asked for, the sibling reopened instead.
    await w.admin.as.mutation(api.support.resolve, { ticketId: pressed });
    await w.admin.as.mutation(api.support.reopen, { ticketId: sibling });
    expect(
      await refusal(
        w.admin.as.mutation(api.supportErase.erase, { ticketId: pressed, includeAddress: true }),
      ),
    ).toEqual(CHANGED);
    const marked = await w.t.run(async (ctx) =>
      (await ctx.db.query('supportTickets').collect()).filter((r) => r.erasingAt !== undefined),
    );
    expect(marked).toEqual([]);
    // Pressed again with the new facts said yes to, it goes.
    await w.admin.as.mutation(api.supportErase.erase, {
      ticketId: pressed,
      includeAddress: true,
      confirmOpen: true,
    });
    await w.drain();
    expect((await w.left()).tickets).toEqual([]);
  });

  test('a suspension or ban after the confirm was read is caught at the press, through the app or the address', async () => {
    const w = await world();
    const filed = await w.ticket({
      category: 'account',
      status: 'resolved',
      resolvedAt: NOW - 1000,
    });
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: filed })).toMatchObject({
      pressed: CLEAR,
    });
    await w.t.run((ctx) =>
      ctx.db.patch(w.skater.id, { status: 'suspended', suspendedUntil: NOW + DAY }),
    );
    expect(await refusal(w.admin.as.mutation(api.supportErase.erase, { ticketId: filed }))).toEqual(
      CHANGED,
    );
    const answered = await w.admin.as.mutation(api.supportErase.erase, {
      ticketId: filed,
      confirmHeldAppeal: true,
    });
    expect((await w.t.run((ctx) => ctx.db.get(answered.actionId)))?.metadata).toMatchObject({
      scope: 'one',
      pressedOpen: false,
      pressedHeldAppeal: true,
    });
    // An address whose one account is banned after the confirm: its conversations become appeals.
    const holder = await w.person('pat', 'member', { email: PAT, emailKey: PAT });
    const pressed = await w.emailed({ status: 'resolved', resolvedAt: NOW - 1000 });
    await w.emailed({ status: 'resolved', resolvedAt: NOW - 1000 });
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: pressed })).toEqual({
      pressed: CLEAR,
      others: { count: 1, capped: false, open: 0, heldAppeals: 0 },
      othersNotOffered: false,
      othersKept: NONE_KEPT,
    });
    await w.t.run((ctx) => ctx.db.patch(holder.id, { status: 'banned' }));
    expect(
      await refusal(
        w.admin.as.mutation(api.supportErase.erase, { ticketId: pressed, includeAddress: true }),
      ),
    ).toEqual(CHANGED);
    await w.drain();
    // Only the app ticket, said yes to, went.
    expect((await w.left()).tickets).toHaveLength(2);
  });

  test('a one-conversation erase that stops part-way is finished by the daily clear, and its address’s others stay', async () => {
    const w = await world();
    const a = await w.emailed({ status: 'resolved', resolvedAt: NOW - 1000 });
    await w.t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert('supportMessages', {
          ticketId: a,
          kind: 'inbound',
          body: heavy(MAX_INBOUND_BODY_LENGTH),
          createdAt: NOW - DAY + i,
          fromEmail: PAT,
        });
      }
    });
    await w.answer(a, 1, 300);
    await w.ledger(PAT, a);
    const sibling = await w.emailed();
    await w.ledger(PAT);
    await w.admin.as.mutation(api.supportErase.erase, { ticketId: a });
    const pressed = (await w.t.run((ctx) => ctx.db.get(a))) as Doc<'supportTickets'>;
    await w.t.run(async (ctx) => {
      for (const job of await ctx.db.system.query('_scheduled_functions').collect()) {
        if (job.state.kind === 'pending') await ctx.scheduler.cancel(job._id);
      }
    });
    const set = eraseSetOf(pressed, pressed.erasingAt as number);
    expect(await w.t.run((ctx) => eraseSetPass(ctx, set))).toMatchObject({ more: true });
    await w.drain();
    expect((await w.left()).tickets.sort()).toEqual([a, sibling].sort());
    vi.setSystemTime((pressed.erasingAt as number) + ERASE_STRAY_AFTER_MS + 1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await w.t.mutation(internal.supportClear.clear, {});
    await w.drain();
    warn.mockRestore();
    expect(await w.left()).toMatchObject({
      tickets: [sibling],
      members: [sibling],
      ledger: [PAT],
      messages: 0,
      files: 0,
      totals: { bytes: 0, count: 0 },
      open: 1,
      waiting: 1,
    });
  });

  test('mail whose filing began before an address press and landed after it is never taken: it stays, with its ledger rows', async () => {
    const w = await world();
    const pressed = await w.emailed({ status: 'resolved', resolvedAt: NOW - 1000 });
    const sibling = await w.emailed({ status: 'resolved', resolvedAt: NOW - 1000 });
    await w.ledger(PAT, sibling);
    await w.ledger(PAT);
    const answered = await w.admin.as.mutation(api.supportErase.erase, {
      ticketId: pressed,
      includeAddress: true,
    });
    expect(answered).toMatchObject({ conversations: 2, capped: false });
    // A filing that read nothing the press wrote commits after it, its ticket dated before the
    // press's time: open, unmarked and never checked.
    const late = await w.emailed({ createdAt: NOW - 1 });
    await w.ledger(PAT, late);
    await w.drain();
    const after = await w.left();
    expect(after.tickets).toEqual([late]);
    expect(after.members).toEqual([late]);
    const rows = await w.t.run((ctx) => ctx.db.query('supportInbound').collect());
    expect(rows.map((r) => r.ticketId)).toEqual([late]);
    expect((await w.t.run((ctx) => ctx.db.get(late)))?.erasingAt).toBeUndefined();
  });

  test('an in-progress conversation counts as open, and past the bound the open yes is asked though none read is open', async () => {
    const w = await world();
    const working = await w.ticket({ status: 'in_progress' });
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: working })).toMatchObject({
      pressed: { open: true, heldAppeal: false },
    });
    expect(
      await refusal(w.admin.as.mutation(api.supportErase.erase, { ticketId: working })),
    ).toEqual(CHANGED);
    await w.admin.as.mutation(api.supportErase.erase, { ticketId: working, confirmOpen: true });
    // Every conversation from the address resolved, more than one read checks.
    const ids: Id<'supportTickets'>[] = [];
    for (let i = 0; i < ERASE_AHEAD + 3; i++) {
      ids.push(await w.emailed({ status: 'resolved', resolvedAt: NOW - 1000 }));
    }
    const first = ids[0] as Id<'supportTickets'>;
    expect(await w.admin.as.query(api.supportErase.scope, { ticketId: first })).toEqual({
      pressed: CLEAR,
      others: { count: ERASE_AHEAD, capped: true, open: 0, heldAppeals: 0 },
      othersNotOffered: false,
      othersKept: NONE_KEPT,
    });
    expect(
      await refusal(
        w.admin.as.mutation(api.supportErase.erase, {
          ticketId: first,
          includeAddress: true,
          confirmHeldAppeal: true,
        }),
      ),
    ).toEqual(CHANGED);
    await w.admin.as.mutation(api.supportErase.erase, { ticketId: first, ...ADDRESS });
    await w.drain();
    expect((await w.left()).tickets).toEqual([]);
  });
});
