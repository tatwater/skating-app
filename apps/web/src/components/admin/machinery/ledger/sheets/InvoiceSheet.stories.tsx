import type { Meta, StoryObj } from '@storybook/react-vite';
import { ConvexError } from 'convex/values';
import { type ComponentProps, useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';
import { createToastManager, Toaster } from '@/components/kit/toast';

import { EMPTY_HISTORY, FILLED_LEDGER, LEDGER_NOW } from '../ledgerFixtures';
import { type LedgerServer, type LedgerWrites, useLedgerWrites } from '../useLedgerWrites';
import { InvoiceSheetView } from './InvoiceSheet';
import { CONVEX_SEP_HISTORY, INVOICES_HISTORY } from './sheetFixtures';

/**
 * Boards *6.1 | Add Invoice* and *6.1 | Edit Invoice* — the Cost ledger's right pane (390 wide) while
 * `?invoice=` is set, on the ledger's clock (14 Oct 2026). Add empty, prefilled from a cell, an annual
 * bill with its spread, an *Other* bill; Edit with its history (Undo where the server offers it), an
 * invoice that's been deleted, read-only for an admin without ledger editing, and a refused save
 * (the server's sentence in a toast). Each dark and light. By the ruling, no bill link, no file and no
 * native-unit row; *Covers* and *Invoice number* are added.
 */

type FrameProps = Partial<ComponentProps<typeof InvoiceSheetView>> & {
  /** The writes' server answers with this refusal. */
  refusal?: string;
};

const noop = () => {};
const quietWrites: LedgerWrites = {
  addInvoice: async () => null,
  changeInvoice: async () => false,
  deleteInvoice: async () => false,
  setRate: async () => false,
  setRateNote: async () => false,
};

function Frame({ refusal, ...props }: FrameProps) {
  const [manager] = useState(createToastManager);
  const [box, setBox] = useState<HTMLElement | null>(null);
  const refused = async (): Promise<never> => {
    throw new ConvexError(refusal ?? '');
  };
  const writes = useLedgerWrites({
    server: {
      addInvoice: refused,
      changeInvoice: refused,
      deleteInvoice: refused,
      setRate: refused,
      setRateNote: refused,
    } as unknown as LedgerServer,
    announce: async () => {},
    manager,
  });
  return (
    <div
      ref={setBox}
      className="relative h-[70.875rem] w-[24.375rem] border-0 border-l border-solid border-line bg-bg"
    >
      <InvoiceSheetView
        mode={{ kind: 'add' }}
        access="write"
        writes={refusal === undefined ? quietWrites : writes}
        season={2026}
        now={LEDGER_NOW}
        timeZone="America/New_York"
        onClose={noop}
        history={INVOICES_HISTORY}
        onUndo={noop}
        {...props}
      />
      {box !== null && <Toaster manager={manager} contained container={box} />}
    </div>
  );
}

const meta = {
  title: 'Admin/Machinery/Cost ledger/Invoice sheet',
  component: Frame,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'centered' },
  args: {},
} satisfies Meta<typeof Frame>;

export default meta;
type Story = StoryObj<typeof meta>;

const LIGHT = { surface: 'admin', mode: 'light' } as const;
const slot = (root: ParentNode, name: string) =>
  must(root.querySelector<HTMLElement>(`[data-slot="${name}"]`));
const CONVEX_SEP = must(FILLED_LEDGER.season.invoices.find((i) => i.id === 'inv_convex_2026-09'));
const CREDIT =
  'Type an amount between $0.01 and $100,000. Credits and refunds can’t be entered yet.';

/** Add, nothing typed: this month, one month, Save waiting on a provider and an amount. */
export const AddEmpty: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('heading', { name: 'Add an invoice' })).toBeVisible();
    await expect(c.getByRole('button', { name: /Save invoice/ })).toBeDisabled();
    await expect(c.getByRole('button', { name: 'Month' })).toHaveTextContent('October 2026');
    // The ruling: no bill link, no file, no native unit.
    await expect(canvasElement).not.toHaveTextContent(/link or file|drop the PDF|native unit/i);
    await expect(slot(canvasElement, 'ledger-history')).toHaveTextContent(
      'Teagan added Vercel · Sep 2026',
    );
  },
};
export const AddEmptyLight: Story = { ...AddEmpty, globals: LIGHT };

/** Add from an empty cell: its provider and month prefilled. */
export const AddFromCell: Story = {
  args: { mode: { kind: 'add', provider: 'vercel', month: '2026-08' } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('combobox', { name: 'Provider' })).toHaveTextContent('Vercel');
    await expect(c.getByRole('button', { name: 'Month' })).toHaveTextContent('August 2026');
  },
};
export const AddFromCellLight: Story = { ...AddFromCell, globals: LIGHT };

/** An annual bill: $99.99 over twelve months, and how the ledger will spread it. */
export const AddAnnualBill: Story = {
  args: {
    mode: { kind: 'add', provider: 'apple', month: '2026-10' },
    typed: { amount: '99.99', monthsCovered: 12, note: 'Developer Program, a year' },
  },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'ledger-invoice-spread')).toHaveTextContent(
      'Spread over Oct 2026 to Sep 2027: three months at $8.34, nine at $8.33.',
    );
    await expect(within(canvasElement).getByRole('button', { name: /Save invoice/ })).toBeEnabled();
  },
};
export const AddAnnualBillLight: Story = { ...AddAnnualBill, globals: LIGHT };

/** *Other*: the bill's own name, and whether it runs the app or is tooling. */
export const AddOther: Story = {
  args: {
    typed: { provider: 'other', otherName: 'Domain registrar', otherUse: 'running', amount: '18' },
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('radio', { name: 'It runs the app' })).toBeChecked();
    await expect(slot(canvasElement, 'ledger-invoice-other-name')).toHaveValue('Domain registrar');
  },
};
export const AddOtherLight: Story = { ...AddOther, globals: LIGHT };

/** Edit: the bill prefilled, Save changes / Cancel / Delete, and this invoice's history. */
export const Edit: Story = {
  args: {
    mode: { kind: 'edit', invoiceId: CONVEX_SEP.id, invoice: CONVEX_SEP },
    history: CONVEX_SEP_HISTORY,
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('heading', { name: 'Edit invoice' })).toBeVisible();
    await expect(slot(canvasElement, 'ledger-invoice-amount')).toHaveValue('25.00');
    await expect(c.getByRole('button', { name: 'Delete' })).toBeEnabled();
    await expect(slot(canvasElement, 'ledger-history')).toHaveTextContent(
      'Teagan changed the amount · $20.00 → $25.00',
    );
    await expect(c.getAllByRole('button', { name: 'Undo' })).toHaveLength(1);
  },
};
export const EditLight: Story = { ...Edit, globals: LIGHT };

/** An invoice that's been deleted: it says so, offers no edit, and keeps its history. */
export const EditDeleted: Story = {
  args: {
    mode: { kind: 'edit', invoiceId: 'inv_convex_2026-07', invoice: null },
    history: {
      lines: INVOICES_HISTORY.lines.filter((l) => l.targetId === 'inv_convex_2026-07'),
      truncated: false,
    },
  },
  play: async ({ canvasElement }) => {
    await expect(slot(canvasElement, 'ledger-invoice-gone')).toHaveTextContent(
      'This invoice isn’t in the ledger',
    );
    await expect(canvasElement.querySelector('[data-slot="ledger-invoice-form"]')).toBeNull();
  },
};
export const EditDeletedLight: Story = { ...EditDeleted, globals: LIGHT };

/** An admin without ledger editing: every field disabled, no Save, no Delete, no Undo. */
export const EditReadOnly: Story = {
  args: {
    mode: { kind: 'edit', invoiceId: CONVEX_SEP.id, invoice: CONVEX_SEP },
    access: 'read',
    history: CONVEX_SEP_HISTORY,
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('heading', { name: 'Invoice' })).toBeVisible();
    await expect(slot(canvasElement, 'ledger-invoice-amount')).toBeDisabled();
    await expect(c.queryByRole('button', { name: /Save/ })).toBeNull();
    await expect(c.queryByRole('button', { name: 'Delete' })).toBeNull();
    await expect(c.queryByRole('button', { name: 'Undo' })).toBeNull();
  },
};
export const EditReadOnlyLight: Story = { ...EditReadOnly, globals: LIGHT };

/** A refused save: the server's sentence in a toast naming the bill; the form keeps what was typed. */
export const RefusedSave: Story = {
  args: {
    refusal: CREDIT,
    mode: { kind: 'add', provider: 'convex', month: '2026-09' },
    typed: { amount: '25' },
    history: EMPTY_HISTORY,
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole('button', { name: /Save invoice/ }));
    const toast = await waitFor(() =>
      must(canvasElement.querySelector<HTMLElement>('[data-slot="toast"]')),
    );
    await expect(toast).toHaveTextContent('Invoice not added · Convex · Sep 2026');
    await expect(toast).toHaveTextContent('Credits and refunds can’t be entered yet');
    await expect(slot(canvasElement, 'ledger-invoice-amount')).toHaveValue('25');
    // Never printed in place.
    await expect(slot(canvasElement, 'ledger-invoice-sheet')).not.toHaveTextContent('Credits');
  },
};
export const RefusedSaveLight: Story = { ...RefusedSave, globals: LIGHT };
