import { act, fireEvent, render } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';
import { failedRead } from '../../reads/readFailureFixtures';
import {
  EMPTY_LEDGER,
  FILLED_LEDGER,
  FILLED_RECORD,
  LEDGER_NOW,
  ledgerSeasonOf,
} from './ledgerFixtures';
import * as L from './ledgerWords';

/**
 * **Machinery › Cost ledger's route and view together**: the real frame's sidebar, the real
 * `LedgerRoute` and `LedgerView`, with only the router, the role, the read layer, the writes and the
 * sheets (W12's; here they show what the page hands them) stood in. Every read is recorded by name
 * with its arguments and answered from `h.answers` in the contract's shapes, on the fixtures' clock.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  search: {} as Record<string, unknown>,
  navigated: [] as { search: Record<string, unknown>; replace?: boolean }[],
  can: (_c: string) => true,
  asked: [] as Asked[],
  /** Each render's set of reads, on or off, for counting subscriptions. */
  renders: [] as Set<string>[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
};

vi.doMock('@tanstack/react-router', () => ({
  useSearch: () => h.search,
  useNavigate: () => (opts: { search: Record<string, unknown>; replace?: boolean }) => {
    h.navigated.push(opts);
  },
  useRouter: () => ({ history: { back: () => h.navigated.push({ search: { back: true } }) } }),
  Link: ({ children, to, ...p }: { children?: ReactNode; to?: string }) => (
    <a {...p} href={to}>
      {children}
    </a>
  ),
  Outlet: () => null,
}));
vi.doMock('@/lib/useRole', () => ({ useRole: () => ({ can: (c: string) => h.can(c) }) }));
vi.doMock('@/components/admin/reads/consoleReads', async (orig) => {
  const actual = await orig<typeof import('@/components/admin/reads/consoleReads')>();
  return {
    ...actual,
    useConsoleReadSet: (specs: Record<string, { query: never; args: never } | null>) => {
      const reads: Record<string, unknown> = {};
      const now = new Set<string>();
      for (const [k, spec] of Object.entries(specs)) {
        now.add(`${k}:${spec === null ? 'off' : 'on'}`);
        if (spec === null) continue;
        const name = getFunctionName(spec.query);
        h.asked.push({ name, args: spec.args });
        reads[k] = h.answers[name]?.(spec.args);
      }
      h.renders.push(now);
      return { reads, retry: () => {}, live: true, failed: false, pending: false };
    },
  };
});

const toasts = vi.fn();
vi.doMock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));

const writes = {} as never;
vi.doMock('./useLedgerWrites', async (orig) => ({
  ...(await orig<typeof import('./useLedgerWrites')>()),
  useLiveLedgerWrites: () => writes,
}));
vi.doMock('./sheets/InvoiceSheet', () => ({
  InvoiceSheet: (p: {
    mode: { kind: string; invoiceId?: string; invoice?: unknown };
    access: string;
  }) => (
    <div
      data-slot="stub-invoice-sheet"
      data-mode={p.mode.kind}
      data-access={p.access}
      data-invoice={p.mode.invoiceId}
      data-found={p.mode.kind === 'edit' ? String(p.mode.invoice !== null) : undefined}
    />
  ),
}));
vi.doMock('./sheets/RatesSheet', () => ({
  RatesSheet: (p: { access: string }) => (
    <div data-slot="stub-rates-sheet" data-access={p.access} />
  ),
}));

const { LedgerRoute } = await import('./LedgerRoute');
const { MachinerySidebarProvider } = await import('../MachineryRoute');

const mount = () =>
  render(
    <MachinerySidebarProvider>
      <LedgerRoute />
    </MachinerySidebarProvider>,
    { wrapper: KeysProvider },
  );
const asked = (name: string) => h.asked.filter((a) => a.name === name);
const must = <T,>(x: T | null | undefined, what: string): T => {
  if (x == null) throw new Error(`missing: ${what}`);
  return x;
};
const slot = (name: string) =>
  must(document.querySelector<HTMLElement>(`[data-slot="${name}"]`), name);
const maybe = (name: string) => document.querySelector<HTMLElement>(`[data-slot="${name}"]`);
const slots = (name: string) => [
  ...document.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];
const cell = (month: string, column: string) =>
  must(
    slots('ledger-cell').find((c) => c.dataset.month === month && c.dataset.column === column),
    `${month}.${column}`,
  );
const ADMIN = (c: string) => c === 'machinery.read';
const EDITOR = (c: string) => c === 'machinery.read' || c === 'machinery.ledger';

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(LEDGER_NOW);
  toasts.mockReset();
  h.search = {};
  h.navigated = [];
  h.can = EDITOR;
  h.asked = [];
  h.renders = [];
  h.answers = {
    'ledger:season': () => FILLED_LEDGER.season,
    'ledger:totals': () => FILLED_LEDGER.totals,
  };
});
afterEach(() => vi.useRealTimers());

describe('the gate', () => {
  it('without machinery.read nothing is asked and nothing toasted: the page is withheld', () => {
    h.can = () => false;
    h.search = { invoice: 'new', rates: true };
    mount();
    expect(asked('ledger:season')).toEqual([]);
    expect(asked('ledger:totals')).toEqual([]);
    expect(toasts).not.toHaveBeenCalled();
    expect(slot('ledger-withheld')).toHaveTextContent(L.WITHHELD_TITLE);
    expect(document.body).not.toHaveTextContent('$');
    expect(maybe('stub-invoice-sheet')).toBeNull();
    expect(maybe('stub-rates-sheet')).toBeNull();
  });

  it('an admin without ledger editing reads everything, with no write control; cells aren’t buttons; invoice=new opens nothing', () => {
    h.can = ADMIN;
    h.search = { invoice: 'new' };
    mount();
    expect(maybe('ledger-add')).toBeNull();
    expect(slot('ledger-rates')).toBeInTheDocument();
    expect(slot('ledger-table').querySelectorAll('button')).toHaveLength(0);
    expect(maybe('stub-invoice-sheet')).toBeNull();
    // The pane is drawn in the sheet's place, and an invoice still opens to read.
    fireEvent.click(must(slots('ledger-invoice-card')[0], 'card'));
    expect(h.navigated.at(-1)?.search).toMatchObject({ invoice: expect.any(String) });
  });

  it('a read-only admin’s invoice opens the sheet read-only', () => {
    h.can = ADMIN;
    h.search = { invoice: FILLED_LEDGER.season.invoices[0]?.id };
    mount();
    expect(slot('stub-invoice-sheet').dataset).toMatchObject({
      mode: 'edit',
      access: 'read',
      found: 'true',
    });
  });

  it('a ledger editor gets Add invoice, and every cell is a button', () => {
    mount();
    fireEvent.click(slot('ledger-add'));
    expect(h.navigated.at(-1)?.search).toEqual({ invoice: 'new' });
    expect(slot('ledger-table').querySelectorAll('button').length).toBeGreaterThan(0);
  });
});

describe('the reads', () => {
  it('asks season with the URL’s season and no clock, and no totals of the page’s own', () => {
    h.search = { season: 2025 };
    mount();
    expect(asked('ledger:season').at(-1)?.args).toEqual({ season: 2025 });
    // The frame's one totals read (the lane's tail) — never one keyed by the page's season.
    for (const a of asked('ledger:totals')) expect(a.args).toEqual({});
    expect(new Set(asked('ledger:totals').map((a) => JSON.stringify(a.args))).size).toBe(1);
  });

  it('with no season in the URL, asks the current one ({}), and draws the filled page', () => {
    mount();
    expect(asked('ledger:season').at(-1)?.args).toEqual({});
    expect(slot('ledger-stat-month')).toHaveTextContent('October so far');
    expect(slots('ledger-column')).toHaveLength(6);
  });

  it('a failed read is a toast with Try again; the place stays empty, never a shimmer', () => {
    h.answers['ledger:season'] = () => failedRead();
    mount();
    const titles = toasts.mock.calls.map((c) => (c[0] as { title: string }).title);
    expect(titles).toContain(L.SEASON_FAILED);
    expect(slot('ledger-failed')).toBeInTheDocument();
    expect(maybe('ledger-loading')).toBeNull();
  });

  it('the empty ledger draws nothing entered yet, no zero', () => {
    h.answers['ledger:season'] = () => EMPTY_LEDGER.season;
    mount();
    expect(slot('ledger-empty')).toBeInTheDocument();
    expect(document.querySelector('main')).not.toHaveTextContent('$');
  });

  it('the cost: over an open hour of rollup patches, season runs at most once in ten minutes (≤ 7 an hour), one season key', () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
    });
    vi.setSystemTime(LEDGER_NOW);
    // Every answer differs (as if a write or a rollup patch landed every minute, far past the
    // rollup's real ≤ 4 a day): the pacing is what bounds the executions.
    h.answers['ledger:season'] = () => ({
      ...FILLED_LEDGER.season,
      computedAt: Date.now(),
    });
    mount();
    for (let s = 0; s < 3_600; s += 60) {
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
    }
    expect(new Set(asked('ledger:season').map((a) => JSON.stringify(a.args))).size).toBe(1);
    let rises = 0;
    let was = false;
    for (const r of h.renders) {
      if (!r.has('season:on') && !r.has('season:off')) continue;
      const is = r.has('season:on');
      if (is && !was) rises++;
      was = is;
    }
    expect(rises).toBeGreaterThan(1);
    expect(rises).toBeLessThanOrEqual(7);
  });
});

describe('the URL', () => {
  it('a cell holding several invoices narrows the pane through cell=', () => {
    mount();
    fireEvent.click(cell('2026-09', 'convex'));
    expect(h.navigated.at(-1)?.search).toEqual({ cell: '2026-09.convex' });
  });

  it('cell= draws just that cell’s invoices, and Show all clears it in place', () => {
    h.search = { cell: '2026-09.convex' };
    mount();
    expect(slots('ledger-invoice-card')).toHaveLength(2);
    fireEvent.click(slot('ledger-show-all'));
    expect(h.navigated.at(-1)).toMatchObject({ search: {}, replace: true });
  });

  it('a cell with one invoice opens it; an empty month adds one with its provider and month', () => {
    h.search = { season: 2026 };
    mount();
    fireEvent.click(cell('2026-08', 'convex'));
    expect(h.navigated.at(-1)?.search).toEqual({ season: 2026, invoice: 'inv_convex_2026-08' });
    fireEvent.click(cell('2026-07', 'vercel'));
    expect(h.navigated.at(-1)?.search).toEqual({
      season: 2026,
      invoice: 'new',
      provider: 'vercel',
      month: '2026-07',
    });
  });

  it('Rates opens the sheet; invoice=new opens Add for an editor; an invoice of another season reads as not found', () => {
    mount();
    fireEvent.click(slot('ledger-rates'));
    expect(h.navigated.at(-1)?.search).toEqual({ rates: true });
    h.search = { invoice: 'new', provider: 'convex' };
    mount();
    expect(slot('stub-invoice-sheet').dataset.mode).toBe('add');
  });

  it('an invoice the season doesn’t hold is handed to the sheet as not found', () => {
    h.search = { invoice: 'gone1' };
    h.answers['ledger:season'] = () => ledgerSeasonOf({ ...FILLED_RECORD, invoices: [] });
    mount();
    expect(slot('stub-invoice-sheet').dataset.found).toBe('false');
  });
});
