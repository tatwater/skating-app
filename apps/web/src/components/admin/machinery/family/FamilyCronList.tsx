import { MiddleList, type MiddleListItem } from '@/components/kit/middle-list';
import { cn } from '@/lib/utils';

import { CRON_TONE_OF, type CronTone } from '../crons/cronModel';
import type { FamilyCronGroupView, FamilyCronRowView } from './familyModel';
import * as F from './familyWords';
import { WeekBars } from './WeekBars';

/**
 * **A family's crons, in the board's groups** (board 6.9's list pane) on the kit's middle list. Each
 * group is a section under its kicker and rule, in the spec's order — never re-sorted by state (the
 * square says the state). Each row: its square in its verdict's tone (the tone tables Weather's list
 * uses), its title, its schedule (*Daily · next 02:30*, the UTC time its tooltip; *Every 6 hours ·
 * last 14:01*), why it reads red or amber in that tone (*2 failing since Tue 13*), then the family's
 * sub-line; the right column its last run's age while all is well, else its verdict's word, over a
 * week of bars.
 *
 * **Each section is its own list** (the kit's `MiddleList` has one decided divider, not sections):
 * one Tab stop per group, ↑↓ within it. A `sections` prop on the kit's list would make the family one
 * listbox — a seam request in the build's report.
 */

export type FamilyCronListProps = {
  /** The list pane's title (*Sweeps*); *Crons* otherwise. */
  title?: string;
  /** What the bars count (*Removed*), for the kicker and a reader. */
  barLabel?: string;
  groups: readonly FamilyCronGroupView[];
  selected: string | null;
  onOpen: (job: string) => void;
  className?: string;
};

const SQUARE: Record<CronTone, string> = {
  bad: 'bg-bad',
  warn: 'bg-warn',
  live: 'bg-fg shadow-glow-w',
  quiet: 'bg-fg2',
  hollow: 'bg-transparent inset-ring inset-ring-fg3',
};

const WHEN: Record<CronTone, string> = {
  bad: 'text-bad uppercase tracking-micro text-kick font-medium',
  warn: 'text-warn uppercase tracking-micro text-kick font-medium',
  live: 'text-fg uppercase tracking-micro text-kick font-medium',
  quiet: 'text-fg3',
  hollow: 'text-fg3 uppercase tracking-micro text-kick font-medium',
};

const TROUBLE = { red: 'text-bad', amber: 'text-warn' } as const;

/** What a reader hears for a row's bars. */
const barsLabel = (row: FamilyCronRowView, barLabel: string | undefined) =>
  `${barLabel ?? 'Each day'}, last 7 days: ${row.bars
    .map((b) => (b.tone === 'none' ? 'not recorded' : b.value.toLocaleString('en-US')))
    .join(', ')}`;

function itemOf(row: FamilyCronRowView, barLabel: string | undefined): MiddleListItem {
  const tone = CRON_TONE_OF[row.verdict.tone];
  return {
    id: row.job,
    title: row.title,
    leading: (
      <span
        aria-hidden="true"
        data-slot="cron-square"
        data-tone={tone}
        className={cn('block size-(--stroke-tick) shrink-0', SQUARE[tone])}
      />
    ),
    sub: (
      <span data-slot="cron-row-sub" data-state={row.verdict.word}>
        <span
          data-slot="cron-row-schedule"
          {...(row.scheduleTitle !== null && { title: row.scheduleTitle })}
        >
          {row.schedule}
        </span>
        {row.trouble !== null && (
          <>
            {' · '}
            <span data-slot="cron-row-trouble" className={TROUBLE[row.trouble.tone]}>
              {row.trouble.text}
            </span>
          </>
        )}
        {row.note !== null && (
          <>
            {' · '}
            <span data-slot="cron-row-note">{row.note}</span>
          </>
        )}
      </span>
    ),
    meta: (
      // The week hangs under the age, out of the title's line (the board's row keeps one line for
      // the title and the age, the bars on the sub-line's); the column is at least the week wide.
      <span className="relative flex min-w-[calc(7*var(--space-1)_+_6*var(--space-0_5))] justify-end">
        <span
          data-slot="cron-row-when"
          data-state={row.verdict.word}
          className={cn(
            'font-(family-name:--family-mono) text-mono-sm whitespace-nowrap',
            WHEN[tone],
          )}
        >
          {row.when}
        </span>
        <WeekBars
          bars={row.bars}
          label={barsLabel(row, barLabel)}
          className="absolute end-0 top-[calc(100%_+_var(--space-1_5))]"
        />
      </span>
    ),
  };
}

export function FamilyCronList({
  title = F.LIST_TITLE,
  barLabel,
  groups,
  selected,
  onOpen,
  className,
}: FamilyCronListProps) {
  return (
    <div data-slot="family-cron-list" className={cn('flex min-h-0 flex-1 flex-col', className)}>
      <div className="flex shrink-0 items-baseline gap-(--space-2_5) border-0 border-b border-solid border-line px-gutter pt-(--space-3) pb-(--space-2_5)">
        <span className="text-row leading-none font-medium text-fg">{title}</span>
        <span className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase">
          {F.listKicker(barLabel)}
        </span>
      </div>
      <div data-slot="family-cron-groups" className="min-h-0 flex-1 overflow-y-auto">
        {groups.map((g, i) => (
          <section key={g.id} data-slot="family-cron-group" data-group={g.id} aria-label={g.title}>
            <div
              data-slot="family-group-head"
              className={cn(
                'flex items-center gap-(--space-2_5) px-gutter pb-(--space-1)',
                i === 0 ? 'pt-(--space-3)' : 'pt-(--space-4)',
              )}
            >
              <span
                aria-hidden="true"
                className="shrink-0 text-kick leading-none font-semibold tracking-kick text-fg3 uppercase"
              >
                {g.title}
              </span>
              <i aria-hidden="true" className="h-(--stroke-hair) flex-1 bg-line" />
            </div>
            <MiddleList
              label={g.title}
              items={g.rows.map((r) => itemOf(r, barLabel))}
              emptyLabel={F.NOTHING_YET}
              selectedId={selected}
              onOpen={onOpen}
              // The group's end tab would rule off every section; the pane's end is the last group's.
              className="[&_[data-slot=list-end]]:hidden"
            />
          </section>
        ))}
      </div>
    </div>
  );
}
