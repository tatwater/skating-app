import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import {
  EMPTY_HISTORY,
  EMPTY_RECORD,
  FILLED_RECORD,
  LEDGER_NOW,
  type LedgerRecordFixture,
  ledgerInvoice,
  ledgerRate,
  ledgerRatesOf,
  ledgerSeasonOf,
  ledgerTotalsOf,
} from './ledgerFixtures';
import type { LedgerInvoiceDraft, LedgerRateDraft } from './ledgerTypes';
import * as L from './ledgerWords';
import { FLY_PREVIEW } from './sheets/sheetFixtures';

/**
 * **The Cost ledger page through its real sheets** (B01-8f-2): the real `LedgerRoute`, `LedgerView`,
 * `InvoiceSheet`, `RatesSheet` and *Change rate*, the real write path (`useLedgerWrites` through
 * `said`) and the real undo engine (`UndoProvider`). Stood in: the router (a URL stack, so Back can be
 * judged), the role, the read layer (answered from one ledger record the fake server writes to, as
 * the server would answer) and the toast queue (recorded).
 */

const nav = {
  stack: [{}] as Record<string, unknown>[],
  listeners: new Set<() => void>(),
};
const emit = () => {
  for (const l of nav.listeners) l();
};
const at = () => nav.stack[nav.stack.length - 1] as Record<string, unknown>;

const h = {
  can: (_c: string) => true,
  rec: EMPTY_RECORD as LedgerRecordFixture,
  asked: [] as string[],
  renders: [] as Set<string>[],
  refuse: null as null | { write: string; sentence: string },
  /** A note save waits on this before it lands (a write still on its way). */
  hold: null as null | Promise<void>,
  sent: [] as { write: string; args: unknown }[],
  undone: [] as string[],
};

vi.doMock('@tanstack/react-router', async () => {
  const React = await import('react');
  return {
    useSearch: () =>
      React.useSyncExternalStore((l: () => void) => {
        nav.listeners.add(l);
        return () => nav.listeners.delete(l);
      }, at),
    useNavigate: () => (opts: { search: Record<string, unknown>; replace?: boolean }) => {
      if (opts.replace) nav.stack[nav.stack.length - 1] = opts.search;
      else nav.stack.push(opts.search);
      emit();
    },
    useRouter: () => ({
      history: {
        back: () => {
          if (nav.stack.length > 1) nav.stack.pop();
          emit();
        },
      },
    }),
    Link: ({ children, to, ...p }: { children?: ReactNode; to?: string }) => (
      <a {...p} href={to}>
        {children}
      </a>
    ),
    Outlet: () => null,
  };
});
vi.doMock('@/lib/useRole', () => ({ useRole: () => ({ can: (c: string) => h.can(c) }) }));
vi.doMock('@/components/admin/reads/consoleReads', async (orig) => {
  const actual = await orig<typeof import('@/components/admin/reads/consoleReads')>();
  const answer = (name: string, args: Record<string, unknown>): unknown => {
    switch (name) {
      case 'ledger:season':
        return ledgerSeasonOf(h.rec);
      case 'ledger:totals':
        return ledgerTotalsOf(h.rec);
      case 'ledger:rates':
        return ledgerRatesOf(h.rec);
      case 'ledger:history':
        return EMPTY_HISTORY;
      case 'ledger:repricePreview':
        return { ...FLY_PREVIEW, meter: args.meter };
      default:
        return undefined;
    }
  };
  return {
    ...actual,
    useConsoleReadSet: (specs: Record<string, { query: never; args: never } | null>) => {
      const reads: Record<string, unknown> = {};
      const now = new Set<string>();
      for (const [k, spec] of Object.entries(specs)) {
        now.add(`${k}:${spec === null ? 'off' : 'on'}`);
        if (spec === null) continue;
        const name = getFunctionName(spec.query);
        h.asked.push(name);
        reads[k] = answer(name, spec.args);
      }
      h.renders.push(now);
      return { reads, retry: () => {}, live: true, failed: false, pending: false };
    },
  };
});

type Toast = {
  title: ReactNode;
  description?: ReactNode;
  tone?: string;
  action?: { label: string; onAction: () => void };
};
const toasts = vi.fn<(o: Toast) => void>();
vi.doMock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: Toast) => toasts(o),
}));

let seq = 0;
const refused = (write: string) => {
  if (h.refuse?.write === write) throw new ConvexError(h.refuse.sentence);
};
/** The fake server: each write changes `h.rec` as the real one changes its tables. */
const server = {
  addInvoice: async (args: LedgerInvoiceDraft) => {
    refused('addInvoice');
    h.sent.push({ write: 'addInvoice', args });
    const id = `inv_new_${++seq}`;
    h.rec = {
      ...h.rec,
      invoices: [
        ...h.rec.invoices,
        ledgerInvoice({
          id: id as never,
          provider: args.provider,
          month: args.month,
          amountCents: args.amountCents,
          monthsCovered: args.monthsCovered,
          createdAt: LEDGER_NOW,
        }),
      ],
    };
    return { invoiceId: id as never, actionId: `act_${seq}` as never };
  },
  changeInvoice: async (args: { invoiceId: string; amountCents: number }) => {
    refused('changeInvoice');
    h.sent.push({ write: 'changeInvoice', args });
    h.rec = {
      ...h.rec,
      invoices: h.rec.invoices.map((i) =>
        i.id === args.invoiceId ? { ...i, amountCents: args.amountCents } : i,
      ),
    };
    return { invoiceId: args.invoiceId as never, actionId: `act_${++seq}` as never };
  },
  deleteInvoice: async ({ invoiceId }: { invoiceId: string }) => {
    refused('deleteInvoice');
    h.sent.push({ write: 'deleteInvoice', args: { invoiceId } });
    const gone = h.rec.invoices.find((i) => i.id === invoiceId);
    h.rec = { ...h.rec, invoices: h.rec.invoices.filter((i) => i.id !== invoiceId) };
    const actionId = `act_${++seq}`;
    undos.set(actionId, () => {
      if (gone !== undefined) h.rec = { ...h.rec, invoices: [...h.rec.invoices, gone] };
    });
    return { invoiceId: invoiceId as never, actionId: actionId as never };
  },
  setRate: async (args: LedgerRateDraft) => {
    refused('setRate');
    h.sent.push({ write: 'setRate', args });
    h.rec = {
      ...h.rec,
      rates: [
        ...h.rec.rates,
        ledgerRate({
          meter: args.meter,
          kind: args.kind,
          effectiveDay: args.effectiveDay,
          priceMicros: args.priceMicros ?? null,
          limitBase: args.limitBase ?? null,
          period: args.period ?? null,
          setAt: LEDGER_NOW,
        }),
      ],
    };
    return {
      rateId: `rate_${++seq}` as never,
      actionId: `act_${seq}` as never,
      repriced: args.kind === 'price' ? { days: 14, beforeCents: 0, afterCents: 13 } : null,
    };
  },
  setRateNote: async (args: { rateId: string; note?: string }) => {
    refused('setRateNote');
    h.sent.push({ write: 'setRateNote', args });
    if (h.hold !== null) await h.hold;
    const was = h.rec.rates.find((r) => r.id === args.rateId)?.note ?? null;
    const put = (note: string | null) => {
      h.rec = {
        ...h.rec,
        rates: h.rec.rates.map((r) => (r.id === args.rateId ? { ...r, note } : r)),
      };
    };
    put(args.note ?? null);
    const actionId = `act_${++seq}`;
    undos.set(actionId, () => put(was));
    return { rateId: args.rateId as never, actionId: actionId as never };
  },
};
const undos = new Map<string, () => void>();

const { useLedgerWrites } = await import('./useLedgerWrites');
const { ledgerAccessOf, writesLedger } = await import('./ledgerGates');
const { useUndo, UndoProvider } = await import('../../shell/undo');
vi.doMock('./useLedgerWrites', async (orig) => ({
  ...(await orig<typeof import('./useLedgerWrites')>()),
  useLiveLedgerWrites: () => {
    const { announce } = useUndo();
    return useLedgerWrites({
      server: server as never,
      announce,
      canWrite: writesLedger(ledgerAccessOf((c) => h.can(c))),
    });
  },
}));

const { LedgerRoute } = await import('./LedgerRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');

const undoServer = {
  latestOwn: async () => null,
  run: async ({ actionId }: { actionId: string }) => {
    h.undone.push(actionId);
    undos.get(actionId)?.();
  },
};

const mount = (search: Record<string, unknown> = {}) => {
  nav.stack = [search];
  return render(
    <UndoProvider server={undoServer}>
      <MachinerySidebarProvider>
        <LedgerRoute />
      </MachinerySidebarProvider>
    </UndoProvider>,
    { wrapper: KeysProvider },
  );
};

const q = (name: string) => document.querySelector<HTMLElement>(`[data-slot="${name}"]`);
const all = (name: string) => [...document.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`)];
const must = <T,>(x: T | null | undefined, what: string): T => {
  if (x == null) throw new Error(`missing: ${what}`);
  return x;
};
const slot = (name: string) => must(q(name), name);
const cell = (month: string, column: string) =>
  must(
    all('ledger-cell').find((c) => c.dataset.month === month && c.dataset.column === column),
    `${month}.${column}`,
  );
const amount = () => slot('ledger-invoice-amount') as HTMLInputElement;
const toastTitles = () => toasts.mock.calls.map((c) => String(c[0].title));
const lastToast = () => must(toasts.mock.calls.at(-1)?.[0], 'a toast');

const ADMIN = (c: string) => c === 'machinery.read';
const EDITOR = (c: string) => c === 'machinery.read' || c === 'machinery.ledger';
const METERED_ONLY: LedgerRecordFixture = {
  ...EMPTY_RECORD,
  meterMonths: FILLED_RECORD.meterMonths,
  computedAt: FILLED_RECORD.computedAt,
};

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(LEDGER_NOW);
  toasts.mockReset();
  h.can = EDITOR;
  h.rec = FILLED_RECORD;
  h.asked = [];
  h.renders = [];
  h.refuse = null;
  h.hold = null;
  h.sent = [];
  h.undone = [];
  undos.clear();
});
afterEach(() => vi.useRealTimers());

describe('adding an invoice', () => {
  it('from the head: the real sheet opens, the add lands, the pane closes back, and the new invoice is listed', async () => {
    const user = userEvent.setup();
    h.rec = EMPTY_RECORD;
    mount();
    expect(slot('ledger-empty')).toBeInTheDocument();
    await user.click(slot('ledger-add'));
    expect(at()).toEqual({ invoice: 'new' });
    expect(slot('ledger-invoice-sheet').dataset.mode).toBe('add');
    await user.click(screen.getByRole('combobox', { name: 'Provider' }));
    await user.click(await screen.findByRole('option', { name: 'Vercel' }));
    await user.type(amount(), '20');
    await user.click(screen.getByRole('button', { name: /Save invoice/ }));
    // Landed: closed by going back to the entry it was opened from — Back won't reopen it.
    await waitFor(() => expect(nav.stack).toEqual([{}]));
    expect(q('ledger-invoice-sheet')).toBeNull();
    expect(h.sent).toEqual([
      {
        write: 'addInvoice',
        args: { provider: 'vercel', month: '2026-10', monthsCovered: 1, amountCents: 2_000 },
      },
    ]);
    await waitFor(() => expect(all('ledger-invoice-card')).toHaveLength(1));
    expect(slot('ledger-invoice-card')).toHaveTextContent('$20.00');
    expect(cell('2026-10', 'vercel')).toHaveTextContent('$20.00');
    // The house undo toast, with the write's own row.
    expect(lastToast().action?.label).toBe('Undo');
  });

  it('from an empty cell: the sheet opens prefilled with its provider and month', async () => {
    const user = userEvent.setup();
    mount({ season: 2026 });
    await user.click(cell('2026-07', 'vercel'));
    expect(at()).toEqual({ season: 2026, invoice: 'new', provider: 'vercel', month: '2026-07' });
    expect(screen.getByRole('combobox', { name: 'Provider' })).toHaveTextContent('Vercel');
    expect(screen.getByRole('button', { name: 'Month' })).toHaveTextContent('July 2026');
  });

  it('a refused save is a toast with the server’s sentence; the pane stays open with what was typed', async () => {
    const user = userEvent.setup();
    h.refuse = { write: 'addInvoice', sentence: 'The ledger holds as many invoices as it can.' };
    mount({ invoice: 'new', provider: 'fly' });
    await user.type(amount(), '4');
    await user.click(screen.getByRole('button', { name: /Save invoice/ }));
    await waitFor(() => expect(toasts).toHaveBeenCalled());
    expect(lastToast()).toMatchObject({
      description: 'The ledger holds as many invoices as it can.',
      tone: 'bad',
    });
    expect(slot('ledger-invoice-sheet')).toBeInTheDocument();
    expect(amount()).toHaveValue('4');
    expect(at()).toEqual({ invoice: 'new', provider: 'fly' });
  });
});

describe('an invoice already entered', () => {
  it('opens from its card, changes, and the figure moves at once', async () => {
    const user = userEvent.setup();
    mount();
    const card = must(
      all('ledger-invoice-card').find((c) => c.textContent?.includes('Fly')),
      'Fly card',
    );
    await user.click(card);
    expect(slot('ledger-invoice-sheet').dataset.mode).toBe('edit');
    await user.clear(amount());
    await user.type(amount(), '77');
    await user.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(q('ledger-invoice-sheet')).toBeNull());
    expect(nav.stack).toEqual([{}]);
    expect(h.sent.at(-1)).toMatchObject({ write: 'changeInvoice', args: { amountCents: 7_700 } });
    await waitFor(() => expect(document.querySelector('main')).toHaveTextContent('$77.00'));
  });

  it('a cell with several invoices lists them; one opens; closing goes back to that list', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(cell('2026-09', 'convex'));
    expect(at()).toEqual({ cell: '2026-09.convex' });
    expect(all('ledger-invoice-card')).toHaveLength(2);
    await user.click(must(all('ledger-invoice-card')[0], 'card'));
    expect(at()).toMatchObject({ cell: '2026-09.convex', invoice: expect.any(String) });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(at()).toEqual({ cell: '2026-09.convex' });
    expect(all('ledger-invoice-card')).toHaveLength(2);
  });

  it('a delete lands, the invoice leaves the list, and Undo brings it back at once', async () => {
    const user = userEvent.setup();
    mount({ cell: '2026-09.convex' });
    const before = all('ledger-invoice-card').length;
    await user.click(must(all('ledger-invoice-card')[0], 'card'));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(all('ledger-invoice-card')).toHaveLength(before - 1));
    const undo = must(lastToast().action, 'Undo');
    expect(undo.label).toBe('Undo');
    await act(async () => {
      undo.onAction();
    });
    await waitFor(() => expect(all('ledger-invoice-card')).toHaveLength(before));
    expect(h.undone).toHaveLength(1);
    expect(toastTitles()).toContain('Undone');
  });
});

describe('prices and limits', () => {
  it('a first price from the empty Rates sheet: estimates appear at once for months already rolled up', async () => {
    const user = userEvent.setup();
    h.rec = METERED_ONLY;
    mount();
    // Nothing priced: no column, no dollar.
    expect(all('ledger-column')).toHaveLength(0);
    await user.click(slot('ledger-rates'));
    const sheet = await screen.findByRole('dialog');
    expect(sheet).not.toHaveTextContent('$');
    await user.click(
      must(within(sheet).getAllByRole('button', { name: 'Set a price' })[0], 'Set a price'),
    );
    expect(at()).toEqual({ rates: true, rate: 'open-meteo.price' });
    const price = await waitFor(() => slot('ledger-rate-price') as HTMLInputElement);
    await user.type(price, '0.0001');
    fireEvent.change(slot('ledger-rate-day'), { target: { value: '2026-07-01' } });
    // The reprice box: what saving would reprice, from the server's preview.
    await waitFor(() => expect(slot('ledger-reprice')).toHaveAttribute('data-state', 'ready'));
    await user.click(screen.getByRole('button', { name: /Save rate/ }));
    await waitFor(() => expect(h.sent.at(-1)?.write).toBe('setRate'));
    expect(h.sent.at(-1)?.args).toMatchObject({
      meter: 'open-meteo',
      kind: 'price',
      priceMicros: 100,
      effectiveDay: Date.UTC(2026, 6, 1),
    });
    // The price's toast says what it repriced.
    await waitFor(() => expect(String(lastToast().description)).toMatch(/Repriced 14/));
    // Change rate closed back to the Rates sheet; the months already rolled up are estimated now.
    await waitFor(() => expect(at()).toEqual({ rates: true }));
    await waitFor(() => expect(all('ledger-column').length).toBeGreaterThan(0));
    expect(cell('2026-07', 'openMeteo')).toHaveTextContent('$');
  });
});

describe('a version’s note, in place', () => {
  const FLY_JUL = 'rate_fly_price_jul';
  const flyNote = () => h.rec.rates.find((r) => r.id === FLY_JUL)?.note;
  const noteInput = () => slot('ledger-rate-in-force-note-input') as HTMLInputElement;

  it('Enter saves only the note: one write, no new version, the receipt’s Undo puts it back', async () => {
    const user = userEvent.setup();
    mount({ rates: true, rate: 'fly.price' });
    const input = await waitFor(() => noteInput());
    expect(input.value).toBe('shared-cpu-1x');
    const versions = h.rec.rates.length;
    await user.clear(input);
    await user.type(input, 'performance-1x{Enter}');
    await waitFor(() => expect(h.sent.at(-1)?.write).toBe('setRateNote'));
    expect(h.sent.filter((s) => s.write === 'setRateNote')).toHaveLength(1);
    expect(h.sent.at(-1)?.args).toEqual({ rateId: FLY_JUL, note: 'performance-1x' });
    expect(h.rec.rates).toHaveLength(versions);
    // Leaving the field after Enter sends nothing more.
    await user.tab();
    expect(h.sent.filter((s) => s.write === 'setRateNote')).toHaveLength(1);
    // The console's receipt: its words, and the Undo of the note's own audit row.
    await waitFor(() => expect(lastToast().action?.label).toBe('Undo'));
    expect(String(lastToast().description)).toMatch(/Nothing was repriced/);
    // Change rate stays open: a note isn't a new version.
    expect(at()).toEqual({ rates: true, rate: 'fly.price' });
    await act(async () => lastToast().action?.onAction());
    await waitFor(() => expect(flyNote()).toBe('shared-cpu-1x'));
    expect(h.undone).toHaveLength(1);
  });

  it('typing the old note back while a new one is on its way is sent too', async () => {
    const user = userEvent.setup();
    let release = () => {};
    h.hold = new Promise<void>((r) => {
      release = r;
    });
    mount({ rates: true, rate: 'fly.price' });
    const input = await waitFor(() => noteInput());
    await user.clear(input);
    await user.type(input, 'performance-1x{Enter}');
    // The first save hasn't landed: the read still holds the old note.
    await user.clear(input);
    await user.type(input, 'shared-cpu-1x{Enter}');
    await act(async () => release());
    const notes = h.sent.filter((x) => x.write === 'setRateNote').map((x) => x.args);
    expect(notes).toEqual([
      { rateId: 'rate_fly_price_jul', note: 'performance-1x' },
      { rateId: 'rate_fly_price_jul', note: 'shared-cpu-1x' },
    ]);
  });

  it('⌘S in the note saves the note, never a new version', async () => {
    const user = userEvent.setup();
    mount({ rates: true, rate: 'fly.price' });
    const input = await waitFor(() => noteInput());
    await user.clear(input);
    await user.type(input, 'read off the bill');
    await user.keyboard('{Meta>}s{/Meta}');
    await waitFor(() => expect(h.sent.at(-1)?.write).toBe('setRateNote'));
    expect(h.sent.some((x) => x.write === 'setRate')).toBe(false);
  });

  it('Esc puts the note back and saves nothing; an empty note clears it', async () => {
    const user = userEvent.setup();
    mount({ rates: true, rate: 'fly.price' });
    const input = await waitFor(() => noteInput());
    await user.clear(input);
    await user.type(input, 'never mind');
    await user.keyboard('{Escape}');
    expect(input.value).toBe('shared-cpu-1x');
    expect(h.sent).toEqual([]);
    await user.clear(noteInput());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(h.sent.at(-1)?.args).toEqual({ rateId: FLY_JUL }));
    await waitFor(() => expect(flyNote()).toBeNull());
  });

  it('a refusal is a toast in the server’s words, never inline; what was typed stays', async () => {
    const user = userEvent.setup();
    h.refuse = {
      write: 'setRateNote',
      sentence: 'That price or limit was taken back, so its note can’t change.',
    };
    mount({ rates: true, rate: 'fly.price' });
    const input = await waitFor(() => noteInput());
    await user.type(input, ' more{Enter}');
    await waitFor(() => expect(lastToast().title).toBe('Note not saved · Fly'));
    expect(String(lastToast().description)).toMatch(/taken back/);
    expect(input.value).toBe('shared-cpu-1x more');
    expect(slot('ledger-change-rate')).not.toHaveTextContent(/taken back/);
  });

  it('a read-only admin reads the note, and has no field to change it', async () => {
    h.can = ADMIN;
    mount({ rates: true, rate: 'fly.price' });
    const note = await waitFor(() => slot('ledger-rate-in-force-note'));
    expect(note).toHaveTextContent('shared-cpu-1x');
    expect(q('ledger-rate-in-force-note-input')).toBeNull();
  });
});

describe('who sees what', () => {
  it('a read-only admin: the sheet opens read-only, nothing is sent, Rates offers no write', async () => {
    const user = userEvent.setup();
    h.can = ADMIN;
    mount();
    expect(q('ledger-add')).toBeNull();
    await user.click(must(all('ledger-invoice-card')[0], 'card'));
    expect(slot('ledger-invoice-sheet').dataset.access).toBe('read');
    expect(amount()).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(slot('ledger-rates'));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).queryAllByRole('button', { name: /Set a|Change/ })).toHaveLength(0);
    expect(h.sent).toEqual([]);
  });

  it('a moderator: nothing asked, nothing toasted, no sheet, no dollar — whatever the URL says', () => {
    h.can = () => false;
    mount({ invoice: 'new', rates: true, rate: 'fly.price' });
    expect(h.asked.filter((n) => n.startsWith('ledger:'))).toEqual([]);
    expect(toasts).not.toHaveBeenCalled();
    expect(slot('ledger-withheld')).toHaveTextContent(L.WITHHELD_TITLE);
    expect(q('ledger-invoice-sheet')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body).not.toHaveTextContent('$');
  });
});

describe('a landed write ends the reads’ rest', () => {
  it('after the rollup moved the page’s season read into its rest, an add is shown at once', async () => {
    const user = userEvent.setup();
    const view = mount();
    // A rollup patch: the answer moves, is drawn, and the read rests for ten minutes.
    h.rec = { ...FILLED_RECORD, computedAt: (FILLED_RECORD.computedAt ?? 0) + 60_000 };
    view.rerender(
      <UndoProvider server={undoServer}>
        <MachinerySidebarProvider>
          <LedgerRoute />
        </MachinerySidebarProvider>
      </UndoProvider>,
    );
    await waitFor(() => expect(h.renders.at(-1)?.has('season:off')).toBe(true));
    const cards = all('ledger-invoice-card').length;
    await user.click(slot('ledger-add'));
    await user.click(screen.getByRole('combobox', { name: 'Provider' }));
    await user.click(await screen.findByRole('option', { name: 'Zed' }));
    await user.type(amount(), '9');
    await user.click(screen.getByRole('button', { name: /Save invoice/ }));
    // Woken: asked again and drawn, well inside the ten minutes' rest.
    await waitFor(() => expect(all('ledger-invoice-card')).toHaveLength(cards + 1));
  });
});

describe('the open invoice and its fields', () => {
  const tree = () => (
    <UndoProvider server={undoServer}>
      <MachinerySidebarProvider>
        <LedgerRoute />
      </MachinerySidebarProvider>
    </UndoProvider>
  );

  it('fields changed under the form (an Undo, another editor) restart it, so Save never sends them back stale', async () => {
    const view = mount();
    const fly = must(
      h.rec.invoices.find((i) => i.provider === 'fly'),
      'Fly invoice',
    );
    nav.stack.push({ invoice: fly.id });
    act(emit);
    expect(amount()).toHaveValue('0.40');
    h.rec = {
      ...h.rec,
      invoices: h.rec.invoices.map((i) => (i.id === fly.id ? { ...i, amountCents: 1_234 } : i)),
    };
    view.rerender(tree());
    await waitFor(() => expect(amount()).toHaveValue('12.34'));
  });

  it('a save that lands after the operator moved to another invoice leaves that one open', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    const slow = server.changeInvoice;
    server.changeInvoice = async (args) => {
      await new Promise<void>((r) => {
        release = r;
      });
      return slow(args);
    };
    try {
      mount();
      const [a, b] = all('ledger-invoice-card');
      await user.click(must(a, 'card A'));
      await user.clear(amount());
      await user.type(amount(), '5');
      await user.click(screen.getByRole('button', { name: /Save changes/ }));
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      await user.click(must(all('ledger-invoice-card')[1] ?? b, 'card B'));
      const opened = at().invoice;
      expect(opened).toEqual(expect.any(String));
      await act(async () => {
        release();
      });
      await waitFor(() => expect(h.sent.at(-1)?.write).toBe('changeInvoice'));
      expect(at().invoice).toBe(opened);
      expect(slot('ledger-invoice-sheet')).toBeInTheDocument();
    } finally {
      server.changeInvoice = slow;
    }
  });
});
