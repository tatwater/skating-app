import type { ReactNode } from 'react';

import { Badge } from '@/components/kit/badge';
import { RunError } from '@/components/kit/log';
import { Note } from '@/components/kit/note';
import { Section } from '@/components/kit/section-slug';
import { StatRow, StatTile } from '@/components/kit/stat-tile';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { cn } from '@/lib/utils';
import type { FamilyStatView } from '../family/familyModel';
import * as F from '../family/familyWords';
import { CopyIdButton, ParkedTable, ReadFailedSection } from '../family/ParkedTable';
import type {
  FlowStepView,
  KindRowView,
  LockupView,
  OwedRowView,
  ParkedPieceView,
} from './privacyModel';
import * as P from './privacyWords';

/** A lockup's sentence as `RunError`'s prop: the model's words, never an error object's. */
const messageOf = ({ message }: { message: string }) => ({ message });

/**
 * **Machinery › Privacy's own sections** (B01-8i, board 6.11): the head's numbers (the spec's band,
 * with *Retention →*), *By kind*, *What stays*, the error lockups on the kit's `RunError`, *Parked*
 * (the shared table, *Copy id* each), the settlement's four steps, *Owed*, and the consent record's
 * note. Counts, kinds and short ids only: no person is named on this page.
 */

const KICK = 'text-kick leading-none font-medium tracking-kick uppercase';
/** A column a phone's width drops (its words are in the detail's stats or the runs). */
const WIDE_ONLY = 'hidden @md:table-cell';

/** The head's numbers on the kit's ruled row, *Retention →* at its end. */
export function PrivacyHead({
  stats,
  retentionLink,
}: {
  stats: readonly FamilyStatView[];
  retentionLink?: ReactNode;
}) {
  return (
    <div
      data-slot="privacy-head"
      className="flex flex-wrap items-start justify-between gap-x-(--space-6) gap-y-(--space-2) px-gutter pt-(--space-3_5) pb-(--space-3_5)"
    >
      <StatRow className="min-w-0 flex-1">
        {stats.map((s) => (
          <StatTile
            key={s.key}
            data-slot={`head-${s.key}`}
            label={s.label}
            value={s.value}
            {...(s.unit !== undefined && { unit: s.unit })}
            {...(s.tone !== undefined && s.tone !== 'default' && { tone: s.tone })}
            {...(s.sub !== undefined && { sub: s.sub })}
          />
        ))}
      </StatRow>
      {retentionLink !== undefined && <div className="shrink-0">{retentionLink}</div>}
    </div>
  );
}

/** *By kind*: each erasable kind's waiting, due, held back and next due; a kind with none is dim. */
export function ByKindSection({ rows }: { rows: readonly KindRowView[] }) {
  return (
    <Section data-slot="privacy-by-kind" title={P.BY_KIND}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{P.KIND}</TableHead>
            <TableHead align="end">{P.WAITING}</TableHead>
            <TableHead align="end">{P.DUE_NOW}</TableHead>
            <TableHead align="end">{P.HELD}</TableHead>
            <TableHead className={WIDE_ONLY}>{P.NEXT_DUE}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.kind} data-slot="kind-row" data-kind={r.kind}>
              <TableCell lead={r.lit} className={cn(!r.lit && 'text-fg3')}>
                {r.label}
              </TableCell>
              <TableCell align="end" mono className={cn(r.waiting === '0' && 'text-fg3')}>
                {r.waiting}
              </TableCell>
              <TableCell align="end" mono className={cn(r.due === '0' && 'text-fg3')}>
                {r.due}
              </TableCell>
              <TableCell
                align="end"
                mono
                className={cn((r.held === '0' || r.held === F.UNKNOWN) && 'text-fg3')}
              >
                {r.held}
              </TableCell>
              <TableCell mono className={cn('whitespace-nowrap', WIDE_ONLY)}>
                {r.nextDue}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  );
}

/** *What stays*: what an erasure leaves where it is. */
export function WhatStaysSection() {
  return (
    <Section data-slot="privacy-stays" title={P.WHAT_STAYS}>
      <dl className="m-0 flex flex-col">
        {P.STAYS_ROWS.map((s) => (
          <div
            key={s.title}
            data-slot="stays-row"
            className="flex flex-col gap-x-(--space-3_5) gap-y-(--space-1) border-0 border-b-(length:--stroke-hair) border-dotted border-line py-(--space-2) last:border-b-0 @md:flex-row @md:items-baseline"
          >
            <dt className={cn('shrink-0 @md:w-[11rem]', KICK, 'text-fg1')}>{s.title}</dt>
            <dd className="m-0 min-w-0 text-row leading-body text-fg2">{s.body}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

const STEP_MARK = {
  done: 'bg-fg2',
  failed: 'bg-bad',
  skipped: 'border-(length:--stroke-hair) border-solid border-line2 bg-transparent',
} as const;

/**
 * **An error lockup** on the kit's `RunError`: a parked item's (with the erasure's three steps under
 * the error: found, rolled back whole, its history row never written) or a failed cron's.
 */
export function Lockup({
  view,
  steps = false,
  slot,
}: {
  view: LockupView;
  /** Draw the erasure's three steps (a parked item's lockup). */
  steps?: boolean;
  slot: string;
}) {
  return (
    <RunError
      data-slot={slot}
      title={view.title}
      aside={view.aside}
      {...messageOf(view)}
      trace={view.trace}
      {...(view.note !== undefined && { note: view.note })}
    >
      {steps && (
        <ol
          data-slot="lockup-steps"
          className="m-0 grid list-none gap-(--space-2) p-0 @md:grid-cols-3"
        >
          {P.ERASE_STEPS.map((s) => (
            <li key={s.title} data-state={s.state} className="flex min-w-0 gap-(--space-2)">
              <span
                aria-hidden="true"
                className={cn('mt-(--space-0_5) size-(--space-2) shrink-0', STEP_MARK[s.state])}
              />
              <span className="flex min-w-0 flex-col gap-(--space-0_5)">
                <span className={cn(KICK, s.state === 'failed' ? 'text-bad' : 'text-fg1')}>
                  {s.title}
                </span>
                <span className="text-assist leading-list text-fg3">{s.sub}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </RunError>
  );
}

/**
 * *Parked*: the shared table with each piece's *Copy id*; while the read isn't in, nothing; when it
 * failed, its title and *Try again* (the toast already said).
 */
export function ParkedSection({
  rows,
  capped,
  itemHead,
  failure,
}: {
  rows: readonly ParkedPieceView[] | undefined;
  capped: boolean;
  itemHead: string;
  failure: { retry: () => void } | null;
}) {
  if (failure !== null) return <ReadFailedSection title={P.STAT_PARKED} onRetry={failure.retry} />;
  if (rows === undefined || rows.length === 0) return null;
  return (
    <ParkedTable
      // A phone's width drops *Tries*, *Parked* and *Daily retry*: the item, its error, its id stay.
      className="@max-md:[&_:is(th,td):is(:nth-child(2),:nth-child(4),:nth-child(5))]:hidden"
      itemHead={itemHead}
      count={{ count: rows.length, capped }}
      rows={rows.map((r) => ({
        key: r.key,
        item: r.mono ? (
          <span className="font-(family-name:--family-mono) text-mono-sm">{r.item}</span>
        ) : (
          r.item
        ),
        ...(r.itemSub !== '' && { itemSub: r.itemSub }),
        tries: r.tries,
        error: r.error,
        parkedAt: r.parkedAt,
        retry: r.retry,
        action: <CopyIdButton id={r.id} />,
      }))}
    />
  );
}

const FLOW_RULE = {
  done: 'border-fg2',
  now: 'border-fg',
  next: 'border-line',
} as const;

/** *The four steps of one settlement*: the oldest moving one's place, and the note under it. */
export function FlowSection({
  uploader,
  steps,
}: {
  uploader: string;
  steps: readonly FlowStepView[];
}) {
  return (
    <Section
      data-slot="privacy-flow"
      title={P.FLOW}
      end={
        <span className="font-(family-name:--family-mono) text-kick leading-none tracking-micro whitespace-nowrap text-fg3 uppercase">
          {P.uploader(uploader)}
        </span>
      }
    >
      <ol className="m-0 grid list-none grid-cols-2 gap-(--space-3) p-0 @md:grid-cols-4">
        {steps.map((s, i) => (
          <li
            key={s.phase}
            data-slot="flow-step"
            data-state={s.state}
            className={cn(
              'flex min-w-0 flex-col gap-(--space-1) border-0 border-t-(length:--stroke-note) border-solid pt-(--space-2)',
              FLOW_RULE[s.state],
            )}
          >
            <span
              className={cn(
                'text-row leading-list font-medium',
                s.state === 'next' ? 'text-fg2' : 'text-fg',
              )}
            >
              {`${i + 1} · ${s.title}`}
            </span>
            <span className={cn(KICK, s.state === 'now' ? 'text-fg' : 'text-fg3')}>{s.sub}</span>
          </li>
        ))}
      </ol>
      <Note className="mt-(--space-3_5)">{P.FLOW_NOTE}</Note>
    </Section>
  );
}

/** *Owed*: every uploader owed a settlement, its step (red where it parked), photos, tries, since. */
export function OwedSection({ rows, capped }: { rows: readonly OwedRowView[]; capped: boolean }) {
  return (
    <Section data-slot="privacy-owed" title={P.OWED} count={{ count: rows.length, capped }}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{P.UPLOADER_HEAD}</TableHead>
            <TableHead>{P.STEP}</TableHead>
            <TableHead align="end">{P.PHOTOS_OWED}</TableHead>
            <TableHead align="end" className={WIDE_ONLY}>
              {P.TRIES}
            </TableHead>
            <TableHead className={WIDE_ONLY}>{P.SINCE}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.key} data-slot="owed-row" data-parked={r.parked ? '' : undefined}>
              <TableCell lead mono>
                {r.uploader}
              </TableCell>
              <TableCell className={cn('whitespace-normal', r.parked ? 'text-bad' : 'text-fg1')}>
                {r.step}
              </TableCell>
              <TableCell align="end" mono>
                {r.photos}
              </TableCell>
              <TableCell align="end" mono className={WIDE_ONLY}>
                {r.tries}
              </TableCell>
              <TableCell mono className={cn('whitespace-nowrap', WIDE_ONLY)}>
                {r.since}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  );
}

/** The consent record's note: what the purge deletes, when, and that it stops for a person. */
export function ConsentNote() {
  return (
    <div data-slot="privacy-consent" className="flex flex-col items-start gap-(--space-2_5)">
      <Badge variant="outline" tone="bad">
        {P.CANNOT_BE_UNDONE}
      </Badge>
      <Note>{P.CONSENT_NOTE}</Note>
    </div>
  );
}
