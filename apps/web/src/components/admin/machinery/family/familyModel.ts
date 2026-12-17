import type { api } from '@skating/convex/api';
import {
  type CronSchedule,
  cronSchedulePeriodMs,
  FAMILY_BAR_DAYS,
  FAMILY_TOTAL_DAYS,
  type FamilyCronGroup,
  type FamilyDay,
  type FamilyTotals,
  familyTotalsOf,
  HEALTH_WORDS,
  type HealthFamily,
  type HealthVerdict,
  healthCounts,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';
import type { ReactNode } from 'react';

import { shortAge } from '@/lib/ages';
import { clock, dayNumber, fixedTimeClock, sixHourlyClocks } from '../../shell/timeWords';
import { healthLine } from '../crons/CronCard';
import { dayWords, intervalWords, shortWhen } from '../crons/cronFormat';
import { type CronReading, type SparseTickInput, sparseQuiet } from '../crons/cronModel';
import { countLabel, countsLine } from '../crons/cronWords';
import { lastTickOf, readingOf, workOfCron } from '../health/healthModel';
import type { HealthRunnableJob } from '../machineryTypes';
import { HEALTH_WORD_TITLE } from '../words/machineryWords';
import * as F from './familyWords';

/**
 * **The cron-family page scaffold's contract** (B01-8g, D375): what a family page (Retention in
 * 8g-1, Notifications in 8g-2, and every family page after them) hands the scaffold, and what the
 * scaffold draws from it. Nothing here is Retention's: a family's own words, groups, sub-lines,
 * stats and sections come in through {@link FamilyPageSpec}.
 *
 * The scaffold's reads (`useFamilyPage`): the console's one Health summary (already held per tab:
 * every cron's verdict, schedule, last run and work), `machineryFamily.days` (day-keyed) and
 * `machineryFamily.today` (paced at ten minutes, `usePacedRead`). A read failure is a toast, never
 * inline (D268); no dollars, no D-numbers on screen; nothing here says or implies anything about ice
 * (D3).
 *
 * **The model** below is pure: no clock of its own, no read. Every verdict is core's state rule
 * re-read at the browser's `now` (`readingOf`, as Weather's rows are), so a row turns late on the
 * second it does; the totals are core's `familyTotalsOf` (a day not rolled up makes one a floor,
 * *at least N*, never a silent zero).
 */

/** `machineryFamily.days`, as the server types it. */
export type FamilyDaysRead = FunctionReturnType<typeof api.machineryFamily.days>;
/** `machineryFamily.today`, as the server types it. */
export type FamilyTodayRead = FunctionReturnType<typeof api.machineryFamily.today>;
/** One cron of the console's Health summary (`machineryHealth.summary`'s `crons`). */
export type FamilySummaryCron = FunctionReturnType<
  typeof api.machineryHealth.summary
>['crons'][number];

/**
 * **What a cron's action bar draws** — the founder's R1 for Retention: none of its crons can be
 * pressed, so each says *Runs on schedule only* with its reason in plain words beside it (a disabled
 * button's tooltip can't be seen on a tap). A family that has a press (8g-2's *Send a test to me*,
 * Health's six) names it; the scaffold draws a refusal the server gives as a toast.
 */
export type FamilyAction =
  | { kind: 'scheduleOnly'; reason: string }
  | {
      kind: 'runNow';
      job: HealthRunnableJob;
      label: string;
      /** The bar's kicker for this press (*Parked work*), where it isn't the spec's `barNoun`. */
      noun?: string;
      /** The press's tooltip while it's live, where it isn't Health's *Starts … now, by hand.* */
      what?: string;
      /**
       * A refusal of the family's own, added to Health's gate (`runNowGate`): the press is off with
       * this sentence as its tooltip. A family may add one, never lift Health's (a run under way, a
       * press pending, nothing parked): absent, Health's gate holds. Geometry's retry sets it only
       * while the retry itself runs (the founder's 6.14 rule); otherwise, with nothing parked, it is
       * off with Health's reason, as on every family (the founder, 2026-12-12).
       */
      refusal?: string;
    }
  | { kind: 'custom'; render: () => ReactNode };

/** What a family's own hooks see of one cron when the scaffold asks them for words. */
export type FamilyCronContext = {
  cron: FamilySummaryCron;
  /** The verdict re-read on the browser's clock (core's `healthState`). */
  verdict: HealthVerdict;
  schedule: CronSchedule;
  /** The last 7 days' and the last 30 days' totals (core's `familyTotalsOf`). */
  week: FamilyTotals;
  month: FamilyTotals;
  /** Both day reads answered: `week` and `month` are counts; else they are nothing to draw. */
  counted: boolean;
  /** The oldest failing piece's first failure, where the summary carries it; else `null`. */
  failingSince: number | null;
  now: number;
  timeZone?: string;
};

/**
 * **A family page, as it hands itself to the scaffold.** Generic over its crons' names so a typo is
 * a compile error.
 */
export type FamilyPageSpec<Job extends string = string> = {
  family: HealthFamily;
  /** The page's head (*Retention*) and its kicker (*13 crons · on Convex*). */
  title: string;
  kicker: (crons: number) => string;
  /** The list pane's sections, board order; each title is the family's words. */
  groups: readonly (FamilyCronGroup<Job> & { title: string })[];
  /** The list pane's title (*Sweeps*); *Crons* otherwise. */
  listTitle?: string;
  /** What the rows' bars count, as the list's kicker says it (*Removed*); none, the days alone. */
  barLabel?: string;
  /** A row's sub-line after its schedule (*1 this week*, *none due*), or `null` for none. */
  subLineOf?: (job: Job, at: FamilyCronContext) => string | null;
  /** Which count a row's week of bars draws (its spec's main change: `deleted`, `expired`). */
  barCountOf: (job: Job) => string;
  /**
   * The detail's stat tiles beyond the scaffold's own (*Last run*, *Last 30 days*), as data: the
   * scaffold draws them in its own row, after its three, so every tile wraps alike.
   */
  statsOf?: (job: Job, at: FamilyCronContext) => readonly FamilyStatView[];
  /** Sections the detail draws above the runs (Retention's *Account deletions*). */
  sectionsOf?: (job: Job, at: FamilyCronContext) => ReactNode;
  /** The runs table's columns from a run's counts (`CronRunsPane`'s `columnsOf`). */
  runColumnsOf?: (job: Job) => readonly { key: string; label: string }[];
  /** The cron's bar; `at` lets a cron's press follow its state (a parked cron's *Retry parked now*). */
  actionOf: (job: Job, at?: FamilyCronContext) => FamilyAction;
  /** The action bar's kicker, the family's word for one of its crons (*This sweep*); *This cron* otherwise. */
  barNoun?: string;
  /**
   * Content above the list pane and detail, under the head (Retention's ruler) — or drawn from the
   * family's crons at `now` (Lists' head stats, whose 30-day drift total is the scaffold's day reads).
   */
  band?: ReactNode | ((crons: readonly FamilyCronState<Job>[]) => ReactNode);
};

/** A day's bar tone: trouble that day (red or amber), recorded and fine, or not recorded at all. */
export type FamilyBarTone = 'ok' | 'amber' | 'red' | 'none';

/** One bar of a row's week. */
/**
 * One day's bar. `partial` marks today when counting started or restarted during it
 * (`machineryFamily.today`'s `recorded: false`): its value is a floor, not the day's whole count.
 */
export type FamilyBar = { day: number; value: number; tone: FamilyBarTone; partial?: true };

/** One row of the list pane, as the scaffold draws it. */
export type FamilyCronRowView = {
  job: string;
  title: string;
  verdict: HealthVerdict;
  /** Schedule words, then the family's sub-line (the whole line, for a reader and a test). */
  sub: string;
  /** The schedule's words (*Daily · next 02:30*, *Every 6 hours · last 14:01*). */
  schedule: string;
  /** A fixed-time cron's time on the viewer's clock (*Runs at 01:30 EST*), its tooltip; `null` for an interval. */
  scheduleTitle: string | null;
  /** Why it reads red or amber (*2 failing since Tue 13*), in its tone; `null` while all is well. */
  trouble: { text: string; tone: 'red' | 'amber' } | null;
  /** The family's own sub-line. */
  note: string | null;
  /** The right column: the last run's age while all is well, else the verdict's word. */
  when: string;
  /** A week of bars, oldest first, each day's count of the row's bar count. */
  bars: readonly FamilyBar[];
};

/** A section of the list pane. */
export type FamilyCronGroupView = { id: string; title: string; rows: readonly FamilyCronRowView[] };

// ── One cron, read at `now` ─────────────────────────────────────────────────────────────────────

const DAY = 86_400_000;

/** A day-keyed read's day: the UTC midnight of `now`'s day. */
const utcDay = (now: number) => Math.floor(now / DAY) * DAY;

/** One cron as the scaffold holds it: its context, its reading, its bars, its group. */
export type FamilyCronState<Job extends string = string> = FamilyCronContext & {
  job: Job;
  group: string;
  reading: CronReading;
  bars: readonly FamilyBar[];
};

/** A rolled-up day as the days read sends it: its work, and its trouble (Health's bars' counts). */
type RolledDay = FamilyDay & { trouble?: readonly DayTrouble[] };
type DayTrouble = {
  job: string;
  failed: number;
  killed: number;
  recovered: number;
  stalledSpells: number;
};

/** A day's trouble as Health draws it: red when a failure stayed, a tick was killed, or it stalled. */
export function troubleTone(t: DayTrouble): 'red' | 'amber' {
  return t.killed > 0 || t.stalledSpells > 0 || t.failed > t.recovered ? 'red' : 'amber';
}

/**
 * **A row's week of bars** ({@link FAMILY_BAR_DAYS}, oldest first, today last): each day's sum of
 * `key` (the spec's bar count). A rolled-up day is red or amber where it had trouble (Health's own
 * rule over the day's failures), else `ok`; a day the rollup hasn't written, or wrote before it kept
 * work (`recorded: false`), is `none` (no record, never quiet). Today is live: its count from today's read, its tone the cron's verdict now when that
 * is red or amber. A read not answered draws every day it covers as `none`.
 */
export function weekBarsOf(
  job: string,
  key: string,
  days: readonly RolledDay[] | undefined,
  today: FamilyDay | undefined,
  verdict: HealthVerdict,
  now: number,
): FamilyBar[] {
  const end = utcDay(now);
  const bars: FamilyBar[] = [];
  for (let i = FAMILY_BAR_DAYS - 1; i >= 0; i--) {
    const day = end - i * DAY;
    if (i === 0) {
      if (today === undefined || today.day !== day) {
        bars.push({ day, value: 0, tone: 'none' });
        continue;
      }
      const value = today.work.find((w) => w.job === job)?.counts[key] ?? 0;
      const tone = verdict.tone === 'red' ? 'red' : verdict.tone === 'amber' ? 'amber' : 'ok';
      bars.push({ day, value, tone, ...(today.recorded === false && { partial: true as const }) });
      continue;
    }
    const rolled = days?.find((d) => d.day === day);
    // A day rolled up before work was kept (`recorded: false`) is missing history, like a day the
    // rollup never wrote: no record, never a quiet day.
    if (rolled === undefined || rolled.recorded === false) {
      bars.push({ day, value: 0, tone: 'none' });
      continue;
    }
    const value = rolled.work.find((w) => w.job === job)?.counts[key] ?? 0;
    const trouble = rolled.trouble?.find((t) => t.job === job);
    bars.push({ day, value, tone: trouble === undefined ? 'ok' : troubleTone(trouble) });
  }
  return bars;
}

/** The oldest failing piece's first failure (the summary's `failingSince`), or `null`. */
function failingSinceOf(cron: FamilySummaryCron): number | null {
  const since = cron.failingSince;
  return typeof since === 'number' && Number.isFinite(since) ? since : null;
}

/**
 * **The family's crons at `now`**, in the spec's groups and order: each one the summary carries (a
 * cron it doesn't is left out, never guessed), its verdict re-read on the browser's clock, its 7- and
 * 30-day totals and its bars from the two day reads (`undefined` while unanswered or failed: then
 * `counted` is false and nothing of them is drawn as current).
 */
export function familyCronsOf<Job extends string>(
  spec: Pick<FamilyPageSpec<Job>, 'groups' | 'barCountOf'>,
  crons: readonly FamilySummaryCron[],
  days: Pick<FamilyDaysRead, 'days'> | undefined,
  today: Pick<FamilyTodayRead, 'today'> | undefined,
  now: number,
  timeZone?: string,
): FamilyCronState<Job>[] {
  const byJob = new Map(crons.map((c) => [c.job, c]));
  const dayMs = utcDay(now);
  const rolled = days?.days;
  const live = today === undefined || today.today.day !== dayMs ? undefined : today.today;
  const counted = rolled !== undefined && live !== undefined;
  const out: FamilyCronState<Job>[] = [];
  for (const group of spec.groups) {
    for (const job of group.jobs) {
      const cron = byJob.get(job);
      if (cron === undefined) continue;
      const reading = readingOf(cron, now);
      const verdict = reading.verdict;
      out.push({
        job,
        group: group.id,
        cron,
        verdict,
        reading,
        schedule: cron.schedule,
        week: familyTotalsOf(job, rolled ?? [], live ?? null, dayMs, FAMILY_BAR_DAYS),
        month: familyTotalsOf(job, rolled ?? [], live ?? null, dayMs, FAMILY_TOTAL_DAYS),
        counted,
        bars: weekBarsOf(job, spec.barCountOf(job), rolled, live, verdict, now),
        failingSince: failingSinceOf(cron),
        now,
        ...(timeZone !== undefined && { timeZone }),
      });
    }
  }
  return out;
}

/** A family lane's tail (the sidebar's): the worst verdict, and the newest tick while all is well. */
export type FamilyLaneTail = { state: HealthVerdict['word']; at: number | null };

/**
 * **A family's lane tail** from the console's one summary (no read of its own): the worst of its
 * crons' verdicts at `now` by core's order (the page's own rule, `readingOf`), and while every one is
 * fine, the newest tick's time. `undefined` while the summary isn't held or carries none of them.
 */
export function familyLaneTailOf(
  crons: readonly FamilySummaryCron[] | undefined,
  family: HealthFamily,
  now: number,
): FamilyLaneTail | undefined {
  const own = (crons ?? []).filter((c) => c.family === family);
  if (own.length === 0) return undefined;
  let worst: FamilyLaneTail | null = null;
  for (const cron of own) {
    const reading = readingOf(cron, now);
    const state = reading.verdict.word;
    const at = lastTickOf(cron);
    const rank =
      HEALTH_WORDS.indexOf(state) - (worst === null ? Infinity : HEALTH_WORDS.indexOf(worst.state));
    if (worst === null || rank < 0 || (rank === 0 && (at ?? 0) > (worst.at ?? 0))) {
      worst = { state, at };
    }
  }
  return worst ?? undefined;
}

/** The head's counts: core's `healthCounts` over the family's verdicts. */
export function familyCountsOf(states: readonly { verdict: HealthVerdict }[]) {
  return healthCounts(states.map((s) => s.verdict));
}

/**
 * **The most urgent cron** (the page's default selection): the worst verdict by core's order, then the
 * one whose word is oldest (when it last did what its word is about; a cron with no time last), then
 * the board's order. `null` with none.
 */
export function urgentJob<Job extends string>(
  states: readonly Pick<FamilyCronState<Job>, 'job' | 'verdict' | 'reading'>[],
): Job | null {
  let best: (typeof states)[number] | null = null;
  for (const s of states) {
    if (best === null || moreUrgent(s, best)) best = s;
  }
  return best?.job ?? null;
}

function moreUrgent(
  a: Pick<FamilyCronState, 'verdict' | 'reading'>,
  b: Pick<FamilyCronState, 'verdict' | 'reading'>,
): boolean {
  const rank = HEALTH_WORDS.indexOf(a.verdict.word) - HEALTH_WORDS.indexOf(b.verdict.word);
  if (rank !== 0) return rank < 0;
  const at = a.reading.at ?? Number.POSITIVE_INFINITY;
  const bt = b.reading.at ?? Number.POSITIVE_INFINITY;
  return at < bt;
}

/** The cron shown: the URL's when the family has it, else the most urgent. */
export function selectedJobOf<Job extends string>(
  states: readonly Pick<FamilyCronState<Job>, 'job' | 'verdict' | 'reading'>[],
  selected: Job | null | undefined,
): Job | null {
  if (selected != null && states.some((s) => s.job === selected)) return selected;
  return urgentJob(states);
}

// ── Words ───────────────────────────────────────────────────────────────────────────────────────

/** A next run in the viewer's clock: *02:30* today, *tomorrow 02:30*, else *Sunday 01:00*. */
export function nextWords(at: number, now: number, timeZone?: string): string {
  const time = clock(at, timeZone);
  const days = dayNumber(at, timeZone) - dayNumber(now, timeZone);
  if (days === 0) return time;
  if (days === 1) return F.tomorrow(time);
  const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(at);
  return `${weekday} ${time}`;
}

/**
 * **A schedule in words** (D346): an interval cron its interval and when it last ran (*Every 6 hours
 * · last 14:01*); a fixed-time cron its cadence and its next run in the viewer's clock (*Daily · next
 * tomorrow 02:30*; a six-hourly one *Every 6 hours · next 14:05*), its registered UTC time (or four
 * times) on the viewer's clock at the next run, with the zone, its tooltip.
 */
export function scheduleOf(
  schedule: CronSchedule,
  reading: Pick<CronReading, 'nextAt'> & { lastAt: number | null },
  now: number,
  timeZone?: string,
): { text: string; title: string | null } {
  if ('every' in schedule) {
    const parts = [F.every(intervalWords(schedule.every))];
    if (reading.lastAt !== null) parts.push(F.last(shortWhen(reading.lastAt, now, timeZone)));
    return { text: parts.join(' · '), title: null };
  }
  if ('sixHourly' in schedule) {
    // Four fixed times a day: its cadence and its next run, the four on the viewer's clock its tooltip.
    const { times, zone } = sixHourlyClocks(schedule.sixHourly, now, timeZone);
    const parts = [F.every(intervalWords(cronSchedulePeriodMs(schedule)))];
    if (reading.nextAt !== null) parts.push(F.next(nextWords(reading.nextAt, now, timeZone)));
    return { text: parts.join(' · '), title: F.fixedTimesTitle(times, zone) };
  }
  const daily = 'daily' in schedule;
  // The registered UTC time on the viewer's clock at its next run (a weekly one's day moves with it).
  const local = fixedTimeClock(
    'daily' in schedule ? schedule.daily : schedule.weekly,
    now,
    timeZone,
  );
  // A weekly cron whose registered weekday isn't one names no day: its time alone, and no next run
  // (its day would be made up).
  const named = local.weekday !== '';
  const title =
    daily || !named
      ? F.fixedTimeTitle(`${local.clock} ${local.zone}`)
      : F.fixedTimeTitle(`${local.weekday} ${local.clock} ${local.zone}`);
  const parts = [daily ? F.DAILY : F.WEEKLY];
  if (reading.nextAt !== null && named) {
    parts.push(F.next(nextWords(reading.nextAt, now, timeZone)));
  }
  return { text: parts.join(' · '), title };
}

/** A cron's schedule words from its state. */
export function scheduleOfState(s: FamilyCronState) {
  const words = scheduleOf(
    s.schedule,
    { nextAt: s.reading.nextAt, lastAt: lastTickOf(s.cron) },
    s.now,
    s.timeZone,
  );
  // An interval cron says when it last ran; a sparse one's quiet tick, only within the hour.
  if (!('every' in s.schedule) || !sparseQuiet(s.cron, s.now)) return words;
  return {
    ...words,
    text: [F.every(intervalWords(s.schedule.every)), F.LAST_WITHIN_THE_HOUR].join(' · '),
  };
}

/**
 * **Why a cron reads red or amber**, in its tone, or `null` while all is well. Work its own walk
 * retries (the D356 amendment) stays amber however old, with the oldest piece's day (*2 failing since
 * Tue 13*); otherwise the cron pieces' one line for the verdict (*failed 3 times in a row · needs a
 * person*), else when it last ran.
 */
export function troubleOf(s: FamilyCronState): FamilyCronRowView['trouble'] {
  const tone = s.verdict.tone;
  if (tone !== 'red' && tone !== 'amber') return null;
  const when = (at: number) => shortWhen(at, s.now, s.timeZone);
  const { failing, failStreak } = s.reading.facts;
  if (s.verdict.word === 'retrying' && failStreak === 0 && failing > 0 && s.failingSince !== null) {
    const n = `${failing.toLocaleString('en-US')}${s.cron.capped ? '+' : ''}`;
    return { text: F.failingSince(n, dayWords(s.failingSince, s.now, s.timeZone)), tone };
  }
  const line =
    healthLine(s.cron, s.reading, when, workOfCron(s.cron)) ??
    (s.reading.at === null ? null : F.last(when(s.reading.at)));
  return line === null ? null : { text: line, tone };
}

/**
 * The row's right column: the last run's age while all is well (a sparse cron's quiet tick *< 1 h*,
 * Ma286), else the verdict's word.
 */
export function whenOf(
  s: Pick<FamilyCronState, 'verdict' | 'reading' | 'now'> & {
    cron?: SparseTickInput;
  },
): string {
  if (s.verdict.word === 'ok' && s.reading.at !== null) {
    if (s.cron !== undefined && sparseQuiet(s.cron, s.now)) return F.UNDER_AN_HOUR;
    return shortAge(s.now - s.reading.at);
  }
  return HEALTH_WORD_TITLE[s.verdict.word];
}

/** **A row of the list pane**: its schedule, its trouble, the family's note, its age or word, its bars. */
export function familyRowOf<Job extends string>(
  spec: Pick<FamilyPageSpec<Job>, 'subLineOf'>,
  s: FamilyCronState<Job>,
): FamilyCronRowView {
  const schedule = scheduleOfState(s);
  const trouble = troubleOf(s);
  const note = spec.subLineOf?.(s.job, s) ?? null;
  const sub = [schedule.text, trouble?.text ?? null, note].filter((p) => p !== null).join(' · ');
  return {
    job: s.job,
    title: s.cron.title,
    verdict: s.verdict,
    sub,
    schedule: schedule.text,
    scheduleTitle: schedule.title,
    trouble,
    note,
    when: whenOf(s),
    // Bars a read hasn't given are drawn as no record, never as a quiet week.
    bars: s.counted ? s.bars : s.bars.map((b) => ({ ...b, value: 0, tone: 'none' as const })),
  };
}

/**
 * **The list pane's sections**, in the spec's groups and order — never re-sorted by state (the
 * square says the state; Health's *Needs a look* finds a red row). A group whose crons the summary
 * carries none of is left out.
 */
export function familyGroupsOf<Job extends string>(
  spec: Pick<FamilyPageSpec<Job>, 'groups' | 'subLineOf'>,
  states: readonly FamilyCronState<Job>[],
): FamilyCronGroupView[] {
  return spec.groups
    .map((g) => ({
      id: g.id,
      title: g.title,
      rows: states.filter((s) => s.group === g.id).map((s) => familyRowOf(spec, s)),
    }))
    .filter((g) => g.rows.length > 0);
}

// ── The detail ──────────────────────────────────────────────────────────────────────────────────

/** A total as a figure: *6*, or *at least 6* when a day in its window wasn't counted. */
export function totalWords(n: number, floor: boolean): string {
  const figure = n.toLocaleString('en-US');
  return floor ? F.atLeast(figure) : figure;
}

/** The detail's badge tone for a verdict. */
export function badgeToneOf(verdict: HealthVerdict): 'bad' | 'warn' | 'lit' | 'dim' {
  switch (verdict.tone) {
    case 'red':
      return 'bad';
    case 'amber':
      return 'warn';
    case 'live':
      return 'lit';
    default:
      return 'dim';
  }
}

/** A stat tile, the scaffold's or a family's (its `key` names its `stat-<key>` slot). */
export type FamilyStatView = {
  key: string;
  label: string;
  value: string;
  unit?: string;
  sub?: string;
  tone?: 'default' | 'warn' | 'bad' | 'dim';
};

/** One of the scaffold's own stat tiles. */
export type FamilyStat = FamilyStatView & { key: 'lastRun' | 'lastClean' | 'month' };

/** The run table's columns: the spec's, less `passes` (a chained run's passes are its outcome's words). */
export function runColumnsOf<Job extends string>(
  spec: Pick<FamilyPageSpec<Job>, 'runColumnsOf'>,
  job: Job,
): { key: string; label: string }[] {
  return (spec.runColumnsOf?.(job) ?? []).filter((c) => c.key !== 'passes');
}

/** The spec's count labels (its columns' words), for the totals' units and the runs' outcomes. */
export function countLabelsOf<Job extends string>(
  spec: Pick<FamilyPageSpec<Job>, 'runColumnsOf'>,
  job: Job,
): Record<string, string> {
  return Object.fromEntries(
    (spec.runColumnsOf?.(job) ?? []).map((c) => [c.key, c.label.toLowerCase()]),
  );
}

/**
 * **The scaffold's stats** (*Last run*, *Last clean run*, *Last 30 days* — never *this season*):
 *
 * - *Last run*: a tick still open is *Running* (or *Cut off* once silent past the limit), from when it
 *   began; else the last finished tick: failed or cut off in its verdict's tone, with its streak
 *   (across days for a daily cron: *failed 3 days running*), or its day, its time and whether it
 *   changed something.
 * - *Last clean run*: the heartbeat's last good tick.
 * - *Last 30 days*: the spec's bar count summed (*at least N* when a day wasn't counted), the runs
 *   that changed something beneath; nothing while a day read is unanswered or failed.
 */
export function familyStatsOf<Job extends string>(
  spec: Pick<FamilyPageSpec<Job>, 'barCountOf' | 'runColumnsOf'>,
  s: FamilyCronState<Job>,
): FamilyStat[] {
  const tz = s.timeZone;
  const finite = (x: number | undefined): x is number => x !== undefined && Number.isFinite(x);
  // The last *finished* tick: the outcome on the heartbeat is its, never an open tick's.
  const tick = finite(s.cron.inputs.lastTickAt) ? s.cron.inputs.lastTickAt : null;
  const since = s.cron.inputs.runningSince;
  // A tick still open (begun after the last one finished): it is the last run, whatever the verdict
  // still says of the one before — running, or cut off once it has gone silent past the limit.
  const open = finite(since) && (tick === null || since > tick) ? since : null;
  const outcome = s.cron.inputs.lastOutcome;
  let lastRun: FamilyStat;
  if (open !== null) {
    const cut = s.verdict.word === 'cutOff';
    lastRun = {
      key: 'lastRun',
      label: F.STAT_LAST_RUN,
      value: cut ? HEALTH_WORD_TITLE.cutOff : HEALTH_WORD_TITLE.running,
      ...(cut && { tone: s.verdict.tone === 'red' ? ('bad' as const) : ('warn' as const) }),
      sub: shortWhen(open, s.now, tz),
    };
  } else if (tick !== null && (outcome === 'failed' || outcome === 'killed')) {
    const streak = Math.max(1, s.reading.facts.failStreak);
    lastRun = {
      key: 'lastRun',
      label: F.STAT_LAST_RUN,
      value: outcome === 'killed' ? HEALTH_WORD_TITLE.cutOff : HEALTH_WORD_TITLE.failed,
      tone: s.verdict.tone === 'red' ? 'bad' : 'warn',
      // Across days only for a daily cron: a six-hourly one's tries are hours apart.
      sub: `${shortWhen(tick, s.now, tz)} · ${F.streakWords(streak, 'daily' in s.schedule)}`,
    };
  } else if (tick === null) {
    lastRun = { key: 'lastRun', label: F.STAT_LAST_RUN, value: F.NOT_YET, tone: 'dim' };
  } else if (sparseQuiet(s.cron, s.now)) {
    // Its quiet ticks are kept one an hour (Ma286): when it last checked is known to the hour only.
    lastRun = {
      key: 'lastRun',
      label: F.STAT_LAST_RUN,
      value: F.WITHIN_THE_HOUR,
      sub: F.NOTHING_TO_DO,
    };
  } else {
    const run = s.cron.lastRun;
    const did = run !== null && run.startedAt >= tick - 1_000;
    lastRun = {
      key: 'lastRun',
      label: F.STAT_LAST_RUN,
      value: dayWords(tick, s.now, tz),
      sub: `${clock(tick, tz)} · ${did ? F.DID_SOMETHING : F.NOTHING_TO_DO}`,
    };
  }
  const ok = s.cron.lastOkAt;
  const lastClean: FamilyStat =
    ok === null
      ? { key: 'lastClean', label: F.STAT_LAST_CLEAN, value: F.NOT_YET, tone: 'dim' }
      : {
          key: 'lastClean',
          label: F.STAT_LAST_CLEAN,
          value: dayWords(ok, s.now, tz),
          sub: clock(ok, tz),
        };
  const key = spec.barCountOf(s.job);
  const unit = countLabel(key, countLabelsOf(spec, s.job));
  const month: FamilyStat = s.counted
    ? {
        key: 'month',
        label: F.STAT_MONTH,
        value: totalWords(s.month.counts[key] ?? 0, s.month.floor),
        unit,
        ...(F.monthRuns(s.month.worked, s.month.floor) !== undefined && {
          sub: F.monthRuns(s.month.worked, s.month.floor),
        }),
      }
    : { key: 'month', label: F.STAT_MONTH, value: F.UNKNOWN, unit, tone: 'dim' };
  return [lastRun, lastClean, month];
}

/**
 * **A run's outcome words** with its passes (D380): a chained run's continuations as *First pass · N
 * more followed* after what it changed. `null` (the runs pane's own words) for a run with no passes,
 * and for a failed or cut-off run, whose error says more.
 */
export function familyRunHeadline(
  run: { outcome: string; counts: Record<string, number> | null },
  labels?: Readonly<Record<string, string>>,
): string | null {
  if (run.outcome === 'failed' || run.outcome === 'killed') return null;
  const more = run.counts?.passes ?? 0;
  if (!(more > 0)) return null;
  const rest = Object.fromEntries(
    Object.entries(run.counts ?? {})
      .filter(([k]) => k !== 'passes')
      .map(([k, n]) => [labels?.[k] ?? k, n]),
  );
  const did = countsLine(rest);
  return did === null ? F.passesWords(more) : `${did} · ${F.passesWords(more)}`;
}

/**
 * A cron with nothing to show in its runs (Ma152): no run its heartbeat points at and no failure on
 * it — a run is kept only when a tick changed something, so its list would be empty. Its words point
 * at its schedule instead of a bare *No runs yet*, and the list isn't read.
 */
export function nothingToDoYet(cron: Pick<FamilySummaryCron, 'lastRun' | 'inputs' | 'facts'>) {
  return (
    cron.lastRun === null &&
    cron.facts.failStreak === 0 &&
    cron.facts.lastFailedAt === null &&
    cron.inputs.lastOutcome !== 'failed' &&
    cron.inputs.lastOutcome !== 'killed'
  );
}
