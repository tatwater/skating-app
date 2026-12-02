import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import {
  EMPTY_HISTORY,
  EMPTY_RECORD,
  FILLED_LEDGER,
  FILLED_RECORD,
  LEDGER_NOW,
  ledgerHistoryLine,
  ledgerRate,
  ledgerRatesOf,
} from '../ledgerFixtures';
import type { LedgerAccess } from '../ledgerGates';
import type { LedgerHistoryLine } from '../ledgerTypes';
import type { LedgerWrites } from '../useLedgerWrites';
import { ChangeRateSheet, ChangeRateView, type PreviewState } from './ChangeRate';
import { InvoiceSheetView } from './InvoiceSheet';
import { LedgerHistory } from './LedgerHistory';
import { RatesSheetView } from './RatesSheet';
import { CONVEX_SEP_HISTORY, FLY_PREVIEW } from './sheetFixtures';
import { newRateDraft } from './sheetModel';

const NOW = LEDGER_NOW;

function fakeWrites(over: Partial<LedgerWrites> = {}): LedgerWrites {
  return {
    addInvoice: vi.fn(async () => 'inv_new' as never),
    changeInvoice: vi.fn(async () => true),
    deleteInvoice: vi.fn(async () => true),
    setRate: vi.fn(async () => true),
    setRateNote: vi.fn(async () => true),
    ...over,
  };
}

const convexSep = FILLED_LEDGER.season.invoices.find((i) => i.id === 'inv_convex_2026-09');
if (convexSep === undefined) throw new Error('fixture');

function addSheet(access: LedgerAccess = 'write', writes = fakeWrites(), onClose = vi.fn()) {
  render(
    <InvoiceSheetView
      mode={{ kind: 'add' }}
      access={access}
      writes={writes}
      season={2026}
      now={NOW}
      timeZone="UTC"
      onClose={onClose}
      history={EMPTY_HISTORY}
    />,
  );
  return { writes, onClose };
}

const amount = () =>
  document.querySelector<HTMLInputElement>(
    '[data-slot="ledger-invoice-amount"]',
  ) as HTMLInputElement;

describe('Add an invoice', () => {
  test('Save waits for a provider and an amount, then sends integer cents and closes', async () => {
    const user = userEvent.setup();
    const { writes, onClose } = addSheet();
    const save = screen.getByRole('button', { name: /Save invoice/ });
    expect(save).toBeDisabled();
    await user.click(screen.getByRole('combobox', { name: 'Provider' }));
    await user.click(await screen.findByRole('option', { name: 'Vercel' }));
    await user.type(amount(), '1,234.5');
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.keyDown(amount(), { key: 's', metaKey: true });
    await waitFor(() =>
      expect(writes.addInvoice).toHaveBeenCalledWith(
        { provider: 'vercel', month: '2026-10', monthsCovered: 1, amountCents: 123_450 },
        { label: 'Vercel', monthText: 'Oct 2026' },
      ),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  test('three decimals mark the field and hold Save back; nothing is sent', async () => {
    const user = userEvent.setup();
    const { writes } = addSheet();
    await user.click(screen.getByRole('combobox', { name: 'Provider' }));
    await user.click(await screen.findByRole('option', { name: 'Vercel' }));
    await user.type(amount(), '12.345');
    expect(amount()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: /Save invoice/ })).toBeDisabled();
    fireEvent.keyDown(amount(), { key: 's', metaKey: true });
    expect(writes.addInvoice).not.toHaveBeenCalled();
  });

  test('a refused add keeps the pane open with what was typed', async () => {
    const user = userEvent.setup();
    const writes = fakeWrites({ addInvoice: vi.fn(async () => null) });
    const { onClose } = addSheet('write', writes);
    await user.click(screen.getByRole('combobox', { name: 'Provider' }));
    await user.click(await screen.findByRole('option', { name: 'Fly' }));
    await user.type(amount(), '4');
    await user.click(screen.getByRole('button', { name: /Save invoice/ }));
    await waitFor(() => expect(writes.addInvoice).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
    expect(amount()).toHaveValue('4');
  });

  test('the month grid dims every month after this one', async () => {
    const user = userEvent.setup();
    addSheet();
    await user.click(screen.getByRole('button', { name: 'Month' }));
    const grid = await screen.findByRole('dialog');
    expect(within(grid).getByRole('button', { name: 'October 2026' })).toBeEnabled();
    expect(within(grid).getByRole('button', { name: 'November 2026' })).toBeDisabled();
    expect(within(grid).getByRole('button', { name: 'June 2027' })).toBeDisabled();
    expect(within(grid).getByRole('button', { name: 'Season after' })).toBeDisabled();
    await user.click(within(grid).getByRole('button', { name: 'August 2026' }));
    expect(screen.getByRole('button', { name: 'Month' })).toHaveTextContent('August 2026');
  });

  test('an annual bill says how core spreads it', async () => {
    const user = userEvent.setup();
    addSheet();
    await user.type(amount(), '99.99');
    const covers = screen.getByLabelText('Covers');
    await user.clear(covers);
    await user.type(covers, '12');
    fireEvent.blur(covers);
    await waitFor(() =>
      expect(document.querySelector('[data-slot="ledger-invoice-spread"]')).toHaveTextContent(
        'Spread over Oct 2026 to Sep 2027: three months at $8.34, nine at $8.33.',
      ),
    );
  });

  test('Other asks a name and what it’s for', async () => {
    const user = userEvent.setup();
    addSheet();
    await user.click(screen.getByRole('combobox', { name: 'Provider' }));
    await user.click(await screen.findByRole('option', { name: 'Other' }));
    expect(screen.getByRole('radio', { name: 'It runs the app' })).toBeInTheDocument();
    expect(document.querySelector('[data-slot="ledger-invoice-other-name"]')).not.toBeNull();
  });
});

describe('Edit invoice', () => {
  const edit = (access: LedgerAccess, onUndo = vi.fn(), writes = fakeWrites()) => {
    const onClose = vi.fn();
    render(
      <InvoiceSheetView
        mode={{ kind: 'edit', invoiceId: convexSep.id, invoice: convexSep }}
        access={access}
        writes={writes}
        season={2026}
        now={NOW}
        timeZone="UTC"
        onClose={onClose}
        history={CONVEX_SEP_HISTORY}
        onUndo={onUndo}
      />,
    );
    return { writes, onClose, onUndo };
  };

  test('prefilled; Save changes sends the whole form; Delete deletes and closes', async () => {
    const user = userEvent.setup();
    const { writes, onClose } = edit('write');
    expect(amount()).toHaveValue('25.00');
    await user.clear(amount());
    await user.type(amount(), '31');
    await user.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() =>
      expect(writes.changeInvoice).toHaveBeenCalledWith(
        expect.objectContaining({
          invoiceId: convexSep.id,
          amountCents: 3_100,
          provider: 'convex',
        }),
        { label: 'Convex', monthText: 'Sep 2026' },
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(writes.deleteInvoice).toHaveBeenCalledWith(convexSep.id, {
        label: 'Convex',
        monthText: 'Sep 2026',
      }),
    );
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test('history names who changed what, Undo only where the server offers it', async () => {
    const user = userEvent.setup();
    const { onUndo } = edit('write');
    const lines = document.querySelectorAll('[data-slot="ledger-history-line"]');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveTextContent('Teagan changed the amount · $20.00 → $25.00');
    expect(lines[1]).toHaveTextContent('Sam added it · $20.00');
    const undos = screen.getAllByRole('button', { name: 'Undo' });
    expect(undos).toHaveLength(1);
    await user.click(undos[0] as HTMLElement);
    expect(onUndo).toHaveBeenCalledWith(expect.objectContaining({ action: 'change_invoice' }));
  });

  test('read-only: every field disabled, no Save, no Delete, no Undo; the history stays', () => {
    edit('read');
    expect(screen.getByRole('heading', { name: 'Invoice' })).toBeInTheDocument();
    expect(amount()).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(document.querySelectorAll('[data-slot="ledger-history-line"]')).toHaveLength(2);
  });

  test('a deleted invoice says so and offers no edit', () => {
    render(
      <InvoiceSheetView
        mode={{ kind: 'edit', invoiceId: 'inv_gone', invoice: null }}
        access="write"
        writes={fakeWrites()}
        season={2026}
        now={NOW}
        onClose={vi.fn()}
        history={CONVEX_SEP_HISTORY}
      />,
    );
    expect(screen.getByText('This invoice isn’t in the ledger')).toBeInTheDocument();
    expect(document.querySelector('[data-slot="ledger-invoice-form"]')).toBeNull();
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
  });
});

describe('Rates', () => {
  const rates = (access: LedgerAccess, record = EMPTY_RECORD) => {
    const onRate = vi.fn();
    render(
      <RatesSheetView
        access={access}
        writes={fakeWrites()}
        now={NOW}
        onRate={onRate}
        onClose={vi.fn()}
        rates={ledgerRatesOf(record)}
        history={EMPTY_HISTORY}
      />,
    );
    return { onRate };
  };

  test('empty: an invitation per meter, no number anywhere, and no Anthropic', async () => {
    const user = userEvent.setup();
    const { onRate } = rates('write');
    const sheet = await screen.findByRole('dialog');
    expect(sheet.querySelectorAll('[data-slot="ledger-rate-empty-row"]')).toHaveLength(10);
    expect(sheet).not.toHaveTextContent('$');
    expect(sheet).not.toHaveTextContent('Anthropic');
    expect(sheet).toHaveTextContent('Nothing typed yet');
    await user.click(
      within(sheet).getAllByRole('button', { name: 'Set a price' })[0] as HTMLElement,
    );
    expect(onRate).toHaveBeenCalledWith('open-meteo.price');
  });

  test('read-only: the rows open their history; no invitation to type', async () => {
    rates('read', FILLED_RECORD);
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).queryAllByRole('button', { name: /Set a/ })).toHaveLength(0);
    expect(within(sheet).queryAllByRole('button', { name: 'Change' })).toHaveLength(0);
    expect(within(sheet).getAllByRole('button', { name: 'History' }).length).toBeGreaterThan(0);
  });

  test('only a scheduled version: Not yet, with its figure and day said under it', async () => {
    rates('write', {
      ...EMPTY_RECORD,
      rates: [
        ledgerRate({
          meter: 'fly',
          kind: 'price',
          priceMicros: 3_500,
          effectiveDay: Date.UTC(2026, 10, 1),
          setAt: NOW,
        }),
      ],
    });
    const sheet = await screen.findByRole('dialog');
    const fly = sheet.querySelector('[data-slot="ledger-rate-row"][data-meter="fly"]');
    expect(fly?.querySelector('[data-slot="ledger-rate-figure"]')).toHaveTextContent('Not yet');
    expect(fly?.querySelector('[data-slot="ledger-rate-scheduled"]')).toHaveTextContent(
      '$0.0035 from 1 Nov',
    );
  });

  test('filled: the figure in force, the scheduled change beside it', async () => {
    rates('write', FILLED_RECORD);
    const sheet = await screen.findByRole('dialog');
    const fly = sheet.querySelector('[data-slot="ledger-rate-row"][data-meter="fly"]');
    expect(fly).toHaveTextContent('$0.0032');
    expect(fly).toHaveTextContent('$0.0035 from 1 Nov');
    const om = sheet.querySelectorAll('[data-slot="ledger-rate-row"][data-meter="open-meteo"]');
    expect(om[0]).toHaveTextContent('10,000 per day');
  });

  test('a row’s Change button presses once, never again through its row', async () => {
    const user = userEvent.setup();
    const { onRate } = rates('write', FILLED_RECORD);
    const sheet = await screen.findByRole('dialog');
    const fly = sheet.querySelector<HTMLElement>(
      '[data-slot="ledger-rate-row"][data-meter="fly"]',
    ) as HTMLElement;
    await user.click(within(fly).getByRole('button', { name: 'Change' }));
    expect(onRate).toHaveBeenCalledTimes(1);
    expect(onRate).toHaveBeenCalledWith('fly.price');
  });
});

describe('a ledger history line', () => {
  const line = (metadata: Record<string, unknown>, action: 'set_rate' | 'withdraw_rate') =>
    ledgerHistoryLine({ action, targetId: `rate_r2_${action}`, metadata });
  const draw = (lines: LedgerHistoryLine[]) =>
    render(
      <LedgerHistory
        title="This limit’s history"
        scope="one"
        empty="Nothing yet"
        history={{ lines, truncated: false }}
        now={NOW}
        timeZone="UTC"
      />,
    );

  test('a stored limit says its unit once; a version taken back reads “took it back”', () => {
    const r2 = {
      meter: 'r2',
      kind: 'limit',
      effectiveDay: Date.UTC(2026, 9, 1),
      version: { limitBase: 10_000_000_000, period: 'stored', stops: false },
    };
    draw([line(r2, 'set_rate'), line(r2, 'withdraw_rate')]);
    const [set, back] = document.querySelectorAll('[data-slot="ledger-history-line"]');
    expect(set).toHaveTextContent('set it · 10 GB stored from 1 Oct 2026');
    expect(set).not.toHaveTextContent('stored stored');
    expect(back).toHaveTextContent('took it back · 10 from 1 Oct 2026');
  });

  test('a note changed in place reads as the note, never a figure; cleared says so', () => {
    const note = (prev: string | null, next: string | null) =>
      ledgerHistoryLine({
        action: 'note_rate',
        targetId: `rate_fly_${String(next)}`,
        metadata: { meter: 'fly', kind: 'price', effectiveDay: Date.UTC(2026, 6, 1), prev, next },
      });
    draw([note('shared-cpu-1x', 'performance-1x'), note('performance-1x', null)]);
    const [changed, cleared] = document.querySelectorAll('[data-slot="ledger-history-line"]');
    expect(changed).toHaveTextContent(
      'changed the note on the price from 1 Jul 2026 · “performance-1x”',
    );
    expect(changed).not.toHaveTextContent('$');
    expect(cleared).toHaveTextContent('cleared the note on the price from 1 Jul 2026');
    expect(cleared).not.toHaveTextContent('“');
  });

  test('in every rate’s history, a note line names whose price', () => {
    render(
      <LedgerHistory
        title="History"
        scope="all"
        empty="Nothing yet"
        history={{
          lines: [
            ledgerHistoryLine({
              action: 'note_rate',
              targetId: 'rate_ors',
              metadata: { meter: 'ors', kind: 'limit', effectiveDay: NOW, prev: null, next: 'x' },
            }),
          ],
          truncated: false,
        }}
        now={NOW}
        timeZone="UTC"
      />,
    );
    expect(document.querySelector('[data-slot="ledger-history-line"]')).toHaveTextContent(
      'changed the note on OpenRouteService’s limit',
    );
  });
});

describe('Change rate', () => {
  const change = (access: LedgerAccess, preview: PreviewState, writes = fakeWrites()) => {
    const onClose = vi.fn();
    const draft = {
      ...newRateDraft('fly', 'price', NOW, null),
      price: '0.0035',
      day: '2026-10-01',
    };
    render(
      <ChangeRateSheet open onClose={onClose}>
        <ChangeRateView
          meter="fly"
          kind="price"
          access={access}
          writes={writes}
          inForce={null}
          now={NOW}
          onClose={onClose}
          draft={draft}
          onDraft={vi.fn()}
          preview={preview}
          history={EMPTY_HISTORY}
        />
      </ChangeRateSheet>,
    );
    return { writes, onClose };
  };

  test('the reprice box says the days, the dollars before and after, and what keeps its price', () => {
    change('write', { state: 'ready', value: FLY_PREVIEW });
    const box = document.querySelector('[data-slot="ledger-reprice"]');
    expect(box).toHaveTextContent('1 Oct–14 Oct');
    expect(box).toHaveTextContent('$0.12');
    expect(box).toHaveTextContent('$0.13');
    expect(box).toHaveTextContent('At $0.0035');
    expect(box).toHaveTextContent(
      '38 machine-minutes over 14 metered days. Months before Oct keep their price.',
    );
  });

  test('a refused preview is quiet form state, never a toast', () => {
    change('write', { state: 'quiet' });
    expect(document.querySelector('[data-slot="ledger-reprice"]')).toHaveAttribute(
      'data-state',
      'quiet',
    );
  });

  test('Save rate sends micro-dollars and closes once it lands', async () => {
    const user = userEvent.setup();
    const { writes, onClose } = change('write', { state: 'none' });
    await user.click(screen.getByRole('button', { name: /Save rate/ }));
    await waitFor(() =>
      expect(writes.setRate).toHaveBeenCalledWith(
        { meter: 'fly', kind: 'price', effectiveDay: Date.UTC(2026, 9, 1), priceMicros: 3_500 },
        { meter: 'fly', kind: 'price' },
      ),
    );
    expect(onClose).toHaveBeenCalled();
  });

  test('read-only: no Save and no preview', () => {
    change('read', { state: 'none' });
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
    expect(document.querySelector('[data-slot="ledger-reprice"]')).toBeNull();
  });
});
