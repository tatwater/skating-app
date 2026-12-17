import { healthStreakOf } from '@skating/core';
import type { ComponentProps, ReactNode } from 'react';

import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';

import { useTickingNow } from '../../body/tabs/tabParts';
import { nextRunWords, scheduleWords, shortWhen } from './cronFormat';
import {
  type CronCardState,
  type CronReading,
  type CronTone,
  type CronWork,
  cronReading,
  type SparseTickInput,
  sparseQuiet,
} from './cronModel';
import type { CronJobView } from './cronViews';
import { CRON_STATE_WORDS, CRON_WORDS, countsLine, HEALTH_LINES, workCount } from './cronWords';

/**
 * **A cron's card** (board 6.4's cron strip: *Poll for new passes · Every 6 hours · 6 new · 12:40 ·
 * Runs · Run now*; Weather and Health reuse it) — a **kit candidate**, kit-shaped here until the
 * governor promotes it.
 *
 * - **Its state ticks on the viewer's clock**: the verdict is core's one state rule re-read every
 *   second from the inputs the server sent (`cronModel`), so the card turns late the second the cron
 *   does. Red needs a person (*Stalled*, *Failed* three times running, *Cut off*, *Parked*); amber
 *   is late or retrying on its own (*Late*, *Retrying*, *Retried*).
 * - **When it ran, never a guessed next run** (ruling 17): an interval cron says its interval and
 *   its last run; a daily or weekly one its fixed time and its next run, both in the viewer's clock.
 * - **The right slot** holds the last run's time while all is well; otherwise the state's word in
 *   caps (*Running*, *Late*, *Retrying*, *Failed*, *Cut off*, *Not recorded yet*), toned by meaning,
 *   and the sub-line says why (*failed once · it’ll try again on its own*). The word is there for a
 *   reader who doesn't see the color.
 * - **A sparse cron says so**: its quiet checks are kept once an hour, so its last time can be an
 *   hour old while it is on time.
 * - **Runs** opens the drawer; the page passes its own action (the poll's *Run now*) beside it.
 */

export type CronCardProps = Omit<ComponentProps<'div'>, 'children'> & {
  /** The cron, as `machineryCrons.jobs` sends it. */
  job: CronJobView;
  /** Opens the runs drawer on this cron. */
  onOpenRuns: () => void;
  /** The card's name ("Poll for new passes"); the read's title otherwise. */
  label?: string;
  /** What the last run did ("6 new"); its counts otherwise. `null` says nothing. */
  headline?: string | null;
  /** The page's own control beside *Runs* (the poll's *Run now*). */
  action?: ReactNode;
  /**
   * The cron's parked and failing work, from the page's own read; none when absent (Imagery's crons
   * own no failing job).
   */
  work?: CronWork;
  /** A pinned clock (a story's); else the card ticks every second. */
  now?: number;
  timeZone?: string;
};

const WHEN_TONE: Record<CronTone, string> = {
  bad: 'text-bad font-medium tracking-micro uppercase text-kick',
  warn: 'text-warn font-medium tracking-micro uppercase text-kick',
  live: 'text-fg font-medium tracking-micro uppercase text-kick',
  quiet: 'text-fg3 text-mono-sm',
  hollow: 'text-fg3 font-medium tracking-micro uppercase text-kick',
};

const LED: Record<CronTone, string> = {
  bad: 'bg-bad',
  warn: 'bg-warn',
  live: 'bg-fg shadow-glow-w',
  quiet: 'bg-fg2',
  hollow: 'bg-transparent inset-ring inset-ring-fg3',
};

const TITLE: Record<CronTone, string> = {
  bad: 'text-bad',
  warn: 'text-warn',
  live: 'text-fg',
  quiet: 'text-fg',
  hollow: 'text-fg1',
};

export function CronCard({
  job,
  onOpenRuns,
  label,
  headline,
  action,
  work,
  now: pinned,
  timeZone,
  className,
  ...props
}: CronCardProps) {
  const ticking = useTickingNow(1_000);
  const now = pinned ?? ticking;
  const reading = cronReading(job, now, undefined, work);
  const title = label ?? job.title;
  const what =
    headline === undefined ? (countsLine(job.lastRun?.counts ?? null) ?? null) : headline;
  const sub = cronSubLine(job, reading, what, now, timeZone, work);
  const when = whenSlot(reading, now, timeZone, job);
  return (
    <div
      data-slot="cron-card"
      data-job={job.job}
      data-state={reading.state}
      data-tone={reading.tone}
      className={cn(
        'flex min-w-0 items-center gap-(--space-2_5) py-(--space-2_5) pr-(--space-4)',
        className,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        data-slot="cron-led"
        className={cn('size-(--stroke-tick) shrink-0', LED[reading.tone])}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-(--space-1)">
        <span
          data-slot="cron-title"
          className={cn('truncate text-row leading-snug font-medium', TITLE[reading.tone])}
        >
          {title}
        </span>
        {/* The full line on hover: a narrow card truncates the why. */}
        <span
          data-slot="cron-sub"
          title={sub}
          className="truncate text-assist leading-snug text-fg3"
        >
          {sub}
        </span>
      </div>
      <span
        data-slot="cron-when"
        className={cn(
          'shrink-0 font-(family-name:--family-mono) leading-none whitespace-nowrap',
          WHEN_TONE[reading.tone],
        )}
      >
        {when.text}
        {when.hidden !== null && <span className="sr-only"> · {when.hidden}</span>}
      </span>
      <span className="flex shrink-0 items-center">
        <Button
          size="xs"
          data-slot="cron-runs"
          aria-label={`${CRON_WORDS.runs} · ${title}`}
          onClick={onOpenRuns}
        >
          {CRON_WORDS.runs}
        </Button>
        {action}
      </span>
    </div>
  );
}

/** The right slot: the last run's time while all is well, else the state's word. */
export function whenSlot(
  reading: CronReading,
  now: number,
  timeZone?: string,
  job?: SparseTickInput,
): { text: string; hidden: string | null } {
  if (reading.state === 'ok' && reading.at !== null) {
    // A sparse cron's quiet tick is the hour's kept one, not its last check (`sparseQuiet`).
    if (job !== undefined && sparseQuiet(job, now)) {
      return { text: CRON_WORDS.withinTheHour, hidden: CRON_STATE_WORDS.ok };
    }
    return { text: shortWhen(reading.at, now, timeZone), hidden: CRON_STATE_WORDS.ok };
  }
  return { text: stateWord(reading.state), hidden: null };
}

export const stateWord = (state: CronCardState) => CRON_STATE_WORDS[state];

/**
 * The sub-line: the schedule in words, a fixed-time cron's next run, then what the last run did (on
 * time, or running) or why the card reads as it does — a failure and whether the job will try again
 * on its own, its parked or failing work, how long it has been quiet — or when it last ran; a sparse
 * cron's note while it is quiet.
 */
export function cronSubLine(
  job: Pick<CronJobView, 'schedule' | 'record' | 'inputs'> & {
    lastRun?: { startedAt: number; outcome: string } | null;
  },
  reading: CronReading,
  headline: string | null,
  now: number,
  timeZone?: string,
  work?: CronWork,
): string {
  const parts = [scheduleWords(job.schedule, now, timeZone)];
  // The schedule already says its clock (*Daily at 05:50 EDT*): the next run says its day alone.
  const next =
    reading.nextAt === null ? null : nextRunWords(job.schedule, reading.nextAt, now, timeZone);
  if (next !== null) parts.push(CRON_WORDS.next(next));
  const why = healthLine(job, reading, (at) => shortWhen(at, now, timeZone), work);
  if (reading.state === 'running' && job.inputs.runningTrigger === 'manual') {
    parts.push(CRON_WORDS.pressed);
  } else if (reading.state === 'ok' || reading.state === 'running') {
    if (headline !== null) parts.push(headline);
    else if (job.record === 'sparse') parts.push(CRON_WORDS.keptHourly);
  } else if (why !== null) {
    parts.push(why);
  } else if (reading.at !== null) {
    parts.push(CRON_WORDS.last(shortWhen(reading.at, now, timeZone)));
  }
  return parts.join(' · ');
}

/** The tick the rule is reading was cut off: dead past the limit now, or recorded so. */
function cutOff(
  job: { inputs: CronJobView['inputs']; lastRun?: { outcome: string } | null },
  reading: CronReading,
): boolean {
  return (
    reading.liveness.state === 'killed' ||
    job.inputs.lastOutcome === 'killed' ||
    job.lastRun?.outcome === 'killed'
  );
}

/**
 * Why a card or a row reads as it does, in a few words ({@link HEALTH_LINES}), or `null` for a state
 * that needs none (late, not recorded yet, on time): those say when it last ran.
 */
export function healthLine(
  job: { inputs: CronJobView['inputs']; lastRun?: { startedAt: number; outcome: string } | null },
  reading: CronReading,
  /** An instant in the page's words: the card's short day-and-time, a row's clock. */
  when: (at: number) => string,
  work?: CronWork,
): string | null {
  // The streak the verdict read (core's `healthStreakOf`): the heartbeat's, a tick dead past the
  // limit as one more, and a chained job's own dead or failed runs in a row (Ma93).
  const counted = healthStreakOf({
    liveness: reading.liveness,
    lastRun: job.lastRun ?? null,
    open: reading.open,
    facts: reading.facts,
  });
  const killed = cutOff(job, reading) || counted.lastCutOff;
  const streak = counted.streak;
  const { parked, failing } = reading.facts;
  // `capped` is one flag for both counts: only the larger can be the one the read stopped at (each
  // is held to the same cap), so a few parked beside a capped failing count read exactly.
  const floor = (n: number) => work?.capped === true && n >= Math.max(parked, failing);
  // Never ticked, past its first due time since recording began (Ma157): said as such, never as a
  // last tick it never had.
  const never = reading.liveness.state === 'never' ? reading.liveness : null;
  if (never?.overdue != null && (reading.state === 'late' || reading.state === 'stalled')) {
    return HEALTH_LINES.neverRan(reading.state === 'stalled');
  }
  switch (reading.state) {
    case 'notRunHere':
      return HEALTH_LINES.notRunHere;
    case 'retrying':
      if (streak > 0) return HEALTH_LINES.retrying(streak, killed);
      // No streak and nothing failing: a chained run that closed failed, or was cut off, after its
      // tick worked.
      if (failing === 0) return HEALTH_LINES.retrying(1, killed);
      return HEALTH_LINES.failingWork(workCount(failing, floor(failing)));
    case 'failed':
    case 'cutOff':
      return HEALTH_LINES.failed(streak, reading.state === 'cutOff');
    case 'parked':
      return HEALTH_LINES.parked(workCount(parked, floor(parked)));
    case 'stalled':
      return reading.at === null ? null : HEALTH_LINES.stalled(when(reading.at));
    case 'retried': {
      const refused = job.lastRun?.outcome === 'refused' ? job.lastRun : null;
      if (refused) return HEALTH_LINES.turnedDown(when(refused.startedAt));
      return reading.at === null ? null : HEALTH_LINES.retried(when(reading.at));
    }
    default:
      return null;
  }
}
