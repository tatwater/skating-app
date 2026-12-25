/**
 * **Keeping a support conversation for a legal reason** (B06, D458): an admin places a hold with a
 * note and lifts it; the Inbox draws the lever from the one rule; a held conversation refuses Erase
 * and image deletion for everyone; past its account it is a closed record (no reply, no mail joins it;
 * notes, resolve and reopen still work); lifting past its account erases it through the one
 * conversation erase, or the stray finish if that chain dies; the note never reaches the audit log;
 * Machinery's list is admin-only and bounded.
 */

import {
  LEGAL_HOLD_SETTINGS,
  mintThreadToken,
  SUPPORT_STAFF_REFUSAL_MESSAGES as SAYS,
  type SupportStaffRefusalCode,
} from '@skating/core';
import type { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { fileMember, ticketSource } from './lib/inboxItems';
import { OWN_TICKET_REFUSAL } from './lib/inboxRules';
import { ticketByThreadToken } from './lib/supportLookups';
import { undoState } from './lib/undo';
import schema from './schema';
import { ERASE_STRAY_AFTER_MS, strayPass } from './supportClear';

const modules = import.meta.glob('./**/*.*s');

const NOW = Date.UTC(2026, 11, 16, 12);
const DAY = 86_400_000;
const NOTE = 'County records request 26-118, keep until the case closes';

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

const coded = (code: SupportStaffRefusalCode) => ({ code, message: SAYS[code] });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv('RESEND_API_KEY', '');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function world() {
  const t = convexTest(schema, modules);
  const person = async (
    subject: string,
    role: Doc<'profiles'>['role'] = 'member',
    over: Partial<Doc<'profiles'>> = {},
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
        createdAt: NOW - 30 * DAY,
        ...over,
      }),
    );
    return { id, subject, as: t.withIdentity({ subject }) };
  };
  const admin = await person('admin', 'admin', { email: 'admin@example.test' });
  const mod = await person('mod', 'moderator', { email: 'mod@example.test' });
  const skater = await person('skater');
  let made = 0;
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
      category: 'other',
      origin: 'email',
      fromEmail: 'pat@example.test',
      emailAuth: 'pass',
      userId: undefined,
      clerkUserId: undefined,
      ...over,
    });
  /** An emailed answer on `ticketId` with one kept image. */
  const keptImage = (ticketId: Id<'supportTickets'>) =>
    t.run(async (ctx) => {
      const messageId = await ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body: 'Here is a photo',
        createdAt: NOW - DAY,
        fromEmail: 'pat@example.test',
      });
      const storageId = await ctx.storage.store(new Blob(['x'], { type: 'image/png' }));
      const imageId = await ctx.db.insert('emailImages', {
        lane: 'support',
        messageId,
        parentId: ticketId,
        ordinal: 0,
        state: 'kept',
        createdAt: NOW - DAY,
        runs: 1,
        storageId,
        keptAt: NOW - DAY,
        bytes: 1,
      });
      await ctx.db.patch(messageId, {
        images: [{ imageId, storageId, type: 'png', bytes: 1, name: 'p.png', width: 4, height: 4 }],
      });
      return imageId;
    });
  const item = async (ticketId: Id<'supportTickets'>, as = admin.as) => {
    const read = await as.query(api.inbox.item, { ref: `ticket:${ticketId}`, now: Date.now() });
    if (read.item?.kind !== 'ticket') throw new Error('not a ticket');
    return read.item;
  };
  const place = (ticketId: Id<'supportTickets'>, note = NOTE, as = admin.as) =>
    as.mutation(api.supportHold.place, { ticketId, note });
  const lift = (ticketId: Id<'supportTickets'>, confirmErase?: boolean, as = admin.as) =>
    as.mutation(api.supportHold.lift, {
      ticketId,
      ...(confirmErase !== undefined ? { confirmErase } : {}),
    });
  /** The account erase's stamp, as it leaves a held ticket once the account is gone. */
  const accountGone = (ticketId: Id<'supportTickets'>) =>
    t.run(async (ctx) => {
      await ctx.db.patch(ticketId, { legalHold: 'accountGone' });
      const hold = await ctx.db
        .query('supportLegalHolds')
        .withIndex('by_ticket_lifted', (q) => q.eq('ticketId', ticketId).eq('liftedAt', undefined))
        .first();
      if (hold) await ctx.db.patch(hold._id, { accountGoneAt: Date.now() });
    });
  const row = (id: Id<'supportTickets'>) => t.run((ctx) => ctx.db.get(id));
  const records = () => t.run((ctx) => ctx.db.query('supportLegalHolds').collect());
  const drain = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  return {
    t,
    person,
    admin,
    mod,
    skater,
    ticket,
    emailed,
    keptImage,
    item,
    place,
    lift,
    accountGone,
    row,
    records,
    drain,
  };
}

/** A refusal's data: its code and its words, or a plain sentence. */
async function refusal(p: Promise<unknown>) {
  const err = (await p.catch((e: unknown) => e)) as ConvexError<
    string | { code: string; message: string }
  >;
  return err.data;
}

describe('placing a legal hold', () => {
  test('an admin keeps a conversation with a note: the record, the ticket, and an audit row with no note', async () => {
    const w = await world();
    const id = await w.ticket({ status: 'resolved', resolvedAt: NOW - DAY });
    const done = await w.place(id, `  ${NOTE}  `);
    expect(done).toMatchObject({ ticketId: id, undoable: false, erased: false });
    expect((await w.row(id))?.legalHold).toBe('held');
    expect(await w.records()).toMatchObject([
      {
        ticketId: id,
        origin: 'app',
        placedAt: expect.any(Number),
        placedBy: w.admin.id,
        note: NOTE,
      },
    ]);
    const audit = await w.t.run((ctx) => ctx.db.get(done.actionId));
    expect(audit).toMatchObject({
      action: 'hold_support_conversation',
      targetId: id,
      reason: 'Kept a support conversation for a legal reason',
      metadata: { reasonDefaulted: true },
    });
    expect(JSON.stringify(audit)).not.toContain('County');
    // Its undo says to use the other lever.
    const undo = await w.t.run(async (ctx) =>
      undoState(
        ctx,
        (await ctx.db.get(w.admin.id)) as Doc<'profiles'>,
        (await ctx.db.get(done.actionId)) as Doc<'moderationActions'>,
        'one',
      ),
    );
    expect(undo).toMatchObject({
      state: 'unavailable',
      why: 'Lift the hold from the conversation instead.',
    });
  });

  test('refused, coded: to a moderator, twice, without a note or with one too long, on one gone or being erased, and on the admin’s own address', async () => {
    const w = await world();
    const id = await w.ticket();
    expect(await refusal(w.place(id, NOTE, w.mod.as))).toEqual(coded('support_hold_admin_only'));
    expect(await refusal(w.place(id, '   '))).toEqual(coded('support_hold_note_required'));
    expect(await refusal(w.place(id, 'x'.repeat(LEGAL_HOLD_SETTINGS.noteMax + 1)))).toEqual(
      coded('support_hold_note_too_long'),
    );
    expect(await w.place(id, 'x'.repeat(LEGAL_HOLD_SETTINGS.noteMax))).toMatchObject({
      ticketId: id,
    });
    expect(await refusal(w.place(id))).toEqual(coded('support_hold_already'));
    const erasing = await w.ticket({ erasingAt: NOW - 1 });
    expect(await refusal(w.place(erasing))).toEqual(coded('support_conversation_erasing'));
    const gone = await w.ticket();
    await w.t.run((ctx) => ctx.db.delete(gone));
    expect(await refusal(w.place(gone))).toEqual(coded('support_conversation_gone'));
    const own = await w.emailed({ fromEmail: 'admin@example.test' });
    expect(await refusal(w.place(own))).toEqual(coded('support_own_address'));
    expect(await w.records()).toHaveLength(1);
  });

  test('a conversation the admin filed from the app is another admin’s to keep and to release (D505)', async () => {
    const w = await world();
    const other = await w.person('other', 'admin', { email: 'other@example.test' });
    const filed = await w.ticket({ userId: w.admin.id, clerkUserId: w.admin.subject });
    // Said before a press, and refused at the write, in the ticket's own short sentence.
    expect((await w.item(filed)).can.hold).toBe(OWN_TICKET_REFUSAL);
    expect(await refusal(w.place(filed))).toBe(OWN_TICKET_REFUSAL);
    expect(await w.records()).toHaveLength(0);
    // Another admin keeps it; the filer can't release it, and the other admin can.
    await w.place(filed, NOTE, other.as);
    expect((await w.item(filed)).can.liftHold).toBe(OWN_TICKET_REFUSAL);
    expect(await refusal(w.lift(filed))).toBe(OWN_TICKET_REFUSAL);
    expect((await w.row(filed))?.legalHold).toBe('held');
    expect(await w.lift(filed, undefined, other.as)).toMatchObject({ ticketId: filed });
    // Every answer on it stays the filer's.
    expect((await w.item(filed)).can).toMatchObject({ reply: null, note: null, resolve: null });
  });

  test('the Inbox draws Keep or Lift from the one rule, and the hold and its note show to staff', async () => {
    const w = await world();
    const id = await w.emailed();
    expect((await w.item(id)).can).toMatchObject({ hold: null, erase: null });
    expect((await w.item(id)).can).not.toHaveProperty('liftHold');
    expect((await w.item(id, w.mod.as)).can.hold).toBe(SAYS.support_hold_admin_only);
    expect((await w.item(id)).ticket.legalHold).toBeNull();

    await w.place(id);
    const held = await w.item(id);
    expect(held.can).toMatchObject({
      liftHold: null,
      erase: SAYS.support_conversation_held,
      reply: null,
    });
    expect(held.can).not.toHaveProperty('hold');
    expect(held.ticket.legalHold).toMatchObject({
      state: 'held',
      placedAt: expect.any(Number),
      placedBy: { userId: w.admin.id },
      note: NOTE,
      accountGoneAt: null,
    });
    // A moderator reads it, note and all, and can't lift it.
    const asMod = await w.item(id, w.mod.as);
    expect(asMod.ticket.legalHold?.note).toBe(NOTE);
    expect(asMod.can.liftHold).toBe(SAYS.support_hold_admin_only);
    // The list row's chip.
    const page = await w.admin.as.query(api.inbox.listPage, { lane: 'support', now: Date.now() });
    const listed = page.rows.find((r) => r.kind === 'ticket');
    expect(listed).toMatchObject({ kind: 'ticket', legalHold: true });
  });
});

describe('while it is kept', () => {
  test('no one deletes its images, admins included, and the press of Erase is refused', async () => {
    const w = await world();
    const id = await w.emailed();
    const imageId = await w.keptImage(id);
    await w.place(id);
    expect((await w.item(id)).can.deleteImage).toBe(SAYS.support_conversation_held);
    expect(await refusal(w.admin.as.mutation(api.support.deleteImage, { imageId }))).toEqual(
      coded('support_conversation_held'),
    );
    expect(await refusal(w.mod.as.mutation(api.support.deleteImage, { imageId }))).toEqual(
      coded('support_conversation_held'),
    );
    expect(
      await refusal(
        w.admin.as.mutation(api.supportErase.erase, { ticketId: id, confirmOpen: true }),
      ),
    ).toEqual(coded('support_conversation_held'));
    expect((await w.t.run((ctx) => ctx.db.get(imageId)))?.state).toBe('kept');
  });

  test('past its account it is a closed record: no reply, no mail joins it; a note, resolve and reopen still work', async () => {
    const w = await world();
    const token = mintThreadToken(new Uint8Array(16).fill(7));
    const id = await w.emailed({ threadToken: token });
    await w.place(id);
    expect(await w.t.run((ctx) => ticketByThreadToken(ctx, token))).not.toBeNull();
    await w.accountGone(id);

    const view = await w.item(id);
    expect(view.can.reply).toBe(SAYS.support_conversation_account_gone);
    expect(view.ticket.legalHold).toMatchObject({ state: 'accountGone' });
    expect(view.ticket.legalHold?.accountGoneAt).toBeGreaterThanOrEqual(NOW);
    expect(
      await refusal(w.admin.as.mutation(api.support.reply, { ticketId: id, body: 'Hi' })),
    ).toEqual(coded('support_conversation_account_gone'));
    // Mail aimed at it is read as mail to a conversation no longer here.
    expect(await w.t.run((ctx) => ticketByThreadToken(ctx, token))).toBeNull();

    await w.admin.as.mutation(api.support.addNote, { ticketId: id, body: 'Kept for the county' });
    await w.admin.as.mutation(api.support.resolve, { ticketId: id });
    await w.admin.as.mutation(api.support.reopen, { ticketId: id });
    expect((await w.row(id))?.status).toBe('open');
  });

  test('a reply still settling when the account went is never sent', async () => {
    const w = await world();
    const id = await w.emailed();
    await w.place(id);
    const messageId = await w.t.run((ctx) =>
      ctx.db.insert('supportMessages', {
        ticketId: id,
        kind: 'reply',
        authorId: w.admin.id,
        body: 'Thanks, looking into it',
        createdAt: NOW,
        sendAfter: NOW,
        status: 'settling',
      }),
    );
    await w.accountGone(id);
    expect(await w.t.mutation(internal.support.claimReply, { messageId })).toBeNull();
    expect(await w.t.run((ctx) => ctx.db.get(messageId))).toMatchObject({
      status: 'failed',
      failedWhy: 'noAddress',
    });
  });
});

describe('lifting a legal hold', () => {
  test('while the account stands: back under the usual rules, the record kept with who lifted it', async () => {
    const w = await world();
    const id = await w.ticket();
    await w.place(id);
    expect(await refusal(w.lift(id, undefined, w.mod.as))).toEqual(
      coded('support_hold_admin_only'),
    );
    const done = await w.lift(id);
    expect(done).toMatchObject({ erased: false, undoable: false });
    expect((await w.row(id))?.legalHold).toBeUndefined();
    expect(await w.records()).toMatchObject([
      { ticketId: id, liftedAt: expect.any(Number), liftedBy: w.admin.id },
    ]);
    expect((await w.records())[0]?.erasedOnLift).toBeUndefined();
    const audit = await w.t.run((ctx) => ctx.db.get(done.actionId));
    expect(audit).toMatchObject({
      action: 'lift_support_hold',
      reason: 'Lifted a legal hold on a support conversation',
      metadata: { reasonDefaulted: true },
    });
    expect((await w.item(id)).can).toMatchObject({ hold: null, erase: null });
    expect(await refusal(w.lift(id))).toEqual(coded('support_hold_not_held'));
    // And it can be kept again: a new record beside the lifted one.
    await w.place(id, 'A second request');
    expect((await w.records()).map((r) => r.note)).toEqual([NOTE, 'A second request']);
  });

  test('past its account: refused without the erase’s own yes; with it, erased at once through its chain', async () => {
    const w = await world();
    const id = await w.emailed();
    await w.keptImage(id);
    await w.place(id);
    await w.accountGone(id);
    expect(await refusal(w.lift(id))).toEqual(coded('support_hold_changed'));
    expect(await refusal(w.lift(id, false))).toEqual(coded('support_hold_changed'));
    expect((await w.row(id))?.legalHold).toBe('accountGone');

    const done = await w.lift(id, true);
    expect(done).toMatchObject({ erased: true });
    // In the lift: the hold cleared, marked as being erased, out of the Inbox.
    expect((await w.row(id))?.erasingAt).toBeGreaterThanOrEqual(NOW);
    expect((await w.row(id))?.legalHold).toBeUndefined();
    expect((await w.admin.as.query(api.inbox.item, { ref: `ticket:${id}` })).item).toBeNull();
    await w.drain();
    expect(await w.row(id)).toBeNull();
    expect(await w.t.run((ctx) => ctx.db.query('supportMessages').collect())).toEqual([]);
    expect(await w.t.run((ctx) => ctx.db.system.query('_storage').collect())).toEqual([]);
    // The record outlives it, saying the lift erased it; the audit row says so too, without the note.
    expect(await w.records()).toMatchObject([
      { ticketId: id, liftedBy: w.admin.id, erasedOnLift: true },
    ]);
    const audit = await w.t.run((ctx) => ctx.db.get(done.actionId));
    expect(audit?.metadata).toEqual({ reasonDefaulted: true, erased: true });
  });

  test('past its account, a lift whose chain dies is finished by the stray finish', async () => {
    const w = await world();
    const id = await w.ticket();
    await w.place(id);
    await w.accountGone(id);
    await w.lift(id, true);
    const at = (await w.row(id))?.erasingAt ?? 0;
    // The chain never runs: the next day's stray finish takes it once its hour is up.
    expect(await w.t.run((ctx) => strayPass(ctx, at + ERASE_STRAY_AFTER_MS))).toEqual({
      finished: 0,
      more: false,
    });
    expect(await w.t.run((ctx) => strayPass(ctx, at + ERASE_STRAY_AFTER_MS + 1))).toEqual({
      finished: 1,
      more: false,
    });
    expect(await w.row(id)).toBeNull();
  });
});

describe('Machinery’s list of legal holds', () => {
  test('admin-only: standing ones newest first, then the lifted, with whether each conversation is still here', async () => {
    const w = await world();
    const a = await w.ticket();
    const b = await w.emailed();
    const c = await w.ticket();
    await w.place(a);
    vi.setSystemTime(NOW + 1000);
    await w.place(b, 'Second');
    vi.setSystemTime(NOW + 2000);
    await w.place(c, 'Third');
    await w.lift(a);
    expect(await w.mod.as.query(api.supportHold.list, {})).toBeNull();
    const list = await w.admin.as.query(api.supportHold.list, {});
    expect(list).toMatchObject({
      standing: {
        capped: false,
        rows: [
          { ticketId: c, note: 'Third', liftedAt: null },
          {
            ticketId: b,
            origin: 'email',
            note: 'Second',
            placedBy: 'admin Test-Person',
            liftedAt: null,
          },
        ],
      },
      lifted: {
        capped: false,
        rows: [
          {
            ticketId: a,
            origin: 'app',
            note: NOTE,
            liftedAt: expect.any(Number),
            liftedBy: 'admin Test-Person',
            erasedOnLift: false,
          },
        ],
      },
    });
    await w.t.run((ctx) => ctx.db.patch(b, { erasingAt: Date.now() }));
    await w.t.run((ctx) => ctx.db.delete(a));
    const after = await w.admin.as.query(api.supportHold.list, {});
    expect(after?.standing.rows.map((r) => r.ticketId)).toEqual([c, null]);
    expect(after?.lifted.rows.map((r) => r.ticketId)).toEqual([null]);
  });

  test('a standing hold stays listed behind more lifted records than the bound, and each list says when it is past it', async () => {
    const w = await world();
    const id = await w.ticket();
    const bound = LEGAL_HOLD_SETTINGS.listBound;
    const row = (i: number, lifted: boolean) => ({
      ticketId: id,
      origin: 'app' as const,
      placedAt: NOW - 10_000 + i,
      placedBy: w.admin.id,
      note: `${lifted ? 'l' : 's'}${i}`,
      ...(lifted ? { liftedAt: NOW - 10_000 + i, liftedBy: w.admin.id } : {}),
    });
    // The oldest standing one, placed before them all; then more lifted ones, all placed later.
    await w.t.run((ctx) => ctx.db.insert('supportLegalHolds', row(-1, false)));
    await w.t.run(async (ctx) => {
      for (let i = 0; i <= bound; i++) await ctx.db.insert('supportLegalHolds', row(i, true));
    });
    const one = await w.admin.as.query(api.supportHold.list, {});
    expect(one?.standing).toEqual({
      capped: false,
      rows: [expect.objectContaining({ note: 's-1' })],
    });
    expect(one?.lifted.capped).toBe(true);
    expect(one?.lifted.rows).toHaveLength(bound);
    // The most recently lifted first.
    expect(one?.lifted.rows[0]?.note).toBe(`l${bound}`);
    // Past the bound of standing ones too, it says so of them.
    await w.t.run(async (ctx) => {
      for (let i = 0; i < bound; i++) await ctx.db.insert('supportLegalHolds', row(i, false));
    });
    const both = await w.admin.as.query(api.supportHold.list, {});
    expect(both?.standing.capped).toBe(true);
    expect(both?.standing.rows).toHaveLength(bound);
    expect(both?.standing.rows[0]?.note).toBe(`s${bound - 1}`);
  });
});
