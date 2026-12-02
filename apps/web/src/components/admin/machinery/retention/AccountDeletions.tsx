import { DELETION_STAGES } from '@skating/core';
import type { ReactNode } from 'react';
import { Avatar } from '@/components/kit/avatar';
import { Section } from '@/components/kit/section-slug';
import { PersonName } from '@/components/PersonName';
import { cn } from '@/lib/utils';

import type { DeletionRowView, DeletionsView } from './retentionModel';
import * as R from './retentionWords';

/**
 * **Finalize account deletions' own sections** (board 6.9 | *Account Deletions*, as the founder
 * ruled it, R2/R3):
 *
 * - **The note** under a white rule (the irreversible job's mark, not a state color): what asking to
 *   leave does at once, what waits the 30 days, and that this job's seven steps don't come back.
 * - **Account deletions**: four counts (waiting and the first due day, in progress, overdue,
 *   finalized in the last 30 days), then the people — each waiting one's circle and `@handle`, when
 *   they asked to the minute and when they're due; each running one's, with when its chain started
 *   and the step it reached — then the finalized chains as *Deleted account* (never a handle) with
 *   their dates and counts. Handles and *Leaving →* People only for a viewer the read lets see people;
 *   anyone else reads *An account* and no link. Handles are masked from analytics.
 * - **Seven steps, in order** and **What stays**: fixed words, the board's corrected (consent's step
 *   and its record).
 *
 * The read not in (or failed, its toast said): the counts and people aren't drawn; the steps and what
 * stays still are.
 */
export type AccountDeletionsProps = {
  view: DeletionsView | null;
  /** *Leaving →*, the router's link to People's lane; drawn only where the view `seesPeople`. */
  leaving?: ReactNode;
  className?: string;
};

export function AccountDeletions({ view, leaving, className }: AccountDeletionsProps) {
  return (
    <div data-slot="account-deletions" className={cn('flex flex-col gap-(--space-6)', className)}>
      <p
        data-slot="deletion-note"
        className="m-0 border-0 border-l-(length:--stroke-note) border-solid border-fg py-(--space-0_5) pl-(--space-3_5) text-row leading-body text-fg1"
      >
        {R.DELETION_NOTE}
      </p>
      {view !== null && (
        <Section
          data-slot="deletions"
          title={R.DELETIONS}
          {...(view.seesPeople && leaving !== undefined && { end: leaving })}
        >
          <DeletionCounts view={view} />
          <PeopleList
            slot="deletions-waiting"
            head={R.WAITING_HEAD}
            rows={view.waiting.rows}
            more={view.waiting.more}
          />
          <PeopleList
            slot="deletions-running"
            head={R.RUNNING_HEAD}
            rows={view.running.rows}
            more={view.running.more}
          />
          <PeopleList
            slot="deletions-finalized"
            head={R.FINALIZED_HEAD}
            rows={view.finalized.rows}
            more={view.finalized.more}
          />
        </Section>
      )}
      <Steps />
      <WhatStays />
    </div>
  );
}

const KICK = 'text-kick leading-none font-semibold tracking-kick text-fg3 uppercase';

function DeletionCounts({ view }: { view: DeletionsView }) {
  const cells = [
    { key: 'waiting', label: R.COUNT_WAITING, ...view.counts.waiting, bad: false },
    { key: 'running', label: R.COUNT_RUNNING, ...view.counts.running, bad: false },
    { key: 'overdue', label: R.COUNT_OVERDUE, ...view.counts.overdue },
    { key: 'finalized', label: R.COUNT_FINALIZED, ...view.counts.finalized, bad: false },
  ];
  return (
    <dl
      data-slot="deletion-counts"
      className="m-0 grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-x-(--space-5) gap-y-(--space-3_5)"
    >
      {cells.map((c) => (
        <div
          key={c.key}
          data-slot={`deletion-count-${c.key}`}
          className="flex flex-col gap-(--space-1_5)"
        >
          <dt className={KICK}>{c.label}</dt>
          <dd
            className={cn(
              'm-0 font-(family-name:--family-mono) text-stat leading-none font-medium',
              c.bad ? 'text-bad' : 'text-fg',
            )}
          >
            {c.value}
          </dd>
          <dd className="m-0 text-assist leading-list text-fg3">{c.sub}</dd>
        </div>
      ))}
    </dl>
  );
}

function PeopleList({
  slot,
  head,
  rows,
  more,
}: {
  slot: string;
  head: string;
  rows: readonly DeletionRowView[];
  more: string | null;
}) {
  if (rows.length === 0 && more === null) return null;
  return (
    <div data-slot={slot} className="flex flex-col">
      <h3 className={cn('m-0 pb-(--space-1_5)', KICK)}>{head}</h3>
      <ul className="m-0 flex list-none flex-col p-0">
        {rows.map((r) => (
          <li
            key={r.key}
            data-slot="deletion-row"
            data-finalized={r.finalized ? '' : undefined}
            className="flex flex-wrap items-baseline gap-x-(--space-3) gap-y-(--space-0_5) border-0 border-b-(length:--stroke-hair) border-dotted border-line py-(--space-2) last:border-b-0"
          >
            <Who row={r} />
            <span data-slot="deletion-line" className="min-w-0 text-assist leading-list text-fg2">
              {r.line}
            </span>
            {r.detail !== null && (
              <span
                data-slot="deletion-detail"
                className="min-w-0 basis-full font-(family-name:--family-mono) text-mono-sm leading-list text-fg3 sm:ms-[calc(var(--size-avatar-sm)+var(--space-2))]"
              >
                {r.detail}
              </span>
            )}
          </li>
        ))}
      </ul>
      {more !== null && <p className="m-0 pt-(--space-1_5) text-assist text-fg3">{more}</p>}
    </div>
  );
}

/** A person's circle and handle; *An account* without one; *Deleted account* once finalized. */
function Who({ row }: { row: DeletionRowView }) {
  if (row.handle === null) {
    return (
      <span data-slot="deletion-who" className="inline-flex shrink-0 items-center gap-(--space-2)">
        <i
          aria-hidden="true"
          className="block size-avatar-sm shrink-0 rounded-full bg-transparent inset-ring inset-ring-line2"
        />
        <span className="text-row leading-list text-fg2">
          {row.finalized ? R.DELETED_ACCOUNT : R.AN_ACCOUNT}
        </span>
      </span>
    );
  }
  const bare = row.handle.replace(/^@/, '');
  return (
    <span data-slot="deletion-who" className="inline-flex shrink-0 items-center gap-(--space-2)">
      <PersonName className="inline-flex">
        <Avatar name={bare} size="sm" aria-hidden="true" />
      </PersonName>
      <PersonName className="font-(family-name:--family-mono) text-mono-sm leading-list text-fg1">
        <span data-slot="deletion-handle">{row.handle}</span>
      </PersonName>
    </span>
  );
}

function Steps() {
  return (
    <Section data-slot="deletion-steps" title={R.STEPS_HEAD}>
      <ol className="m-0 flex list-none flex-col p-0">
        <li
          aria-hidden="true"
          className={cn(
            'hidden grid-cols-[1.125rem_5.5rem_minmax(0,1fr)_7.5rem] gap-x-(--space-3) border-0 border-b border-solid border-line pb-(--space-1_5) sm:grid',
            KICK,
          )}
        >
          <span />
          <span>{R.STEP_COLUMNS.step}</span>
          <span>{R.STEP_COLUMNS.what}</span>
          <span>{R.STEP_COLUMNS.leaves}</span>
        </li>
        {DELETION_STAGES.map((stage, i) => (
          <li
            key={stage}
            data-slot="deletion-step"
            data-stage={stage}
            className="grid grid-cols-[1.125rem_minmax(0,1fr)] gap-x-(--space-3) gap-y-(--space-0_5) border-0 border-b-(length:--stroke-hair) border-dotted border-line py-(--space-2) last:border-b-0 sm:grid-cols-[1.125rem_5.5rem_minmax(0,1fr)_7.5rem]"
          >
            <span className="font-(family-name:--family-mono) text-mono-sm leading-list text-fg3">
              {i + 1}
            </span>
            <span className="text-row leading-list font-medium text-fg">{R.STAGE_NAME[stage]}</span>
            <span className="col-start-2 text-assist leading-list text-fg2 sm:col-start-3">
              {R.STAGE_WHAT[stage]}
            </span>
            <span className="col-start-2 text-assist leading-list text-fg1 sm:col-start-4">
              {R.STAGE_LEAVES[stage]}
            </span>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function WhatStays() {
  return (
    <Section data-slot="deletion-stays" title={R.STAYS_HEAD}>
      <dl className="m-0 flex flex-col">
        {R.WHAT_STAYS.map((s) => (
          <div
            key={s.label}
            data-slot="stays-row"
            className="flex flex-col gap-x-(--space-3_5) gap-y-(--space-1) border-0 border-b-(length:--stroke-hair) border-dotted border-line py-(--space-2) last:border-b-0 sm:flex-row sm:items-baseline"
          >
            <dt className={cn('shrink-0 sm:w-[8.5rem]', KICK, 'text-fg1')}>{s.label}</dt>
            <dd className="m-0 min-w-0 text-row leading-body text-fg2">{s.body}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}
