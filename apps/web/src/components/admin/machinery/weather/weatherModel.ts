import type { api } from '@skating/convex/api';
import {
  type ChainLiveness,
  type CronFailureCause,
  celsiusToFahrenheit,
  chainLiveness,
  HEALTH_WORD_TONE,
  HEALTH_WORDS,
  type HealthFacts,
  type HealthTone,
  type HealthVerdict,
  LEDGER_METERS,
  type LedgerLimitPeriod,
  type LedgerMeterKey,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { shortAge } from '@/lib/ages';
import type { CronCardState, CronRunsColumn } from '../crons';
import { healthLine } from '../crons/CronCard';
import { tookWords } from '../crons/cronFormat';
import {
  type CronReading,
  type CronTone,
  type CronWork,
  cronReading,
  NO_WORK,
} from '../crons/cronModel';
import { dayWords } from '../imagery/imageryModel';
import { foldLaneHealth, laneHealthOf } from '../laneHealth';
import type { LedgerLimitView, LedgerMeterSoFarView } from '../ledger/ledgerTypes';
import { limitOf, limitUnits, type MeterFigures, measuredAgainst } from '../ledgerLimits';
import { clock } from '../runs/runFormat';
import type { WeatherJob } from '../weatherSearch';
import * as W from './weatherWords';

/**
 * **Machinery › Weather's view model** — the one file that reads the server's shapes
 * (`packages/convex/convex/machineryWeather.ts`, the contract) and turns them into what the page
 * draws: the order of the seven crons, each one's state on the viewer's clock, the head's facts, the
 * detail's four stats and its assist line, the lane's tail. Every Weather component takes its server
 * types from here, so a change to a view is adjusted in this file alone. Pure.
 *
 * **One state rule.** A cron's verdict is core's `healthState` (through the cron pieces'
 * `cronReading`: red needs a person, amber is late or retrying on its own), re-read on the viewer's
 * clock from the inputs, the streak and the failing work the server sent; a chained run's is core's
 * `chainLiveness` on its `chain`. No threshold lives here.
 *
 * **Times.** Every `…At` is a UTC instant, drawn in the viewer's zone (`timeZone`, the viewer's own
 * when absent). A lake day (`oldestOpenDay`, `oldestPartialDay`: UTC midnight of the lake's date) is
 * drawn from its date, in `UTC` ({@link lakeDayWords}), never in the viewer's zone. A meter day
 * (`utcDayMs`) is a UTC day. Nothing here reads a weather row's `startMs`.
 *
 * Nothing here says anything about the ice (D3): a cron is the machinery on time or not, a count is
 * what was fetched or stored.
 */

// ── The server's shapes ────────────────────────────────────────────────────────────────────────

/** `machineryWeather.page`: the seven crons, the gate, the registry, the alerts, the failing work. */
export type WeatherPageView = FunctionReturnType<typeof api.machineryWeather.page>;
export type WeatherCronView = WeatherPageView['crons'][number];
export type WeatherRunView = NonNullable<WeatherCronView['lastRun']>;
export type WeatherGate = WeatherPageView['gate'];
export type FailingWorkView = WeatherPageView['failing'][number];
export type DueTodayView = NonNullable<WeatherPageView['dueToday']>;
/** `machineryWeather.meterToday`: today's one row. */
export type MeterTodayView = FunctionReturnType<typeof api.machineryWeather.meterToday>;
/** `machineryWeather.meterHistory`: the days before today. */
export type MeterHistoryView = FunctionReturnType<typeof api.machineryWeather.meterHistory>;
/** A write's receipt. */
export type WeatherReceipt = FunctionReturnType<typeof api.machineryWeather.runNow>;
/** `sentinelLows.forSeason` (the Overview's read, unchanged). */
export type SentinelLowsRead = FunctionReturnType<typeof api.sentinelLows.forSeason>;

// ── The seven, by name ─────────────────────────────────────────────────────────────────────────

export const FILTER_APPEND = 'append daily weather archive' satisfies WeatherJob;
export const BAY_APPEND = 'append daily bay weather archive' satisfies WeatherJob;
export const REPAIR = 'repair weather archive gaps' satisfies WeatherJob;
export const WALK = 'reconcile weather cell registry' satisfies WeatherJob;
export const WATCH = 'watch for the imagery season to open' satisfies WeatherJob;
export const NWS = 'refresh nws alerts' satisfies WeatherJob;
export const HAZARD = 'refresh hazard weather' satisfies WeatherJob;

/** The crons whose runs are archive chains (cells or bays stored, in steps). */
const APPENDS: readonly WeatherJob[] = [FILTER_APPEND, BAY_APPEND];

/** Which cron a still-failing key belongs to (`jobFailures`' job). */
export const FAILING_CRON: Record<FailingWorkView['job'], WeatherJob> = {
  weatherGaps: REPAIR,
  nwsAlerts: NWS,
  hazardWeather: HAZARD,
  weatherCells: WALK,
};

/** The cron the page knows by `name`, or `undefined`. */
export function cronOf(page: Pick<WeatherPageView, 'crons'>, name: WeatherJob) {
  return page.crons.find((c) => c.job === name);
}

// ── A run's counts ─────────────────────────────────────────────────────────────────────────────

/** A count of a run, absent read as 0 (absent means never added). */
export function countOf(run: Pick<WeatherRunView, 'counts'> | null | undefined, key: string) {
  const n = run?.counts?.[key];
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

/** Whether a run reported `key` at all. */
export function hasCount(run: Pick<WeatherRunView, 'counts'> | null | undefined, key: string) {
  const n = run?.counts?.[key];
  return typeof n === 'number' && Number.isFinite(n);
}

/** A run's weighted calls, real (the counts store them ×10, an integer). */
export const weightedOf = (run: Pick<WeatherRunView, 'counts'> | null | undefined) =>
  countOf(run, 'weighted') / 10;

/**
 * The run the detail draws: the open chain while there is one (it may be the heartbeat's last run
 * too), else the last run.
 */
export function runOf(cron: Pick<WeatherCronView, 'openRun' | 'lastRun'>): WeatherRunView | null {
  return cron.openRun ?? cron.lastRun;
}

/** Whether a run's chain is still open (its `finishedAt` is then no end, its duration none). */
export const chainOpen = (run: Pick<WeatherRunView, 'chain'> | null) =>
  run?.chain != null && run.chain.open > 0;

// ── A cron's state, on the viewer's clock ──────────────────────────────────────────────────────

/** A row's state: the cron card's word (core's state rule with the open run and the work). */
export type WeatherRowState = CronCardState;

export type WeatherReading = {
  state: WeatherRowState;
  tone: CronTone;
  /** When it last did what its word is about (an open chain's state dated as core dates it); `null` with no tick. */
  at: number | null;
  /** A fixed-time cron's next run; `null` for an interval. */
  nextAt: number | null;
  /** The open chain's liveness, or `null` with none open. */
  chain: ChainLiveness | null;
  /** The facts the rule read: the streak, the last failure, the work. */
  facts: HealthFacts;
  /** The work counted for the cron (its `capped` says *20+*). */
  work: CronWork;
  /** The cron pieces' own reading, for the words they share (`healthLine`). */
  base: CronReading;
};

/**
 * **What the page's failing work counts for a cron** (`page.failing`, the still-failing keys of
 * its `jobFailures` job, at most {@link FAILING_SHOWN_PER_JOB} a job): pieces the server marks
 * parked (`parked`: their tries spent) and the rest, still failing in their walk. A job whose
 * keys reached the read's bound is counted as a floor (*20+*). Undefined failing work (a caller that
 * doesn't pass it) is none.
 */
export function weatherWorkOf(
  job: string,
  failing: readonly FailingWorkView[] | undefined,
): CronWork {
  if (failing === undefined) return NO_WORK;
  let parked = 0;
  let still = 0;
  const perJob = new Map<string, number>();
  for (const row of failing) {
    if (FAILING_CRON[row.job] !== job) continue;
    perJob.set(row.job, (perJob.get(row.job) ?? 0) + 1);
    if (row.parked) parked += 1;
    else still += 1;
  }
  const capped = [...perJob.values()].some((n) => n >= FAILING_SHOWN_PER_JOB);
  return { parked, failing: still, ...(capped && { capped }) };
}

/** The most still-failing keys the page's read lists for one job (`FAILING_PER_JOB`). */
export const FAILING_SHOWN_PER_JOB = 20;

/**
 * **A weather cron's state at `now`** — the cron pieces' `cronReading` with the cron's open run and
 * the failing work the page counts for it, so core's one rule decides it: a chain still working
 * reads *Running*, one with no word past the quiet *Late*, one past the action limit *Stalled*; a
 * first or second failure *Retrying*, the third *Failed*; failing keys still in their walk
 * *Retrying*, parked ones *Parked*. The lane, the Overview and Health give the same answer at the same
 * `now`. `chain` is the open run's own liveness, for the words (*No word since 02:40*, *Stopped after
 * step 31*).
 */
export function weatherReading(
  cron: WeatherTailCron,
  now: number,
  failing?: readonly FailingWorkView[],
): WeatherReading {
  // The server's own count when the page carries it (parked and failing apart, as the lane's
  // `health` and Health count them); the page's newest keys only as a fallback.
  const work = cron.work ?? weatherWorkOf(cron.job, failing);
  const base = cronReading(cron, now, cron.openRun, work);
  const chain = cron.openRun?.chain == null ? null : chainLiveness(cron.openRun.chain, now);
  return {
    state: base.state,
    tone: base.tone,
    at: base.at,
    nextAt: base.nextAt,
    chain: chain === 'closed' ? null : chain,
    facts: base.facts,
    work,
    base,
  };
}

/** How urgent a tone is in the list's order: what needs a person first, then what retries. */
const URGENCY: Record<HealthTone, number> = { red: 0, amber: 1, live: 2, ok: 3, quiet: 3 };
const urgency = (state: WeatherRowState) => URGENCY[HEALTH_WORD_TONE[state]];

/**
 * When a cron is next due, **for the order only** (never drawn, ruling 17): a fixed time's next run,
 * an interval's last tick plus its interval (or now, with no tick).
 */
export function nextDueForOrder(cron: WeatherCronView, reading: WeatherReading, now: number) {
  const s = cron.schedule;
  if (!('every' in s)) return reading.nextAt ?? Number.POSITIVE_INFINITY;
  const last = cron.inputs.lastTickAt;
  return last === undefined ? now : last + s.every;
}

/**
 * **The list's order** (*next run first*): what needs a person first (red), then what is late or
 * retrying on its own (amber), then running, then by when each is next due; the registry's order
 * breaks a tie.
 */
export function orderCrons(
  crons: readonly WeatherCronView[],
  now: number,
  failing?: readonly FailingWorkView[],
): { cron: WeatherCronView; reading: WeatherReading }[] {
  return crons
    .map((cron, i) => {
      const reading = weatherReading(cron, now, failing);
      return { cron, reading, i, due: nextDueForOrder(cron, reading, now) };
    })
    .sort(
      (a, b) => urgency(a.reading.state) - urgency(b.reading.state) || a.due - b.due || a.i - b.i,
    )
    .map(({ cron, reading }) => ({ cron, reading }));
}

/** The cron selected: the URL's when the page draws it, else the most urgent. */
export function selectedCron(
  crons: readonly WeatherCronView[],
  job: WeatherJob | undefined,
  now: number,
  failing?: readonly FailingWorkView[],
): WeatherCronView | null {
  const named = job === undefined ? undefined : crons.find((c) => c.job === job);
  return named ?? orderCrons(crons, now, failing)[0]?.cron ?? null;
}

// ── Times and days ─────────────────────────────────────────────────────────────────────────────

/**
 * A lake day (`dayMs`: UTC midnight of the lake's local date) as "Sat 3 Oct": drawn from its date,
 * in UTC, never in the viewer's zone (which shows the day before in the Northeast).
 */
export const lakeDayWords = (dayMs: number) => dayWords(dayMs, 'UTC');
/** A lake date (`YYYY-MM-DD`) as {@link lakeDayWords} draws it: from its date, never a zone. */
export const lakeNightWords = (date: string) => lakeDayWords(Date.parse(`${date}T00:00:00Z`));

/** A fixed UTC time in the registry's terms: "07:00". */
const utcClock = (h: number, m: number) =>
  `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** An instant's weekday in `timeZone` ("Sunday"). */
function weekdayOf(at: number, timeZone?: string) {
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(at);
}

/**
 * The schedule's words in a row (ruling 17): an interval cron its interval and its last tick
 * (*Every 15 minutes · 14:01*); a fixed-time one its cadence and its next run in the viewer's clock
 * (*Daily · next 02:00*, *Weekly · next Sunday 00:00*), the registry's UTC time as its tooltip.
 */
export function scheduleLine(
  cron: Pick<WeatherCronView, 'schedule' | 'job'>,
  reading: Pick<WeatherReading, 'at' | 'nextAt'>,
  timeZone?: string,
): { parts: string[]; title: string | null } {
  const s = cron.schedule;
  if ('every' in s) {
    const parts = [W.EVERY(intervalWords(s.every))];
    if (reading.at !== null) parts.push(clock(reading.at, timeZone));
    return { parts, title: null };
  }
  const daily = 'daily' in s;
  const utc = daily
    ? utcClock(s.daily.hourUTC, s.daily.minuteUTC)
    : utcClock(s.weekly.hourUTC, s.weekly.minuteUTC);
  const title = daily
    ? W.fixedTimeTitle(utc)
    : W.fixedTimeTitle(`${WEEKDAYS[s.weekly.dayOfWeek] ?? ''} ${utc}`.trim());
  const parts: string[] = [daily ? W.DAILY : W.WEEKLY];
  if (reading.nextAt !== null) {
    const time = clock(reading.nextAt, timeZone);
    parts.push(W.next(daily ? time : `${weekdayOf(reading.nextAt, timeZone)} ${time}`));
  }
  if (cron.job === WALK) parts.push(W.AFTER_EACH_LOAD);
  return { parts, title };
}

/** An interval in words: "15 minutes", "hour", "6 hours". */
function intervalWords(ms: number): string {
  const unit = (n: number, one: string) => (n === 1 ? one : `${n} ${one}s`);
  if (ms % 3_600_000 === 0) return unit(ms / 3_600_000, 'hour');
  if (ms % 60_000 === 0) return unit(ms / 60_000, 'minute');
  return unit(Math.round(ms / 1000), 'second');
}

// ── A row ──────────────────────────────────────────────────────────────────────────────────────

/** What a cron's last run did, as its row says it (*2 active*, *14 hazards refreshed*). */
export function rowFact(
  cron: WeatherCronView,
  page: Pick<WeatherPageView, 'alerts'>,
): string | null {
  const run = cron.lastRun;
  switch (cron.job) {
    case NWS:
      return run === null && page.alerts.checkedAt === null
        ? null
        : W.FACTS.activeAlerts(page.alerts.active);
    case HAZARD:
      return run === null ? null : W.FACTS.hazardsRefreshed(countOf(run, 'refreshed'));
    case FILTER_APPEND:
      return run === null ? null : W.FACTS.cellsStored(countOf(run, 'cellsStored'));
    case BAY_APPEND:
      return run === null ? null : W.FACTS.bays(countOf(run, 'cellsStored'));
    case REPAIR:
      return run === null ? null : W.FACTS.gapsOpen(countOf(run, 'stillMissing'));
    case WATCH:
      return W.FACTS.sentinelsLows;
    case WALK:
      return run === null || !hasCount(run, 'cellsFilter')
        ? null
        : W.FACTS.cellsCounted(countOf(run, 'cellsFilter'));
    default:
      return null;
  }
}

/** A row's sub-line, in parts: the schedule, then the run's step or word, then its fact. */
export function rowSubLine(
  cron: WeatherCronView,
  reading: WeatherReading,
  page: Pick<WeatherPageView, 'alerts'>,
  timeZone?: string,
): { parts: string[]; title: string | null; tail: string | null; tailTone: CronTone } {
  const { parts, title } = scheduleLine(cron, reading, timeZone);
  const open = cron.openRun;
  let tail: string | null = null;
  if (open?.chain != null && reading.chain === 'running') tail = W.stepOf(open.chain.steps);
  else if (open?.chain != null && reading.chain === 'quiet') {
    tail = W.noWordSince(clock(open.chain.progressAt, timeZone));
  } else if (open?.chain != null && reading.chain === 'stopped') {
    tail = W.stoppedAfter(open.chain.steps);
  } else if (reading.state === 'running' && cron.inputs.runningTrigger === 'manual') {
    tail = W.PRESSED;
  } else if (reading.state === 'ok' || reading.state === 'running') {
    tail = rowFact(cron, page);
  } else {
    // Why it reads as it does (a failure and whether it tries again on its own, its work), else
    // when it last ran.
    tail =
      healthLine(cron, reading.base, (at) => clock(at, timeZone), reading.work) ??
      (reading.at === null ? null : W.last(clock(reading.at, timeZone)));
  }
  return { parts, title, tail, tailTone: reading.state === 'ok' ? 'quiet' : reading.tone };
}

/** The row's right slot: how long ago it last ran while all is well, else its state's word. */
export function rowWhen(reading: WeatherReading, now: number): string {
  if (reading.state === 'ok' && reading.at !== null) return shortAge(now - reading.at);
  return W.STATE_WORDS[reading.state];
}

// ── The detail's head ──────────────────────────────────────────────────────────────────────────

/** The detail's state, as its badge says it (*Running · step 9*, *No word since 02:40*). */
export function detailStateWords(
  cron: WeatherCronView,
  reading: WeatherReading,
  timeZone?: string,
): string {
  const chain = cron.openRun?.chain;
  if (chain != null && reading.chain === 'running') {
    return `${W.STATE_WORDS.running} · ${W.stepOf(chain.steps)}`;
  }
  if (chain != null && reading.chain === 'quiet') {
    return W.noWordSince(clock(chain.progressAt, timeZone));
  }
  if (chain != null && reading.chain === 'stopped') return W.stoppedAfter(chain.steps);
  return W.STATE_WORDS[reading.state];
}

/** The badge's tone: bad and warn by meaning, the live state lit, the rest quiet. */
export function badgeTone(reading: WeatherReading): 'bad' | 'warn' | 'lit' | 'dim' {
  switch (reading.tone) {
    case 'bad':
      return 'bad';
    case 'warn':
      return 'warn';
    case 'live':
      return 'lit';
    default:
      return 'dim';
  }
}

// ── The detail's four stats ────────────────────────────────────────────────────────────────────

export type DetailStat = {
  key: string;
  label: string;
  value: string;
  unit?: string;
  sub?: string;
  tone?: 'default' | 'warn' | 'bad' | 'dim';
};

const n = (x: number) => Math.round(x).toLocaleString('en-US');

/** The causes' words in a stat's sub-line: "3 · timed out" → "Timed out", "Timed out · Rate limited". */
export function causesSub(
  causes: readonly { cause: CronFailureCause; count: number }[],
  words: Record<CronFailureCause, string>,
): string | undefined {
  if (causes.length === 0) return undefined;
  return causes
    .slice(0, 2)
    .map((c) => words[c.cause])
    .join(' · ')
    .concat(causes.length > 2 ? ` · ${causes.length - 2} more` : '');
}

/** *This run* (or *Last run*): its steps and when it started (and who pressed it). */
function runStat(run: WeatherRunView | null, timeZone?: string): DetailStat {
  if (run === null) {
    return { key: 'run', label: W.THIS_RUN, value: W.NO_RUN, tone: 'dim', sub: W.NO_RUN_SUB };
  }
  const open = chainOpen(run);
  const when = clock(run.startedAt, timeZone);
  const sub =
    run.trigger === 'manual' && run.by !== null && run.by.name !== ''
      ? W.startedBy(when, run.by.name)
      : W.startedAt(when);
  return {
    key: 'run',
    label: open ? W.THIS_RUN : W.LAST_RUN,
    value:
      run.chain === null
        ? run.durationMs === null
          ? '—'
          : tookWords(run.durationMs)
        : n(run.chain.steps),
    ...(run.chain !== null && { unit: W.STEPS }),
    sub,
  };
}

/** *Failed*, by cause. */
function failedStat(
  run: WeatherRunView | null,
  key: string,
  words: Record<CronFailureCause, string>,
): DetailStat {
  const failed = countOf(run, key);
  const sub = causesSub(run?.causes ?? [], words);
  return {
    key: 'failed',
    label: W.FAILED,
    value: n(failed),
    tone: failed > 0 ? 'warn' : 'default',
    sub: sub ?? (failed > 0 ? undefined : W.NONE_FAILED),
  };
}

function weightedStat(run: WeatherRunView | null): DetailStat {
  return {
    key: 'weighted',
    label: W.WEIGHTED,
    value: run === null ? W.NO_RUN : n(weightedOf(run)),
    ...(run === null && { tone: 'dim' as const }),
    sub:
      run === null
        ? undefined
        : `${chainOpen(run) ? W.THIS_RUN_SO_FAR : W.THIS_RUN_ALL} · ${W.requests(countOf(run, 'calls'))}`,
  };
}

/**
 * **The detail's four stats, per cron** (the design's table): the append's run, its cells stored of
 * the registry, its weighted calls, its failures by cause; the repair's checks, gaps and partial
 * days; the walk's last walk, cells, pruned and failed writes; NWS's states, alerts and changes;
 * hazard weather's refreshed, skipped, failed and calls; the watch's last tick and lows.
 */
export function detailStats(
  cron: WeatherCronView,
  page: Pick<WeatherPageView, 'registry' | 'alerts'>,
  words: Record<CronFailureCause, string>,
  sentinels: SentinelFacts,
  timeZone?: string,
): DetailStat[] {
  const run = runOf(cron);
  switch (cron.job) {
    case FILTER_APPEND:
    case BAY_APPEND: {
      const bays = cron.job === BAY_APPEND;
      const stored = countOf(run, 'cellsStored');
      const of = bays
        ? hasCount(run, 'cells')
          ? countOf(run, 'cells')
          : null
        : hasCount(run, 'registry')
          ? countOf(run, 'registry')
          : page.registry.filter.cells;
      return [
        runStat(run, timeZone),
        {
          key: 'stored',
          label: bays ? W.BAYS_STORED : W.CELLS_STORED,
          value: run === null ? W.NO_RUN : of === null ? n(stored) : `${n(stored)} / ${n(of)}`,
          unit: bays ? W.BAYS : W.CELLS,
          ...(run === null && { tone: 'dim' as const }),
          sub: bays
            ? of === null
              ? undefined
              : W.ofBaysAsked(of)
            : of === null
              ? W.REGISTRY_UNKNOWN
              : W.OF_THE_REGISTRY,
        },
        weightedStat(run),
        failedStat(run, 'cellsFailed', words),
      ];
    }
    case REPAIR: {
      const missing = countOf(run, 'stillMissing');
      return [
        {
          key: 'checked',
          label: W.CELLS_CHECKED,
          value: run === null ? W.NO_RUN : n(countOf(run, 'cellsChecked')),
          ...(run === null && { tone: 'dim' as const }),
          sub: run === null ? W.NO_RUN_SUB : W.OF_BOTH_REGISTRIES,
        },
        {
          key: 'gaps',
          label: W.GAPS_FOUND,
          value: n(countOf(run, 'holes')),
          sub: W.gapsSub(countOf(run, 'filled'), countOf(run, 'borrowed'), missing),
        },
        {
          key: 'open',
          label: W.OPEN_GAPS,
          value: n(missing),
          tone: missing > 0 ? 'warn' : 'default',
          sub:
            missing > 0 && hasCount(run, 'oldestOpenDay')
              ? W.oldestDay(lakeDayWords(countOf(run, 'oldestOpenDay')))
              : W.NONE_LEFT,
        },
        {
          key: 'partial',
          label: W.PARTIAL_DAYS,
          value: n(countOf(run, 'partialDays')),
          sub: W.partialSub(
            countOf(run, 'partialFilled'),
            countOf(run, 'partialStill'),
            countOf(run, 'partialDeferred'),
            countOf(run, 'partialLeft'),
          ),
        },
      ];
    }
    case WALK: {
      const when = run === null ? null : clock(run.startedAt, timeZone);
      const how =
        run === null
          ? null
          : run.trigger === 'cron'
            ? W.WEEKLY_WALK
            : run.by === null
              ? W.AFTER_A_LOAD
              : W.BY_HAND;
      const failed = countOf(run, 'writesFailed');
      return [
        {
          key: 'walk',
          label: W.LAST_WALK,
          value: when ?? W.NO_RUN,
          ...(run === null && { tone: 'dim' as const }),
          sub:
            run === null
              ? W.NO_RUN_SUB
              : [
                  ...(run.durationMs !== null && !chainOpen(run)
                    ? [W.took(tookWords(run.durationMs))]
                    : []),
                  how,
                ]
                  .filter((p): p is string => p !== null)
                  .join(' · '),
        },
        {
          key: 'cells',
          label: W.WALK_CELLS,
          value:
            page.registry.filter.cells === null && page.registry.browse.cells === null
              ? W.NOT_COUNTED
              : `${page.registry.filter.cells === null ? '—' : n(page.registry.filter.cells)} · ${page.registry.browse.cells === null ? '—' : n(page.registry.browse.cells)}`,
          sub: W.walkCellsSub,
        },
        { key: 'pruned', label: W.PRUNED, value: n(countOf(run, 'pruned')), sub: W.PRUNED_SUB },
        {
          key: 'writes',
          label: W.WRITES_FAILED,
          value: n(failed),
          tone: failed > 0 ? 'warn' : 'default',
          sub: causesSub(run?.causes ?? [], words) ?? W.NONE_FAILED,
        },
      ];
    }
    case NWS: {
      // The job's `states` counts the states refreshed, and `statesFailed` the rest (every state
      // that wasn't refreshed, whatever stopped it): the states asked are their sum.
      const states = countOf(run, 'states');
      const failed = countOf(run, 'statesFailed');
      return [
        {
          key: 'states',
          label: W.STATES_ANSWERED,
          // The last tick's answer when the server can tell it (a quiet tick had every state
          // answer, and records no run); else the last run's.
          value:
            page.alerts.statesAnswered !== null
              ? `${n(page.alerts.statesAnswered)} / ${n(page.alerts.statesAsked)}`
              : run === null
                ? W.NO_RUN
                : `${n(states)} / ${n(states + failed)}`,
          ...(run === null && page.alerts.statesAnswered === null && { tone: 'dim' as const }),
          ...((page.alerts.statesAnswered !== null
            ? page.alerts.statesAnswered < page.alerts.statesAsked
            : failed > 0) && { tone: 'warn' as const }),
          sub:
            page.alerts.checkedAt === null
              ? W.NOT_FETCHED
              : W.alertsSub(
                  page.alerts.statesAnswered,
                  page.alerts.statesAsked,
                  clock(page.alerts.checkedAt, timeZone),
                ),
        },
        {
          key: 'active',
          label: W.ACTIVE_ALERTS,
          value: n(page.alerts.active),
          unit: W.ACTIVE,
        },
        {
          key: 'changes',
          label: W.NEW_ENDED,
          value: `${n(countOf(run, 'started'))} · ${n(countOf(run, 'ended'))}`,
          sub: W.THIS_RUN_CHANGES,
        },
        failedStat(run, 'statesFailed', words),
      ];
    }
    case HAZARD:
      return [
        {
          key: 'refreshed',
          label: W.HAZARDS_REFRESHED,
          value: run === null ? W.NO_RUN : n(countOf(run, 'refreshed')),
          ...(run === null && { tone: 'dim' as const }),
          sub: run === null ? W.NO_RUN_SUB : W.startedAt(clock(run.startedAt, timeZone)),
        },
        {
          key: 'skipped',
          label: W.SKIPPED,
          value: n(countOf(run, 'skipped')),
          sub: W.SKIPPED_SUB,
        },
        failedStat(run, 'failed', words),
        weightedStat(run),
      ];
    case WATCH: {
      const tick = cron.inputs.lastTickAt;
      return [
        {
          key: 'tick',
          label: W.ITS_LAST_TICK,
          value: tick === undefined ? W.STATE_WORDS.notRecorded : clock(tick, timeZone),
          ...(tick === undefined && { tone: 'dim' as const }),
          sub: tick === undefined ? W.NO_RUN_SUB : dayWords(tick, timeZone),
        },
        sentinelStat(sentinels),
      ];
    }
    default:
      return [];
  }
}

// ── The assist line ────────────────────────────────────────────────────────────────────────────

/** Why, in a sentence: one cause's words, or "for a few different reasons". */
function whyOf(
  causes: readonly { cause: CronFailureCause }[],
  sentence: (c: CronFailureCause) => string = (c) => W.CAUSE_SENTENCE[c],
): string {
  const [one, ...rest] = causes;
  if (one === undefined) return W.CAUSE_SENTENCE.other;
  return rest.length === 0 ? sentence(one.cause) : W.ASSIST.mixedCauses;
}

/**
 * **The detail's assist line**: what happened and what happens next, true to what the pipeline
 * does — never a retry it doesn't make (ruling 18). `null` when there is nothing to say.
 */
export function assistLine(
  cron: WeatherCronView,
  reading: WeatherReading,
  page: Pick<WeatherPageView, 'gate' | 'registry' | 'crons'>,
  now: number,
  timeZone?: string,
): { text: string; tone: 'default' | 'warn' | 'bad' } | null {
  const run = runOf(cron);
  const repair = cronOf(page, REPAIR);
  const repairNext = repair === undefined ? null : weatherReading(repair, now).nextAt;
  const repairAt = repairNext === null ? null : clock(repairNext, timeZone);
  const archive = APPENDS.includes(cron.job) || cron.job === REPAIR;
  if (cron.job === WALK) {
    const failed = countOf(run, 'writesFailed');
    return failed > 0
      ? { text: W.ASSIST.walkFailed(failed), tone: 'warn' }
      : { text: W.ASSIST.walkRuns, tone: 'default' };
  }
  if (cron.job === WATCH) return { text: W.ASSIST.watchRuns, tone: 'default' };
  if (archive && !page.gate.open && reading.chain === null) {
    return { text: W.ASSIST.shut, tone: 'default' };
  }
  const chain = cron.openRun?.chain;
  if (chain != null && reading.chain === 'quiet') {
    return {
      text: W.ASSIST.quiet(clock(chain.progressAt, timeZone), chain.steps),
      tone: 'warn',
    };
  }
  if (chain != null && reading.chain === 'stopped' && APPENDS.includes(cron.job)) {
    const stored = countOf(cron.openRun, 'cellsStored');
    // The bays have no registry of their own: the filter tier's count is no denominator for them.
    const bays = cron.job === BAY_APPEND;
    const of = bays ? null : countOf(cron.openRun, 'registry') || page.registry.filter.cells;
    const done = bays
      ? `${n(stored)} ${stored === 1 ? 'bay' : 'bays'}`
      : of
        ? `${n(stored)} of ${n(of)} cells`
        : `${n(stored)} cells`;
    return { text: W.ASSIST.stopped(chain.steps, done, repairAt), tone: 'bad' };
  }
  if (run !== null && run.outcome === 'failed' && run.error !== null) {
    return { text: W.ASSIST.failedRun(run.error), tone: 'bad' };
  }
  if (run === null) return null;
  switch (cron.job) {
    case FILTER_APPEND:
    case BAY_APPEND: {
      const failed = countOf(run, 'cellsFailed');
      if (failed > 0) {
        return {
          text: W.ASSIST.cellsFailed(
            failed,
            cron.job === BAY_APPEND ? 'bays' : 'cells',
            whyOf(run.causes),
            repairAt,
          ),
          tone: 'warn',
        };
      }
      return chain != null && reading.chain === 'running'
        ? { text: W.ASSIST.running(chain.steps), tone: 'default' }
        : null;
    }
    case REPAIR: {
      const deferred = countOf(run, 'partialDeferred');
      return deferred > 0 ? { text: W.ASSIST.partialDeferred(deferred), tone: 'default' } : null;
    }
    case NWS: {
      const failed = countOf(run, 'statesFailed');
      return failed > 0
        ? { text: W.ASSIST.statesFailed(failed, whyOf(run.causes, W.nwsCause)), tone: 'warn' }
        : null;
    }
    case HAZARD: {
      const failed = countOf(run, 'failed');
      return failed > 0
        ? { text: W.ASSIST.hazardsFailed(failed, whyOf(run.causes)), tone: 'warn' }
        : null;
    }
    default:
      return null;
  }
}

// ── The head ───────────────────────────────────────────────────────────────────────────────────

/**
 * **A meter against its typed free-tier limit** (B01-8f-2, D362) — Weather's meter, Health's Quotas
 * and the Overview's cost block draw a limit only when the founder typed one (`ledger.totals`'
 * `limits`), by `ledgerLimits`' rule: a day's limit against today's count, a month's against the month
 * so far, a stored limit against the newest level, a minute's or an hour's in words only.
 *
 * - `unread` — the limits aren't held (loading, failed: its toast, or withheld from the viewer): say
 *   nothing about a limit, neither one nor its absence.
 * - `none` — no limit typed: the count alone, no bar end, no tone, and a plain *No limit entered*.
 * - `words` — a limit with no figure to measure (a minute or an hour, or a month not rolled up yet).
 * - `bar` — a limit and its figure: amber from 70 % (the console's line), red at it.
 */
export type MeterLimitFacts =
  | { kind: 'unread' }
  | { kind: 'none'; meter: LedgerMeterKey }
  | { kind: 'words'; meter: LedgerMeterKey; units: number; period: LedgerLimitPeriod }
  | {
      kind: 'bar';
      meter: LedgerMeterKey;
      units: number;
      period: LedgerLimitPeriod;
      /** The figure the limit is measured against, in the meter's units. */
      value: number;
      tone: 'default' | 'warn' | 'bad';
    };

/**
 * A meter's month so far (a level meter's newest reading) in its units, from `ledger.totals`'
 * `metersThisMonth`; `null` when the rollup holds no row for it this month.
 */
export function meterMonthUnits(
  metersThisMonth: readonly LedgerMeterSoFarView[] | undefined,
  meter: LedgerMeterKey,
): number | null {
  const row = metersThisMonth?.find((m) => m.meter === meter);
  return row === undefined ? null : row.total / LEDGER_METERS[meter].basePerUnit;
}

/** Amber from this share of a typed limit (Machinery's line); red at the limit. */
export const LIMIT_WARN_SHARE = 0.7;

/** The tone of `value` against a limit of `units`. */
export function limitTone(value: number, units: number): 'default' | 'warn' | 'bad' {
  if (value >= units) return 'bad';
  return value >= units * LIMIT_WARN_SHARE ? 'warn' : 'default';
}

/**
 * `meter` against the typed limits (`undefined`: not held) and the figures the page holds, in units.
 */
export function meterLimitFacts(
  limits: readonly LedgerLimitView[] | undefined,
  meter: LedgerMeterKey,
  figures: MeterFigures,
): MeterLimitFacts {
  if (limits === undefined) return { kind: 'unread' };
  const limit = limitOf(limits, meter);
  if (limit === null) return { kind: 'none', meter };
  const units = limitUnits(limit);
  const value = measuredAgainst(limit, figures);
  if (value === null) return { kind: 'words', meter, units, period: limit.period };
  return { kind: 'bar', meter, units, period: limit.period, value, tone: limitTone(value, units) };
}

/** The meter's facts: today's weighted calls (whole), yesterday, the week's peak, the outlook. */
export type MeterFacts = {
  today: number | null;
  yesterday: number | null;
  peak: number | null;
  /**
   * Whether the history answered: its line (*Yesterday 4,410 · peak this week 4,521*, or *Yesterday
   * not recorded*) is drawn only then, so a history that didn't load (a toast) never reads as days
   * with nothing recorded.
   */
  history: boolean;
  due: number | null;
  /** Open-Meteo's typed limit, as {@link meterLimitFacts} reads it; no constant stands in. */
  limit: MeterLimitFacts;
  /** From the typed limit only: `default` where none is typed or it has no figure to measure. */
  tone: 'default' | 'warn' | 'bad';
};

/**
 * The Open-Meteo meter's facts. `limits` are `ledger.totals`' (`undefined` while not held), and
 * `monthSoFar` the rollup's month for the meter in weighted calls (`null`: none rolled up), so a
 * monthly limit has its figure.
 */
export function meterFacts(
  today: MeterTodayView | null | undefined,
  history: MeterHistoryView | null | undefined,
  due: DueTodayView | null | undefined,
  limits: readonly LedgerLimitView[] | undefined,
  monthSoFar: number | null = null,
): MeterFacts {
  const t = today == null ? null : Math.round(today.weighted);
  const limit = meterLimitFacts(limits, 'open-meteo', { today: t, month: monthSoFar });
  return {
    today: t,
    yesterday: history?.yesterday == null ? null : Math.round(history.yesterday),
    peak: history?.peak7 == null ? null : Math.round(history.peak7),
    history: history != null,
    due: due == null || !(due.weighted > 0) ? null : Math.round(due.weighted),
    limit,
    tone: limit.kind === 'bar' ? limit.tone : 'default',
  };
}

/** The sentinels' last night, as the head and the watch's detail draw it. */
export type SentinelFacts =
  | { kind: 'hidden' }
  | { kind: 'none' }
  | {
      kind: 'value';
      /** Each sentinel's low on the last night any has one, °F whole, `null` for a gap. */
      sites: { key: string; name: string; short: string; f: number | null }[];
      had: number;
      of: number;
      /**
       * The night those lows are for (the read's `lastDate`, a lake date `YYYY-MM-DD`): drawn as
       * that date, so lows kept through an outage or past the season's close never pass for last
       * night's. The watch's last tick is not a fetch of them: a failed tick moves it and leaves the
       * lows as they were.
       */
      night: string;
    };

/**
 * Each sentinel's low on the season's last stored night, in whole °F — an air temperature at a named
 * site, never a word about the water (D3). A gap is a gap, never a zero.
 */
export function sentinelFacts(
  read: SentinelLowsRead | null | undefined,
  visible: boolean,
): SentinelFacts {
  if (!visible) return { kind: 'hidden' };
  if (read == null || read.state !== 'value') return { kind: 'none' };
  const sites = read.sentinels.map((s) => {
    const last = s.lows.length === 0 ? null : (s.lows[s.lows.length - 1] ?? null);
    return {
      key: s.key,
      name: s.name,
      short: shortSiteName(s.name),
      f: last === null ? null : Math.round(celsiusToFahrenheit(last)),
    };
  });
  return {
    kind: 'value',
    sites,
    had: sites.filter((s) => s.f !== null).length,
    of: sites.length,
    night: read.lastDate,
  };
}

/** Words that name the kind of water, not the place. */
const WATER_WORDS = new Set([
  'lake',
  'lakes',
  'pond',
  'ponds',
  'reservoir',
  'pool',
  'the',
  'of',
  'upper',
  'lower',
]);

/**
 * A sentinel's name as the head's tight row writes it (the board's *Clouds*, *Eagle*, *Kinsman*):
 * the last word that names the place, not the kind of water. The whole name is its tooltip.
 */
export function shortSiteName(name: string): string {
  const words = name.trim().split(/\s+/);
  for (let i = words.length - 1; i >= 0; i--) {
    const w = words[i] as string;
    if (!WATER_WORDS.has(w.toLowerCase())) return w;
  }
  return name;
}

function sentinelStat(facts: SentinelFacts): DetailStat {
  if (facts.kind !== 'value') {
    return {
      key: 'lows',
      label: W.SENTINELS,
      value: facts.kind === 'hidden' ? W.SENTINELS_HIDDEN : W.SENTINELS_NONE,
      tone: 'dim',
      sub: facts.kind === 'hidden' ? W.SENTINELS_HIDDEN_SUB : W.SENTINELS_NONE_SUB,
    };
  }
  return {
    key: 'lows',
    label: W.SENTINELS,
    value: facts.sites.map((s) => `${s.short} ${s.f === null ? '—' : s.f}`).join(' · '),
    unit: W.DEGREES_F,
    sub: W.sentinelsSub(lakeNightWords(facts.night), facts.had, facts.of),
  };
}

/** The archive's head stat: the filter append's cells stored of the registry, and the bays' word. */
export type ArchiveFacts = {
  kicker: string;
  stored: number | null;
  of: number | null;
  running: boolean;
  sub: string;
  tone: 'default' | 'warn' | 'bad' | 'dim';
};

export function archiveFacts(
  page: Pick<WeatherPageView, 'crons' | 'gate' | 'registry'>,
  now: number,
  timeZone?: string,
): ArchiveFacts {
  const filter = cronOf(page, FILTER_APPEND);
  const bays = cronOf(page, BAY_APPEND);
  const run = filter === undefined ? null : runOf(filter);
  const reading = filter === undefined ? null : weatherReading(filter, now);
  const of = hasCount(run, 'registry') ? countOf(run, 'registry') : page.registry.filter.cells;
  const recent = run !== null && now - run.startedAt < 36 * 3_600_000;
  const kicker = page.gate.open && recent ? W.ARCHIVE_YESTERDAY : W.ARCHIVE_LAST;
  if (run === null) {
    return {
      kicker,
      stored: null,
      of,
      running: false,
      sub: page.gate.open ? W.NOTHING_APPENDED : W.SEASON_SHUT_NOTE,
      tone: 'dim',
    };
  }
  if (!page.gate.open && reading?.chain == null) {
    return {
      kicker,
      stored: countOf(run, 'cellsStored'),
      of,
      running: false,
      sub: W.lastAppended(dayWords(run.startedAt, timeZone)),
      tone: 'default',
    };
  }
  const state = reading?.state ?? 'notRecorded';
  const bayRun = bays === undefined ? null : runOf(bays);
  const bayState = bays === undefined ? 'notRecorded' : weatherReading(bays, now).state;
  const bayFailed = countOf(bayRun, 'cellsFailed');
  const bayWord =
    bayState === 'ok' && bayFailed > 0 ? W.baysFailed(bayFailed) : W.BAY_WORDS[bayState];
  const tone =
    HEALTH_WORD_TONE[state] === 'red'
      ? 'bad'
      : HEALTH_WORD_TONE[state] === 'amber'
        ? 'warn'
        : 'default';
  return {
    kicker,
    stored: countOf(run, 'cellsStored'),
    of,
    running: reading?.chain === 'running' || reading?.chain === 'quiet',
    sub: W.archiveSub(W.APPEND_WORDS[state], bayWord),
    tone,
  };
}

// ── The runs pane's words ──────────────────────────────────────────────────────────────────────

/**
 * Every weather count key in a person's words, for the runs pane (`countLabels`). The weight is
 * stored ×10, so it is never a column (its words are here for a run's line only).
 */
export const COUNT_LABELS: Readonly<Record<string, string>> = {
  registry: 'Registered',
  pastDays: 'Days asked',
  cells: 'Asked',
  cellsStored: 'Stored',
  cellsFailed: 'Failed',
  daysWritten: 'Days written',
  calls: 'Requests',
  fetchMs: 'Time fetching',
  fetchMsMax: 'Slowest fetch',
  digestFailed: 'Digests not rebuilt',
  cellsChecked: 'Cells checked',
  cellsUntouched: 'No rows yet',
  holes: 'Gaps found',
  filled: 'Gaps filled',
  borrowed: 'Borrowed',
  stillMissing: 'Still missing',
  oldestOpenDay: 'Oldest gap',
  partialDays: 'Partial days found',
  partialFilled: 'Partial days filled',
  partialStill: 'Still partial',
  partialDeferred: 'Deferred',
  partialLeft: 'Left as they are',
  oldestPartialDay: 'Oldest partial day',
  scanned: 'Bodies scanned',
  cellsFilter: 'Filter cells',
  cellsBrowse: 'Browse cells',
  pruned: 'Pruned',
  writesFailed: 'Writes failed',
  superseded: 'Superseded',
  states: 'States',
  statesFailed: 'States failed',
  active: 'Active',
  started: 'New',
  ended: 'Ended',
  swept: 'Swept',
  refreshed: 'Refreshed',
  skipped: 'Skipped',
  failed: 'Failed',
};

/** The runs table's count columns per cron (never the ×10 weight). */
export const RUN_COLUMNS: Record<WeatherJob, readonly CronRunsColumn[]> = {
  [FILTER_APPEND]: [
    { key: 'cellsStored', label: 'Cells' },
    { key: 'cellsFailed', label: 'Failed' },
    { key: 'calls', label: 'Requests' },
  ],
  [BAY_APPEND]: [
    { key: 'cellsStored', label: 'Bays' },
    { key: 'cellsFailed', label: 'Failed' },
  ],
  [REPAIR]: [
    { key: 'holes', label: 'Gaps' },
    { key: 'filled', label: 'Filled' },
    { key: 'partialDays', label: 'Partial' },
  ],
  [WALK]: [
    { key: 'scanned', label: 'Scanned' },
    { key: 'pruned', label: 'Pruned' },
  ],
  [NWS]: [
    { key: 'active', label: 'Active' },
    { key: 'started', label: 'New' },
    { key: 'ended', label: 'Ended' },
  ],
  [HAZARD]: [
    { key: 'refreshed', label: 'Refreshed' },
    { key: 'failed', label: 'Failed' },
  ],
  [WATCH]: [],
};

/** A run's headline in the runs pane: what it stored or counted, in the page's words. */
export function runHeadline(
  job: string,
  run: { outcome: string; counts: Record<string, number> | null; detail: string | null },
): string | null {
  if (run.outcome === 'failed' || run.outcome === 'killed') return null;
  if (run.counts === null) return run.detail;
  const c = (k: string) => countOf(run, k);
  switch (job) {
    case FILTER_APPEND:
    case BAY_APPEND:
      return [
        // The bay append's run says bays, as its row and its stats do.
        job === BAY_APPEND ? W.FACTS.bays(c('cellsStored')) : W.FACTS.cellsStored(c('cellsStored')),
        ...(c('cellsFailed') > 0 ? [W.FACTS.failed(c('cellsFailed'))] : []),
      ].join(' · ');
    case REPAIR:
      return W.gapsSub(c('filled'), c('borrowed'), c('stillMissing'));
    case NWS:
      return W.FACTS.activeAlerts(c('active'));
    case HAZARD:
      return W.FACTS.hazardsRefreshed(c('refreshed'));
    case WALK:
      return W.FACTS.cellsCounted(c('cellsFilter'));
    default:
      return run.detail;
  }
}

/** A cron's label for the runs pane, by its registry name. */
export const cronLabel = (job: string) => (W.CRON_NAMES as Record<string, string>)[job] ?? job;

// ── The lane ───────────────────────────────────────────────────────────────────────────────────

/** A cron as the lane's tail reads it: the row's state inputs, its streak, and its open run's chain. */
export type WeatherTailCron = Pick<
  WeatherCronView,
  'schedule' | 'inputs' | 'lastRun' | 'record' | 'liveness' | 'title' | 'pipeline'
> & {
  job: string;
  openRun: { startedAt: number; chain: WeatherRunView['chain'] } | null;
  /** The heartbeat's streak and last failure, when the read carries them. */
  facts?: WeatherCronView['facts'];
  /** The work the cron owns as the server counted it (the page's read carries it; the lanes' don't). */
  work?: WeatherCronView['work'];
};

/**
 * The Weather lane's tail: whether the archive's season is open, the seven crons, and — from the
 * page's own read, where it is at hand — their still-failing work; from the lanes' read, the
 * server's verdict over the seven with the work they own (`health`; `null` from the page).
 */
export type WeatherLaneTail = {
  seasonOpen: boolean;
  crons: readonly WeatherTailCron[];
  failing?: readonly FailingWorkView[];
  health: HealthVerdict | null;
};

export function weatherLaneTailFromPage(page: WeatherPageView): WeatherLaneTail {
  return { seasonOpen: page.gate.open, crons: page.crons, failing: page.failing, health: null };
}

/**
 * The tail from `machineryRuns.lanes`' `weather` key (`{ seasonOpen, crons, health }`, the server's
 * `WeatherLaneTail`): the gate and the seven, re-read on the sidebar's clock, and the server's verdict
 * over them with their work. Anything else is no tail, never a guess.
 */
export function weatherLaneTailOf(raw: unknown): WeatherLaneTail | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as { seasonOpen?: unknown; crons?: unknown; health?: unknown };
  if (!Array.isArray(r.crons) || typeof r.seasonOpen !== 'boolean') return undefined;
  return {
    seasonOpen: r.seasonOpen,
    crons: r.crons as WeatherTailCron[],
    health: laneHealthOf(r.health),
  };
}

/**
 * The lane's state at `now`: the worst of the seven by the one state rule, each with its open run
 * (and its failing work, where the caller has it), worst first by core's `HEALTH_WORDS` and the
 * newest among equals — except that while the archive's gate is shut, a lane with nothing late,
 * retrying or needing a person (its worst running, ok or not recorded yet) reads `seasonShut`, quiet:
 * the four archive crons tick quietly most of the year.
 */
export function weatherTailState(
  tail: WeatherLaneTail,
  now: number,
  failing: readonly FailingWorkView[] | undefined = tail.failing,
): { state: WeatherRowState | 'seasonShut'; at: number | null } {
  let worst: { state: WeatherRowState; at: number | null } = { state: 'notRecorded', at: null };
  for (const cron of tail.crons) {
    const { state, at } = weatherReading(cron, now, failing);
    const rank = HEALTH_WORDS.indexOf(state);
    const was = HEALTH_WORDS.indexOf(worst.state);
    if (rank < was || (rank === was && (at ?? 0) > (worst.at ?? 0))) worst = { state, at };
  }
  // The server's verdict counted the work the seven own, which the lane's crons don't carry.
  worst = foldLaneHealth(worst, tail.health);
  if (tail.seasonOpen) return worst;
  const tone = HEALTH_WORD_TONE[worst.state];
  return tone === 'red' || tone === 'amber' ? worst : { state: 'seasonShut', at: worst.at };
}
