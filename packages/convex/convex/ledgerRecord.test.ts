/**
 * The Cost Ledger's record (B01-8f, D219, D227, D360–D363): every write, its refusals and its undo;
 * every read and its gate; a backdated price repricing exactly its days, with the receipt, the audit
 * row and the preview agreeing; a moderator refused every read and finding no ledger row in History;
 * and the reads at the design's bounds (500 invoices, 500 versions, 60 month rows) inside the
 * harness's transaction limits.
 *
 * Everything runs core's real money math: no stand-in for any core function.
 */

import { daysInLedgerMonth, LEDGER_NOTE_MAX } from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import {
  LEDGER_AMOUNT_INVALID,
  LEDGER_DAY_INVALID,
  LEDGER_DAY_TOO_FAR,
  LEDGER_INVOICE_ALREADY_DELETED,
  LEDGER_INVOICE_DELETED,
  LEDGER_INVOICE_GONE,
  LEDGER_LIMIT_INVALID,
  LEDGER_LIMIT_NEEDS_PERIOD,
  LEDGER_MONTH_AHEAD,
  LEDGER_MONTH_INVALID,
  LEDGER_MONTH_TOO_OLD,
  LEDGER_MONTHS_COVERED_INVALID,
  LEDGER_NOTE_TOO_LONG,
  LEDGER_NOTHING_CHANGED,
  LEDGER_NUMBER_TOO_LONG,
  LEDGER_OTHER_NAME_TOO_LONG,
  LEDGER_OTHER_NEEDS_NAME,
  LEDGER_OTHER_NEEDS_USE,
  LEDGER_PRICE_INVALID,
  LEDGER_RATE_GONE,
  LEDGER_RATE_WITHDRAWN_NOTE,
  LEDGER_REPRICE_ROW_CAP,
  LEDGER_REPRICE_TOO_FAR,
  LEDGER_SEED_MAX,
  LEDGER_SEED_TOO_MANY,
  LEDGER_TOO_MANY_VERSIONS,
} from './ledger';
import schema from './schema';

// ─── Fixtures ───────────────────────────────────────────────────────────────────────────────────

const modules = import.meta.glob('./**/*.*s');
type T = ReturnType<typeof convexTest>;

const DAY = 86_400_000;
/** Noon UTC, 15 November 2026: season 2026, its fifth month. */
const NOW = Date.UTC(2026, 10, 15, 12);
const NOV_1 = Date.UTC(2026, 10, 1);
const METERS = ['open-meteo', 'ors', 'resend', 'fly', 'r2'] as const;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

async function seed(t: T, subject: string, role: 'moderator' | 'admin', canEditLedger = false) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} name`,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: {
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
      },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
      ...(canEditLedger ? { canEditLedger: true } : {}),
    }),
  );
  return { as: t.withIdentity({ subject }), id };
}

async function world() {
  const t = convexTest(schema, modules);
  const holder = await seed(t, 'holder', 'admin', true);
  const admin = await seed(t, 'admin', 'admin');
  const mod = await seed(t, 'mod', 'moderator');
  return { t, holder, admin, mod };
}

const invoice = { provider: 'convex' as const, month: '2026-09', amountCents: 2_500 };
const flyPrice = (effectiveDay: number, priceMicros: number) => ({
  meter: 'fly' as const,
  kind: 'price' as const,
  effectiveDay,
  priceMicros,
});

/** One meter's month row, as the rollup would have written it. */
async function seedMonth(
  t: T,
  meter: (typeof METERS)[number],
  month: string,
  days: { day: number; quantity: number }[],
) {
  const total = days.reduce((s, d) => s + d.quantity, 0);
  const peak = days.reduce((m, d) => Math.max(m, d.quantity), 0);
  const peakDay = days.find((d) => d.quantity === peak)?.day;
  await t.run((ctx) =>
    ctx.db.insert('ledgerMonths', {
      month,
      meter,
      days,
      total,
      peak,
      ...(peakDay !== undefined ? { peakDay } : {}),
      computedAt: NOW - 1_000,
    }),
  );
}

const auditRows = (t: T) =>
  t.run((ctx) => ctx.db.query('moderationActions').order('asc').take(1_000));

const idOf = (row: { _id: Id<'moderationActions'> } | undefined) =>
  row?._id as Id<'moderationActions'>;

// ─── Gates ──────────────────────────────────────────────────────────────────────────────────────

describe('gates', () => {
  test('every read refuses a moderator — dollars never reach one', async () => {
    const { mod } = await world();
    await expect(mod.as.query(api.ledger.season, {})).rejects.toThrow();
    await expect(mod.as.query(api.ledger.totals, {})).rejects.toThrow();
    await expect(mod.as.query(api.ledger.rates, {})).rejects.toThrow();
    await expect(
      mod.as.query(api.ledger.history, { target: { kind: 'invoices' } }),
    ).rejects.toThrow();
    await expect(
      mod.as.query(api.ledger.repricePreview, { meter: 'fly', effectiveDay: NOV_1 }),
    ).rejects.toThrow();
  });

  test('every admin reads; an empty ledger reads as nothing recorded', async () => {
    const { admin } = await world();
    const season = await admin.as.query(api.ledger.season, {});
    expect(season.season).toBe(2026);
    expect(season.months).toHaveLength(12);
    expect(season.monthsSoFar).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
    expect(season.invoices).toEqual([]);
    expect(season.computedAt).toBeNull();
    expect(season.invoicesTruncated).toBe(false);
    expect(await admin.as.query(api.ledger.totals, {})).toEqual({
      season: 2026,
      totals: null,
      thisMonth: [],
      limits: [],
      metersThisMonth: [],
      computedAt: null,
      invoicesTruncated: false,
    });
    expect(await admin.as.query(api.ledger.rates, {})).toEqual({ prices: [], limits: [] });
    expect(await admin.as.query(api.ledger.history, { target: { kind: 'rates' } })).toEqual({
      lines: [],
      truncated: false,
    });
  });

  test('only a holder of ledger editing writes; an admin without it hears why', async () => {
    const { admin, mod, holder } = await world();
    const GRANT = 'Only an admin who has been given ledger editing can do this';
    await expect(admin.as.mutation(api.ledger.addInvoice, invoice)).rejects.toThrow(GRANT);
    await expect(admin.as.mutation(api.ledger.setRate, flyPrice(NOV_1, 1))).rejects.toThrow(GRANT);
    await expect(mod.as.mutation(api.ledger.addInvoice, invoice)).rejects.toThrow();
    const { invoiceId } = await holder.as.mutation(api.ledger.addInvoice, invoice);
    await expect(
      admin.as.mutation(api.ledger.changeInvoice, { invoiceId, ...invoice, amountCents: 1 }),
    ).rejects.toThrow(GRANT);
    await expect(admin.as.mutation(api.ledger.deleteInvoice, { invoiceId })).rejects.toThrow(GRANT);
    const { rateId } = await holder.as.mutation(api.ledger.setRate, flyPrice(NOV_1, 1));
    await expect(
      admin.as.mutation(api.ledger.setRateNote, { rateId, note: 'shared-cpu-1x' }),
    ).rejects.toThrow(GRANT);
    await expect(
      mod.as.mutation(api.ledger.setRateNote, { rateId, note: 'shared-cpu-1x' }),
    ).rejects.toThrow();
  });

  test('a moderator finds no ledger row in History; an admin finds them, authors named', async () => {
    const { holder, admin, mod } = await world();
    const { invoiceId } = await holder.as.mutation(api.ledger.addInvoice, invoice);
    const { rateId } = await holder.as.mutation(api.ledger.setRate, flyPrice(NOV_1, 3_200));
    await holder.as.mutation(api.ledger.setRateNote, { rateId, note: 'shared-cpu-1x' });
    const modFeed = await mod.as.query(api.moderation.listActions, {});
    expect(modFeed.filter((r) => /invoice|rate/.test(r.action))).toEqual([]);
    expect(
      await mod.as.query(api.moderation.listActions, {
        targetType: 'ledgerRate',
        targetId: rateId,
      }),
    ).toEqual([]);
    const modTarget = await mod.as.query(api.moderation.listActions, {
      targetType: 'ledgerInvoice',
      targetId: invoiceId,
    });
    expect(modTarget).toEqual([]);
    const adminFeed = await admin.as.query(api.moderation.listActions, {});
    expect(adminFeed.map((r) => r.action).sort()).toEqual(['add_invoice', 'note_rate', 'set_rate']);
    const lines = (await admin.as.query(api.ledger.history, { target: { kind: 'invoices' } }))
      .lines;
    expect(lines.map((l) => l.actor?.name)).toEqual(['holder name']);
  });
});

describe('a staffer’s decisions and the People page', () => {
  test('a moderator finds no ledger row among an admin’s decisions or stats; an admin does', async () => {
    const { holder, admin, mod } = await world();
    await holder.as.mutation(api.ledger.addInvoice, invoice);
    await holder.as.mutation(api.ledger.setRate, flyPrice(NOV_1, 3_200));
    const LEDGER = /invoice|_rate$/;
    const decisionsOf = async (viewer: typeof mod) =>
      ((await viewer.as.query(api.people.decisions, { userId: holder.id }))?.rows ?? []).map(
        (r) => r.action,
      );
    expect(await decisionsOf(mod)).toEqual([]);
    expect((await decisionsOf(admin)).sort()).toEqual(['add_invoice', 'set_rate']);
    const byActor = await mod.as.query(api.moderation.listActions, { actorId: holder.id });
    expect(byActor.filter((r) => LEDGER.test(r.action))).toEqual([]);
    const statsFor = (viewer: typeof mod) =>
      viewer.as.query(api.people.staffStats, { userId: holder.id, now: NOW });
    expect(JSON.stringify(await statsFor(mod))).not.toMatch(/invoice|set_rate/);
    expect(await statsFor(mod)).not.toEqual(await statsFor(admin));
  });
});

// ─── Invoices ───────────────────────────────────────────────────────────────────────────────────

describe('invoices', () => {
  test('an add stores the bill as typed, with its last month and one audit row', async () => {
    const { t, holder } = await world();
    const r = await holder.as.mutation(api.ledger.addInvoice, {
      provider: 'apple',
      month: '2026-11',
      monthsCovered: 12,
      amountCents: 9_900,
      number: '  INV-7  ',
      note: 'Developer Program',
      otherName: 'ignored off Other',
    });
    const doc = await t.run((ctx) => ctx.db.get(r.invoiceId));
    expect(doc).toMatchObject({
      provider: 'apple',
      month: '2026-11',
      monthsCovered: 12,
      lastMonth: '2027-10',
      amountCents: 9_900,
      number: 'INV-7',
      note: 'Developer Program',
      createdBy: holder.id,
      updatedBy: holder.id,
    });
    expect(doc?.otherName).toBeUndefined();
    const [row] = await auditRows(t);
    expect(row).toMatchObject({
      _id: r.actionId,
      action: 'add_invoice',
      targetType: 'ledgerInvoice',
      targetId: r.invoiceId,
      actorId: holder.id,
    });
    expect(row?.reason).not.toMatch(/99|\$/); // no amount in the reason (the metadata has it)
    expect(row?.metadata.next.amountCents).toBe(9_900);
  });

  test('an Other bill keeps its name and use, and lands in its own column', async () => {
    const { t, holder, admin } = await world();
    await holder.as.mutation(api.ledger.addInvoice, {
      provider: 'other',
      otherName: 'Domain',
      otherUse: 'running',
      month: '2026-10',
      amountCents: 1_200,
    });
    const season = await admin.as.query(api.ledger.season, {});
    expect(season.invoices[0]).toMatchObject({
      label: 'Domain',
      column: 'other:running:domain',
      use: 'running',
      monthsCovered: 1,
      createdBy: { name: 'holder name' },
    });
    expect(season.cells).toEqual([
      expect.objectContaining({
        column: 'other:running:domain',
        month: '2026-10',
        countedCents: 1_200,
      }),
    ]);
    // The feed names the bill, not "Other".
    expect((await auditRows(t))[0]?.reason).toBe('Added an invoice from Domain for 2026-10');
  });

  test.each([
    ['Other without a name', { provider: 'other', otherUse: 'tooling' }, LEDGER_OTHER_NEEDS_NAME],
    [
      'Other with a blank name',
      { provider: 'other', otherName: '  ', otherUse: 'tooling' },
      LEDGER_OTHER_NEEDS_NAME,
    ],
    ['Other without a use', { provider: 'other', otherName: 'X' }, LEDGER_OTHER_NEEDS_USE],
    [
      'Other with a long name',
      { provider: 'other', otherName: 'n'.repeat(61), otherUse: 'tooling' },
      LEDGER_OTHER_NAME_TOO_LONG,
    ],
    ['a month that is no month', { month: '2026-13' }, LEDGER_MONTH_INVALID],
    ['a month before the ledger', { month: '1999-12' }, LEDGER_MONTH_TOO_OLD],
    ['a month after this one', { month: '2026-12' }, LEDGER_MONTH_AHEAD],
    ['no cents', { amountCents: 0 }, LEDGER_AMOUNT_INVALID],
    ['a credit (a negative bill)', { amountCents: -2_500 }, LEDGER_AMOUNT_INVALID],
    ['too many cents', { amountCents: 10_000_001 }, LEDGER_AMOUNT_INVALID],
    ['part of a cent', { amountCents: 1.5 }, LEDGER_AMOUNT_INVALID],
    ['no months', { monthsCovered: 0 }, LEDGER_MONTHS_COVERED_INVALID],
    ['37 months', { monthsCovered: 37 }, LEDGER_MONTHS_COVERED_INVALID],
    ['half a month', { monthsCovered: 1.5 }, LEDGER_MONTHS_COVERED_INVALID],
    ['a long number', { number: 'n'.repeat(61) }, LEDGER_NUMBER_TOO_LONG],
    ['a long note', { note: 'n'.repeat(501) }, LEDGER_NOTE_TOO_LONG],
  ])('refused: %s', async (_name, change, sentence) => {
    const { t, holder } = await world();
    await expect(
      holder.as.mutation(api.ledger.addInvoice, { ...invoice, ...change } as never),
    ).rejects.toThrow(sentence);
    expect(await t.run((ctx) => ctx.db.query('ledgerInvoices').take(1))).toEqual([]);
    expect(await auditRows(t)).toEqual([]);
  });

  test('every bound is inclusive: one cent, $100,000, 36 months, this month, full caps', async () => {
    const { holder } = await world();
    for (const change of [
      { amountCents: 1 },
      { amountCents: 10_000_000 },
      { monthsCovered: 36 },
      { month: '2026-11' },
      { month: '2000-01' },
      { number: 'n'.repeat(60), note: 'n'.repeat(500) },
      { provider: 'other' as const, otherName: 'n'.repeat(60), otherUse: 'tooling' as const },
    ]) {
      await expect(
        holder.as.mutation(api.ledger.addInvoice, { ...invoice, ...change }),
      ).resolves.toBeDefined();
    }
  });

  test('two Other bills of one name keep their own uses: each counts under its own', async () => {
    const { holder, admin } = await world();
    const domain = { provider: 'other' as const, otherName: 'Domain', amountCents: 1_000 };
    await holder.as.mutation(api.ledger.addInvoice, {
      ...domain,
      otherUse: 'tooling',
      month: '2026-10',
    });
    await holder.as.mutation(api.ledger.addInvoice, {
      ...domain,
      otherUse: 'running',
      month: '2026-11',
    });
    const { totals } = await admin.as.query(api.ledger.season, {});
    expect(totals.byUse).toEqual({ running: 1_000, tooling: 1_000 });
    expect(totals.byGroup).toMatchObject({ hosting: 1_000, tooling: 1_000 });
    // The month-by-group split rides the same answer (and totals' too): sparse, one per counted group.
    expect(totals.byMonthGroup).toEqual([
      { month: '2026-10', group: 'tooling', cents: 1_000 },
      { month: '2026-11', group: 'hosting', cents: 1_000 },
    ]);
    const small = await admin.as.query(api.ledger.totals, {});
    expect(small.totals?.byMonthGroup).toEqual(totals.byMonthGroup);
  });

  test('a duplicate-looking bill is accepted, and two bills for one month add up', async () => {
    const { holder, admin } = await world();
    await holder.as.mutation(api.ledger.addInvoice, invoice);
    await holder.as.mutation(api.ledger.addInvoice, invoice);
    const season = await admin.as.query(api.ledger.season, {});
    expect(season.invoices).toHaveLength(2);
    expect(season.cells).toEqual([
      expect.objectContaining({ column: 'convex', month: '2026-09', invoicedCents: 5_000 }),
    ]);
  });

  test('a change keeps what it replaced; a change that changes nothing is refused', async () => {
    const { t, holder } = await world();
    const { invoiceId } = await holder.as.mutation(api.ledger.addInvoice, invoice);
    await expect(
      holder.as.mutation(api.ledger.changeInvoice, { invoiceId, ...invoice }),
    ).rejects.toThrow(LEDGER_NOTHING_CHANGED);
    // Text compared as stored: outer spaces are not a change.
    await holder.as.mutation(api.ledger.changeInvoice, { invoiceId, ...invoice, note: 'a' });
    await expect(
      holder.as.mutation(api.ledger.changeInvoice, { invoiceId, ...invoice, note: ' a ' }),
    ).rejects.toThrow(LEDGER_NOTHING_CHANGED);
    const r = await holder.as.mutation(api.ledger.changeInvoice, {
      invoiceId,
      ...invoice,
      amountCents: 3_000,
      monthsCovered: 3,
    });
    const doc = await t.run((ctx) => ctx.db.get(invoiceId));
    expect(doc).toMatchObject({ amountCents: 3_000, monthsCovered: 3, lastMonth: '2026-11' });
    expect(doc?.note).toBeUndefined();
    const row = await t.run((ctx) => ctx.db.get(r.actionId));
    expect(row?.metadata.prev).toMatchObject({ amountCents: 2_500, monthsCovered: 1, note: 'a' });
    expect(row?.metadata.next).toMatchObject({ amountCents: 3_000, monthsCovered: 3, note: null });
  });

  test('a delete is soft: the row stays, every read skips it, a second delete is refused', async () => {
    const { t, holder, admin } = await world();
    const { invoiceId } = await holder.as.mutation(api.ledger.addInvoice, invoice);
    await holder.as.mutation(api.ledger.deleteInvoice, { invoiceId });
    expect(await t.run((ctx) => ctx.db.get(invoiceId))).toMatchObject({
      deletedBy: holder.id,
      deletedAt: expect.any(Number),
    });
    expect((await admin.as.query(api.ledger.season, {})).invoices).toEqual([]);
    expect((await admin.as.query(api.ledger.totals, {})).totals).toBeNull();
    await expect(holder.as.mutation(api.ledger.deleteInvoice, { invoiceId })).rejects.toThrow(
      LEDGER_INVOICE_ALREADY_DELETED,
    );
    await expect(
      holder.as.mutation(api.ledger.changeInvoice, { invoiceId, ...invoice, amountCents: 1 }),
    ).rejects.toThrow(LEDGER_INVOICE_DELETED);
  });

  test('a write on an invoice that no longer exists is refused', async () => {
    const { t, holder } = await world();
    const { invoiceId } = await holder.as.mutation(api.ledger.addInvoice, invoice);
    await t.run((ctx) => ctx.db.delete(invoiceId));
    await expect(holder.as.mutation(api.ledger.deleteInvoice, { invoiceId })).rejects.toThrow(
      LEDGER_INVOICE_GONE,
    );
    await expect(
      holder.as.mutation(api.ledger.changeInvoice, { invoiceId, ...invoice, amountCents: 1 }),
    ).rejects.toThrow(LEDGER_INVOICE_GONE);
  });
});

// ─── Undo ───────────────────────────────────────────────────────────────────────────────────────

describe('undo', () => {
  test('an add undoes to a delete, and that undo to a restore', async () => {
    const { t, holder, admin } = await world();
    const { invoiceId, actionId } = await holder.as.mutation(api.ledger.addInvoice, invoice);
    await holder.as.mutation(api.undo.run, { actionId });
    expect((await t.run((ctx) => ctx.db.get(invoiceId)))?.deletedAt).toBeGreaterThanOrEqual(NOW);
    const rows = await auditRows(t);
    expect(rows.map((r) => r.action)).toEqual(['add_invoice', 'delete_invoice']);
    expect(rows[1]?.undoesActionId).toBe(actionId);
    await expect(holder.as.mutation(api.undo.run, { actionId })).rejects.toThrow(
      'already been undone',
    );
    // An admin without the grant is refused the undo.
    await expect(admin.as.mutation(api.undo.run, { actionId: idOf(rows[1]) })).rejects.toThrow();
    await holder.as.mutation(api.undo.run, { actionId: idOf(rows[1]) });
    expect((await t.run((ctx) => ctx.db.get(invoiceId)))?.deletedAt).toBeUndefined();
    expect((await auditRows(t)).map((r) => r.action)).toEqual([
      'add_invoice',
      'delete_invoice',
      'restore_invoice',
    ]);
  });

  test('a delete undoes to a restore, and a restore to a delete', async () => {
    const { t, holder } = await world();
    const { invoiceId } = await holder.as.mutation(api.ledger.addInvoice, invoice);
    const del = await holder.as.mutation(api.ledger.deleteInvoice, { invoiceId });
    await holder.as.mutation(api.undo.run, { actionId: del.actionId });
    const restore = (await auditRows(t)).at(-1);
    expect(restore).toMatchObject({ action: 'restore_invoice', undoesActionId: del.actionId });
    await holder.as.mutation(api.undo.run, { actionId: idOf(restore) });
    expect((await t.run((ctx) => ctx.db.get(invoiceId)))?.deletedAt).toBeGreaterThanOrEqual(NOW);
  });

  test('a change undoes to the fields it replaced, and its undo puts the change back', async () => {
    const { t, holder } = await world();
    const { invoiceId } = await holder.as.mutation(api.ledger.addInvoice, {
      provider: 'other',
      otherName: 'Domain',
      otherUse: 'running',
      month: '2026-10',
      amountCents: 1_200,
      number: 'A1',
    });
    const change = await holder.as.mutation(api.ledger.changeInvoice, {
      invoiceId,
      ...invoice,
      note: 'moved to Convex',
    });
    await holder.as.mutation(api.undo.run, { actionId: change.actionId });
    const back = await t.run((ctx) => ctx.db.get(invoiceId));
    expect(back).toMatchObject({
      provider: 'other',
      otherName: 'Domain',
      otherUse: 'running',
      month: '2026-10',
      amountCents: 1_200,
      number: 'A1',
    });
    expect(back?.note).toBeUndefined();
    const undo = (await auditRows(t)).at(-1);
    expect(undo).toMatchObject({ action: 'change_invoice', undoesActionId: change.actionId });
    await holder.as.mutation(api.undo.run, { actionId: idOf(undo) });
    expect(await t.run((ctx) => ctx.db.get(invoiceId))).toMatchObject({
      provider: 'convex',
      note: 'moved to Convex',
      amountCents: 2_500,
    });
  });

  test('a change row without what it replaced is never offered', async () => {
    const { t, holder } = await world();
    const { invoiceId } = await holder.as.mutation(api.ledger.addInvoice, invoice);
    const actionId = await t.run((ctx) =>
      ctx.db.insert('moderationActions', {
        actorId: holder.id,
        action: 'change_invoice',
        targetType: 'ledgerInvoice',
        targetId: invoiceId,
        reason: 'old',
        createdAt: NOW + 1,
      }),
    );
    await expect(holder.as.mutation(api.undo.run, { actionId })).rejects.toThrow(
      'nothing records what it replaced',
    );
  });

  test('a later write overtakes an earlier one: History offers only the newest', async () => {
    const { holder, admin } = await world();
    const { invoiceId } = await holder.as.mutation(api.ledger.addInvoice, invoice);
    await holder.as.mutation(api.ledger.changeInvoice, { invoiceId, ...invoice, amountCents: 1 });
    await holder.as.mutation(api.ledger.deleteInvoice, { invoiceId });
    const read = async (as: typeof holder.as) =>
      (await as.query(api.ledger.history, { target: { kind: 'invoice', invoiceId } })).lines;
    const lines = await read(holder.as);
    expect(lines.map((l) => [l.action, l.undoable])).toEqual([
      ['delete_invoice', true],
      ['change_invoice', false],
      ['add_invoice', false],
    ]);
    // An admin without the grant reads every line and its author, and is offered no undo.
    const adminLines = await read(admin.as);
    expect(adminLines.map((l) => l.undoable)).toEqual([false, false, false]);
    expect(adminLines.map((l) => l.actor?.name)).toEqual(Array(3).fill('holder name'));
    expect(adminLines[1]?.metadata).toMatchObject({ prev: { amountCents: 2_500 } });
    await expect(
      holder.as.mutation(api.undo.run, { actionId: lines[1]?.actionId as Id<'moderationActions'> }),
    ).rejects.toThrow('Something changed this since');
  });

  test('a rate version undoes by being withdrawn, and the estimate is what it was before', async () => {
    const { t, holder, admin } = await world();
    await seedMonth(t, 'fly', '2026-11', [
      { day: 2, quantity: 600_000 },
      { day: 9, quantity: 1_200_000 },
    ]);
    await holder.as.mutation(api.ledger.setRate, flyPrice(Date.UTC(2026, 6, 1), 10_000));
    const before = await admin.as.query(api.ledger.totals, {});
    const set = await holder.as.mutation(
      api.ledger.setRate,
      flyPrice(Date.UTC(2026, 10, 5), 50_000),
    );
    const during = await admin.as.query(api.ledger.totals, {});
    expect(during.totals?.countedCents).not.toBe(before.totals?.countedCents);
    await holder.as.mutation(api.undo.run, { actionId: set.actionId });
    expect(await admin.as.query(api.ledger.totals, {})).toEqual(before);
    expect((await t.run((ctx) => ctx.db.get(set.rateId)))?.withdrawnAt).toBeGreaterThanOrEqual(NOW);
    const withdraw = (await auditRows(t)).at(-1);
    expect(withdraw).toMatchObject({ action: 'withdraw_rate', undoesActionId: set.actionId });
    // The withdrawal records the same days the set repriced, the other way round.
    expect(set.repriced?.days).toBe(1);
    expect(withdraw?.metadata.repriced).toMatchObject({
      days: set.repriced?.days,
      beforeCents: set.repriced?.afterCents,
      afterCents: set.repriced?.beforeCents,
    });
    await expect(holder.as.mutation(api.undo.run, { actionId: idOf(withdraw) })).rejects.toThrow(
      'To put that price or limit back, set it again.',
    );
    expect((await admin.as.query(api.ledger.rates, {})).prices.map((p) => p.priceMicros)).toEqual([
      10_000,
    ]);
  });

  test('a limit version undoes too, recording no reprice', async () => {
    const { t, holder } = await world();
    const set = await holder.as.mutation(api.ledger.setRate, {
      meter: 'ors',
      kind: 'limit',
      effectiveDay: NOV_1,
      limitBase: 2_000,
      period: 'day',
    });
    await holder.as.mutation(api.undo.run, { actionId: set.actionId });
    const withdraw = (await auditRows(t)).at(-1);
    expect(withdraw?.metadata).toMatchObject({ kind: 'limit', repriced: null });
  });
});

// ─── Rates and limits ───────────────────────────────────────────────────────────────────────────

describe('rates and limits', () => {
  test.each([
    ['a day that is not a midnight', { effectiveDay: NOV_1 + 1 }, LEDGER_DAY_INVALID],
    ['a day before the ledger', { effectiveDay: Date.UTC(1999, 11, 31) }, LEDGER_DAY_INVALID],
    [
      'a day past a year ahead',
      { effectiveDay: Date.UTC(2026, 10, 15) + 366 * DAY },
      LEDGER_DAY_TOO_FAR,
    ],
    ['a negative price', { priceMicros: -1 }, LEDGER_PRICE_INVALID],
    ['part of a micro-dollar', { priceMicros: 0.5 }, LEDGER_PRICE_INVALID],
    ['a price over $10,000', { priceMicros: 10_000_000_001 }, LEDGER_PRICE_INVALID],
    ['no price', { priceMicros: undefined }, LEDGER_PRICE_INVALID],
    ['a long note', { note: 'n'.repeat(501) }, LEDGER_NOTE_TOO_LONG],
    ['a limit of nothing', { kind: 'limit', limitBase: 0, period: 'day' }, LEDGER_LIMIT_INVALID],
    ['a limit without a number', { kind: 'limit', period: 'day' }, LEDGER_LIMIT_INVALID],
    ['a limit without a period', { kind: 'limit', limitBase: 10 }, LEDGER_LIMIT_NEEDS_PERIOD],
  ])('refused: %s', async (_name, change, sentence) => {
    const { t, holder } = await world();
    await expect(
      holder.as.mutation(api.ledger.setRate, { ...flyPrice(NOV_1, 3_200), ...change } as never),
    ).rejects.toThrow(sentence);
    expect(await t.run((ctx) => ctx.db.query('ledgerRates').take(1))).toEqual([]);
  });

  test('bounds are inclusive: a free price, $10,000, a year ahead exactly', async () => {
    const { holder } = await world();
    for (const r of [
      flyPrice(NOV_1, 0),
      flyPrice(NOV_1, 10_000_000_000),
      flyPrice(Date.UTC(2026, 10, 15) + 365 * DAY, 1),
    ]) {
      await expect(holder.as.mutation(api.ledger.setRate, r)).resolves.toBeDefined();
    }
  });

  test('a change is a new version; the old one is never rewritten', async () => {
    const { t, holder, admin } = await world();
    const a = await holder.as.mutation(api.ledger.setRate, flyPrice(Date.UTC(2026, 6, 1), 3_200));
    const original = await t.run((ctx) => ctx.db.get(a.rateId));
    await holder.as.mutation(api.ledger.setRate, flyPrice(Date.UTC(2026, 9, 1), 4_000));
    // A scheduled change, and a stop after it (a stop keeps no number).
    await holder.as.mutation(api.ledger.setRate, flyPrice(Date.UTC(2027, 0, 1), 5_000));
    await holder.as.mutation(api.ledger.setRate, {
      meter: 'fly',
      kind: 'price',
      effectiveDay: Date.UTC(2027, 2, 1),
      stops: true,
      priceMicros: 9,
    });
    expect(await t.run((ctx) => ctx.db.get(a.rateId))).toEqual(original);
    expect(await t.run((ctx) => ctx.db.query('ledgerRates').take(10))).toHaveLength(4);
    const view = await admin.as.query(api.ledger.rates, {});
    // In force today (Oct's), and the two scheduled; the superseded July one is history only.
    expect(view.prices.map((p) => [p.priceMicros, p.stops])).toEqual([
      [4_000, false],
      [5_000, false],
      [null, true],
    ]);
    expect(view.prices[0]?.setBy.name).toBe('holder name');
    // With their photo.
    await t.run((ctx) => ctx.db.patch(holder.id, { profileImageUrl: 'https://img.test/holder' }));
    expect((await admin.as.query(api.ledger.rates, {})).prices[0]?.setBy.profileImageUrl).toBe(
      'https://img.test/holder',
    );
  });

  test('a limit carries its own period, and a free tier draws it only where typed', async () => {
    const { t, holder, admin } = await world();
    await seedMonth(t, 'open-meteo', '2026-11', [{ day: 3, quantity: 4_000 }]);
    await seedMonth(t, 'ors', '2026-11', [{ day: 3, quantity: 12 }]);
    const r = await holder.as.mutation(api.ledger.setRate, {
      meter: 'open-meteo',
      kind: 'limit',
      effectiveDay: Date.UTC(2026, 6, 1),
      limitBase: 100_000,
      period: 'day',
      priceMicros: 77,
    });
    expect(r.repriced).toBeNull();
    const doc = await t.run((ctx) => ctx.db.get(r.rateId));
    expect(doc).toMatchObject({ limitBase: 100_000, period: 'day', stops: false });
    expect(doc?.priceMicros).toBeUndefined();
    const tiers = (await admin.as.query(api.ledger.season, {})).freeTiers;
    expect(tiers.find((f) => f.meter === 'open-meteo')).toEqual({
      meter: 'open-meteo',
      month: '2026-11',
      total: 4_000,
      peak: 4_000,
      peakDay: 3,
      providerCount: null,
      limit: { limitBase: 100_000, period: 'day' },
    });
    expect(tiers.find((f) => f.meter === 'ors')?.limit).toBeNull();
    expect((await admin.as.query(api.ledger.rates, {})).limits).toHaveLength(1);
  });

  test('a version that says what is already in force changes nothing, and is refused', async () => {
    const { t, holder } = await world();
    const stop = { ...flyPrice(NOV_1, 0), stops: true };
    await expect(holder.as.mutation(api.ledger.setRate, stop)).rejects.toThrow(
      LEDGER_NOTHING_CHANGED,
    );
    await holder.as.mutation(api.ledger.setRate, flyPrice(NOV_1 - 10 * DAY, 7));
    for (const same of [
      flyPrice(NOV_1 - 10 * DAY, 7),
      flyPrice(NOV_1, 7),
      { ...flyPrice(NOV_1, 7), note: 'only a note' },
    ]) {
      await expect(holder.as.mutation(api.ledger.setRate, same)).rejects.toThrow(
        LEDGER_NOTHING_CHANGED,
      );
    }
    const limit = {
      meter: 'fly' as const,
      kind: 'limit' as const,
      effectiveDay: NOV_1,
      limitBase: 5,
      period: 'day' as const,
    };
    await holder.as.mutation(api.ledger.setRate, limit);
    await expect(holder.as.mutation(api.ledger.setRate, limit)).rejects.toThrow(
      LEDGER_NOTHING_CHANGED,
    );
    // The same number over another period, a new price, and a stop all change something.
    await holder.as.mutation(api.ledger.setRate, { ...limit, period: 'month' });
    await holder.as.mutation(api.ledger.setRate, flyPrice(NOV_1, 8));
    await holder.as.mutation(api.ledger.setRate, { ...stop, effectiveDay: NOV_1 + DAY });
    expect(await t.run((ctx) => ctx.db.query('ledgerRates').take(10))).toHaveLength(5);
  });

  test('a price never takes a limit (or another meter) as the version before it', async () => {
    const { t, holder } = await world();
    await holder.as.mutation(api.ledger.setRate, {
      meter: 'fly',
      kind: 'limit',
      effectiveDay: NOV_1 - DAY,
      limitBase: 5,
      period: 'month',
    });
    await holder.as.mutation(api.ledger.setRate, { ...flyPrice(NOV_1 - DAY, 9), meter: 'ors' });
    await holder.as.mutation(api.ledger.setRate, flyPrice(NOV_1, 1));
    const rows = await auditRows(t);
    expect(rows.at(-1)?.metadata).toMatchObject({ meter: 'fly', kind: 'price', before: null });
  });

  test('the ledger holds at most 500 versions, every meter and kind together', async () => {
    const { t, holder } = await world();
    await t.run(async (ctx) => {
      for (let i = 0; i < 499; i++) {
        await ctx.db.insert('ledgerRates', {
          meter: 'ors',
          kind: 'price',
          effectiveDay: Date.UTC(2026, 6, 1) + i * DAY,
          priceMicros: i,
          stops: false,
          setBy: holder.id,
          setAt: i,
        });
      }
    });
    await expect(
      holder.as.mutation(api.ledger.setRate, {
        meter: 'ors',
        kind: 'price',
        effectiveDay: NOV_1,
        priceMicros: 1,
      }),
    ).resolves.toBeDefined();
    // The 501st is refused on any meter: the bound is the table's, so no read of it is ever short.
    await expect(holder.as.mutation(api.ledger.setRate, flyPrice(NOV_1, 1))).rejects.toThrow(
      LEDGER_TOO_MANY_VERSIONS,
    );
  });
});

// ─── The reprice ────────────────────────────────────────────────────────────────────────────────

describe('a backdated price', () => {
  async function pricedFly() {
    const w = await world();
    // October: 3 days; November: 4. 60,000 ms is one machine-minute.
    await seedMonth(w.t, 'fly', '2026-10', [
      { day: 10, quantity: 600_000 },
      { day: 20, quantity: 1_200_000 },
      { day: 30, quantity: 300_000 },
    ]);
    await seedMonth(w.t, 'fly', '2026-11', [
      { day: 1, quantity: 600_000 },
      { day: 4, quantity: 600_000 },
      { day: 8, quantity: 1_800_000 },
      { day: 14, quantity: 60_000 },
    ]);
    // Another meter's rows inside the span never count.
    await seedMonth(w.t, 'ors', '2026-11', [{ day: 4, quantity: 99 }]);
    await w.holder.as.mutation(api.ledger.setRate, flyPrice(Date.UTC(2026, 6, 1), 10_000));
    return w;
  }

  test('reprices exactly the days from its start; the receipt, audit row and preview agree', async () => {
    const { t, holder, admin } = await pricedFly();
    const day = Date.UTC(2026, 9, 20);
    const preview = await admin.as.query(api.ledger.repricePreview, {
      meter: 'fly',
      effectiveDay: day,
      priceMicros: 20_000,
    });
    // Oct 20, Oct 30, Nov 1, Nov 4, Nov 8, Nov 14: six metered days, 76 machine-minutes.
    expect(preview).toMatchObject({
      meter: 'fly',
      days: 6,
      quantity: 4_560_000,
      from: day,
      to: Date.UTC(2026, 10, 14),
      months: ['2026-10', '2026-11'],
    });
    // The span's 76 minutes go from a cent a minute to two: 76 cents more. (Whether the cents cover
    // the span's days or the whole months it touches is core's to say; the difference is the same.)
    expect(preview.afterCents - preview.beforeCents).toBe(76);
    const set = await holder.as.mutation(api.ledger.setRate, flyPrice(day, 20_000));
    expect(set.repriced).toEqual({
      days: preview.days,
      beforeCents: preview.beforeCents,
      afterCents: preview.afterCents,
    });
    const row = await t.run((ctx) => ctx.db.get(set.actionId));
    expect(row?.metadata.repriced).toEqual({
      from: preview.from,
      to: preview.to,
      days: preview.days,
      quantity: preview.quantity,
      beforeCents: preview.beforeCents,
      afterCents: preview.afterCents,
      months: preview.months,
    });
    expect(row?.metadata.before).toMatchObject({ priceMicros: 10_000 });
    expect(row?.metadata).toMatchObject({ meter: 'fly', kind: 'price', effectiveDay: day });
    // And the season prices October's earlier day at the old price, the rest at the new.
    const oct = (await admin.as.query(api.ledger.season, {})).cells.find(
      (c) => c.month === '2026-10',
    );
    expect(oct?.estimateCents).toBe(10 + 25 * 2);
  });

  test('stops at the next version: a change backdated under a later one touches only its span', async () => {
    const { holder, admin } = await pricedFly();
    await holder.as.mutation(api.ledger.setRate, flyPrice(Date.UTC(2026, 10, 5), 30_000));
    const preview = await admin.as.query(api.ledger.repricePreview, {
      meter: 'fly',
      effectiveDay: Date.UTC(2026, 9, 25),
      priceMicros: 20_000,
    });
    // Oct 30, Nov 1, Nov 4 — not Nov 8 or 14, which the Nov 5 version prices.
    expect(preview).toMatchObject({ days: 3, to: Date.UTC(2026, 10, 4) });
  });

  test('a second version on the same day overrides the first, and says what it repriced', async () => {
    const { holder, admin } = await pricedFly();
    const day = Date.UTC(2026, 9, 20);
    await holder.as.mutation(api.ledger.setRate, flyPrice(day, 20_000));
    const preview = await admin.as.query(api.ledger.repricePreview, {
      meter: 'fly',
      effectiveDay: day,
      priceMicros: 30_000,
    });
    expect(preview.days).toBe(6);
    expect(preview.afterCents - preview.beforeCents).toBe(76);
    const set = await holder.as.mutation(api.ledger.setRate, flyPrice(day, 30_000));
    expect(set.repriced).toEqual({
      days: 6,
      beforeCents: preview.beforeCents,
      afterCents: preview.afterCents,
    });
  });

  test('reads only the months its span can touch', async () => {
    const { t, holder } = await world();
    // A version from 2012 bounds a 2010 change's span; the 600-odd rows after it are never read.
    await holder.as.mutation(api.ledger.setRate, flyPrice(Date.UTC(2012, 0, 1), 1));
    await t.run(async (ctx) => {
      for (let i = 0; i <= LEDGER_REPRICE_ROW_CAP; i++) {
        const month = `${2013 + Math.floor(i / 60)}-${String((Math.floor(i / 5) % 12) + 1).padStart(2, '0')}`;
        await ctx.db.insert('ledgerMonths', {
          month,
          meter: METERS[i % 5] as 'fly',
          days: [],
          total: 0,
          peak: 0,
          computedAt: 0,
        });
      }
    });
    await expect(
      holder.as.mutation(api.ledger.setRate, flyPrice(Date.UTC(2010, 0, 1), 1)),
    ).resolves.toBeDefined();
  });

  test('a change starting after today reprices nothing yet', async () => {
    const { holder, admin } = await pricedFly();
    const preview = await admin.as.query(api.ledger.repricePreview, {
      meter: 'fly',
      effectiveDay: Date.UTC(2026, 11, 1),
      priceMicros: 20_000,
    });
    expect(preview).toMatchObject({ days: 0, beforeCents: 0, afterCents: 0, months: [] });
    const set = await holder.as.mutation(api.ledger.setRate, flyPrice(Date.UTC(2026, 11, 1), 1));
    expect(set.repriced).toEqual({ days: 0, beforeCents: 0, afterCents: 0 });
  });

  test('the preview refuses a draft setRate would refuse, in its words', async () => {
    const { admin } = await world();
    await expect(
      admin.as.query(api.ledger.repricePreview, { meter: 'fly', effectiveDay: NOV_1 + 5 }),
    ).rejects.toThrow(LEDGER_DAY_INVALID);
    await expect(
      admin.as.query(api.ledger.repricePreview, {
        meter: 'fly',
        effectiveDay: NOV_1,
        priceMicros: -2,
      }),
    ).rejects.toThrow(LEDGER_PRICE_INVALID);
  });

  test('a reprice reaching past its read bound is refused, not priced from part of it', async () => {
    const { t, holder } = await world();
    await t.run(async (ctx) => {
      for (let i = 0; i <= LEDGER_REPRICE_ROW_CAP; i++) {
        const month = `${2010 + Math.floor(i / 60)}-${String((Math.floor(i / 5) % 12) + 1).padStart(2, '0')}`;
        await ctx.db.insert('ledgerMonths', {
          month,
          meter: METERS[i % 5] as 'fly',
          days: [],
          total: 0,
          peak: 0,
          computedAt: 0,
        });
      }
    });
    await expect(
      holder.as.mutation(api.ledger.setRate, flyPrice(Date.UTC(2010, 0, 1), 1)),
    ).rejects.toThrow(LEDGER_REPRICE_TOO_FAR);
    // A later start reads inside the bound.
    await expect(
      holder.as.mutation(api.ledger.setRate, flyPrice(Date.UTC(2015, 0, 1), 1)),
    ).resolves.toBeDefined();
  });
});

// ─── The season's reads ─────────────────────────────────────────────────────────────────────────

describe('season and totals', () => {
  test('an invoice replaces the estimate for its month; the estimate stays beside it', async () => {
    const { t, holder, admin } = await world();
    await seedMonth(t, 'fly', '2026-10', [{ day: 10, quantity: 6_000_000 }]); // 100 minutes
    await seedMonth(t, 'fly', '2026-11', [{ day: 2, quantity: 3_000_000 }]); // 50 minutes
    await holder.as.mutation(api.ledger.setRate, flyPrice(Date.UTC(2026, 6, 1), 10_000));
    await holder.as.mutation(api.ledger.addInvoice, {
      provider: 'fly',
      month: '2026-10',
      amountCents: 120,
    });
    const s = await admin.as.query(api.ledger.season, {});
    const oct = s.cells.find((c) => c.month === '2026-10');
    const nov = s.cells.find((c) => c.month === '2026-11');
    expect(oct).toMatchObject({
      invoicedCents: 120,
      estimateCents: 100,
      counted: 'invoice',
      countedCents: 120,
    });
    expect(nov).toMatchObject({ invoicedCents: null, estimateCents: 50, counted: 'estimate' });
    expect(s.totals).toMatchObject({ countedCents: 170, invoicedCents: 120, estimatedCents: 50 });
    expect(s.meterMonths.map((m) => m.month)).toEqual(['2026-10', '2026-11']);
    expect(s.computedAt).toBe(NOW - 1_000);
    const totals = await admin.as.query(api.ledger.totals, {});
    expect(totals.totals).toEqual(s.totals);
    expect(totals.thisMonth).toEqual([nov]);
    expect(totals.computedAt).toBe(NOW - 1_000);
  });

  test("totals carries today's typed limits and this month's meters, none where untyped", async () => {
    const { t, holder, admin } = await world();
    await seedMonth(t, 'ors', '2026-10', [{ day: 3, quantity: 40 }]);
    await seedMonth(t, 'ors', '2026-11', [
      { day: 2, quantity: 12 },
      { day: 9, quantity: 31 },
    ]);
    const orsLimit = { meter: 'ors' as const, kind: 'limit' as const, period: 'day' as const };
    await holder.as.mutation(api.ledger.setRate, {
      ...orsLimit,
      effectiveDay: NOV_1,
      limitBase: 2_000,
    });
    // A later one scheduled: today's stays the one in force.
    await holder.as.mutation(api.ledger.setRate, {
      ...orsLimit,
      effectiveDay: Date.UTC(2026, 11, 1),
      limitBase: 500,
    });
    const r2 = await holder.as.mutation(api.ledger.setRate, {
      meter: 'r2',
      kind: 'limit',
      effectiveDay: NOV_1,
      limitBase: 10_000_000_000,
      period: 'stored',
    });
    const totals = await admin.as.query(api.ledger.totals, {});
    expect(totals.limits).toEqual([
      { meter: 'ors', limitBase: 2_000, period: 'day' },
      { meter: 'r2', limitBase: 10_000_000_000, period: 'stored' },
    ]);
    expect(totals.metersThisMonth).toEqual([
      { meter: 'ors', month: '2026-11', total: 43, peak: 31, peakDay: 9 },
    ]);
    // A withdrawn limit draws none; a limit is no dollar, so the totals stay empty.
    await holder.as.mutation(api.undo.run, { actionId: r2.actionId });
    const after = await admin.as.query(api.ledger.totals, {});
    expect(after.limits.map((l) => l.meter)).toEqual(['ors']);
    expect(after.totals).toBeNull();
    // Another season's read has no current month to carry.
    expect((await admin.as.query(api.ledger.totals, { season: 2025 })).metersThisMonth).toEqual([]);
  });

  test('a bill covering months spreads across them; one outside the season stays out', async () => {
    const { holder, admin } = await world();
    await holder.as.mutation(api.ledger.addInvoice, {
      provider: 'zed',
      month: '2026-05',
      monthsCovered: 3,
      amountCents: 300,
    });
    await holder.as.mutation(api.ledger.addInvoice, {
      provider: 'claude',
      month: '2025-01',
      amountCents: 1,
    });
    const s = await admin.as.query(api.ledger.season, {});
    expect(s.cells).toEqual([
      expect.objectContaining({ column: 'zed', month: '2026-07', countedCents: 100 }),
    ]);
    expect(s.invoices.map((i) => i.label)).toEqual(['Zed']);
    // The season before sees its two months of it, and the Claude bill is in neither.
    const prev = await admin.as.query(api.ledger.season, { season: 2025 });
    expect(prev.cells.map((c) => c.month).sort()).toEqual(['2026-05', '2026-06']);
    expect(prev.monthsSoFar).toHaveLength(12);
  });

  test('invoices read newest month first, then newest entered', async () => {
    const { holder, admin } = await world();
    await holder.as.mutation(api.ledger.addInvoice, { ...invoice, month: '2026-08' });
    await holder.as.mutation(api.ledger.addInvoice, { ...invoice, month: '2026-10' });
    vi.setSystemTime(NOW + 60_000);
    await holder.as.mutation(api.ledger.addInvoice, { ...invoice, month: '2026-08', number: 'B' });
    const s = await admin.as.query(api.ledger.season, {});
    expect(s.invoices.map((i) => [i.month, i.number])).toEqual([
      ['2026-10', null],
      ['2026-08', 'B'],
      ['2026-08', null],
    ]);
  });

  test('a nonsense season falls back to this one', async () => {
    const { admin } = await world();
    expect((await admin.as.query(api.ledger.season, { season: 1.5 })).season).toBe(2026);
  });

  test('at the bounds — 500 invoices, 500 versions, 60 month rows — inside the limits', async () => {
    const { t, holder, admin } = await world();
    await t.run(async (ctx) => {
      for (let i = 0; i < 500; i++) {
        const month = `2026-${String(7 + (i % 5)).padStart(2, '0')}`;
        await ctx.db.insert('ledgerInvoices', {
          provider: 'convex',
          month,
          monthsCovered: 1,
          lastMonth: month,
          amountCents: 100,
          note: 'n'.repeat(500),
          number: 'n'.repeat(60),
          createdBy: holder.id,
          createdAt: i,
          updatedBy: holder.id,
          updatedAt: i,
        });
        await ctx.db.insert('ledgerRates', {
          meter: METERS[i % 5] as 'fly',
          kind: i % 2 === 0 ? 'price' : 'limit',
          effectiveDay: Date.UTC(2026, 6, 1) + (i % 100) * DAY,
          ...(i % 2 === 0 ? { priceMicros: 1_000 } : { limitBase: 1_000, period: 'day' as const }),
          stops: false,
          note: 'n'.repeat(500),
          setBy: holder.id,
          setAt: i,
        });
      }
      for (let k = 0; k < 12; k++) {
        const month = `${2026 + Math.floor((6 + k) / 12)}-${String(((6 + k) % 12) + 1).padStart(2, '0')}`;
        for (const meter of METERS) {
          await ctx.db.insert('ledgerMonths', {
            month,
            meter,
            days: Array.from({ length: daysInLedgerMonth(month) }, (_, d) => ({
              day: d + 1,
              quantity: 1_000_000,
            })),
            total: 31_000_000,
            peak: 1_000_000,
            peakDay: 1,
            computedAt: 1,
          });
        }
      }
    });
    const s = await admin.as.query(api.ledger.season, {});
    expect(s.invoices).toHaveLength(500);
    expect(s.invoicesTruncated).toBe(false);
    expect(s.meterMonths).toHaveLength(60);
    const totals = await admin.as.query(api.ledger.totals, {});
    expect(totals.totals?.countedCents).toBeGreaterThan(0);
    expect(totals.invoicesTruncated).toBe(false);
    expect((await admin.as.query(api.ledger.rates, {})).prices.length).toBeGreaterThan(0);
    // The table's bound: a 501st version is refused, so the reads' 500 is the whole table.
    await expect(holder.as.mutation(api.ledger.setRate, flyPrice(NOV_1, 1))).rejects.toThrow(
      LEDGER_TOO_MANY_VERSIONS,
    );
    // A 501st invoice (even a deleted one) leaves some out: both reads say the totals may be short.
    await t.run((ctx) =>
      ctx.db.insert('ledgerInvoices', {
        provider: 'convex',
        month: '2026-08',
        monthsCovered: 1,
        lastMonth: '2026-08',
        amountCents: 100,
        createdBy: holder.id,
        createdAt: 501,
        updatedBy: holder.id,
        updatedAt: 501,
        deletedBy: holder.id,
        deletedAt: 502,
      }),
    );
    const over = await admin.as.query(api.ledger.season, {});
    expect(over.invoicesTruncated).toBe(true);
    expect(over.invoices.length).toBeLessThanOrEqual(500);
    expect((await admin.as.query(api.ledger.totals, {})).invoicesTruncated).toBe(true);
  });

  test('a history at its bound: 500 lines read, the rest left out and said so', async () => {
    const { t, holder, admin } = await world();
    const { invoiceId } = await holder.as.mutation(api.ledger.addInvoice, invoice);
    await t.run(async (ctx) => {
      for (let i = 0; i < 500; i++) {
        await ctx.db.insert('moderationActions', {
          actorId: holder.id,
          action: 'change_invoice',
          targetType: 'ledgerInvoice',
          targetId: invoiceId,
          reason: 'Changed an invoice',
          metadata: { prev: {}, next: {}, filler: 'n'.repeat(400) },
          createdAt: NOW + i,
        });
      }
    });
    const h = await holder.as.query(api.ledger.history, {
      target: { kind: 'invoice', invoiceId },
    });
    expect(h.lines).toHaveLength(500);
    expect(h.truncated).toBe(true);
    expect(h.lines.filter((l) => l.undoable)).toHaveLength(1);
    const all = await holder.as.query(api.ledger.history, { target: { kind: 'invoices' } });
    expect(all.lines).toHaveLength(500);
    expect(all.truncated).toBe(true);
    expect((await admin.as.query(api.ledger.history, { target: { kind: 'rates' } })).lines).toEqual(
      [],
    );
  });

  test('a type-wide history keeps its newest 500 lines, whichever invoices they are on', async () => {
    const { t, holder } = await world();
    await t.run(async (ctx) => {
      for (let i = 0; i < 600; i++) {
        await ctx.db.insert('moderationActions', {
          actorId: holder.id,
          action: 'change_invoice',
          targetType: 'ledgerInvoice',
          // Target order is not time order: the newest rows sit on the lowest-sorting targets.
          targetId: `inv${String(599 - i).padStart(3, '0')}`,
          reason: 'Changed an invoice',
          metadata: { prev: {}, next: {} },
          createdAt: NOW + 1 + i,
        });
      }
    });
    const all = await holder.as.query(api.ledger.history, { target: { kind: 'invoices' } });
    expect(all.truncated).toBe(true);
    expect(all.lines).toHaveLength(500);
    expect(all.lines[0]?.at).toBe(NOW + 600);
    expect(all.lines.at(-1)?.at).toBe(NOW + 101);
  });

  test('a rate history keeps only its own meter and kind', async () => {
    const { holder, admin } = await world();
    await holder.as.mutation(api.ledger.setRate, flyPrice(NOV_1, 1));
    await holder.as.mutation(api.ledger.setRate, {
      meter: 'fly',
      kind: 'limit',
      effectiveDay: NOV_1,
      limitBase: 5,
      period: 'month',
    });
    await holder.as.mutation(api.ledger.setRate, { ...flyPrice(NOV_1, 2), meter: 'ors' });
    const h = await holder.as.query(api.ledger.history, {
      target: { kind: 'rate', meter: 'fly', rateKind: 'price' },
    });
    expect(h.lines.map((l) => [l.action, l.metadata.meter, l.metadata.kind])).toEqual([
      ['set_rate', 'fly', 'price'],
    ]);
    expect(h.lines[0]?.undoable).toBe(true);
    const all = await admin.as.query(api.ledger.history, { target: { kind: 'rates' } });
    expect(all.lines).toHaveLength(3);
  });
});

// ─── The seed ───────────────────────────────────────────────────────────────────────────────────

describe('seedRates', () => {
  test('nothing exists until a number is typed; the seed writes only its arguments, as the founder', async () => {
    const { t, holder } = await world();
    expect(await t.run((ctx) => ctx.db.query('ledgerRates').take(1))).toEqual([]);
    const out = await t.mutation(internal.ledger.seedRates, {
      username: '@holder',
      rates: [
        flyPrice(Date.UTC(2026, 6, 1), 3_200),
        {
          meter: 'r2',
          kind: 'limit',
          effectiveDay: Date.UTC(2026, 6, 1),
          limitBase: 10_000_000_000,
          period: 'stored',
        },
      ],
    });
    expect(out).toEqual({ seeded: 2 });
    const rows = await t.run((ctx) => ctx.db.query('ledgerRates').take(10));
    expect(rows.map((r) => [r.meter, r.priceMicros ?? r.limitBase, r.setBy])).toEqual([
      ['fly', 3_200, holder.id],
      ['r2', 10_000_000_000, holder.id],
    ]);
    expect((await auditRows(t)).map((r) => [r.action, r.actorId])).toEqual([
      ['set_rate', holder.id],
      ['set_rate', holder.id],
    ]);
  });

  test('refused for someone who can’t edit the ledger, for an unknown handle, and past 10', async () => {
    const { t } = await world();
    await expect(
      t.mutation(internal.ledger.seedRates, { username: 'admin', rates: [flyPrice(NOV_1, 1)] }),
    ).rejects.toThrow('give them ledger editing first');
    await expect(
      t.mutation(internal.ledger.seedRates, { username: 'nobody', rates: [] }),
    ).rejects.toThrow('No profile has the handle nobody');
    await expect(
      t.mutation(internal.ledger.seedRates, {
        username: 'holder',
        rates: Array.from({ length: LEDGER_SEED_MAX + 1 }, () => flyPrice(NOV_1, 1)),
      }),
    ).rejects.toThrow(LEDGER_SEED_TOO_MANY);
    // A refused version refuses the whole seed.
    await expect(
      t.mutation(internal.ledger.seedRates, {
        username: 'holder',
        rates: [flyPrice(NOV_1, 1), flyPrice(NOV_1 + 1, 1)],
      }),
    ).rejects.toThrow(LEDGER_DAY_INVALID);
    expect(await t.run((ctx) => ctx.db.query('ledgerRates').take(1))).toEqual([]);
  });

  test('a full seed at the bounds — 490 versions and 600 month rows there — fits one transaction', async () => {
    const { t, holder } = await world();
    await t.run(async (ctx) => {
      for (let i = 0; i < 500 - LEDGER_SEED_MAX; i++) {
        await ctx.db.insert('ledgerRates', {
          meter: METERS[i % 5] as 'fly',
          kind: 'limit',
          effectiveDay: Date.UTC(2016, 0, 1) + i * DAY,
          limitBase: 1_000,
          period: 'day',
          stops: false,
          note: 'n'.repeat(500),
          setBy: holder.id,
          setAt: i,
        });
      }
      // Ten years of five meters, every day metered: the reprice's whole read bound.
      for (let k = 0; k < 120; k++) {
        const month = `${2016 + Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}`;
        for (const meter of METERS) {
          await ctx.db.insert('ledgerMonths', {
            month,
            meter,
            days: Array.from({ length: daysInLedgerMonth(month) }, (_, d) => ({
              day: d + 1,
              quantity: 1_000_000,
            })),
            total: 31_000_000,
            peak: 1_000_000,
            peakDay: 1,
            computedAt: 1,
          });
        }
      }
    });
    // Each backdated price reads the whole table and every month row from 2017 on (≤ 600).
    const out = await t.mutation(internal.ledger.seedRates, {
      username: 'holder',
      rates: Array.from({ length: LEDGER_SEED_MAX }, (_, i) => ({
        ...flyPrice(Date.UTC(2017, 0, 1) + i * DAY, 1_000 + i),
      })),
    });
    expect(out).toEqual({ seeded: LEDGER_SEED_MAX });
  });
});

// ─── A version's note ───────────────────────────────────────────────────────────────────────────

describe('a version’s note, changed in place (Ma139)', () => {
  test('only the note changes: no new version, the rest of the row as it was, one audit row', async () => {
    const { t, holder, admin } = await world();
    const set = await holder.as.mutation(api.ledger.setRate, {
      ...flyPrice(NOV_1, 3_200),
      note: 'shared-cpu-1x',
    });
    const before = await t.run((ctx) => ctx.db.get(set.rateId));
    // A minute on, so a write that restamped the version (its `setAt`) would show.
    vi.setSystemTime(NOW + 60_000);
    const out = await holder.as.mutation(api.ledger.setRateNote, {
      rateId: set.rateId,
      note: '  performance-1x from the 5th  ',
    });
    expect(out.rateId).toBe(set.rateId);
    const after = await t.run((ctx) => ctx.db.get(set.rateId));
    // Trimmed, and everything else — price, period, stop, day, setAt, author — untouched.
    expect(after).toEqual({ ...before, note: 'performance-1x from the 5th' });
    expect(await t.run((ctx) => ctx.db.query('ledgerRates').collect())).toHaveLength(1);
    const row = await t.run((ctx) => ctx.db.get(out.actionId));
    expect(row).toMatchObject({
      action: 'note_rate',
      targetType: 'ledgerRate',
      targetId: set.rateId,
      actorId: holder.id,
    });
    expect(row?.metadata).toEqual({
      meter: 'fly',
      kind: 'price',
      effectiveDay: NOV_1,
      prev: 'shared-cpu-1x',
      next: 'performance-1x from the 5th',
    });
    expect((await auditRows(t)).map((r) => r.action)).toEqual(['set_rate', 'note_rate']);
    expect((await admin.as.query(api.ledger.rates, {})).prices[0]?.note).toBe(
      'performance-1x from the 5th',
    );
    // The rate's own history reads it, under its meter and kind.
    const lines = (
      await admin.as.query(api.ledger.history, {
        target: { kind: 'rate', meter: 'fly', rateKind: 'price' },
      })
    ).lines;
    expect(lines.map((l) => l.action)).toEqual(['note_rate', 'set_rate']);
  });

  test('an empty note clears it, a limit’s note changes too, and a first note has no prev', async () => {
    const { t, holder } = await world();
    const limit = await holder.as.mutation(api.ledger.setRate, {
      meter: 'ors',
      kind: 'limit',
      effectiveDay: NOV_1,
      limitBase: 2_000,
      period: 'day',
    });
    const first = await holder.as.mutation(api.ledger.setRateNote, {
      rateId: limit.rateId,
      note: 'from the dashboard',
    });
    expect((await t.run((ctx) => ctx.db.get(first.actionId)))?.metadata).toMatchObject({
      kind: 'limit',
      prev: null,
      next: 'from the dashboard',
    });
    const cleared = await holder.as.mutation(api.ledger.setRateNote, {
      rateId: limit.rateId,
      note: '   ',
    });
    expect((await t.run((ctx) => ctx.db.get(limit.rateId)))?.note).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(cleared.actionId)))?.metadata).toMatchObject({
      prev: 'from the dashboard',
      next: null,
    });
    // Absent clears as empty does — and with nothing there, it changes nothing.
    await expect(
      holder.as.mutation(api.ledger.setRateNote, { rateId: limit.rateId }),
    ).rejects.toThrow(LEDGER_NOTHING_CHANGED);
  });

  test('refused: a version gone, a version taken back, a note too long, the note it already has', async () => {
    const { t, holder } = await world();
    const set = await holder.as.mutation(api.ledger.setRate, {
      ...flyPrice(NOV_1, 3_200),
      note: 'shared-cpu-1x',
    });
    await expect(
      holder.as.mutation(api.ledger.setRateNote, { rateId: set.rateId, note: ' shared-cpu-1x ' }),
    ).rejects.toThrow(LEDGER_NOTHING_CHANGED);
    await expect(
      holder.as.mutation(api.ledger.setRateNote, {
        rateId: set.rateId,
        note: 'x'.repeat(LEDGER_NOTE_MAX + 1),
      }),
    ).rejects.toThrow(LEDGER_NOTE_TOO_LONG);
    // The cap is inclusive.
    await holder.as.mutation(api.ledger.setRateNote, {
      rateId: set.rateId,
      note: 'x'.repeat(LEDGER_NOTE_MAX),
    });
    // A version taken back by its set's undo.
    const taken = await holder.as.mutation(api.ledger.setRate, flyPrice(NOV_1 + DAY, 4_000));
    await holder.as.mutation(api.undo.run, { actionId: taken.actionId });
    await expect(
      holder.as.mutation(api.ledger.setRateNote, { rateId: taken.rateId, note: 'late' }),
    ).rejects.toThrow(LEDGER_RATE_WITHDRAWN_NOTE);
    await t.run((ctx) => ctx.db.delete(set.rateId));
    await expect(
      holder.as.mutation(api.ledger.setRateNote, { rateId: set.rateId, note: 'late' }),
    ).rejects.toThrow(LEDGER_RATE_GONE);
    // Every refusal wrote nothing.
    expect((await auditRows(t)).map((r) => r.action)).toEqual([
      'set_rate',
      'note_rate',
      'set_rate',
      'withdraw_rate',
    ]);
  });

  test('its undo puts the note it replaced back, and that undo’s undo puts the new one back', async () => {
    const { t, holder } = await world();
    const set = await holder.as.mutation(api.ledger.setRate, {
      ...flyPrice(NOV_1, 3_200),
      note: 'shared-cpu-1x',
    });
    const edit = await holder.as.mutation(api.ledger.setRateNote, {
      rateId: set.rateId,
      note: 'performance-1x',
    });
    await holder.as.mutation(api.undo.run, { actionId: edit.actionId });
    expect((await t.run((ctx) => ctx.db.get(set.rateId)))?.note).toBe('shared-cpu-1x');
    const undo = (await auditRows(t)).at(-1);
    expect(undo).toMatchObject({
      action: 'note_rate',
      undoesActionId: edit.actionId,
      metadata: { prev: 'performance-1x', next: 'shared-cpu-1x' },
    });
    await holder.as.mutation(api.undo.run, { actionId: idOf(undo) });
    expect((await t.run((ctx) => ctx.db.get(set.rateId)))?.note).toBe('performance-1x');
  });

  test('the undo of a first note clears it again', async () => {
    const { t, holder } = await world();
    const set = await holder.as.mutation(api.ledger.setRate, flyPrice(NOV_1, 3_200));
    const edit = await holder.as.mutation(api.ledger.setRateNote, {
      rateId: set.rateId,
      note: 'shared-cpu-1x',
    });
    await holder.as.mutation(api.undo.run, { actionId: edit.actionId });
    expect((await t.run((ctx) => ctx.db.get(set.rateId)))?.note).toBeUndefined();
  });

  test('a note row without what it replaced is never offered', async () => {
    const { t, holder } = await world();
    const set = await holder.as.mutation(api.ledger.setRate, flyPrice(NOV_1, 3_200));
    const actionId = await t.run((ctx) =>
      ctx.db.insert('moderationActions', {
        actorId: holder.id,
        action: 'note_rate',
        targetType: 'ledgerRate',
        targetId: set.rateId,
        reason: 'old',
        createdAt: NOW + 1,
      }),
    );
    await expect(holder.as.mutation(api.undo.run, { actionId })).rejects.toThrow(
      'nothing records what it replaced',
    );
  });

  test('a note changed after a set overtakes the set’s undo: the version is no longer withdrawn from History', async () => {
    const { t, holder } = await world();
    const set = await holder.as.mutation(api.ledger.setRate, flyPrice(NOV_1, 3_200));
    const edit = await holder.as.mutation(api.ledger.setRateNote, {
      rateId: set.rateId,
      note: 'shared-cpu-1x',
    });
    const lines = async () =>
      (
        await holder.as.query(api.ledger.history, {
          target: { kind: 'rate', meter: 'fly', rateKind: 'price' },
        })
      ).lines.map((l) => [l.action, l.undoable]);
    // The engine's later-row rule: the note is the version's newest row, so only it is offered.
    expect(await lines()).toEqual([
      ['note_rate', true],
      ['set_rate', false],
    ]);
    await expect(holder.as.mutation(api.undo.run, { actionId: set.actionId })).rejects.toThrow(
      'Something changed this since',
    );
    // Undoing the note writes a newer row on the version still: the set stays overtaken.
    await holder.as.mutation(api.undo.run, { actionId: edit.actionId });
    expect(await lines()).toEqual([
      ['note_rate', true],
      ['note_rate', false],
      ['set_rate', false],
    ]);
    expect((await t.run((ctx) => ctx.db.get(set.rateId)))?.withdrawnAt).toBeUndefined();
  });

  /** A priced, limited, metered ledger: what every money read answers. */
  async function pricedLedger() {
    const w = await world();
    await seedMonth(w.t, 'fly', '2026-10', [
      { day: 10, quantity: 600_000 },
      { day: 20, quantity: 1_200_000 },
    ]);
    await seedMonth(w.t, 'fly', '2026-11', [
      { day: 1, quantity: 600_000 },
      { day: 8, quantity: 1_800_000 },
    ]);
    await seedMonth(w.t, 'ors', '2026-11', [{ day: 4, quantity: 99 }]);
    await w.holder.as.mutation(api.ledger.addInvoice, invoice);
    const early = await w.holder.as.mutation(api.ledger.setRate, {
      ...flyPrice(Date.UTC(2026, 6, 1), 10_000),
      note: 'shared-cpu-1x',
    });
    const later = await w.holder.as.mutation(api.ledger.setRate, flyPrice(NOV_1, 20_000));
    const limit = await w.holder.as.mutation(api.ledger.setRate, {
      meter: 'ors',
      kind: 'limit',
      effectiveDay: NOV_1,
      limitBase: 2_000,
      period: 'day',
    });
    const money = async () => ({
      totals: await w.admin.as.query(api.ledger.totals, {}),
      season: await w.admin.as.query(api.ledger.season, {}),
      lastSeason: await w.admin.as.query(api.ledger.season, { season: 2025 }),
      preview: await w.admin.as.query(api.ledger.repricePreview, {
        meter: 'fly',
        effectiveDay: Date.UTC(2026, 9, 15),
        priceMicros: 30_000,
      }),
    });
    return { ...w, rateIds: [early.rateId, later.rateId, limit.rateId], money };
  }

  test('money is untouched: totals, the season and a reprice preview answer exactly as before', async () => {
    const { holder, rateIds, money } = await pricedLedger();
    const before = await money();
    expect(before.totals.totals?.countedCents).toBeGreaterThan(0);
    for (const rateId of rateIds) {
      await holder.as.mutation(api.ledger.setRateNote, { rateId, note: 'a note, changed' });
    }
    expect(await money()).toEqual(before);
  });

  test('for any notes, in any order, the money reads never move', async () => {
    const { holder, rateIds, money } = await pricedLedger();
    const before = await money();
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            which: fc.integer({ min: 0, max: rateIds.length - 1 }),
            note: fc.option(fc.string({ maxLength: LEDGER_NOTE_MAX + 20 }), { nil: undefined }),
          }),
          { minLength: 1, maxLength: 4 },
        ),
        async (edits) => {
          for (const { which, note } of edits) {
            // A refusal (nothing changed, too long) is fine: it must leave the money alone too.
            await holder.as
              .mutation(api.ledger.setRateNote, {
                rateId: rateIds[which] as Id<'ledgerRates'>,
                ...(note !== undefined ? { note } : {}),
              })
              .catch(() => undefined);
          }
          expect(await money()).toEqual(before);
        },
      ),
      { numRuns: 25 },
    );
  });
});
