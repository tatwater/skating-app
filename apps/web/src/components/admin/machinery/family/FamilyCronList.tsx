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
 * uses), its title, its schedule (*Daily · next 02:30*, its time with the zone its tooltip; *Every 6 hours ·
 * last 14:01*), why it reads red or amber in that tone (*2 failing since Tue 13*), then the family's
 * sub-line; the right column its last run's age while all is well, else its verdict's word, over a
 * week of bars.
 *
 * **One list, in sections** (the kit's `MiddleList` `sections`): one Tab stop for the whole family,
 * ↑↓ and type-ahead running across the groups, each row described by its group's heading.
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
  `${barLabel ?? 'Each day'}, last 7 UTC days: ${row.bars
    .map((b) => (b.tone === 'none' ? 'not recorded' : b.value.toLocaleString('en-US')))
    .join(', ')}`;

/** A cron's row on the kit's middle list (a page that adds rows of its own composes its list from it). */
export function familyCronItemOf(row: FamilyCronRowView, barLabel?: string): MiddleListItem {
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
      <span className="relative flex min-w-[calc(7_*_var(--space-1)_+_6_*_var(--space-0_5))] justify-end">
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
      <MiddleList
        label={title}
        sections={groups.map((g) => ({
          id: g.id,
          label: g.title,
          items: g.rows.map((r) => familyCronItemOf(r, barLabel)),
        }))}
        emptyLabel={F.NOTHING_YET}
        selectedId={selected}
        onOpen={onOpen}
        className="flex-1"
      />
    </div>
  );
}
