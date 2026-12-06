import type { ReactNode } from 'react';

import { Button } from '@/components/kit/button';
import { SkeletonText } from '@/components/kit/skeleton';
import { StatRow, StatTile } from '@/components/kit/stat-tile';
import { cn } from '@/lib/utils';

import type { CronTone } from '../crons/cronModel';
import * as F from '../family/familyWords';
import type {
  BarView,
  DurationView,
  HeadTile,
  JobKey,
  JobRowView,
  Tone,
} from './rolloversPageModel';
import * as R from './rolloversWords';

/**
 * **Machinery › Rollovers' head** (board 6.7's band): the page's word and kicker (*Once a year, in
 * July · on Convex*), the family's needs-a-hand and retrying counts (Health's verdicts, the page's
 * only red), once and plainly that days are UTC days; the three tiles on the kit's `StatRow`; then the
 * two job rows — each its square, its name and window, its countdown (core's, in UTC days), the
 * expected run and its bar (filling live by pages while a walk runs; dashed and empty when nothing
 * has measured it), the cron's last check in the viewer's clock, and its action cell: *Runs* (the
 * drawer on its tab) and W-B's press (`presses`). Trouble that clears itself, or waits on a person,
 * reads amber on every row that names it.
 */
export type RolloversHeadProps = {
  counts: { needsHand: number; retrying: number };
  tiles: readonly HeadTile[];
  rows: readonly JobRowView[];
  onRuns: (key: JobKey) => void;
  /** W-B's presses for each row's action cell. */
  presses: { standing: ReactNode; recurrence: ReactNode };
  className?: string;
};

const SQUARE: Record<CronTone, string> = {
  bad: 'bg-bad',
  warn: 'bg-warn',
  live: 'bg-fg shadow-glow-w',
  quiet: 'bg-fg2',
  hollow: 'bg-transparent inset-ring inset-ring-fg3',
};

const CHECKED: Record<CronTone, string> = {
  bad: 'text-bad font-medium tracking-micro uppercase text-kick',
  warn: 'text-warn font-medium tracking-micro uppercase text-kick',
  live: 'text-fg font-medium tracking-micro uppercase text-kick',
  quiet: 'text-fg3 text-mono-sm',
  hollow: 'text-fg3 text-mono-sm',
};

const KICK_TONE: Record<Tone, string> = {
  default: 'text-fg3',
  live: 'text-fg',
  warn: 'text-warn',
};

export function RolloversHead({
  counts,
  tiles,
  rows,
  onRuns,
  presses,
  className,
}: RolloversHeadProps) {
  return (
    <header
      data-slot="rollovers-head"
      className={cn(
        '@container flex min-w-0 shrink-0 flex-col border-0 border-b border-solid border-line',
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-end gap-x-(--space-3_5) gap-y-(--space-2) px-gutter pt-(--space-4)">
        <h1
          data-slot="page-word"
          className="m-0 text-disp leading-none font-semibold tracking-disp whitespace-nowrap text-fg uppercase"
        >
          {R.TITLE}
        </h1>
        <span
          data-slot="rollovers-kicker"
          className="min-w-0 truncate pb-(--space-0_5) text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
        >
          {R.KICKER}
        </span>
        <span className="flex flex-wrap gap-(--space-3) pb-(--space-0_5) text-kick leading-none font-medium tracking-kick uppercase @[40rem]:ms-auto">
          {counts.needsHand > 0 && (
            <span data-slot="family-needs-hand" className="text-bad">
              {F.needsHand(counts.needsHand)}
            </span>
          )}
          {counts.retrying > 0 && (
            <span data-slot="family-retrying" className="text-warn">
              {F.retrying(counts.retrying)}
            </span>
          )}
          <span data-slot="utc-note" className="text-fg3">
            {R.UTC_NOTE}
          </span>
        </span>
      </div>

      <StatRow data-slot="head-tiles" className="px-gutter pt-(--space-3_5) pb-(--space-3_5)">
        {tiles.map((t) => (
          <StatTile
            key={t.key}
            data-slot={`tile-${t.key}`}
            label={t.label}
            value={t.value}
            wrap
            {...(t.unit !== undefined && { unit: t.unit })}
            {...(t.tone !== undefined && t.tone !== 'default' && { tone: t.tone })}
            {...(t.sub !== undefined && { sub: t.sub })}
            {...(t.loading === true && { loading: true })}
            {...(t.chars !== undefined && { chars: t.chars })}
          />
        ))}
      </StatRow>

      <ul
        data-slot="job-rows"
        aria-label={R.JOBS_LABEL}
        className="m-0 mx-gutter list-none border-0 border-t border-dotted border-line p-0"
      >
        {rows.map((row, i) => (
          <JobRow
            key={row.key}
            row={row}
            last={i === rows.length - 1}
            onRuns={() => onRuns(row.key)}
            press={presses[row.key]}
          />
        ))}
      </ul>
    </header>
  );
}

function JobRow({
  row,
  last,
  onRuns,
  press,
}: {
  row: JobRowView;
  last: boolean;
  onRuns: () => void;
  press: ReactNode;
}) {
  return (
    <li
      data-slot="job-row"
      data-job={row.key}
      data-tone={row.tone}
      className={cn(
        // A phone: the square and name over the countdown, the bar a line of its own, then the
        // check and the buttons. Wide: the board's six columns.
        'grid min-w-0 grid-cols-[var(--stroke-tick)_minmax(0,1fr)_auto] items-center gap-x-(--space-3) gap-y-(--space-3) py-(--space-3_5)',
        '@[64rem]:grid-cols-[var(--stroke-tick)_13.5rem_8.5rem_minmax(0,1fr)_9.5rem_12rem] @[64rem]:gap-x-(--space-4)',
        !last && 'border-0 border-b border-dotted border-line',
      )}
    >
      <span
        aria-hidden="true"
        data-slot="job-square"
        data-tone={row.tone}
        className={cn(
          'size-(--stroke-tick) shrink-0 self-start mt-[0.45em] @[64rem]:mt-0 @[64rem]:self-center',
          SQUARE[row.tone],
        )}
      />
      <span className="col-span-2 flex min-w-0 flex-col gap-(--space-1_5) @[64rem]:col-span-1">
        <b data-slot="job-title" className="truncate text-row leading-snug font-medium text-fg">
          {row.title}
        </b>
        <span data-slot="job-sub" className="text-assist leading-snug text-fg3">
          {row.sub}
        </span>
      </span>
      <span
        data-slot="job-countdown"
        className="col-start-2 col-end-4 flex min-w-0 flex-col gap-(--space-1_5) @[64rem]:col-start-auto @[64rem]:col-end-auto"
      >
        <span className="font-(family-name:--family-mono) text-stat leading-none font-medium whitespace-nowrap text-fg">
          <span data-slot="countdown-value" className="tabular-nums">
            {row.countdown.value}
          </span>
          <span className="sr-only"> </span>
          <span
            data-slot="countdown-unit"
            className="ms-(--space-2) text-mono-sm font-light text-fg3"
          >
            {row.countdown.unit}
          </span>
        </span>
        <span
          data-slot="countdown-sub"
          className="text-assist leading-snug whitespace-nowrap text-fg3"
        >
          {row.countdown.sub}
        </span>
      </span>
      <div className="col-span-3 min-w-0 @[64rem]:col-span-1">
        <Duration view={row.duration} />
      </div>
      <span
        data-slot="job-checked"
        className={cn(
          'col-span-3 min-w-0 font-(family-name:--family-mono) leading-none whitespace-nowrap @[64rem]:col-span-1 @[64rem]:text-right',
          row.checked == null ? 'text-fg3 text-mono-sm' : CHECKED[row.checked.tone],
        )}
        {...(row.checked != null && { 'data-tone': row.checked.tone })}
      >
        {row.checked === undefined ? (
          <SkeletonText className="text-mono-sm" width="4rem" />
        ) : row.checked === null ? (
          R.UNKNOWN
        ) : (
          row.checked.text
        )}
      </span>
      <span
        data-slot="job-actions"
        className="col-span-3 flex shrink-0 items-center @[64rem]:col-span-1 @[64rem]:justify-end"
      >
        <Button
          size="xs"
          data-slot="job-runs"
          aria-label={`${R.RUNS} · ${row.title}`}
          onClick={onRuns}
        >
          {R.RUNS}
        </Button>
        <span data-slot="job-press" data-job={row.key} className="flex items-center [&>*]:-ml-px">
          {press}
        </span>
      </span>
    </li>
  );
}

/** The row's middle: the expected run and its bar, live, or its trouble; a skeleton while loading. */
function Duration({ view }: { view: DurationView | null | undefined }) {
  if (view === undefined) {
    return (
      <div data-slot="job-duration" aria-busy="true" className="flex flex-col gap-(--space-2)">
        <SkeletonText className="text-mono-sm" width="50%" />
        <span className="block h-(--space-2) w-full bg-line" />
        <SkeletonText className="text-assist" width="70%" />
      </div>
    );
  }
  // The read failed (its toast said so): nothing it held is drawn, and nothing claims a quiet year.
  if (view === null) return <div data-slot="job-duration" data-state="failed" />;
  return (
    <div data-slot="job-duration" className="flex min-w-0 flex-col gap-(--space-2)">
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-(--space-2_5) gap-y-(--space-1_5) whitespace-nowrap">
        <span
          data-slot="duration-kick"
          data-tone={view.kickTone}
          className={cn(
            'text-kick leading-none font-medium tracking-kick uppercase',
            KICK_TONE[view.kickTone],
          )}
        >
          {view.kick}
        </span>
        <span
          data-slot="duration-main"
          className="font-(family-name:--family-mono) text-mono-sm leading-none font-medium text-fg"
        >
          {view.main}
        </span>
        {view.right !== null && (
          <span
            data-slot="duration-right"
            className="ms-auto min-w-0 truncate font-(family-name:--family-mono) text-mono-sm leading-none text-fg3"
          >
            {view.right}
          </span>
        )}
      </span>
      <RunBar bar={view.bar} warn={view.kickTone === 'warn'} />
      <span
        data-slot="duration-foot"
        data-tone={view.footTone}
        title={view.foot}
        className={cn(
          // Two lines before it gives way: what follows a failed walk is the part that matters.
          'line-clamp-2 text-assist leading-snug',
          view.footTone === 'warn' ? 'text-warn' : 'text-fg3',
        )}
      >
        {view.foot}
      </span>
    </div>
  );
}

/**
 * A run's bar: full at rest (the run it is measured by), dashed and empty when nothing has measured
 * it, filling by pages while a walk runs (a tick at its edge), amber to where a stopped walk got. A
 * kit candidate (`RunBar`), proposed and not added here.
 */
export function RunBar({ bar, warn }: { bar: BarView; warn: boolean }) {
  if (bar.kind === 'none') {
    return (
      <span
        data-slot="run-bar"
        data-kind="none"
        aria-hidden="true"
        className="block h-(--space-2) w-full border border-dashed border-line2"
      />
    );
  }
  const fill = bar.kind === 'full' ? 1 : bar.kind === 'part' ? bar.fill : (bar.fill ?? 1);
  const live = bar.kind === 'live';
  return (
    <span
      data-slot="run-bar"
      data-kind={bar.kind}
      aria-hidden="true"
      className="relative block h-(--space-2) w-full bg-panel inset-ring inset-ring-line"
    >
      <i
        data-slot="run-bar-fill"
        style={{ width: `${fill * 100}%` }}
        className={cn(
          'absolute inset-y-0 left-0 block',
          warn ? 'bg-warn' : live ? 'bg-fg shadow-glow-w' : 'bg-fg3',
          // A computing pass has no pages to count: the bar says it runs, never how far.
          live && bar.fill === null && 'opacity-40',
        )}
      />
      {live && bar.fill !== null && (
        <b
          data-slot="run-bar-edge"
          style={{ left: `${bar.fill * 100}%` }}
          className={cn('absolute -inset-y-(--space-1) block w-px', warn ? 'bg-warn' : 'bg-fg')}
        />
      )}
    </span>
  );
}
