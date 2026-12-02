import type { LedgerMeterKey, LedgerRateKind } from '@skating/core';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, within } from 'storybook/test';

import { must } from '@/components/kit/storyKit';

import type { LedgerRateRef } from '../../ledgerSearch';
import {
  EMPTY_HISTORY,
  EMPTY_RECORD,
  FILLED_RECORD,
  LEDGER_NOW,
  ledgerRatesOf,
} from '../ledgerFixtures';
import type { LedgerAccess } from '../ledgerGates';
import type { LedgerHistoryView, LedgerRateView } from '../ledgerTypes';
import type { LedgerWrites } from '../useLedgerWrites';
import { ChangeRateView, type PreviewState } from './ChangeRate';
import { RatesSheetView } from './RatesSheet';
import {
  FLY_PREVIEW,
  FLY_PRICE_HISTORY,
  OPEN_METEO_LIMIT_HISTORY,
  RATES_HISTORY,
} from './sheetFixtures';
import { newRateDraft, type RateDraft } from './sheetModel';

/**
 * Boards *6.1 | Rates* and *6.1 | Rates | Change Rate* — the Rates sheet over the ledger, and Change
 * rate stacked on it, on the ledger's clock (14 Oct 2026). Rates filled (Fly's price with a change
 * scheduled for November, R2's price, four free tiers), Rates empty (an invitation per meter, no
 * number anywhere), read-only; Change rate for a backdated price with its reprice box, for a limit
 * with its period, and read-only. Each dark and light. By the ruling, no Anthropic rows; the unit is
 * the meter's one unit.
 */

type FrameProps = {
  access?: LedgerAccess;
  empty?: boolean;
  history?: LedgerHistoryView;
  /** Change rate open on this meter's price or limit. */
  change?: {
    meter: LedgerMeterKey;
    kind: LedgerRateKind;
    typed?: Partial<RateDraft>;
    preview?: PreviewState;
    history?: LedgerHistoryView;
  };
};

const noop = () => {};
const quietWrites: LedgerWrites = {
  addInvoice: async () => null,
  changeInvoice: async () => false,
  deleteInvoice: async () => false,
  setRate: async () => false,
  setRateNote: async () => false,
};

function Frame({ access = 'write', empty = false, history = RATES_HISTORY, change }: FrameProps) {
  const [main, setMain] = useState<HTMLElement | null>(null);
  const rates = ledgerRatesOf(empty ? EMPTY_RECORD : FILLED_RECORD);
  const rate: LedgerRateRef | undefined =
    change === undefined ? undefined : `${change.meter}.${change.kind}`;
  return (
    <div className="flex h-[77.5rem] w-[90rem] bg-bg">
      <div className="w-rail shrink-0 border-0 border-r border-solid border-line" />
      <main
        ref={setMain}
        className="relative min-w-0 flex-1 overflow-hidden p-gutter text-row text-fg3"
      >
        Cost ledger
        {main !== null && (
          <RatesSheetView
            access={access}
            writes={quietWrites}
            {...(rate !== undefined && { rate })}
            now={LEDGER_NOW}
            timeZone="America/New_York"
            onRate={noop}
            onClose={noop}
            rates={rates}
            history={empty ? EMPTY_HISTORY : history}
            container={main}
            modal={false}
            changeRate={
              change === undefined ? null : (
                <Change
                  access={access}
                  change={change}
                  inForce={
                    (change.kind === 'price' ? rates.prices : rates.limits).find(
                      (v) => v.meter === change.meter && v.effectiveDay <= LEDGER_NOW,
                    ) ?? null
                  }
                />
              )
            }
          />
        )}
      </main>
    </div>
  );
}

function Change({
  access,
  change,
  inForce,
}: {
  access: LedgerAccess;
  change: NonNullable<FrameProps['change']>;
  inForce: LedgerRateView | null;
}) {
  const [draft, setDraft] = useState<RateDraft>(() => ({
    ...newRateDraft(change.meter, change.kind, LEDGER_NOW, inForce),
    ...change.typed,
  }));
  return (
    <ChangeRateView
      meter={change.meter}
      kind={change.kind}
      access={access}
      writes={quietWrites}
      inForce={inForce}
      now={LEDGER_NOW}
      timeZone="America/New_York"
      onClose={noop}
      draft={draft}
      onDraft={setDraft}
      preview={change.preview ?? { state: 'none' }}
      history={change.history ?? EMPTY_HISTORY}
      onUndo={noop}
    />
  );
}

const meta = {
  title: 'Admin/Machinery/Cost ledger/Rates sheet',
  component: Frame,
  globals: { surface: 'admin', mode: 'dark' },
  parameters: { layout: 'fullscreen' },
  args: {},
} satisfies Meta<typeof Frame>;

export default meta;
type Story = StoryObj<typeof meta>;

const LIGHT = { surface: 'admin', mode: 'light' } as const;
const sheets = () => [...document.querySelectorAll<HTMLElement>('[data-slot="sheet-content"]')];
const rates = () => must(document.querySelector<HTMLElement>('[data-ledger-sheet="rates"]'));
const change = () => must(document.querySelector<HTMLElement>('[data-slot="ledger-change-rate"]'));

/** Filled: Fly's price with its change scheduled, R2's price, four free tiers each in its period. */
export const Filled: Story = {
  play: async () => {
    const sheet = rates();
    const fly = must(sheet.querySelector('[data-slot="ledger-rate-row"][data-meter="fly"]'));
    await expect(fly).toHaveTextContent('$0.0032');
    await expect(fly).toHaveTextContent('$0.0035 from 1 Nov');
    await expect(fly.querySelector('[data-slot="ledger-rate-track-scheduled"]')).not.toBeNull();
    await expect(sheet).toHaveTextContent('10 GB stored');
    await expect(sheet).toHaveTextContent('R2');
    await expect(sheet).not.toHaveTextContent('Anthropic');
    await expect(must(sheet.querySelector('[data-slot="ledger-rates-in-use"]'))).toHaveTextContent(
      '2 prices · 4 limits',
    );
  },
};
export const FilledLight: Story = { ...Filled, globals: LIGHT };

/** Empty: nothing typed, an invitation per meter, never a number. */
export const Empty: Story = {
  args: { empty: true },
  play: async () => {
    const sheet = rates();
    await expect(sheet.querySelectorAll('[data-slot="ledger-rate-empty-row"]')).toHaveLength(10);
    await expect(sheet).not.toHaveTextContent('$');
    await expect(within(sheet).getAllByRole('button', { name: 'Set a price' })).toHaveLength(5);
    await expect(within(sheet).getAllByRole('button', { name: 'Set a limit' })).toHaveLength(5);
  },
};
export const EmptyLight: Story = { ...Empty, globals: LIGHT };

/** Read-only: everything drawn, a row opens its history, nothing invites a number. */
export const ReadOnly: Story = {
  args: { access: 'read' },
  play: async () => {
    const sheet = rates();
    await expect(within(sheet).queryAllByRole('button', { name: 'Change' })).toHaveLength(0);
    await expect(within(sheet).getAllByRole('button', { name: 'History' }).length).toBe(6);
  },
};
export const ReadOnlyLight: Story = { ...ReadOnly, globals: LIGHT };

/** Change rate: Fly backdated to 1 October at $0.0035 — the reprice box, and the rate's history. */
export const ChangeBackdated: Story = {
  args: {
    change: {
      meter: 'fly',
      kind: 'price',
      typed: { price: '0.0035', day: '2026-10-01', note: 'Fly’s price change, 1 Oct' },
      preview: { state: 'ready', value: FLY_PREVIEW },
      history: FLY_PRICE_HISTORY,
    },
  },
  play: async () => {
    await expect(sheets()).toHaveLength(2);
    const box = must(change().querySelector('[data-slot="ledger-reprice"]'));
    await expect(box).toHaveTextContent('Reprices days already metered');
    await expect(box).toHaveTextContent('$0.12');
    await expect(box).toHaveTextContent('$0.13');
    await expect(box).toHaveTextContent('Months before Oct keep their price.');
    await expect(change()).toHaveTextContent(
      'Teagan set it · $0.0032 → $0.0035 per machine-minute',
    );
    // The price in use keeps its own note, edited in place; the form's note is the new version's.
    const note = must(change().querySelector('[data-slot="ledger-rate-in-force-note"]'));
    await expect(note).toHaveTextContent('Note on the price in use');
    await expect(
      must(note.querySelector('[data-slot="ledger-rate-in-force-note-input"]')),
    ).toHaveValue('shared-cpu-1x');
    await expect(note).toHaveTextContent('Changes only the note');
  },
};
export const ChangeBackdatedLight: Story = { ...ChangeBackdated, globals: LIGHT };

/** Change limit: Open-Meteo's free tier, a whole number of weighted calls a day. */
export const ChangeLimit: Story = {
  args: {
    change: {
      meter: 'open-meteo',
      kind: 'limit',
      typed: { day: '2026-11-01' },
      history: OPEN_METEO_LIMIT_HISTORY,
    },
  },
  play: async () => {
    const form = change();
    await expect(must(form.querySelector('[data-slot="ledger-rate-limit"]'))).toHaveValue('10000');
    await expect(form).toHaveTextContent('A day');
    await expect(form.querySelector('[data-slot="ledger-reprice"]')).toBeNull();
    await expect(form).toHaveTextContent('Older changes aren’t listed here.');
    // No note on the limit in use yet: an empty field that says how to add one.
    const input = must(form.querySelector('[data-slot="ledger-rate-in-force-note-input"]'));
    await expect(input).toHaveValue('');
    await expect(input).toHaveAttribute('placeholder', 'Add a note, then press Enter');
    await expect(form).toHaveTextContent('Note on the limit in use');
  },
};
export const ChangeLimitLight: Story = { ...ChangeLimit, globals: LIGHT };

/** Change rate for an admin without ledger editing: the figures and history, no Save, no preview. */
export const ChangeReadOnly: Story = {
  args: {
    access: 'read',
    change: { meter: 'fly', kind: 'price', history: FLY_PRICE_HISTORY },
  },
  play: async () => {
    const form = change();
    await expect(within(form).queryByRole('button', { name: /Save/ })).toBeNull();
    await expect(within(form).queryByRole('button', { name: 'Undo' })).toBeNull();
    await expect(form.querySelector('[data-slot="ledger-reprice"]')).toBeNull();
    // The note in use is read, never edited.
    await expect(
      must(form.querySelector('[data-slot="ledger-rate-in-force-note"]')),
    ).toHaveTextContent('shared-cpu-1x');
    await expect(form.querySelector('[data-slot="ledger-rate-in-force-note-input"]')).toBeNull();
  },
};
export const ChangeReadOnlyLight: Story = { ...ChangeReadOnly, globals: LIGHT };
