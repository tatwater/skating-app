/**
 * **No erase door takes a conversation kept for a legal reason** (B06, D458):
 *
 * - the account erase reads only tickets with no hold, at the index, and stamps each `held` one it
 *   would have reached as past its account, counted as `kept` — converging however many sit at the
 *   head of either door — while the address's ledger rows still go;
 * - an admin's Erase refuses a held conversation, and an address's Erase leaves every held one, with
 *   its ledger rows, within its bound or past it, saying how many in its confirm and its audit row;
 * - the July clear passes a held conversation by, a page of them included, counted as `legalHolds`;
 * - a lifted hold's record is cleared six years after its lift, to the millisecond, a page a pass;
 * - `eraseTicket` throws on a held ticket, so a door that ever reached one would fail loudly, the
 *   daily stray finish included;
 * - the person's export carries a held conversation as it would any other.
 */

import {
  LEGAL_HOLD_SETTINGS,
  legalHoldRecordCutoff,
  SUPPORT_STAFF_REFUSAL_MESSAGES,
  TERMS,
  TERMS_SHA256,
} from '@skating/core';
import type { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { fileMember, ticketSource } from './lib/inboxItems';
import { purgeLiftedHolds } from './lib/supportHold';
import {
  eraseTicket,
  eraseTicketsOf,
  exportTicketsOf,
  LEGAL_HOLD_ERASE_ERROR,
  ticketErase,
} from './lib/supportThread';
import schema from './schema';
import { CLEAR_PAGE, CLEAR_SUPPORT_JOB, clearPass, strayPass } from './supportClear';

const modules = import.meta.glob('./**/*.*s');

const NOW = Date.UTC(2027, 6, 1, 12);
const DAY = 86_400_000;
/** Resolved well before the cutoff (1 June 2027) that a run at NOW reads. */
const OLD = Date.UTC(2027, 1, 1);
const SAM = 'sam@example.test';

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

const HELD = {
  code: 'support_conversation_held',
  message: SUPPORT_STAFF_REFUSAL_MESSAGES.support_conversation_held,
};
/** The confirm's flags: the address, and yes to every condition. */
const ADDRESS = { includeAddress: true, confirmOpen: true, confirmHeldAppeal: true } as const;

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
        createdAt: NOW - 30 * DAY,
        ...extra,
      }),
    );
    return { id, subject, as: t.withIdentity({ subject }) };
  };
  const skater = await person('skater', { email: SAM });
  const admin = await person('admin', { role: 'admin', email: 'admin@example.test' });
  let made = 0;
  /** A ticket, filed in the Inbox; an app one of the skater's unless `over` says otherwise. */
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
      fromEmail: SAM,
      emailAuth: 'pass',
      userId: undefined,
      clerkUserId: undefined,
      ...over,
    });
  /** A legal hold on `ticketId`, as `supportHold.place` leaves one (or past its account). */
  const hold = (
    ticketId: Id<'supportTickets'>,
    state: 'held' | 'accountGone' = 'held',
    over: Partial<Doc<'supportLegalHolds'>> = {},
  ) =>
    t.run(async (ctx) => {
      const row = await ctx.db.get(ticketId);
      await ctx.db.patch(ticketId, { legalHold: state });
      return ctx.db.insert('supportLegalHolds', {
        ticketId,
        origin: row?.origin ?? 'app',
        placedAt: NOW - DAY,
        placedBy: admin.id,
        note: 'County records request 27-118',
        ...(state === 'accountGone' ? { accountGoneAt: NOW - DAY } : {}),
        ...over,
      });
    });
  let rows = 0;
  /** A ledger row from `from`, on `ticketId` or on none. */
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
  const message = (ticketId: Id<'supportTickets'>, body = 'Any news?') =>
    t.run((ctx) =>
      ctx.db.insert('supportMessages', {
        ticketId,
        kind: 'inbound',
        body,
        createdAt: NOW - DAY,
        fromEmail: SAM,
      }),
    );
  const consent = () =>
    t.run((ctx) =>
      ctx.db.insert('consentRecords', {
        kind: 'terms',
        profileId: skater.id,
        clerkUserId: skater.subject,
        identity: { fullName: 'Sam Test-Person', email: SAM, dateOfBirth: Date.UTC(1990, 0, 1) },
        version: TERMS.version,
        contentHash: TERMS_SHA256,
        context: 'first_run',
        recordedAt: NOW - 30 * DAY,
        surface: { value: 'web', source: 'client_reported' },
        ipStatus: 'unavailable',
      } as Omit<Doc<'consentRecords'>, '_id' | '_creationTime'>),
    );
  /** The staged deletion run to its end. */
  const finalize = async () => {
    await t.run((ctx) =>
      ctx.db.patch(skater.id, { deletionRequestedAt: Date.now() - 1, email: undefined }),
    );
    await t.mutation(internal.accountDeletion.finalizeAccount, { userId: skater.id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  };
  const drain = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  const tickets = () => t.run((ctx) => ctx.db.query('supportTickets').collect());
  const records = () => t.run((ctx) => ctx.db.query('supportLegalHolds').collect());
  return {
    t,
    skater,
    admin,
    ticket,
    emailed,
    hold,
    ledger,
    message,
    consent,
    finalize,
    drain,
    tickets,
    records,
  };
}

/** A refusal's code and words. */
async function refusal(p: Promise<unknown>) {
  const err = (await p.catch((e: unknown) => e)) as ConvexError<{ code: string; message: string }>;
  return err.data;
}

describe('the account erase leaves a conversation kept for a legal reason as it is', () => {
  test('held ones at the head of both doors: stamped, kept and counted; the rest go, the address’s email records with them', async () => {
    const w = await world();
    await w.consent();
    // Held first in each door, so each door's first read would meet them.
    const heldApp = await w.ticket();
    const heldMail = await w.emailed();
    await w.hold(heldApp);
    await w.hold(heldMail);
    await w.message(heldApp, 'My words on the held app ticket');
    await w.message(heldMail, 'My words on the held emailed one');
    await w.ledger(SAM, heldMail);
    const app = await w.ticket();
    const mail = await w.emailed();
    await w.message(app);
    await w.ledger(SAM, mail);
    await w.ledger(SAM);

    await w.finalize();

    const left = await w.tickets();
    expect(left.map((r) => r._id)).toEqual([heldApp, heldMail]);
    expect(left.map((r) => r.legalHold)).toEqual(['accountGone', 'accountGone']);
    // Exactly what it had: its words, its fields.
    expect(left[0]?.body).toBe('The map is blank');
    expect(left[1]?.fromEmail).toBe(SAM);
    const messages = await w.t.run((ctx) => ctx.db.query('supportMessages').collect());
    expect(messages.map((m) => m.ticketId).sort()).toEqual([heldApp, heldMail].sort());
    // The hold's records say when the account went.
    const at = (await w.records()).map((r) => r.accountGoneAt ?? 0);
    expect(at).toHaveLength(2);
    expect(at.every((x) => x >= NOW)).toBe(true);
    // The address's email records go, the held one's among them: the record of its mail, not it.
    expect(await w.t.run((ctx) => ctx.db.query('supportInbound').collect())).toEqual([]);
    // The stage's record counts what it kept.
    const [rec] = await w.t.run((ctx) => ctx.db.query('deletionRecords').collect());
    const erase = rec?.stages.find((s) => s.stage === 'erase');
    expect(erase).toMatchObject({ kept: 2 });
  });

  test('a chain re-driven from the lock keeps the count of what it kept: each held one stamped once, counted once', async () => {
    const w = await world();
    await w.consent();
    await w.hold(await w.ticket());
    await w.hold(await w.emailed());
    await w.ticket();
    await w.t.run((ctx) =>
      ctx.db.patch(w.skater.id, { deletionRequestedAt: Date.now() - 1, email: undefined }),
    );
    const page = (stage: 'lock' | 'erase') =>
      w.t.mutation(internal.accountDeletion.finalizeAccount, {
        userId: w.skater.id,
        stage,
        pageSize: 10,
      });
    const erase = async () => {
      const [rec] = await w.t.run((ctx) => ctx.db.query('deletionRecords').collect());
      return rec?.stages.find((s) => s.stage === 'erase');
    };
    // The first run gets through the erase, then stops; the finalize tick hands the account out
    // again, and the re-run passes the erase a second time, finding both already stamped.
    await page('lock');
    await page('erase');
    expect(await erase()).toMatchObject({ kept: 2 });
    await page('lock');
    expect(await erase()).toMatchObject({ kept: 2 });
    await page('erase');
    await w.drain();
    expect(await erase()).toMatchObject({ kept: 2 });
    const left = await w.tickets();
    expect(left.map((r) => r.legalHold)).toEqual(['accountGone', 'accountGone']);
  });

  test('a hundred held at the head, then one to erase: the passes converge, each stamped once', async () => {
    const w = await world();
    const held: Id<'supportTickets'>[] = [];
    for (let i = 0; i < 100; i++) {
      const id = await w.ticket({ status: 'resolved' });
      await w.hold(id);
      held.push(id);
    }
    const free = await w.ticket();
    let kept = 0;
    let passes = 0;
    for (;;) {
      const pass = await w.t.run((ctx) => eraseTicketsOf(ctx, w.skater.subject, 200, [SAM]));
      passes++;
      kept += pass.kept;
      if (!pass.more) break;
      expect(passes).toBeLessThan(10);
    }
    // More than one pass's budget of stamps, so the read converged across passes.
    expect(passes).toBeGreaterThan(1);
    expect(kept).toBe(100);
    const left = await w.tickets();
    expect(left.map((r) => r._id)).toEqual(held);
    expect(left.every((r) => r.legalHold === 'accountGone')).toBe(true);
    expect(left.some((r) => r._id === free)).toBe(false);
    // A later erase meets them past their account: neither stamped nor erased again.
    expect(await w.t.run((ctx) => eraseTicketsOf(ctx, w.skater.subject, 200, [SAM]))).toEqual({
      deleted: 0,
      more: false,
      kept: 0,
    });
  });

  test('a ticket the account erase stops part-way through is marked, so no hold can land on it', async () => {
    const w = await world();
    const big = await w.ticket();
    for (let i = 0; i < 12; i++) await w.message(big);
    const pass = await w.t.run((ctx) => eraseTicketsOf(ctx, w.skater.subject, 5));
    expect(pass).toEqual({ deleted: 5, more: true, kept: 0 });
    const row = await w.t.run((ctx) => ctx.db.get(big));
    expect(row?.erasingAt).toBeGreaterThanOrEqual(NOW);
    expect(await w.t.run((ctx) => ctx.db.query('inboxItemMembers').collect())).toEqual([]);
  });

  test('the backstop: the shared erase throws on a held ticket and touches nothing on it', async () => {
    const w = await world();
    const id = await w.ticket();
    await w.message(id);
    await w.hold(id);
    await expect(
      w.t.run(async (ctx) => {
        const row = (await ctx.db.get(id)) as Doc<'supportTickets'>;
        return eraseTicket(ctx, row, ticketErase(200, NOW));
      }),
    ).rejects.toThrow(LEGAL_HOLD_ERASE_ERROR);
    expect(await w.t.run((ctx) => ctx.db.query('supportMessages').collect())).toHaveLength(1);
  });

  test('the export carries a held conversation as it would any other, with no mark', async () => {
    const w = await world();
    const held = await w.ticket();
    await w.hold(held);
    const plain = await w.ticket();
    const out = await w.t.run((ctx) => exportTicketsOf(ctx, w.skater.subject));
    expect(out.tickets.map((x) => x.ticketId).sort()).toEqual([held, plain].sort());
    expect(JSON.stringify(out)).not.toMatch(/hold|legal/i);
  });
});

describe('an admin’s Erase never takes a conversation kept for a legal reason', () => {
  test('the press on a held one is refused, coded, and it has no scope; past its account too', async () => {
    const w = await world();
    for (const state of ['held', 'accountGone'] as const) {
      const id = await w.emailed();
      await w.hold(id, state);
      expect(await w.admin.as.query(api.supportErase.scope, { ticketId: id })).toBeNull();
      expect(
        await refusal(w.admin.as.mutation(api.supportErase.erase, { ticketId: id, ...ADDRESS })),
      ).toEqual(HELD);
      expect((await w.t.run((ctx) => ctx.db.get(id)))?.erasingAt).toBeUndefined();
    }
  });

  test('an address’s Erase leaves its held ones, with their email records; the confirm and the audit row say how many', async () => {
    const w = await world();
    const held = await w.emailed();
    const gone = await w.emailed();
    await w.hold(held);
    await w.hold(gone, 'accountGone');
    const heldRow = await w.ledger(SAM, held);
    const goneRow = await w.ledger(SAM, gone);
    const pressed = await w.emailed();
    const sibling = await w.emailed();
    await w.ledger(SAM, sibling);
    await w.ledger(SAM);

    const scope = await w.admin.as.query(api.supportErase.scope, { ticketId: pressed });
    expect(scope?.others).toMatchObject({ count: 1, capped: false });
    expect(scope?.othersKept).toEqual({ count: 2, capped: false });

    const done = await w.admin.as.mutation(api.supportErase.erase, {
      ticketId: pressed,
      ...ADDRESS,
    });
    expect(done.conversations).toBe(2);
    await w.drain();

    expect((await w.tickets()).map((r) => r._id)).toEqual([held, gone]);
    expect(
      (await w.t.run((ctx) => ctx.db.query('supportInbound').collect())).map((r) => r._id),
    ).toEqual([heldRow, goneRow]);
    const audit = await w.t.run((ctx) => ctx.db.get(done.actionId));
    expect(audit?.metadata).toMatchObject({ scope: 'address', othersKept: 2 });
    expect(JSON.stringify(audit)).not.toContain('County records');
  });

  test('past the bound, held ones interleaved at the head: every other one goes, every held one stays', async () => {
    const w = await world();
    const held: Id<'supportTickets'>[] = [];
    const pressed = await w.emailed();
    for (let i = 0; i < 60; i++) {
      const id = await w.emailed({ status: 'resolved' });
      // Three held at the head, then one in every ten.
      if (i < 3 || i % 10 === 0) {
        await w.hold(id);
        held.push(id);
      }
      await w.ledger(SAM, id);
    }
    const scope = await w.admin.as.query(api.supportErase.scope, { ticketId: pressed });
    expect(scope?.others).toMatchObject({ capped: true });
    expect(scope?.othersKept).toEqual({ count: held.length, capped: false });

    await w.admin.as.mutation(api.supportErase.erase, { ticketId: pressed, ...ADDRESS });
    await w.drain();

    expect((await w.tickets()).map((r) => r._id)).toEqual(held);
    const rows = await w.t.run((ctx) => ctx.db.query('supportInbound').collect());
    expect(rows.map((r) => r.ticketId)).toEqual(held);
    expect((await w.tickets()).every((r) => r.erasingAt === undefined)).toBe(true);
  });

  test('an unconfirmed sender’s only other conversations held: the confirm doesn’t say the address has others to erase', async () => {
    const w = await world();
    await w.hold(await w.emailed());
    await w.hold(await w.emailed(), 'accountGone');
    const pressed = await w.emailed({ emailAuth: 'fail' });
    const scope = () => w.admin.as.query(api.supportErase.scope, { ticketId: pressed });
    expect(await scope()).toMatchObject({ others: null, othersNotOffered: false });
    // One that could be erased, behind the held ones in the address's order: now it says so.
    await w.emailed();
    expect(await scope()).toMatchObject({ others: null, othersNotOffered: true });
  });

  test('more than fifty held: the confirm says “50+”', async () => {
    const w = await world();
    for (let i = 0; i < 52; i++) await w.hold(await w.emailed(), i % 2 ? 'held' : 'accountGone');
    const pressed = await w.emailed();
    const scope = await w.admin.as.query(api.supportErase.scope, { ticketId: pressed });
    expect(scope?.othersKept).toEqual({ count: 50, capped: true });
  });
});

describe('the July clear passes a conversation kept for a legal reason by', () => {
  test('a full page of held ones before one to erase: that one goes, the held stay, counted once each', async () => {
    const w = await world();
    const held: Id<'supportTickets'>[] = [];
    for (let i = 0; i < CLEAR_PAGE; i++) {
      const id = await w.ticket({ status: 'resolved', resolvedAt: OLD + i });
      await w.hold(id, i % 2 ? 'held' : 'accountGone');
      held.push(id);
    }
    const free = await w.ticket({ status: 'resolved', resolvedAt: OLD + CLEAR_PAGE });
    let cursor: string | null = null;
    let legalHolds = 0;
    let erased = 0;
    for (;;) {
      const pass: Awaited<ReturnType<typeof clearPass>> = await w.t.run((ctx) =>
        clearPass(ctx, { now: NOW, cursor }),
      );
      legalHolds += pass.legalHolds;
      erased += pass.erased;
      if (!pass.more) break;
      cursor = pass.next;
    }
    expect({ legalHolds, erased }).toEqual({ legalHolds: CLEAR_PAGE, erased: 1 });
    const left = await w.tickets();
    expect(left.map((r) => r._id)).toEqual(held);
    expect(left.some((r) => r._id === free)).toBe(false);
  });

  test('an appeal that is also held is counted as a legal hold, not as a held appeal', async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.patch(w.skater.id, { status: 'banned' }));
    // Both standing appeals (an account question from a banned account); only the first is held.
    const both = await w.ticket({ status: 'resolved', resolvedAt: OLD, category: 'account' });
    await w.hold(both);
    const appeal = await w.ticket({ status: 'resolved', resolvedAt: OLD + 1, category: 'account' });
    const pass = await w.t.run((ctx) => clearPass(ctx, { now: NOW, cursor: null }));
    expect(pass).toMatchObject({ erased: 0, held: 1, legalHolds: 1, more: false });
    expect((await w.tickets()).map((r) => r._id)).toEqual([both, appeal]);
  });

  test('the cron reports it: kept for a legal hold, and hold records cleared', async () => {
    const w = await world();
    const id = await w.ticket({ status: 'resolved', resolvedAt: OLD });
    await w.hold(id);
    const lifted = await w.ticket();
    await w.hold(lifted, 'held', { liftedAt: legalHoldRecordCutoff(NOW) - 1 });
    const tick = await w.t.mutation(internal.supportClear.clear, { now: NOW });
    expect(tick).toMatchObject({ erased: 0, legalHolds: 1, holdRecords: 1 });
    expect('cronReport' in tick ? tick.cronReport?.counts : null).toMatchObject({
      legalHolds: 1,
      holdRecords: 1,
    });
    expect(CLEAR_SUPPORT_JOB).toBe('clear old support conversations');
  });

  test('the stray finish never takes a held ticket: the backstop throws and the run says why', async () => {
    const w = await world();
    const id = await w.ticket({ erasingAt: NOW - 2 * 60 * 60 * 1000 });
    await w.hold(id);
    await expect(w.t.run((ctx) => strayPass(ctx, NOW))).rejects.toThrow(LEGAL_HOLD_ERASE_ERROR);
    expect((await w.tickets()).map((r) => r._id)).toEqual([id]);
  });
});

describe('a lifted hold’s record', () => {
  test('is cleared six years after its lift, to the millisecond; one standing is never read', async () => {
    const w = await world();
    const cutoff = legalHoldRecordCutoff(NOW);
    const a = await w.ticket();
    const b = await w.ticket();
    const c = await w.ticket();
    const due = await w.hold(a, 'held', { liftedAt: cutoff - 1 });
    const kept = await w.hold(b, 'held', { liftedAt: cutoff });
    const standing = await w.hold(c);
    expect(await w.t.run((ctx) => purgeLiftedHolds(ctx, NOW))).toEqual({
      cleared: 1,
      more: false,
    });
    const left = (await w.records()).map((r) => r._id);
    expect(left).toEqual([kept, standing]);
    expect(left).not.toContain(due);
  });

  test('a page at a time', async () => {
    const w = await world();
    const page = LEGAL_HOLD_SETTINGS.purgePage;
    const id = await w.ticket();
    await w.t.run(async (ctx) => {
      for (let i = 0; i < page + 1; i++) {
        await ctx.db.insert('supportLegalHolds', {
          ticketId: id,
          origin: 'app',
          placedAt: 0,
          placedBy: w.admin.id,
          note: 'x',
          liftedAt: 1 + i,
          liftedBy: w.admin.id,
        });
      }
    });
    expect(await w.t.run((ctx) => purgeLiftedHolds(ctx, NOW))).toEqual({
      cleared: page,
      more: true,
    });
    expect(await w.t.run((ctx) => purgeLiftedHolds(ctx, NOW))).toEqual({
      cleared: 1,
      more: false,
    });
  });
});
