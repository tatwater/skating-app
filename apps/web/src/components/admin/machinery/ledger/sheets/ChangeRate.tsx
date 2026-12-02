import { api } from '@skating/convex/api';
import {
  LEDGER_LIMIT_PERIODS,
  LEDGER_METERS,
  LEDGER_NOTE_MAX,
  type LedgerLimitPeriod,
  type LedgerMeterKey,
  type LedgerRateKind,
} from '@skating/core';
import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react';

import { Button } from '@/components/kit/button';
import { CheckboxRow } from '@/components/kit/checkbox';
import {
  Field,
  FieldDescription,
  FieldLabel,
  Input,
  InputGroup,
  InputGroupIcon,
  InputGroupKbd,
} from '@/components/kit/input';
import { Kbd } from '@/components/kit/kbd';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/kit/select';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/kit/sheet';
import { cn } from '@/lib/utils';
import { useDraft } from '../../../body/tabs/tabParts';
import { isFailed, read, useConsoleReadSet } from '../../../reads/consoleReads';
import { useUndo } from '../../../shell/undo';
import { useFailureToast } from '../../crons/CronRunsDrawer';
import { centsWords } from '../../frame/ledgerFrame';
import { type LedgerAccess, writesLedger } from '../ledgerGates';
import type {
  LedgerHistoryLine,
  LedgerHistoryView,
  LedgerRateView,
  LedgerRepricePreviewView,
} from '../ledgerTypes';
import type { LedgerWrites } from '../useLedgerWrites';
import { LedgerHistory } from './LedgerHistory';
import {
  formatMicros,
  formatQuantity,
  monthAbbr,
  newRateDraft,
  parseLimitBase,
  parseMicros,
  previewArgsOf,
  type RateDraft,
  rateArgsOf,
  rateDayBounds,
  utcDayShort,
} from './sheetModel';
import * as W from './sheetWords';
import { usePreviewAsk } from './usePreviewAsk';

/**
 * **Change rate** (board *6.1 | Rates | Change Rate*) — the second, narrower sheet over Rates while
 * `?rate=<meter>.<kind>`: one meter's price or free-tier limit, as a new version from an effective
 * day (D227, D362; never an overwrite).
 *
 * - **A price** is typed in dollars per unit and sent as integer micro-dollars, parsed as text
 *   (`sheetModel.parseMicros`; $0 to $10,000, 0 allowed). **A limit** is a whole number of the
 *   meter's units above zero and the period the provider counts it over. The unit is the meter's one
 *   unit (Ma135), shown, not picked.
 * - **Effective from** a whole UTC day, at most a year ahead; a backdated price reprices every metered
 *   day since. *Stop* ends the price or limit from that day (offered once there's one to stop).
 * - **The reprice box** (`ledger.repricePreview`, a price only, an editor only): asked once the draft
 *   passes the form's own checks and has rested ({@link usePreviewAsk}), it says the days it
 *   reprices, the dollars before and after, and which months keep their price. A preview the server
 *   refuses is quiet form state, never a toast; the save's refusal is the write path's toast — a
 *   version identical to the one in force *changes nothing* (Ma139).
 * - **The note on the version in use** is edited in place (Ma139), in the console's in-place
 *   vocabulary — the kit's underline input with its ⏎ hint, saved on Enter or on leaving the field,
 *   Esc putting it back (as a landmark's name is): no new version, nothing repriced, its own audit
 *   row and Undo (`ledger.setRateNote`); a refusal is the write path's toast, never inline. The
 *   form's own *Note* stays the new version's.
 * - **Read-only** (an admin without ledger editing): the figures, the note in use and the history,
 *   no field, no Save, no preview.
 */
export type ChangeRateProps = {
  meter: LedgerMeterKey;
  kind: LedgerRateKind;
  access: LedgerAccess;
  writes: LedgerWrites;
  /** The version in force today and those scheduled (from the Rates sheet's read). */
  inForce: LedgerRateView | null;
  now: number;
  timeZone?: string;
  /** Close Change rate (Cancel, Esc, a save that landed). */
  onClose: () => void;
};

/** Change rate, wired: its history and its preview, read only while open; failures are toasts. */
export function ChangeRate(props: ChangeRateProps) {
  const { meter, kind, access, now } = props;
  const canWrite = writesLedger(access);
  const [draft, setDraft] = useState<RateDraft>(() =>
    newRateDraft(meter, kind, now, props.inForce),
  );
  const asked = usePreviewAsk(canWrite ? previewArgsOf(draft, now) : null);
  const { reads } = useConsoleReadSet({
    history: read(api.ledger.history, { target: { kind: 'rate', meter, rateKind: kind } }),
    preview: asked === null ? null : read(api.ledger.repricePreview, asked),
  });
  const history = reads.history;
  useFailureToast(
    isFailed(history) ? history : null,
    W.HISTORY_FAILED,
    `ledger-rate-history:${meter}.${kind}`,
  );
  const preview: PreviewState =
    !canWrite || kind !== 'price'
      ? { state: 'none' }
      : previewArgsOf(draft, now) === null
        ? { state: 'none' }
        : asked === null || reads.preview === undefined
          ? { state: 'waiting' }
          : isFailed(reads.preview)
            ? { state: 'quiet' }
            : { state: 'ready', value: reads.preview };
  const { undo } = useUndo();
  return (
    <ChangeRateView
      {...props}
      draft={draft}
      onDraft={setDraft}
      preview={preview}
      history={isFailed(history) ? null : history}
      onUndo={(line) => undo({ actionId: line.actionId, needsReason: false, action: line.action })}
    />
  );
}

/** The reprice box's state: nothing to show, on its way, refused (quiet), or its answer. */
export type PreviewState =
  | { state: 'none' }
  | { state: 'waiting' }
  | { state: 'quiet' }
  | { state: 'ready'; value: LedgerRepricePreviewView };

export type ChangeRateViewProps = ChangeRateProps & {
  draft: RateDraft;
  onDraft: (draft: RateDraft) => void;
  preview: PreviewState;
  history: LedgerHistoryView | null | undefined;
  onUndo?: (line: LedgerHistoryLine) => void;
};

const FIELD = 'input, textarea, [contenteditable="true"], [role="combobox"]';
const PERIOD_ITEMS = W.PERIOD_OPTIONS;

/** The sheet's body, drawn (the stories' and tests' entry: no read). */
export function ChangeRateView({
  meter,
  kind,
  access,
  writes,
  inForce,
  now,
  timeZone,
  onClose,
  draft,
  onDraft,
  preview,
  history,
  onUndo,
}: ChangeRateViewProps) {
  const canWrite = writesLedger(access);
  const readOnly = !canWrite;
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof RateDraft>(key: K, value: RateDraft[K]) =>
    onDraft({ ...draft, [key]: value });
  const sent = rateArgsOf(draft, now);
  const label = W.METER_LABEL[meter];
  const price = kind === 'price';
  const bounds = rateDayBounds(now);
  const priceBad = !draft.stops && draft.price.trim() !== '' && !parseMicros(draft.price).ok;
  const limitBad =
    !draft.stops && draft.limit.trim() !== '' && !parseLimitBase(draft.limit, meter).ok;

  const save = async () => {
    if (!canWrite || !sent.ok || busy) return;
    setBusy(true);
    try {
      if (await writes.setRate(sent.args, { meter, kind })) onClose();
    } finally {
      setBusy(false);
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void save();
    }
    if (e.key === 'Escape' && e.target instanceof HTMLElement && e.target.closest(FIELD)) {
      // Esc in a field leaves the field; the sheet's own Esc closes it from outside one.
      e.preventDefault();
      e.stopPropagation();
      e.target.blur();
    }
  };

  return (
    <section
      aria-label={price ? W.CHANGE_PRICE_TITLE : W.CHANGE_LIMIT_TITLE}
      data-slot="ledger-change-rate"
      data-meter={meter}
      data-kind={kind}
      data-access={access}
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={onKeyDown}
    >
      <SheetHeader>
        <SheetTitle>{price ? W.CHANGE_PRICE_TITLE : W.CHANGE_LIMIT_TITLE}</SheetTitle>
        <SheetDescription>
          {label} · {W.unitName(meter)}
        </SheetDescription>
      </SheetHeader>
      <SheetBody className="gap-(--space-10)">
        {inForce !== null && (
          <InForceNote
            // One field per version: a draft or a save in flight never moves to a version set since.
            key={inForce.id}
            version={inForce}
            canWrite={canWrite}
            onSave={(note) =>
              writes.setRateNote(
                { rateId: inForce.id, ...(note !== '' && { note }) },
                { meter, kind },
              )
            }
          />
        )}
        <form
          data-slot="ledger-rate-form"
          className="flex flex-col gap-(--space-3_5)"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="grid grid-cols-2 gap-(--space-4)">
            <Field disabled>
              <FieldLabel>{W.UNIT}</FieldLabel>
              <Input data-slot="ledger-rate-unit" value={W.unitName(meter)} readOnly disabled />
            </Field>
            {price ? (
              <Field disabled={readOnly || draft.stops} invalid={priceBad}>
                <FieldLabel>{W.PRICE_PER_UNIT}</FieldLabel>
                <InputGroup>
                  <InputGroupIcon className="text-fg3">$</InputGroupIcon>
                  <Input
                    data-slot="ledger-rate-price"
                    className="font-(family-name:--family-mono)"
                    inputMode="decimal"
                    autoComplete="off"
                    value={draft.price}
                    placeholder={W.PRICE_PLACEHOLDER}
                    aria-invalid={priceBad || undefined}
                    onChange={(e) => set('price', e.target.value)}
                  />
                </InputGroup>
              </Field>
            ) : (
              <Field disabled={readOnly || draft.stops} invalid={limitBad}>
                <FieldLabel>{W.FREE_UP_TO}</FieldLabel>
                <Input
                  data-slot="ledger-rate-limit"
                  className="font-(family-name:--family-mono)"
                  inputMode="numeric"
                  autoComplete="off"
                  value={draft.limit}
                  placeholder={W.LIMIT_PLACEHOLDER}
                  aria-invalid={limitBad || undefined}
                  onChange={(e) => set('limit', e.target.value)}
                />
              </Field>
            )}
          </div>

          {!price && (
            <Field disabled={readOnly || draft.stops}>
              <FieldLabel>{W.PERIOD}</FieldLabel>
              <Select
                items={PERIOD_ITEMS}
                value={draft.period}
                disabled={readOnly || draft.stops}
                onValueChange={(v) => {
                  if (v !== null) set('period', v as LedgerLimitPeriod);
                }}
              >
                <SelectTrigger aria-label={W.PERIOD} data-slot="ledger-rate-period">
                  <SelectValue placeholder={W.PERIOD_PLACEHOLDER} />
                </SelectTrigger>
                <SelectContent>
                  {LEDGER_LIMIT_PERIODS.map((p) => (
                    <SelectItem key={p} value={p}>
                      {W.PERIOD_OPTIONS[p]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}

          <Field disabled={readOnly}>
            <FieldLabel>{W.EFFECTIVE_FROM}</FieldLabel>
            <Input
              data-slot="ledger-rate-day"
              type="date"
              min={bounds.min}
              max={bounds.max}
              value={draft.day}
              onChange={(e) => set('day', e.target.value)}
            />
          </Field>

          {canWrite && inForce !== null && (
            <CheckboxRow
              data-slot="ledger-rate-stop"
              label={price ? W.STOP_PRICE : W.STOP_LIMIT}
              description={W.STOP_LINE[kind]}
              checked={draft.stops}
              onCheckedChange={(checked) => set('stops', checked)}
            />
          )}

          {price ? (
            <RepriceBox meter={meter} draft={draft} preview={preview} />
          ) : (
            canWrite && (
              <p className="m-0 text-assist leading-list text-fg3">{W.LIMIT_REPRICES_NOTHING}</p>
            )
          )}

          <Field disabled={readOnly}>
            <FieldLabel>{W.NOTE}</FieldLabel>
            <Input
              data-slot="ledger-rate-note"
              value={draft.note}
              maxLength={LEDGER_NOTE_MAX}
              placeholder={W.RATE_NOTE_PLACEHOLDER}
              onChange={(e) => set('note', e.target.value)}
            />
          </Field>

          <div className="mt-(--space-1) flex items-center gap-(--space-3)">
            {canWrite ? (
              <>
                <Button
                  type="submit"
                  variant="primary"
                  data-slot="ledger-rate-save"
                  disabled={!sent.ok}
                  loading={busy}
                >
                  {price ? W.SAVE_RATE : W.SAVE_LIMIT}
                  <Kbd variant="dim" aria-hidden="true">
                    ⌘S
                  </Kbd>
                </Button>
                <Button type="button" onClick={onClose} data-slot="ledger-rate-cancel">
                  {W.CANCEL}
                </Button>
              </>
            ) : (
              <Button type="button" onClick={onClose} data-slot="ledger-rate-close">
                {W.CLOSE}
              </Button>
            )}
          </div>
        </form>

        <LedgerHistory
          title={price ? W.RATE_HISTORY : W.LIMIT_HISTORY}
          scope="one"
          empty={W.HISTORY_EMPTY_RATE}
          history={history}
          now={now}
          {...(timeZone !== undefined && { timeZone })}
          {...(canWrite && onUndo !== undefined && { onUndo })}
        />
      </SheetBody>
    </section>
  );
}

/**
 * The note on the version in use, edited in place: Enter or leaving the field saves it (once — an
 * Enter then a blur sends one write), Esc puts it back. The record's note again once it moves (a
 * save landing, an Undo). A refusal keeps what was typed; its words are the write path's toast.
 */
function InForceNote({
  version,
  canWrite,
  onSave,
}: {
  version: LedgerRateView;
  canWrite: boolean;
  onSave: (note: string) => Promise<boolean>;
}) {
  const label = W.IN_FORCE_NOTE[version.kind];
  const saved = version.note ?? '';
  const [draft, setDraft] = useDraft(saved);
  // The note on its way or landed: Enter then a blur sends it once. Let go on a refusal (it can be
  // sent again) or once the record's note moves (the landing read back, an Undo).
  const sending = useRef<string | null>(null);
  const [sentFor, setSentFor] = useState(saved);
  if (sentFor !== saved) {
    setSentFor(saved);
    sending.current = null;
  }
  const skipBlur = useRef(false);
  const save = () => {
    const next = draft.trim();
    // Against what the note will be once the save in flight lands, not the read that hasn't caught
    // up: typing the old note back while a new one is on its way is a change, and is sent.
    if (next === (sending.current ?? saved)) return;
    sending.current = next;
    void onSave(next).then((landed) => {
      if (!landed && sending.current === next) sending.current = null;
    });
  };
  if (!canWrite) {
    return (
      <Field data-slot="ledger-rate-in-force-note">
        <FieldLabel>{label}</FieldLabel>
        <span
          className={cn('text-body leading-list', version.note === null ? 'text-fg3' : 'text-fg1')}
        >
          {version.note ?? W.IN_FORCE_NOTE_NONE}
        </span>
      </Field>
    );
  }
  return (
    <Field data-slot="ledger-rate-in-force-note">
      <FieldLabel>{label}</FieldLabel>
      <InputGroup>
        <Input
          data-slot="ledger-rate-in-force-note-input"
          value={draft}
          maxLength={LEDGER_NOTE_MAX}
          autoComplete="off"
          placeholder={W.IN_FORCE_NOTE_PLACEHOLDER}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            if (skipBlur.current) {
              skipBlur.current = false;
              return;
            }
            save();
          }}
          onKeyDown={(e) => {
            // ⌘S in the note saves the note, never a new version: the form's save is the other field's.
            const saveKey = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's';
            if (e.key === 'Enter' || saveKey) {
              e.preventDefault();
              if (saveKey) e.stopPropagation();
              save();
            }
            if (e.key === 'Escape') {
              // Put the note back; the sheet's handler then leaves the field, which saves nothing.
              skipBlur.current = true;
              setDraft(saved);
            }
          }}
        />
        <InputGroupKbd>⏎</InputGroupKbd>
      </InputGroup>
      <FieldDescription>{W.IN_FORCE_NOTE_LINE}</FieldDescription>
    </Field>
  );
}

/** *Reprices days already metered*: the box the preview fills (kit candidate, Ma148). */
function RepriceBox({
  meter,
  draft,
  preview,
}: {
  meter: LedgerMeterKey;
  draft: RateDraft;
  preview: PreviewState;
}) {
  if (preview.state === 'none') return null;
  const p = preview.state === 'ready' ? preview.value : null;
  const span =
    p !== null && p.from !== null && p.to !== null
      ? p.from === p.to
        ? utcDayShort(p.from)
        : `${utcDayShort(p.from)}–${utcDayShort(p.to)}`
      : null;
  const priceNow = parseMicros(draft.price);
  return (
    <div
      data-slot="ledger-reprice"
      data-state={preview.state}
      aria-live="polite"
      className="flex flex-col border border-solid border-line2 bg-panel"
    >
      <div className="flex h-[1.8rem] items-center justify-between border-0 border-b border-dotted border-line px-(--space-3)">
        <span className="text-kick leading-none font-medium tracking-kick text-fg uppercase">
          {W.PREVIEW_TITLE}
        </span>
        {span !== null && (
          <span className="font-(family-name:--family-mono) text-mono-sm leading-none text-fg3">
            {span}
          </span>
        )}
      </div>
      {p !== null && p.days > 0 ? (
        <>
          <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-(--space-3) px-(--space-3) pt-(--space-2_5)">
            <Figure label={W.PREVIEW_NOW} cents={p.beforeCents} />
            <span aria-hidden="true" className="pb-[0.2em] text-h leading-none text-fg3">
              →
            </span>
            <Figure
              label={
                draft.stops
                  ? W.PREVIEW_STOPPED
                  : W.PREVIEW_AT(priceNow.ok ? formatMicros(priceNow.value) : '')
              }
              cents={p.afterCents}
              lit
              end
            />
          </div>
          <p
            data-slot="ledger-reprice-line"
            className="m-0 px-(--space-3) pt-(--space-2) pb-(--space-3) text-assist leading-list text-fg2"
          >
            {W.previewLine(
              formatQuantity(p.quantity, meter),
              W.unitWord(meter, p.quantity / LEDGER_METERS[meter].basePerUnit),
              p.days,
              p.months[0] !== undefined ? monthAbbr(p.months[0]) : null,
            )}
          </p>
        </>
      ) : (
        <p
          data-slot="ledger-reprice-line"
          className="m-0 px-(--space-3) py-(--space-3) text-assist leading-list text-fg3"
        >
          {preview.state === 'waiting'
            ? W.PREVIEW_WAITING
            : preview.state === 'quiet'
              ? W.PREVIEW_QUIET
              : W.PREVIEW_NOTHING}
        </p>
      )}
    </div>
  );
}

function Figure({
  label,
  cents,
  lit = false,
  end = false,
}: {
  label: string;
  cents: number;
  lit?: boolean;
  end?: boolean;
}) {
  return (
    <div className={cn('flex flex-col gap-(--space-1_5)', end && 'items-end text-right')}>
      <span className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase">
        {label}
      </span>
      <span
        className={cn(
          'font-(family-name:--family-mono) text-stat leading-none font-medium',
          lit ? 'text-fg' : 'text-fg2',
        )}
      >
        {centsWords(cents)}
      </span>
    </div>
  );
}

/** Change rate as the nested sheet over Rates (open while `rate` is set). */
export function ChangeRateSheet({
  open,
  children,
  onClose,
  container,
}: {
  open: boolean;
  children: ReactNode;
  onClose: () => void;
  /** Where it portals (a story's frame). */
  container?: HTMLElement | null;
}) {
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent
        size="sm"
        data-ledger-sheet="change-rate"
        {...(container !== undefined && { container })}
      >
        {children}
      </SheetContent>
    </Sheet>
  );
}
