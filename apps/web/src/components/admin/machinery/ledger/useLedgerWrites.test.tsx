import type { Id } from '@skating/convex/dataModel';
import { renderHook } from '@testing-library/react';
import { ConvexError } from 'convex/values';
import { describe, expect, test, vi } from 'vitest';

import { createToastManager } from '@/components/kit/toast';

import type { LedgerInvoiceDraft, LedgerRateDraft } from './ledgerTypes';
import { type LedgerServer, useLedgerWrites } from './useLedgerWrites';

const INVOICE: LedgerInvoiceDraft = { provider: 'convex', month: '2026-09', amountCents: 2_500 };
const SUBJECT = { label: 'Convex', monthText: 'Sep 2026' };
const PRICE: LedgerRateDraft = {
  meter: 'fly',
  kind: 'price',
  effectiveDay: Date.UTC(2026, 9, 1),
  priceMicros: 3_500,
};
const LIMIT: LedgerRateDraft = {
  meter: 'open-meteo',
  kind: 'limit',
  effectiveDay: Date.UTC(2026, 9, 1),
  limitBase: 100_000,
  period: 'day',
};

const CREDIT =
  'Type an amount between $0.01 and $100,000. Credits and refunds can’t be entered yet.';
const NOTHING = 'Nothing changed, so there’s nothing to save.';

function setup({ fail, canWrite }: { fail?: unknown; canWrite?: boolean } = {}) {
  const manager = createToastManager();
  const added: { title?: unknown; description?: unknown; type?: unknown }[] = [];
  const add = manager.add.bind(manager);
  manager.add = ((options: (typeof added)[number]) => {
    added.push(options);
    return add(options as never);
  }) as typeof manager.add;
  const answer = <T,>(value: T) =>
    vi.fn(async (_args: unknown) => {
      if (fail !== undefined) throw fail;
      return value;
    });
  const server = {
    addInvoice: answer({ actionId: 'act_add', invoiceId: 'inv_1' }),
    changeInvoice: answer({ actionId: 'act_change', invoiceId: 'inv_1' }),
    deleteInvoice: answer({ actionId: 'act_delete', invoiceId: 'inv_1' }),
    setRate: answer({
      actionId: 'act_rate',
      rateId: 'rate_1',
      repriced: { days: 14, beforeCents: 12, afterCents: 13 },
    }),
    setRateNote: answer({ actionId: 'act_note', rateId: 'rate_1' }),
  };
  const announce = vi.fn(async (_receipt: unknown) => {});
  const { result } = renderHook(() =>
    useLedgerWrites({
      server: server as unknown as LedgerServer,
      announce,
      manager,
      ...(canWrite !== undefined && { canWrite }),
    }),
  );
  return { writes: result.current, server, announce, added };
}

describe('the ledger’s writes', () => {
  test('an invoice added: sent as typed, its receipt undoes by its own audit row, no reason', async () => {
    const { writes, server, announce, added } = setup();
    expect(await writes.addInvoice(INVOICE, SUBJECT)).toBe('inv_1');
    expect(server.addInvoice).toHaveBeenCalledWith(INVOICE);
    expect(announce).toHaveBeenCalledWith({
      title: 'Invoice added',
      description: 'The ledger counts it from now on',
      subject: 'Convex · Sep 2026',
      target: { targetType: 'ledgerInvoice', targetId: 'inv_1' },
      actionId: 'act_add',
      undoNeedsReason: false,
    });
    expect(added).toHaveLength(0);
  });

  test('an invoice changed and deleted: each its own receipt and undo', async () => {
    const { writes, server, announce } = setup();
    const id = 'inv_1' as Id<'ledgerInvoices'>;
    expect(await writes.changeInvoice({ invoiceId: id, ...INVOICE }, SUBJECT)).toBe(true);
    expect(server.changeInvoice).toHaveBeenCalledWith({ invoiceId: id, ...INVOICE });
    expect(announce).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Invoice changed',
        actionId: 'act_change',
        undoNeedsReason: false,
      }),
    );
    expect(await writes.deleteInvoice(id, SUBJECT)).toBe(true);
    expect(server.deleteInvoice).toHaveBeenCalledWith({ invoiceId: id });
    expect(announce).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Invoice deleted',
        description: 'It’s out of every total. Undo puts it back',
        actionId: 'act_delete',
        target: { targetType: 'ledgerInvoice', targetId: 'inv_1' },
      }),
    );
  });

  test('a price set says what it repriced; a limit says pages use it', async () => {
    const { writes, server, announce } = setup();
    expect(await writes.setRate(PRICE, { meter: 'fly', kind: 'price' })).toBe(true);
    expect(server.setRate).toHaveBeenCalledWith(PRICE);
    expect(announce).toHaveBeenLastCalledWith({
      title: 'Price set',
      description: 'Repriced 14 metered days: $0.12 → $0.13',
      subject: 'Fly',
      target: { targetType: 'ledgerRate', targetId: 'rate_1' },
      actionId: 'act_rate',
      undoNeedsReason: false,
    });
    expect(await writes.setRate(LIMIT, { meter: 'open-meteo', kind: 'limit' })).toBe(true);
    expect(announce).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Limit set',
        subject: 'Open-Meteo',
        description: 'Every page that draws it uses the new one',
      }),
    );
  });

  test('a note saved: sent as typed, a receipt that says nothing repriced, its own Undo', async () => {
    const { writes, server, announce } = setup();
    const draft = { rateId: 'rate_1' as Id<'ledgerRates'>, note: 'performance-1x' };
    expect(await writes.setRateNote(draft, { meter: 'fly', kind: 'price' })).toBe(true);
    expect(server.setRateNote).toHaveBeenCalledWith(draft);
    expect(announce).toHaveBeenLastCalledWith({
      title: 'Note saved',
      description: 'Only the note changed. Nothing was repriced',
      subject: 'Fly',
      target: { targetType: 'ledgerRate', targetId: 'rate_1' },
      actionId: 'act_note',
      undoNeedsReason: false,
    });
  });

  test('a note refused is the server’s sentence, toasted, never inline; no receipt', async () => {
    const { writes, added, announce } = setup({ fail: new ConvexError(NOTHING) });
    const draft = { rateId: 'rate_1' as Id<'ledgerRates'>, note: 'same' };
    expect(await writes.setRateNote(draft, { meter: 'r2', kind: 'limit' })).toBe(false);
    expect(added).toEqual([
      expect.objectContaining({ title: 'Note not saved · R2', description: NOTHING, type: 'bad' }),
    ]);
    expect(announce).not.toHaveBeenCalled();
  });

  test('a credit is refused: one toast in the server’s words, no receipt, nothing landed', async () => {
    const { writes, announce, added } = setup({ fail: new ConvexError(CREDIT) });
    expect(await writes.addInvoice({ ...INVOICE, amountCents: -500 }, SUBJECT)).toBeNull();
    expect(announce).not.toHaveBeenCalled();
    expect(added).toEqual([
      expect.objectContaining({
        title: 'Invoice not added · Convex · Sep 2026',
        description: CREDIT,
        type: 'bad',
      }),
    ]);
  });

  test.each([
    ['changeInvoice', 'Invoice not changed · Convex · Sep 2026'],
    ['deleteInvoice', 'Invoice not deleted · Convex · Sep 2026'],
  ] as const)('%s refused: its toast names the bill', async (write, title) => {
    const { writes, added } = setup({ fail: new ConvexError(NOTHING) });
    const id = 'inv_1' as Id<'ledgerInvoices'>;
    const landed =
      write === 'changeInvoice'
        ? await writes.changeInvoice({ invoiceId: id, ...INVOICE }, SUBJECT)
        : await writes.deleteInvoice(id, SUBJECT);
    expect(landed).toBe(false);
    expect(added).toEqual([expect.objectContaining({ title, description: NOTHING })]);
  });

  test('a version that changes nothing is the server’s sentence, toasted', async () => {
    const { writes, added, announce } = setup({ fail: new ConvexError(NOTHING) });
    expect(await writes.setRate(PRICE, { meter: 'fly', kind: 'price' })).toBe(false);
    expect(await writes.setRate(LIMIT, { meter: 'open-meteo', kind: 'limit' })).toBe(false);
    expect(added.map((a) => [a.title, a.description])).toEqual([
      ['Price not set · Fly', NOTHING],
      ['Limit not set · Open-Meteo', NOTHING],
    ]);
    expect(announce).not.toHaveBeenCalled();
  });

  test('a send that fails is the same toast, never inline', async () => {
    const { writes, added } = setup({ fail: new Error('network') });
    expect(await writes.addInvoice(INVOICE, SUBJECT)).toBeNull();
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ title: 'Invoice not added · Convex · Sep 2026' });
  });

  test('without ledger editing, nothing is ever sent or said', async () => {
    const { writes, server, announce, added } = setup({ canWrite: false });
    expect(await writes.addInvoice(INVOICE, SUBJECT)).toBeNull();
    expect(
      await writes.changeInvoice({ invoiceId: 'i' as Id<'ledgerInvoices'>, ...INVOICE }, SUBJECT),
    ).toBe(false);
    expect(await writes.deleteInvoice('i' as Id<'ledgerInvoices'>, SUBJECT)).toBe(false);
    expect(await writes.setRate(PRICE, { meter: 'fly', kind: 'price' })).toBe(false);
    expect(
      await writes.setRateNote(
        { rateId: 'r' as Id<'ledgerRates'>, note: 'x' },
        { meter: 'fly', kind: 'price' },
      ),
    ).toBe(false);
    for (const fn of Object.values(server)) expect(fn).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();
    expect(added).toHaveLength(0);
  });

  test('a receipt that fails to show never fails the write', async () => {
    const { writes, announce } = setup();
    announce.mockRejectedValueOnce(new Error('gone'));
    expect(await writes.addInvoice(INVOICE, SUBJECT)).toBe('inv_1');
  });
});
