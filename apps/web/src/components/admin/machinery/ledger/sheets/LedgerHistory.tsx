import type { ReactNode } from 'react';

import { Button } from '@/components/kit/button';
import { Section } from '@/components/kit/section-slug';
import { SkeletonText } from '@/components/kit/skeleton';
import { cn } from '@/lib/utils';

import { dayMonth } from '../../../shell/consoleTime';
import type { LedgerHistoryLine, LedgerHistoryView } from '../ledgerTypes';
import { type HistoryFacts, historyFacts, utcDayLong } from './sheetModel';
import * as W from './sheetWords';

/**
 * **A ledger history** (the boards' *Invoice history*, *This invoice's history*, *This rate's
 * history*) — newest first, each line naming who made the change and when, to every admin who reads
 * the ledger (D227 amended), and what it changed: an invoice's bill and amount (before → after), a
 * rate's figure, unit and day. *Undo* sits on a line only where the server still offers it
 * (`undoable`) **and** the viewer may edit the ledger (`onUndo` is handed in only then). A history
 * the read cut short says so. Pure: the sheet reads it (`ledger.history`) and says a failure in a
 * toast; a failed read leaves this place empty.
 *
 * Kit candidate: the history line (who, what, before → after), Ma148.
 */

export type LedgerHistoryProps = {
  title: string;
  /** `undefined` while on its way; `null` when its read failed (said in a toast). */
  history: LedgerHistoryView | null | undefined;
  /** One invoice or rate (`one`: "added it"), or every invoice or rate (`all`: the bill named). */
  scope: 'one' | 'all';
  empty: string;
  now: number;
  timeZone?: string;
  /** Undo a line (offered only to a ledger editor, and only on a line the server says undoes). */
  onUndo?: (line: LedgerHistoryLine) => void;
  className?: string;
};

export function LedgerHistory({
  title,
  history,
  scope,
  empty,
  timeZone,
  onUndo,
  className,
}: LedgerHistoryProps) {
  const lines = history?.lines;
  return (
    <Section
      title={title}
      {...(lines !== undefined && {
        count: { count: lines.length, capped: history?.truncated ?? false },
      })}
      className={className}
      data-slot="ledger-history"
    >
      {history === undefined ? (
        <SkeletonText data-slot="ledger-history-loading" lines={2} width="80%" />
      ) : history === null ? null : lines === undefined || lines.length === 0 ? (
        <p data-slot="ledger-history-empty" className="m-0 text-assist leading-list text-fg3">
          {empty}
        </p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-(--space-2) p-0">
          {lines.map((line) => (
            <HistoryRow
              key={line.actionId}
              line={line}
              scope={scope}
              {...(timeZone !== undefined && { timeZone })}
              {...(onUndo !== undefined && line.undoable && { onUndo: () => onUndo(line) })}
            />
          ))}
          {history.truncated && (
            <li data-slot="ledger-history-truncated" className="text-assist text-fg3">
              {W.HISTORY_TRUNCATED}
            </li>
          )}
        </ol>
      )}
    </Section>
  );
}

function HistoryRow({
  line,
  scope,
  timeZone,
  onUndo,
}: {
  line: LedgerHistoryLine;
  scope: 'one' | 'all';
  timeZone?: string;
  onUndo?: () => void;
}) {
  const facts = historyFacts(line);
  return (
    <li
      data-slot="ledger-history-line"
      data-action={line.action}
      className="grid grid-cols-[2.625rem_minmax(0,1fr)_auto] items-baseline gap-x-(--space-2_5)"
    >
      <span className="font-(family-name:--family-mono) text-kick leading-none text-fg3 uppercase">
        {dayMonth(line.at, timeZone)}
      </span>
      <span className="text-row leading-list text-fg2">
        <span data-slot="ledger-history-who" className="font-medium text-fg">
          {line.actor?.name ?? W.SYSTEM}
        </span>{' '}
        {sentence(facts, scope)}
      </span>
      {onUndo !== undefined ? (
        <Button
          size="xs"
          variant="bare"
          data-slot="ledger-history-undo"
          className="text-assist"
          onClick={onUndo}
        >
          {W.UNDO}
        </Button>
      ) : (
        <span />
      )}
    </li>
  );
}

/** A figure in the history's mono. */
function Fig({ children, dim = false }: { children: ReactNode; dim?: boolean }) {
  return (
    <span
      className={cn(
        'font-(family-name:--family-mono) text-assist whitespace-nowrap',
        dim ? 'text-fg3' : 'text-fg1',
      )}
    >
      {children}
    </span>
  );
}

/** Before → after, or the one figure. */
function Figures({ facts }: { facts: HistoryFacts }) {
  if (facts.figure === null && facts.before === null) return null;
  return (
    <>
      {' · '}
      {facts.before !== null && facts.before !== facts.figure && (
        <>
          <Fig>{facts.before}</Fig> →{' '}
        </>
      )}
      {facts.figure !== null && <Fig>{facts.figure}</Fig>}
    </>
  );
}

/** The line after its author: the verb, what it touched, and its figures. */
function sentence(facts: HistoryFacts, scope: 'one' | 'all'): ReactNode {
  switch (facts.kind) {
    case 'add_invoice':
    case 'delete_invoice':
    case 'restore_invoice': {
      const verb = W.VERB[facts.kind];
      const what = scope === 'one' || facts.subject === null ? 'it' : facts.subject;
      const words = facts.kind === 'restore_invoice' ? `put ${what} back` : `${verb} ${what}`;
      return (
        <>
          {words}
          <Figures facts={facts} />
        </>
      );
    }
    case 'change_invoice': {
      const what = scope === 'all' && facts.subject !== null ? ` ${facts.subject}` : '';
      const words = scope === 'one' ? W.fieldsWords(facts.changed) : `changed${what}`;
      return (
        <>
          {words}
          <Figures facts={facts} />
        </>
      );
    }
    case 'note_rate': {
      // A version's note, changed in place: whose version (a type-wide history), and the new note.
      const tail = facts.tail;
      const next = facts.note?.next ?? null;
      const what = tail?.kind === 'limit' ? 'limit' : 'price';
      const whose =
        scope === 'all' && facts.subject !== null ? `${facts.subject}’s ${what}` : `the ${what}`;
      const day = tail?.day != null ? ` from ${utcDayLong(tail.day)}` : '';
      return (
        <>
          {`${W.noteLine(next)} on ${whose}${day}`}
          {next !== null && <span className="text-fg3">{` · “${next}”`}</span>}
        </>
      );
    }
    case 'set_rate':
    case 'withdraw_rate': {
      const tail = facts.tail;
      const whose =
        scope === 'all' && facts.subject !== null
          ? `${facts.subject}’s ${tail?.kind === 'limit' ? 'limit' : 'price'}`
          : 'it';
      const day = tail?.day != null ? ` from ${utcDayLong(tail.day)}` : '';
      if (facts.kind === 'withdraw_rate') {
        return (
          <>
            {whose === 'it' ? 'took it back' : `took back ${whose}`}
            {facts.figure !== null && (
              <>
                {' · '}
                <Fig>{facts.figure}</Fig>
              </>
            )}
            {day}
          </>
        );
      }
      if (facts.stops) return `stopped ${whose}${day}`;
      // A limit's unit, then its period, unless the unit already says it (R2's *GB stored*).
      const limitUnit = tail === null ? '' : W.unitWord(tail.meter, 2);
      const period =
        tail?.period == null || limitUnit.endsWith(W.PERIOD_WORDS[tail.period])
          ? ''
          : ` ${W.PERIOD_WORDS[tail.period]}`;
      const unit =
        tail === null || facts.figure === null
          ? ''
          : tail.kind === 'price'
            ? ` per ${W.unitWord(tail.meter, 1)}`
            : ` ${limitUnit}${period}`;
      return (
        <>
          {`set ${whose}`}
          <Figures facts={facts} />
          {unit}
          {day}
          {facts.repriced !== null && (
            <span className="text-fg3">
              {' · '}
              {W.repricedLine(facts.repriced).replace(/^Repriced/, 'repriced')}
            </span>
          )}
        </>
      );
    }
  }
}
