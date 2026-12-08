import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { expectNoSidewaysScroll, faceLoaded, must } from '@/components/kit/storyKit';
import { centsWords as dollars } from '../frame/ledgerFrame';
import { LedgerBoard, type LedgerBoardCalls } from './ledgerBoard';
import { EMPTY_LEDGER, FILLED_LEDGER, FILLED_RECORD, ledgerSeasonOf } from './ledgerFixtures';

/**
 * Board 6.1 — Machinery › Cost ledger in the console's frame at 1440 × 1240, on the fixtures' clock
 * (14 Oct 2026, New York): the sidebar with *Cost ledger* under Health, the head with *Add invoice*,
 * *Rates* and the season picker, the three stats, *Dollars · by month* (columns only for providers
 * with spend, an invoice with its estimate beside it, Apple's year spread across its months),
 * *Spend · by month*, *Free tiers* (only typed limits), and the *Invoices* pane. Every state the
 * brief lists, each dark and light, the main ones four-up: the empty ledger first, the filled season
 * (the render-compare frame beside the board), read-only, withheld, a failed read, a truncated
 * season, a cell with several invoices, and loading.
 */
const meta = {
  title: 'Admin/Machinery/Cost ledger',
  component: LedgerBoard,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {},
} satisfies Meta<typeof LedgerBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

const LIGHT = { surface: 'admin', mode: 'light' } as const;
const four = { parameters: { fourUp: true } } as const;
const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const maybe = (root: ParentNode, name: string) =>
  root.querySelector<HTMLElement>(`[data-slot="${name}"]`);
const slots = (root: ParentNode, name: string) => [
  ...root.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`),
];
/** Nothing on the page may say or imply anything about the ice (D3). */
const NOT_ICE = /\b(ice|frozen|safe|skat|good to go)\b/i;

/** The empty ledger, as the founder first opens it: nothing entered yet — and no zero anywhere. */
export const Empty: Story = {
  args: { season: EMPTY_LEDGER.season, totals: EMPTY_LEDGER.totals },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    const main = must(canvasElement.querySelector<HTMLElement>('main'));
    await expect(main).not.toHaveTextContent('$0.00');
    await expect(main).not.toHaveTextContent(/\$/);
    await expect(slot(canvasElement, 'ledger-stat-season')).toHaveTextContent(
      'Nothing entered yet',
    );
    await expect(slot(canvasElement, 'ledger-empty')).toHaveTextContent(
      'Nothing’s been entered yet',
    );
    await expect(slot(canvasElement, 'ledger-first-invoice')).toBeEnabled();
    await expect(slot(canvasElement, 'ledger-first-price')).toBeEnabled();
    // No columns, no chart axes pretending to be data, no free-tier bars.
    await expect(slots(canvasElement, 'ledger-column')).toHaveLength(0);
    await expect(maybe(canvasElement, 'ledger-spend-chart')).toBeNull();
    await expect(slot(canvasElement, 'ledger-spend-empty')).toBeInTheDocument();
    await expect(slots(canvasElement, 'ledger-free-row')).toHaveLength(0);
    await expect(slot(canvasElement, 'ledger-invoices-none')).toHaveTextContent('No invoices yet');
    await expect(canvasElement).not.toHaveTextContent(NOT_ICE);
    expectNoSidewaysScroll(canvasElement);
  },
};
export const EmptyLight: Story = { ...Empty, globals: LIGHT };
export const EmptyFourUp: Story = { name: 'Empty · four-up', ...Empty, play: undefined, ...four };

/** The filled season: board 6.1 as the rulings reshape it. */
export const Filled: Story = {
  args: { calls: { went: [] } as LedgerBoardCalls },
  play: async ({ canvasElement, args }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(slot(canvasElement, 'page-word')).toHaveTextContent('Cost ledger');
    await expect(slot(canvasElement, 'ledger-kicker')).toHaveTextContent(
      'Metered + invoiced · Last changed',
    );
    await expect(slot(canvasElement, 'zone-note')).toHaveTextContent(
      /^Times in E[SD]T · billing days in UTC$/,
    );
    const t = FILLED_LEDGER.season.totals;
    await expect(slot(canvasElement, 'ledger-stat-season')).toHaveTextContent(
      dollars(t.countedCents),
    );
    await expect(slot(canvasElement, 'ledger-stat-month')).toHaveTextContent('October so far');
    await expect(slot(canvasElement, 'ledger-stat-largest')).toHaveTextContent('of the season');
    // Columns only for providers with spend; Clerk (nothing entered) has none.
    await expect(slots(canvasElement, 'ledger-column').map((c) => c.dataset.column)).toEqual([
      'convex',
      'vercel',
      'cloudflare',
      'fly',
      'anthropic',
      'apple',
    ]);
    await expect(slot(canvasElement, 'ledger-uses')).toHaveTextContent('Tooling');
    // Fly's September invoice, its estimate beside it.
    const flySep = must(
      slots(canvasElement, 'ledger-cell').find(
        (c) => c.dataset.column === 'fly' && c.dataset.month === '2026-09',
      ),
    );
    await expect(flySep).toHaveTextContent('$0.40');
    await expect(flySep.parentElement).toHaveTextContent(/est\. \$/);
    // Two Convex bills in September list; pressing the cell narrows the pane.
    const convexSep = must(
      slots(canvasElement, 'ledger-cell').find(
        (c) => c.dataset.column === 'convex' && c.dataset.month === '2026-09',
      ),
    );
    await expect(convexSep.dataset.action).toBe('list');
    await userEvent.click(convexSep);
    await waitFor(() => expect(args.calls?.went.at(-1)).toEqual({ cell: '2026-09.convex' }));
    await expect(slots(canvasElement, 'ledger-free-row').map((r) => r.dataset.meter)).toEqual([
      'open-meteo',
      'ors',
      'resend',
      'r2',
    ]);
    await expect(slots(canvasElement, 'ledger-invoice-card')).toHaveLength(7);
    await expect(slot(canvasElement, 'ledger-invoices')).not.toHaveTextContent(/bill ↗|pdf/i);
    await expect(slot(canvasElement, 'ledger-add')).toBeEnabled();
    await expect(canvasElement).not.toHaveTextContent(NOT_ICE);
    expectNoSidewaysScroll(canvasElement);
  },
};
export const FilledLight: Story = { ...Filled, globals: LIGHT };
export const FilledFourUp: Story = { name: 'Filled · four-up', ...four };

/** An admin without ledger editing: everything readable, no write control, cells not buttons. */
export const ReadOnly: Story = {
  args: { access: 'read' },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(maybe(canvasElement, 'ledger-add')).toBeNull();
    await expect(slot(canvasElement, 'ledger-rates')).toBeEnabled();
    const table = slot(canvasElement, 'ledger-table');
    await expect(within(table).queryAllByRole('button')).toHaveLength(0);
    await expect(slots(canvasElement, 'ledger-cell').length).toBeGreaterThan(0);
    // An invoice still opens, read-only, from the pane.
    await expect(slots(canvasElement, 'ledger-invoice-card')).toHaveLength(7);
  },
};
export const ReadOnlyLight: Story = { ...ReadOnly, globals: LIGHT };
export const ReadOnlyFourUp: Story = {
  name: 'Read-only · four-up',
  args: { access: 'read' },
  ...four,
};

/** An empty ledger for an admin without ledger editing: nothing entered yet, no button. */
export const EmptyReadOnly: Story = {
  args: { season: EMPTY_LEDGER.season, totals: EMPTY_LEDGER.totals, access: 'read' },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await expect(maybe(canvasElement, 'ledger-first-invoice')).toBeNull();
    await expect(maybe(canvasElement, 'ledger-pane-add')).toBeNull();
    await expect(slot(canvasElement, 'ledger-invoices-none')).toHaveTextContent(
      'No invoices have been entered yet.',
    );
  },
};
export const EmptyReadOnlyLight: Story = { ...EmptyReadOnly, globals: LIGHT };

/** A moderator: the page withheld — nothing read, no toast, no dollar. */
export const Withheld: Story = {
  args: { access: 'withheld' },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'ledger-withheld')).toHaveTextContent(
      'The cost ledger is for admins',
    );
    await expect(canvasElement).not.toHaveTextContent(/\$/);
    await expect(maybe(canvasElement, 'ledger-invoices')).toBeNull();
    await expect(document.querySelector('[data-slot="toast"]')).toBeNull();
  },
};
export const WithheldLight: Story = { ...Withheld, globals: LIGHT };
export const WithheldFourUp: Story = {
  name: 'Withheld · four-up',
  args: { access: 'withheld' },
  ...four,
};

/** The season read failed after an answer: its toast, and the page it held stays drawn. */
export const Failed: Story = {
  args: { failed: true },
  play: async ({ canvasElement }) => {
    await faceLoaded(slot(canvasElement, 'page-word'));
    await waitFor(() => expect(document.body).toHaveTextContent('Couldn’t load the ledger'));
    await expect(slots(canvasElement, 'ledger-column').length).toBeGreaterThan(0);
  },
};
export const FailedLight: Story = { ...Failed, globals: LIGHT };

/** The season read failed with nothing held: its toast, and the page's place stays empty. */
export const FailedNothingHeld: Story = {
  args: { failed: true, season: null },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(document.body).toHaveTextContent('Couldn’t load the ledger'));
    await expect(slot(canvasElement, 'ledger-failed')).toBeInTheDocument();
    await expect(maybe(canvasElement, 'ledger-loading')).toBeNull();
  },
};
export const FailedNothingHeldLight: Story = { ...FailedNothingHeld, globals: LIGHT };

/** A season past 500 invoices: it says its totals may be short. */
export const Truncated: Story = {
  args: { season: ledgerSeasonOf({ ...FILLED_RECORD, invoicesTruncated: true }) },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'ledger-truncated')).toHaveTextContent('may be short');
    await expect(slot(canvasElement, 'ledger-stat-season')).toHaveTextContent('May be short');
    await expect(slot(canvasElement, 'ledger-invoices-truncated')).toBeInTheDocument();
  },
};
export const TruncatedLight: Story = { ...Truncated, globals: LIGHT };

/** A cell holding several invoices, opened: the pane lists just those, with *Show all*. */
export const SeveralInvoices: Story = {
  args: { cell: '2026-09.convex', calls: { went: [] } as LedgerBoardCalls },
  play: async ({ canvasElement, args }) => {
    await expect(slot(canvasElement, 'ledger-invoices-narrowed')).toHaveTextContent(
      'Convex · Sep 2026',
    );
    await expect(slots(canvasElement, 'ledger-invoice-card')).toHaveLength(2);
    await userEvent.click(slot(canvasElement, 'ledger-show-all'));
    await expect(args.calls?.went.at(-1)).toBe('show-all');
  },
};
export const SeveralInvoicesLight: Story = { ...SeveralInvoices, globals: LIGHT };
export const SeveralInvoicesFourUp: Story = {
  name: 'Several invoices · four-up',
  args: { cell: '2026-09.convex' },
  ...four,
};

/** Loading: the head, and the page's place held. */
export const Loading: Story = {
  args: { season: null },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'ledger-loading')).toHaveAttribute('aria-busy', 'true');
    // The page's place holds no figure while its read loads (the lane's tail is the frame's read).
    await expect(slot(canvasElement, 'ledger-loading')).not.toHaveTextContent(/\$/);
  },
};
export const LoadingLight: Story = { ...Loading, globals: LIGHT };
