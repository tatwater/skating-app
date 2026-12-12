import type { ReactNode } from 'react';

import { Button } from '@/components/kit/button';
import { Section } from '@/components/kit/section-slug';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { cn } from '@/lib/utils';
import * as F from './familyWords';

/**
 * **A family's parked work** (boards 6.11–6.14's *Parked*): one row a parked piece — what it is (a
 * kind and a short id, a body's name, or a person on People's page alone) with a second line under it,
 * its tries (*3 / 3*), its last error in plain words with the recorded class under it, when it parked,
 * and what the daily retry last did with it (*Today 05:40* · *Failed again*, or *Not yet*); the
 * row's one control at its end (*Copy id*, *Open in Body →*, *Open in People →*). The section's count
 * ends its rule (*20+* past the read's cap). The rows come in as words: the family's model says them.
 *
 * Shared by the four last family pages (B01-8i); a kit candidate, kit-shaped here until the kit's
 * writer promotes it.
 */
export type ParkedRowView = {
  key: string;
  /** What is parked, and its second line (*Comment* · *kd81…r3q*; *Lake Champlain* · *VT · NY*). */
  item: ReactNode;
  itemSub?: string;
  /** *3 / 3*. */
  tries: string;
  /** The last error in plain words, and its recorded class (`OverBudget`), or `null` for none. */
  error: { line: string; cls: string } | null;
  /** When it parked (*Mon 12 10:58*). */
  parkedAt: string;
  /** The daily retry: when it last tried (*Today 05:40*) and what came of it (*Failed again*). */
  retry: { when: string; what?: string };
  /** The row's one control: a copy, a link. */
  action?: ReactNode;
};

export type ParkedTableProps = {
  rows: readonly ParkedRowView[];
  /** The section's count (*2*, or *20+* when the read stopped at its cap). */
  count: { count: number; capped: boolean };
  /** The first column's head (*Item*, *Body*, *Uploader*, *User*). */
  itemHead: string;
  /** A line under the table (where a parked piece is skipped, what frees it). */
  note?: string;
  className?: string;
};

export function ParkedTable({ rows, count, itemHead, note, className }: ParkedTableProps) {
  return (
    <Section
      data-slot="family-parked"
      title={F.PARKED}
      count={count}
      className={cn('min-w-0', className)}
    >
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{itemHead}</TableHead>
            <TableHead align="end">{F.TRIES}</TableHead>
            <TableHead>{F.LAST_ERROR}</TableHead>
            <TableHead>{F.PARKED_AT}</TableHead>
            <TableHead>{F.DAILY_RETRY}</TableHead>
            <TableHead>
              <span className="sr-only">{F.ROW_ACTION}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.key} data-slot="parked-row">
              <TableCell lead className="align-top">
                {r.item}
                {r.itemSub !== undefined && <SecondLine>{r.itemSub}</SecondLine>}
              </TableCell>
              <TableCell align="end" mono className="align-top">
                {r.tries}
              </TableCell>
              <TableCell className="align-top whitespace-normal text-fg1">
                {r.error === null ? (
                  <span className="text-fg3">{F.NO_ERROR}</span>
                ) : (
                  <>
                    {r.error.line}
                    <SecondLine>{r.error.cls}</SecondLine>
                  </>
                )}
              </TableCell>
              <TableCell mono className="align-top whitespace-nowrap">
                {r.parkedAt}
              </TableCell>
              <TableCell className="align-top whitespace-nowrap">
                <span className="font-(family-name:--family-mono) text-mono-sm tabular-nums">
                  {r.retry.when}
                </span>
                {r.retry.what !== undefined && <SecondLine>{r.retry.what}</SecondLine>}
              </TableCell>
              <TableCell align="end" className="align-top">
                {r.action}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {note !== undefined && (
        <p
          data-slot="parked-note"
          className="m-0 mt-(--space-2_5) text-assist leading-list text-fg3"
        >
          {note}
        </p>
      )}
    </Section>
  );
}

function SecondLine({ children }: { children: ReactNode }) {
  return (
    <span
      data-slot="second-line"
      className="mt-(--space-0_5) block font-(family-name:--family-mono) text-mono-sm leading-tight text-fg3"
    >
      {children}
    </span>
  );
}

/**
 * **A section whose read failed** (boards 6.11–6.14's States): its title and *Try again* in place of
 * what it would draw — the failure itself is a toast the page raised (D268); nothing stale is drawn.
 */
export function ReadFailedSection({
  title,
  onRetry,
  className,
}: {
  title: string;
  onRetry: () => void;
  className?: string;
}) {
  return (
    <Section data-slot="family-read-failed" title={title} className={className}>
      <div>
        <Button size="xs" onClick={onRetry}>
          {F.TRY_AGAIN}
        </Button>
      </div>
    </Section>
  );
}

/** A *Copy id* button: copies a parked piece's full id for the command line. */
export function CopyIdButton({ id }: { id: string }) {
  return (
    <Button
      size="xs"
      data-slot="copy-id"
      onClick={() => {
        void navigator.clipboard?.writeText(id);
      }}
    >
      {F.COPY_ID}
    </Button>
  );
}
