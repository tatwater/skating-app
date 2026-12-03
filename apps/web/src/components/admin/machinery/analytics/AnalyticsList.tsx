import { Badge } from '@/components/kit/badge';
import {
  MiddleList,
  type MiddleListItem,
  type MiddleListSection,
} from '@/components/kit/middle-list';
import { cn } from '@/lib/utils';

import { CRON_TONE_OF, type CronTone } from '../crons/cronModel';
import type { FamilyCronGroupView, FamilyCronRowView } from '../family/familyModel';
import { WeekBars } from '../family/WeekBars';
import type { ByHandRowView, TrackingRowView } from './analyticsModel';
import type { AnalyticsSelection } from './analyticsSearch';
import * as A from './analyticsWords';

/**
 * **The Analytics list** (board 6.8's *Jobs*), one listbox in sections on the kit's `MiddleList`:
 * *Tracking* (*What we track*: its metrics, and each amber count there is one of — stale, partial,
 * not recorded, failed — with the newest write's age), the crons in the scaffold's rows under
 * *Rollups* and *Retention* (state square, schedule, why it reads red or amber, the page's sub-line,
 * its last run's age over a week of bars), then *By hand* (each row's chip says where it runs). One
 * Tab stop; ↑↓ and type-ahead run across the sections.
 *
 * The cron rows are the scaffold's row, drawn here because the scaffold's list has no slot for rows
 * before and after its groups (a seam request): `cronItemOf` matches `FamilyCronList`'s row and goes
 * once that list exports its own.
 */

/** A list row's id: a cron's name, or the page's own rows. */
export const TRACKING_ID = 'tracking';
export const byHandId = (which: ByHandRowView['which']) => `by-hand:${which}`;

/** What a row id selects. */
export function selectionOfRow(id: string): AnalyticsSelection {
  if (id === TRACKING_ID) return { kind: 'tracking' };
  if (id === byHandId('backfill')) return { kind: 'byHand', which: 'backfill' };
  if (id === byHandId('catalog')) return { kind: 'byHand', which: 'catalog' };
  return { kind: 'job', job: id as Extract<AnalyticsSelection, { kind: 'job' }>['job'] };
}

/** The row a selection lights. */
export function rowIdOf(selection: AnalyticsSelection): string {
  switch (selection.kind) {
    case 'tracking':
      return TRACKING_ID;
    case 'byHand':
      return byHandId(selection.which);
    default:
      return selection.job;
  }
}

export type AnalyticsListProps = {
  tracking: TrackingRowView;
  groups: readonly FamilyCronGroupView[];
  byHand: readonly ByHandRowView[];
  selected: string;
  onOpen: (id: string) => void;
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

/** *What we track*'s square: amber for a metric to look at, never red; hollow while unread. */
const TRACKING_TONE: Record<TrackingRowView['tone'], CronTone> = {
  ok: 'quiet',
  amber: 'warn',
  quiet: 'hollow',
  unknown: 'hollow',
};

const square = (tone: CronTone, slot: string) => (
  <span
    aria-hidden="true"
    data-slot={slot}
    data-tone={tone}
    className={cn('block size-(--stroke-tick) shrink-0', SQUARE[tone])}
  />
);

/** What a reader hears for a row's bars. */
const barsLabel = (row: FamilyCronRowView) =>
  `${A.LIST_KICKER}: ${row.bars
    .map((b) => (b.tone === 'none' ? 'not recorded' : b.value.toLocaleString('en-US')))
    .join(', ')}`;

/** The scaffold's cron row (`FamilyCronList`'s), until that list exports it. */
function cronItemOf(row: FamilyCronRowView): MiddleListItem {
  const tone = CRON_TONE_OF[row.verdict.tone];
  return {
    id: row.job,
    title: row.title,
    leading: square(tone, 'cron-square'),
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
          label={barsLabel(row)}
          className="absolute end-0 top-[calc(100%_+_var(--space-1_5))]"
        />
      </span>
    ),
  };
}

function trackingItemOf(row: TrackingRowView): MiddleListItem {
  return {
    id: TRACKING_ID,
    title: A.TRACKING_TITLE,
    leading: square(TRACKING_TONE[row.tone], 'tracking-square'),
    sub: (
      <span data-slot="tracking-sub" data-tone={row.tone}>
        {row.sub.map((part, i) => (
          <span key={part.text}>
            {i > 0 && ' · '}
            <span className={part.tone === 'warn' ? 'text-warn' : undefined}>{part.text}</span>
          </span>
        ))}
      </span>
    ),
    meta: (
      <span
        data-slot="tracking-when"
        className="font-(family-name:--family-mono) text-mono-sm whitespace-nowrap text-fg3"
      >
        {row.when}
      </span>
    ),
  };
}

function byHandItemOf(row: ByHandRowView): MiddleListItem {
  return {
    id: byHandId(row.which),
    title: row.title,
    chips: (
      <Badge data-slot="by-hand-chip" variant="outline">
        {row.chip}
      </Badge>
    ),
    sub: <span data-slot="by-hand-sub">{row.sub}</span>,
    meta: (
      <span
        data-slot="by-hand-when"
        className="font-(family-name:--family-mono) text-mono-sm whitespace-nowrap text-fg3"
      >
        {row.when}
      </span>
    ),
  };
}

export function AnalyticsList({
  tracking,
  groups,
  byHand,
  selected,
  onOpen,
  className,
}: AnalyticsListProps) {
  const sections: MiddleListSection[] = [
    { id: 'tracking', label: A.GROUP_TITLE.tracking, items: [trackingItemOf(tracking)] },
    ...groups.map((g) => ({ id: g.id, label: g.title, items: g.rows.map(cronItemOf) })),
    { id: 'byHand', label: A.GROUP_TITLE.byHand, items: byHand.map(byHandItemOf) },
  ];
  return (
    <div data-slot="analytics-list" className={cn('flex min-h-0 flex-1 flex-col', className)}>
      <div className="flex shrink-0 items-baseline gap-(--space-2_5) border-0 border-b border-solid border-line px-gutter pt-(--space-3) pb-(--space-2_5)">
        <span className="text-row leading-none font-medium text-fg">{A.LIST_TITLE}</span>
        <span className="font-(family-name:--family-mono) text-kick leading-none tracking-micro text-fg3 uppercase">
          {A.LIST_KICKER}
        </span>
      </div>
      <MiddleList
        label={A.LIST_LABEL}
        sections={sections}
        emptyLabel={A.EMPTY_LIST}
        selectedId={selected}
        onOpen={onOpen}
        className="flex-1"
      />
    </div>
  );
}
