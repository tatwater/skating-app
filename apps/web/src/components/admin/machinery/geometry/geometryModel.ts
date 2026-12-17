import type { api } from '@skating/convex/api';
import { GEOMETRY_DRIFT_KEYS, type GeometryDriftKey, type GeometryJob } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { clock, fixedTimeClock, timeParts, weekdayDayMonth } from '../../shell/timeWords';
import { dayWords, shortWhen } from '../crons/cronFormat';
import type { FamilyAction, FamilyCronContext, FamilyStatView } from '../family/familyModel';
import { totalWords } from '../family/familyModel';
import * as F from '../family/familyWords';
import type { ParkedRowView } from '../family/ParkedTable';
import { readingOf } from '../health/healthModel';
import type { HealthCronView } from '../machineryTypes';
import { errorClassLine } from '../words/machineryWords';
import * as G from './geometryWords';

/**
 * **Machinery › Geometry's model** (B01-8i, board 6.14): pure, no clock of its own and no read. What
 * the page draws beyond the family scaffold — the head's five counts, each row's sub-line, the
 * detail's own stats, *Why they were behind*, the parked bodies and their lockup, and each cron's bar
 * — from the page's two reads (`machineryGeometry.overview`, `machineryGeometry.parked`) and the
 * scaffold's context for the cron (`FamilyCronContext`: its verdict, its 7- and 30-day totals, its
 * bars). A read not in yet draws as unknown, never as zero.
 */

export type GeometryOverviewRead = FunctionReturnType<typeof api.machineryGeometry.overview>;
export type GeometryParkedRead = FunctionReturnType<typeof api.machineryGeometry.parked>;
export type GeometryParkedBodyRead = GeometryParkedRead['bodies'][number];

/** The page's reads as the spec takes them: `undefined` while not in, or failed. */
export type GeometryReads = {
  overview: GeometryOverviewRead | undefined;
  parked: GeometryParkedRead | undefined;
};

const COMPUTE: GeometryJob = 'compute body geometry facts';
const RETRY = 'retry parked body geometry' as const;
const DAY = 86_400_000;
/** Failures in a row before a body parks (the server's `MAX_ATTEMPTS`). */
export const GEOMETRY_TRIES = 3;

/** What each row's bars count: the work its runs did. */
export const BAR_COUNT: Readonly<Record<GeometryJob, string>> = {
  'compute body geometry facts': 'computed',
  'retry parked body geometry': 'freed',
  'repair body geometry drift': 'behind',
  'find bodies missing geometry': 'missing',
};

/** Each cron's runs table: its counts, in the board's columns. */
export function runColumnsOf(job: GeometryJob): { key: string; label: string }[] {
  switch (job) {
    case 'compute body geometry facts':
      return [
        { key: 'computed', label: 'Computed' },
        { key: 'failed', label: 'Failed' },
        { key: 'parked', label: 'Parked' },
      ];
    case 'retry parked body geometry':
      return [
        { key: 'tried', label: 'Tried' },
        { key: 'freed', label: 'Freed' },
        { key: 'failed', label: 'Failed' },
      ];
    case 'repair body geometry drift':
      return [
        { key: 'checked', label: 'Checked' },
        { key: 'behind', label: 'Behind' },
        { key: 'failed', label: 'Failed' },
      ];
    default:
      return [
        { key: 'checked', label: 'Checked' },
        { key: 'missing', label: 'Missing' },
        { key: 'failed', label: 'Failed' },
        { key: 'passes', label: 'Passes' },
      ];
  }
}

/**
 * Today's bar (the row's {@link BAR_COUNT}, its last day), or `null` while the day reads aren't in:
 * `partial` when counting started or restarted today, so the count is a floor (*at least N*).
 */
function todayOf(
  at: FamilyCronContext & { bars?: readonly { value: number; partial?: true }[] },
): { n: number; partial: boolean } | null {
  if (!at.counted) return null;
  const today = at.bars?.at(-1);
  return today === undefined ? null : { n: today.value, partial: today.partial === true };
}

/** The parked count the overview read, or `null` while it isn't in. */
export function parkedCountOf(
  reads: Pick<GeometryReads, 'overview'>,
): { n: number; capped: boolean } | null {
  return reads.overview === undefined ? null : reads.overview.parked;
}

// ── The rows ───────────────────────────────────────────────────────────────────────────────────

/** A row's sub-line after its schedule (*6 computed today*, *nothing parked*), or `null`. */
export function subLineOf(
  job: GeometryJob,
  at: FamilyCronContext & { bars?: readonly { value: number; partial?: true }[] },
  reads: GeometryReads,
): string | null {
  switch (job) {
    case 'compute body geometry facts': {
      if (at.verdict.word === 'running') return null;
      const today = todayOf(at);
      return today === null ? null : G.computedToday(today.n, today.partial);
    }
    case 'retry parked body geometry': {
      const parked = parkedCountOf(reads);
      if (parked === null) return null;
      if (parked.n === 0) return G.NOTHING_PARKED;
      const last = reads.overview?.lastRuns.retry ?? null;
      if (last === null) return null;
      return G.triedAt(
        last.counts.tried ?? 0,
        shortWhen(last.startedAt, at.now, at.timeZone),
        last.counts.freed ?? 0,
      );
    }
    case 'repair body geometry drift': {
      const today = todayOf(at);
      return today === null ? null : G.behindToday(today.n, today.partial);
    }
    default: {
      const walk = reads.overview?.walk ?? null;
      if (walk === null) return null;
      if (!walk.done) return unfinishedWalk(walk);
      // A check that failed is skipped, not cleared: a walk with failures never reads *none missing*.
      return G.walkFound(walk.missing, walk.failed);
    }
  }
}

/**
 * A walk that isn't done: still walking, or stopped where the deployment stopped writing the shared
 * data (B07 §2.3) — never under way forever. An older server's answer has no `stopped`: walking.
 */
function unfinishedWalk(walk: { pages: number; stopped?: boolean }): string {
  return walk.stopped === true ? G.walkStopped(walk.pages) : G.walkUnderWay(walk.pages);
}

// ── The head ───────────────────────────────────────────────────────────────────────────────────

const n0 = (n: number) => n.toLocaleString('en-US');

/** *This morning's walk* before noon on the viewer's clock, *Today's* after, else its day's. */
function walkWhen(at: number, now: number, timeZone?: string): string {
  const day = dayWords(at, now, timeZone);
  const morning = timeParts(at, timeZone).hour < 12;
  const word = day === 'Today' ? (morning ? G.walkDay('Today') : 'Today’s') : G.walkDay(day);
  return G.walkSub(word, clock(at, timeZone));
}

/**
 * **The head's five counts** (board 6.14's band): *Due for a recompute*, *Parked* (red while any),
 * *Not computed yet* over the library's bodies, the drift check's pace and how long a lap takes (the
 * last whole lap's length, else the code's pace over the library), and what the last weekly walk
 * found. Unknown (*—*) while the overview isn't in.
 */
export function headStatsOf(
  overview: GeometryOverviewRead | undefined,
  now: number,
  timeZone?: string,
): FamilyStatView[] {
  if (overview === undefined) {
    return [
      { key: 'due', label: G.HEAD_DUE, value: G.UNKNOWN, tone: 'dim' },
      { key: 'parked', label: G.HEAD_PARKED, value: G.UNKNOWN, tone: 'dim' },
      { key: 'notComputed', label: G.HEAD_NOT_COMPUTED, value: G.UNKNOWN, tone: 'dim' },
      { key: 'drift', label: G.HEAD_DRIFT, value: G.UNKNOWN, tone: 'dim' },
      { key: 'missing', label: G.HEAD_MISSING, value: G.UNKNOWN, tone: 'dim' },
    ];
  }
  const { due, parked, notComputed, libraryBodies, drift, walk } = overview;
  const lapDays =
    drift.lap?.lastLapMs != null
      ? drift.lap.lastLapMs / DAY
      : libraryBodies > 0 && drift.perDay > 0
        ? libraryBodies / drift.perDay
        : null;
  return [
    {
      key: 'due',
      label: G.HEAD_DUE,
      value: G.cappedFigure(due.n, due.capped),
      unit: G.BODIES,
      sub: G.HEAD_DUE_SUB,
    },
    {
      key: 'parked',
      label: G.HEAD_PARKED,
      value: G.cappedFigure(parked.n, parked.capped),
      unit: G.BODIES,
      sub: G.HEAD_PARKED_SUB,
      ...(parked.n > 0 && { tone: 'bad' as const }),
    },
    {
      key: 'notComputed',
      label: G.HEAD_NOT_COMPUTED,
      value: `${G.cappedFigure(notComputed.n, notComputed.capped)} / ${n0(libraryBodies)}`,
      // A zero the reads stopped short on is no "every body": only none among the rows read.
      sub:
        notComputed.n > 0
          ? G.notComputedSub(G.cappedFigure(notComputed.n, notComputed.capped))
          : notComputed.capped
            ? G.HEAD_NOT_COMPUTED_NONE_READ
            : G.HEAD_NOT_COMPUTED_ALL,
    },
    {
      key: 'drift',
      label: G.HEAD_DRIFT,
      value: n0(drift.perDay),
      unit: G.A_DAY,
      sub: lapDays === null ? G.FIRST_LAP : G.lapDaysSub(lapDays),
    },
    walk === null
      ? { key: 'missing', label: G.HEAD_MISSING, value: G.UNKNOWN, sub: G.NO_WALK_YET, tone: 'dim' }
      : {
          key: 'missing',
          label: G.HEAD_MISSING,
          value: n0(walk.missing),
          unit: G.FOUND,
          sub: !walk.done
            ? unfinishedWalk(walk)
            : walk.failed > 0
              ? `${walkWhen(walk.startedAt, now, timeZone)} · ${G.notChecked(walk.failed)}`
              : walkWhen(walk.startedAt, now, timeZone),
        },
  ];
}

// ── The detail ─────────────────────────────────────────────────────────────────────────────────

/** The oldest parked body's first failure (*Out of tries since Sat 10*), or `null`. */
function parkedSinceOf(parked: GeometryParkedRead | undefined): number | null {
  if (parked === undefined || parked.bodies.length === 0) return null;
  return Math.min(...parked.bodies.map((b) => b.firstFailedAt));
}

/** The *Parked* tile: red while any, since the oldest's first failure where the list is in. */
function parkedStat(reads: GeometryReads, at: FamilyCronContext): FamilyStatView | null {
  const parked = parkedCountOf(reads);
  if (parked === null || parked.n === 0) return null;
  const since = parkedSinceOf(reads.parked);
  return {
    key: 'parked',
    label: G.STAT_PARKED,
    value: G.cappedFigure(parked.n, parked.capped),
    unit: G.BODIES,
    tone: 'bad',
    sub: since === null ? G.HEAD_PARKED_SUB : G.parkedSince(dayWords(since, at.now, at.timeZone)),
  };
}

/** The drift lap's tile: its share of the last lap's rows, or its rows on a first lap. */
function lapStat(reads: GeometryReads, at: FamilyCronContext): FamilyStatView {
  const lap = reads.overview?.drift.lap ?? null;
  if (lap === null) return { key: 'lap', label: G.STAT_LAP, value: G.UNKNOWN, tone: 'dim' };
  const since = weekdayDayMonth(lap.startedAt, at.timeZone);
  if (lap.lastLapRows === null || lap.lastLapRows <= 0) {
    return {
      key: 'lap',
      label: G.STAT_LAP,
      value: G.lapChecked(lap.checked),
      sub: G.lapSince(since, null),
    };
  }
  // A lap reads whole only once it closes: until then at most 99 %.
  const pct = Math.min(99, Math.floor((lap.checked / lap.lastLapRows) * 100));
  return {
    key: 'lap',
    label: G.STAT_LAP,
    value: String(pct),
    unit: '%',
    sub: G.lapSince(since, lap.lastLapMs === null ? null : lap.lastLapMs / DAY),
  };
}

/**
 * **A cron's own tiles** after the scaffold's three: the compute cron's *Due now* (or *Parked*, red,
 * while bodies are parked, as board 6.14's parked detail draws it); the retry's *Parked*; the drift
 * check's lap; the weekly walk's last walk and the last walk that found any.
 */
export function statsOf(
  job: GeometryJob,
  at: FamilyCronContext,
  reads: GeometryReads,
): FamilyStatView[] {
  const overview = reads.overview;
  switch (job) {
    case 'compute body geometry facts': {
      const parked = parkedStat(reads, at);
      if (parked !== null) return [parked];
      if (overview === undefined) {
        return [{ key: 'due', label: G.STAT_DUE_NOW, value: G.UNKNOWN, tone: 'dim' }];
      }
      const due = overview.due;
      return [
        {
          key: 'due',
          label: G.STAT_DUE_NOW,
          value: G.cappedFigure(due.n, due.capped),
          unit: G.BODIES,
          sub: due.n === 0 ? G.NOTHING_WAITING : G.dueWaiting(G.cappedFigure(due.n, due.capped)),
        },
      ];
    }
    case 'retry parked body geometry': {
      const parked = parkedStat(reads, at);
      return parked === null ? [] : [parked];
    }
    case 'repair body geometry drift':
      return [lapStat(reads, at)];
    default: {
      const walk = overview?.walk ?? null;
      if (walk === null) {
        return [{ key: 'walk', label: G.STAT_LAST_WALK, value: G.UNKNOWN, tone: 'dim' }];
      }
      return [
        {
          key: 'walk',
          label: G.STAT_LAST_WALK,
          value: walk.done ? G.walkMissing(walk.missing, walk.failed) : unfinishedWalk(walk),
          sub: G.walkChecked(walk.checked, walk.pages),
        },
        walk.lastFoundAt === null
          ? { key: 'found', label: G.STAT_LAST_FOUND, value: G.NONE_FOUND_YET, tone: 'dim' }
          : {
              key: 'found',
              label: G.STAT_LAST_FOUND,
              value: weekdayDayMonth(walk.lastFoundAt, at.timeZone),
              sub: G.lastFoundSub(walk.lastFound ?? 0),
            },
      ];
    }
  }
}

/** One row of *Why they were behind*: a reason, its last run's count, its last 7 days'. */
export type DriftReasonRow = { key: GeometryDriftKey; reason: string; last: string; week: string };

/**
 * **Why they were behind** (the founder's call on 6.14's question 1): each reason's count in the
 * drift check's last tick — its newest run's when that run is the last tick, else none (a tick that
 * found nothing behind writes no run) — and in the last 7 UTC days (the day counter's; unknown while
 * the day reads aren't in).
 */
export function driftReasonsOf(at: FamilyCronContext, reads: GeometryReads): DriftReasonRow[] {
  const run = reads.overview?.lastRuns.drift ?? null;
  const tick = at.cron.inputs.lastTickAt;
  const lastIsRun =
    run !== null && (tick === undefined || !Number.isFinite(tick) || run.startedAt >= tick - 1_000);
  return GEOMETRY_DRIFT_KEYS.map((key) => ({
    key,
    reason: G.DRIFT_REASON[key],
    last: reads.overview === undefined ? G.UNKNOWN : n0(lastIsRun ? (run?.counts[key] ?? 0) : 0),
    // A day the counter didn't count makes the week a floor, as Lists and People say it.
    week: at.counted ? totalWords(at.week.counts[key] ?? 0, at.week.floor) : G.UNKNOWN,
  }));
}

/** A geometry error in plain words: the page's own lines first, then Machinery's. */
export function geometryErrorLine(cls: string): string {
  return Object.hasOwn(G.GEOMETRY_ERROR_LINE, cls)
    ? (G.GEOMETRY_ERROR_LINE[cls] as string)
    : errorClassLine(cls);
}

/**
 * When a body parked, as the mirror can say it: its `parkedAt` until the daily retry has tried it;
 * after that `parkedAt` is the retry's clock (the least recently tried goes first), so its first
 * failure stands for it — the streak that parked it is three runs a few minutes apart.
 */
export const parkedWhenOf = (b: GeometryParkedBodyRead) =>
  b.retriedAt === null ? b.parkedAt : b.firstFailedAt;

/** The parked table's rows, as the list came (oldest parked first). */
export function parkedRowsOf(
  parked: GeometryParkedRead,
  now: number,
  timeZone: string | undefined,
  action: (b: GeometryParkedBodyRead) => ParkedRowView['action'],
): ParkedRowView[] {
  return parked.bodies.map((b) => ({
    key: b.waterBodyId,
    item: b.name ?? G.NOT_IN_LIBRARY,
    ...(b.states.length > 0 && { itemSub: b.states.join(' · ') }),
    tries: F.triesOf(Math.min(b.attempts, GEOMETRY_TRIES), GEOMETRY_TRIES),
    error: { line: geometryErrorLine(b.errorClass), cls: b.errorClass },
    parkedAt: shortWhen(parkedWhenOf(b), now, timeZone),
    retry:
      b.retriedAt === null
        ? { when: F.NOT_YET_RETRIED }
        : { when: shortWhen(b.retriedAt, now, timeZone), what: F.FAILED_AGAIN },
    action: action(b),
  }));
}

/** The error lockup over the parked table: the body parked last, in the board's words. */
export type ParkedLockupView = {
  title: string;
  aside: string;
  message: string;
  trace: string[];
  note: string;
};

/**
 * The most recently parked body's lockup, or `null` with none listed. Past the list's cap the server
 * sent the oldest it holds, so the newest isn't among them: then the first listed stands for it.
 */
export function parkedLockupOf(
  parked: GeometryParkedRead | undefined,
  timeZone?: string,
): ParkedLockupView | null {
  if (parked === undefined || parked.bodies.length === 0) return null;
  const [first] = parked.bodies;
  const last = parked.more
    ? first
    : parked.bodies.reduce((a, b) => (parkedWhenOf(b) > parkedWhenOf(a) ? b : a));
  if (last === undefined) return null;
  const when = parkedWhenOf(last);
  return {
    title: G.parkedKick(`${weekdayDayMonth(when, timeZone)} ${clock(when, timeZone)}`),
    aside: G.triesSpent(Math.min(last.attempts, GEOMETRY_TRIES), GEOMETRY_TRIES),
    message: geometryErrorLine(last.errorClass),
    trace: [G.errorAt(last.errorClass, last.name ?? G.NOT_IN_LIBRARY)],
    note: G.PARKED_ASSIST,
  };
}

/** Where the *Parked* section shows: the computation's detail and the retry's, while any is parked. */
export function showsParked(job: GeometryJob, reads: Pick<GeometryReads, 'overview'>): boolean {
  const parked = parkedCountOf(reads);
  return (job === COMPUTE || job === RETRY) && parked !== null && parked.n > 0;
}

// ── The bar ────────────────────────────────────────────────────────────────────────────────────

/**
 * Whether a run of the retry is under way at `now`: the cron's liveness, the server's own busy rule
 * (`runNowRefusal`'s *A run of this job is already going.*). Not the verdict's word, which reads
 * *parked* while bodies are, running or not.
 */
export function retryRunningOf(crons: readonly HealthCronView[] | undefined, now: number): boolean {
  const retry = crons?.find((c) => c.job === RETRY);
  return retry !== undefined && readingOf(retry, now).liveness.state === 'running';
}

/**
 * **A cron's bar** (the founder's 6.14 rules): *Retry parked now* — Health's press on *retry parked
 * body geometry*, its kicker *Parked work* — on the retry, and on the computation while it has parked
 * bodies; off while the retry itself runs (*A run of this job is already going.*), and otherwise off
 * by Health's own gate with Health's reason as its tooltip when nothing is parked (the founder,
 * 2026-12-12: the same on every family's retry) — never because the computation runs (the two walk
 * different bodies). Every other cron *Runs on schedule only*, with its reason; the walk's
 * day and time on the viewer's clock.
 */
export function actionOf(
  job: GeometryJob,
  at: FamilyCronContext | undefined,
  reads: Pick<GeometryReads, 'overview'>,
  retryRunning: boolean,
): FamilyAction {
  const retry: FamilyAction = {
    kind: 'runNow',
    job: RETRY,
    label: G.RETRY_LABEL,
    noun: G.RETRY_NOUN,
    what: G.RETRY_WHAT,
    // Busy is the family's own word; anything else is Health's gate (`runNowGate`).
    ...(retryRunning ? { refusal: G.RETRY_BUSY } : {}),
  };
  switch (job) {
    case 'retry parked body geometry':
      return retry;
    case 'compute body geometry facts': {
      const parked = parkedCountOf(reads)?.n ?? at?.cron.facts.parked ?? 0;
      return parked > 0 ? retry : { kind: 'scheduleOnly', reason: G.COMPUTE_REASON };
    }
    case 'repair body geometry drift':
      return {
        kind: 'scheduleOnly',
        reason: G.driftReason(reads.overview?.drift.batch ?? 40),
      };
    default: {
      const schedule = at?.schedule;
      if (schedule === undefined || !('weekly' in schedule)) {
        return { kind: 'scheduleOnly', reason: G.missingReason('', '') };
      }
      const local = fixedTimeClock(schedule.weekly, at?.now ?? Date.now(), at?.timeZone);
      return { kind: 'scheduleOnly', reason: G.missingReason(local.weekday, local.clock) };
    }
  }
}
