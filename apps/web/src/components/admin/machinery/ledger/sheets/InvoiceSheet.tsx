import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  LEDGER_INVOICE_NUMBER_MAX,
  LEDGER_MAX_MONTHS_COVERED,
  LEDGER_NOTE_MAX,
  LEDGER_OTHER_NAME_MAX,
  LEDGER_PROVIDER_KEYS,
  LEDGER_PROVIDERS,
  type LedgerMonth,
  type LedgerProviderKey,
  type LedgerUse,
} from '@skating/core';
import { type KeyboardEvent, useState } from 'react';

import { Button } from '@/components/kit/button';
import { Field, FieldLabel, Input, InputGroup, InputGroupIcon } from '@/components/kit/input';
import { Kbd } from '@/components/kit/kbd';
import { NumberField } from '@/components/kit/number-field';
import { RadioGroup, RadioRow } from '@/components/kit/radio';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/kit/select';

import { isFailed, read, useConsoleReadSet } from '../../../reads/consoleReads';
import { useUndo } from '../../../shell/undo';
import { useFailureToast } from '../../crons/CronRunsDrawer';
import { type LedgerAccess, writesLedger } from '../ledgerGates';
import type {
  LedgerHistoryLine,
  LedgerHistoryTarget,
  LedgerHistoryView,
  LedgerInvoiceView,
} from '../ledgerTypes';
import type { LedgerWrites } from '../useLedgerWrites';
import { LedgerHistory } from './LedgerHistory';
import { MonthPicker } from './MonthPicker';
import {
  billLabel,
  draftOfInvoice,
  type InvoiceDraft,
  invoiceArgsOf,
  monthShort,
  newInvoiceDraft,
  parseCents,
  spreadRuns,
} from './sheetModel';
import * as W from './sheetWords';

/**
 * **Add an invoice / Edit invoice** (boards *6.1 | Add Invoice*, *6.1 | Edit Invoice*) — the page's
 * right pane while `?invoice=` is set, in place of the *Invoices* list.
 *
 * The form (ruling 3, D361, D363): provider (core's fixed list in picker order, grouped by whether
 * it runs the app or is tooling, with *Other*, which asks a name and which of the two it is), month
 * (the season's months in a grid, none after this one), amount in dollars typed as is (sent as
 * integer cents, parsed as text: `sheetModel.parseCents`), *covers N months* (1–36, with the spread
 * core will count), invoice number and note, both optional. **No bill link, no file, no "drop the
 * PDF"**, and no *native unit* row (it folds into the note). Save ⌘S / Discard; Edit is Save changes
 * / Cancel / Delete. The history below: every invoice's on Add, this one's on Edit, each line naming
 * its author.
 *
 * With `read` access, Edit draws the invoice and its history read-only — every field disabled, no
 * Save, no Delete, no Undo; Add is never mounted (the page drops `invoice=new`). Every refusal is the
 * write path's toast; the form keeps what was typed, and the pane closes only once a write lands.
 */
export type InvoiceSheetMode =
  | { kind: 'add'; provider?: LedgerProviderKey; month?: LedgerMonth }
  /** `invoice: null` — the id isn't a live invoice of this season (deleted, or another season). */
  | { kind: 'edit'; invoiceId: string; invoice: LedgerInvoiceView | null };

export type InvoiceSheetProps = {
  mode: InvoiceSheetMode;
  access: LedgerAccess;
  writes: LedgerWrites;
  /** The season shown: its months bound the month picker's default. */
  season: number;
  now: number;
  timeZone?: string;
  /** Back to the *Invoices* list (Cancel, Discard, Esc, and after any write lands). */
  onClose: () => void;
};

/** The pane, wired: its history read (only while open; a failure is a toast) and the undo. */
export function InvoiceSheet(props: InvoiceSheetProps) {
  const { mode, access } = props;
  const target: LedgerHistoryTarget =
    mode.kind === 'add'
      ? { kind: 'invoices' }
      : { kind: 'invoice', invoiceId: mode.invoiceId as Id<'ledgerInvoices'> };
  const { reads } = useConsoleReadSet({
    history: access === 'withheld' ? null : read(api.ledger.history, { target }),
  });
  const history = reads.history;
  useFailureToast(
    isFailed(history) ? history : null,
    W.HISTORY_FAILED,
    `ledger-history:${JSON.stringify(target)}`,
  );
  const { undo } = useUndo();
  return (
    <InvoiceSheetView
      key={
        mode.kind === 'add'
          ? `add:${mode.provider}:${mode.month}`
          : // The invoice's fields too: when they change under the form (an Undo, another editor's
            // save), the form starts again from them, so a later Save never sends stale values back.
            `edit:${mode.invoiceId}:${mode.invoice === null ? 'gone' : invoiceKey(mode.invoice)}`
      }
      {...props}
      history={isFailed(history) ? null : history}
      onUndo={(line) => undo({ actionId: line.actionId, needsReason: false, action: line.action })}
    />
  );
}

export type InvoiceSheetViewProps = InvoiceSheetProps & {
  history: LedgerHistoryView | null | undefined;
  /** Undo a history line (drawn for a ledger editor only). */
  onUndo?: (line: LedgerHistoryLine) => void;
  /** Fields typed already (a story's or a test's draft). */
  typed?: Partial<InvoiceDraft>;
};

/** An invoice's editable fields, as a key: the form restarts when any of them changes. */
const invoiceKey = (i: LedgerInvoiceView): string =>
  JSON.stringify([
    i.provider,
    i.otherName,
    i.use,
    i.month,
    i.monthsCovered,
    i.amountCents,
    i.number,
    i.note,
    i.updatedAt,
  ]);

/** What Esc belongs to before the pane does. */
const FIELD = 'input, textarea, [contenteditable="true"], [role="combobox"]';

const GROUPED: { use: LedgerUse | 'other'; keys: LedgerProviderKey[] }[] = [
  {
    use: 'running',
    keys: LEDGER_PROVIDER_KEYS.filter((k) => LEDGER_PROVIDERS[k].use === 'running'),
  },
  {
    use: 'tooling',
    keys: LEDGER_PROVIDER_KEYS.filter((k) => LEDGER_PROVIDERS[k].use === 'tooling'),
  },
  { use: 'other', keys: ['other'] },
];
const PROVIDER_ITEMS = Object.fromEntries(
  LEDGER_PROVIDER_KEYS.map((k) => [k, LEDGER_PROVIDERS[k].label]),
);

const KICKER = 'text-kick leading-none font-medium tracking-kick text-fg3 uppercase';

/** The pane, drawn: the form and the history. */
export function InvoiceSheetView({
  mode,
  access,
  season,
  writes,
  now,
  timeZone,
  onClose,
  history,
  onUndo,
  typed,
}: InvoiceSheetViewProps) {
  const canWrite = writesLedger(access);
  const gone = mode.kind === 'edit' && mode.invoice === null;
  const [draft, setDraft] = useState<InvoiceDraft>(() => ({
    ...(mode.kind === 'add'
      ? newInvoiceDraft(
          now,
          {
            ...(mode.provider !== undefined && { provider: mode.provider }),
            ...(mode.month !== undefined && { month: mode.month }),
          },
          season,
        )
      : mode.invoice !== null
        ? draftOfInvoice(mode.invoice)
        : newInvoiceDraft(now)),
    ...typed,
  }));
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const set = <K extends keyof InvoiceDraft>(key: K, value: InvoiceDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const sent = invoiceArgsOf(draft, now);
  const subject = {
    label: billLabel(draft),
    monthText: draft.month === null ? '' : monthShort(draft.month),
  };
  const amount = parseCents(draft.amount);
  const covered = draft.monthsCovered;
  const spread =
    amount.ok &&
    draft.month !== null &&
    covered !== null &&
    Number.isInteger(covered) &&
    covered >= 1 &&
    covered <= LEDGER_MAX_MONTHS_COVERED
      ? W.spreadLine(spreadRuns(amount.value, covered, draft.month))
      : null;

  const save = async () => {
    if (!canWrite || !sent.ok || busy !== null || gone) return;
    setBusy('save');
    try {
      if (mode.kind === 'add') {
        const id = await writes.addInvoice(sent.args, subject);
        if (id !== null) onClose();
      } else {
        const landed = await writes.changeInvoice(
          { invoiceId: mode.invoiceId as Id<'ledgerInvoices'>, ...sent.args },
          subject,
        );
        if (landed) onClose();
      }
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!canWrite || mode.kind !== 'edit' || mode.invoice === null || busy !== null) return;
    setBusy('delete');
    try {
      const landed = await writes.deleteInvoice(mode.invoiceId as Id<'ledgerInvoices'>, {
        label: mode.invoice.label,
        monthText: monthShort(mode.invoice.month),
      });
      if (landed) onClose();
    } finally {
      setBusy(null);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void save();
      return;
    }
    if (e.key === 'Escape') {
      // Esc in a field leaves the field; outside one it goes back to the list.
      if (e.target instanceof HTMLElement && e.target.closest(FIELD)) {
        e.preventDefault();
        e.target.blur();
      } else onClose();
    }
  };

  const title = mode.kind === 'add' ? W.ADD_TITLE : canWrite ? W.EDIT_TITLE : W.VIEW_TITLE;
  const readOnly = !canWrite;
  const amountBad = draft.amount.trim() !== '' && !amount.ok;

  return (
    <section
      data-slot="ledger-invoice-sheet"
      data-mode={mode.kind}
      data-access={access}
      aria-label={title}
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 w-full flex-col bg-bg text-fg"
    >
      <header className="flex h-9 shrink-0 items-center border-0 border-b border-solid border-line px-gutter">
        <h2 className="m-0 text-assist leading-none font-medium tracking-kick text-fg uppercase">
          {title}
        </h2>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-(--space-10) overflow-y-auto px-gutter pt-(--space-4) pb-(--space-8)">
        {gone ? (
          <div data-slot="ledger-invoice-gone" className="flex flex-col gap-(--space-3)">
            <p className="m-0 text-row font-medium text-fg">{W.GONE_TITLE}</p>
            <p className="m-0 text-assist leading-list text-fg3">{W.GONE_LINE}</p>
            <Button className="self-start" onClick={onClose}>
              {W.CLOSE}
            </Button>
          </div>
        ) : (
          <form
            data-slot="ledger-invoice-form"
            className="flex flex-col gap-(--space-3_5)"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <Field disabled={readOnly}>
              <FieldLabel>{W.PROVIDER}</FieldLabel>
              <Select
                items={PROVIDER_ITEMS}
                value={draft.provider}
                disabled={readOnly}
                onValueChange={(v) => {
                  if (v !== null) set('provider', v as LedgerProviderKey);
                }}
              >
                <SelectTrigger aria-label={W.PROVIDER} data-slot="ledger-invoice-provider">
                  <SelectValue placeholder={W.PROVIDER_PLACEHOLDER} />
                </SelectTrigger>
                <SelectContent>
                  {GROUPED.map((g) => (
                    <SelectGroup key={g.use}>
                      <SelectGroupLabel>{W.USE_GROUP[g.use]}</SelectGroupLabel>
                      {g.keys.map((k) => (
                        <SelectItem key={k} value={k}>
                          {LEDGER_PROVIDERS[k].label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            {draft.provider === 'other' && (
              <>
                <Field disabled={readOnly}>
                  <FieldLabel>{W.OTHER_NAME}</FieldLabel>
                  <Input
                    data-slot="ledger-invoice-other-name"
                    value={draft.otherName}
                    maxLength={LEDGER_OTHER_NAME_MAX}
                    placeholder={W.OTHER_NAME_PLACEHOLDER}
                    onChange={(e) => set('otherName', e.target.value)}
                  />
                </Field>
                <div className="flex flex-col gap-(--space-2)">
                  <span className={KICKER}>{W.OTHER_USE}</span>
                  <RadioGroup
                    aria-label={W.OTHER_USE}
                    data-slot="ledger-invoice-other-use"
                    value={draft.otherUse ?? ''}
                    disabled={readOnly}
                    onValueChange={(v) => set('otherUse', v as LedgerUse)}
                    className="flex-row gap-(--space-5)"
                  >
                    <RadioRow value="running" label={W.OTHER_USE_LABEL.running} />
                    <RadioRow value="tooling" label={W.OTHER_USE_LABEL.tooling} />
                  </RadioGroup>
                </div>
              </>
            )}

            <div className="grid grid-cols-2 gap-(--space-4)">
              <div className="flex min-w-0 flex-col gap-(--space-1_5)">
                <span className={KICKER}>{W.MONTH}</span>
                <MonthPicker
                  aria-label={W.MONTH}
                  value={draft.month}
                  onValueChange={(m) => set('month', m)}
                  now={now}
                  disabled={readOnly}
                  placeholder={W.MONTH_PLACEHOLDER}
                />
              </div>
              <Field disabled={readOnly} invalid={amountBad}>
                <FieldLabel>{W.AMOUNT}</FieldLabel>
                <InputGroup>
                  <InputGroupIcon className="text-fg3">$</InputGroupIcon>
                  <Input
                    data-slot="ledger-invoice-amount"
                    inputMode="decimal"
                    autoComplete="off"
                    value={draft.amount}
                    placeholder={W.AMOUNT_PLACEHOLDER}
                    aria-invalid={amountBad || undefined}
                    onChange={(e) => set('amount', e.target.value)}
                  />
                </InputGroup>
              </Field>
            </div>

            <div className="flex flex-col gap-(--space-1_5)">
              <NumberField
                label={W.COVERS}
                data-slot="ledger-invoice-covers"
                value={draft.monthsCovered}
                min={1}
                max={LEDGER_MAX_MONTHS_COVERED}
                step={1}
                format={{ maximumFractionDigits: 0 }}
                unit={W.COVERS_UNIT(draft.monthsCovered)}
                disabled={readOnly}
                onValueChange={(v) => set('monthsCovered', v)}
              />
              {spread !== null && (
                <p
                  data-slot="ledger-invoice-spread"
                  className="m-0 text-assist leading-list text-fg3"
                >
                  {spread}
                </p>
              )}
            </div>

            <Field disabled={readOnly}>
              <FieldLabel>{W.NUMBER}</FieldLabel>
              <Input
                data-slot="ledger-invoice-number"
                value={draft.number}
                maxLength={LEDGER_INVOICE_NUMBER_MAX}
                placeholder={W.NUMBER_PLACEHOLDER}
                onChange={(e) => set('number', e.target.value)}
              />
            </Field>
            <Field disabled={readOnly}>
              <FieldLabel>{W.NOTE}</FieldLabel>
              <Input
                data-slot="ledger-invoice-note"
                value={draft.note}
                maxLength={LEDGER_NOTE_MAX}
                placeholder={W.NOTE_PLACEHOLDER}
                onChange={(e) => set('note', e.target.value)}
              />
            </Field>

            <div className="mt-(--space-1) flex items-center gap-(--space-3)">
              {canWrite ? (
                <>
                  <Button
                    type="submit"
                    variant="primary"
                    data-slot="ledger-invoice-save"
                    disabled={!sent.ok}
                    loading={busy === 'save'}
                  >
                    {mode.kind === 'add' ? W.SAVE_INVOICE : W.SAVE_CHANGES}
                    <Kbd variant="dim" aria-hidden="true">
                      ⌘S
                    </Kbd>
                  </Button>
                  <Button type="button" onClick={onClose} data-slot="ledger-invoice-discard">
                    {mode.kind === 'add' ? W.DISCARD : W.CANCEL}
                  </Button>
                  {mode.kind === 'edit' && (
                    <Button
                      type="button"
                      variant="danger"
                      className="ml-auto"
                      data-slot="ledger-invoice-delete"
                      loading={busy === 'delete'}
                      onClick={() => void remove()}
                    >
                      {W.DELETE}
                    </Button>
                  )}
                </>
              ) : (
                <Button type="button" onClick={onClose} data-slot="ledger-invoice-close">
                  {W.CLOSE}
                </Button>
              )}
            </div>
          </form>
        )}

        <LedgerHistory
          title={mode.kind === 'add' ? W.HISTORY_ALL : W.HISTORY_ONE}
          scope={mode.kind === 'add' ? 'all' : 'one'}
          empty={mode.kind === 'add' ? W.HISTORY_EMPTY_ALL : W.HISTORY_EMPTY_ONE}
          history={history}
          now={now}
          {...(timeZone !== undefined && { timeZone })}
          {...(canWrite && onUndo !== undefined && { onUndo })}
        />
      </div>
    </section>
  );
}
