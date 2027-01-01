import type { api } from '@skating/convex/api';
import {
  type CronSchedule,
  PEOPLE_CLERK_RETRY_MS,
  PEOPLE_COUNTS,
  PEOPLE_DRIFT_KEYS,
  type PeopleJob,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { clock, fixedTimeClock } from '../../shell/timeWords';
import { dayClock, dayWords, shortWhen } from '../crons/cronFormat';
import type {
  FamilyAction,
  FamilyCronContext,
  FamilyCronState,
  FamilyStatView,
} from '../family/familyModel';
import { totalWords } from '../family/familyModel';
import * as F from '../family/familyWords';
import type { HealthCronView } from '../machineryTypes';
import { errorClassLine } from '../words/machineryWords';
import * as P from './peopleWords';

/**
 * **Machinery › People's model** (B01-8i, board 6.13): what the page says about its five crons beyond
 * the scaffold's own — a row's sub-line, the detail's stats, the head's five numbers, the people a
 * reset named, the parked resets, the Clerk check's tally and its trouble (the retry ladder), and what
 * the rows drift found. Pure: no clock of its own, no read.
 *
 * Every count is the reads'; one a read stopped short on reads *N+*, a total a day of which wasn't
 * counted reads *at least N*, and a count no read gave is drawn *—*, never zero. People are named
 * only on the suspension resets; the Clerk check and the rows drift are counts only.
 */

/** `machineryPeople.facts`, as the server types it. */
export type PeopleFactsRead = FunctionReturnType<typeof api.machineryPeople.facts>;
/** `machineryPeople.resets`, as the server types it. */
export type PeopleResetsRead = FunctionReturnType<typeof api.machineryPeople.resets>;
/** `machineryPeople.parked`, as the server types it. */
export type PeopleParkedRead = FunctionReturnType<typeof api.machineryPeople.parked>;
type ClerkUnfinished = NonNullable<PeopleFactsRead['clerk']['unfinished']>;
type ClerkRun = NonNullable<PeopleFactsRead['clerk']['lastRun']>;
type CappedCount = { n: number; capped: boolean };

export const RESET_JOB = 'reset lapsed suspensions' satisfies PeopleJob;
export const RETRY_JOB = 'retry parked suspension resets' satisfies PeopleJob;
export const DRIFT_JOB = 'repair people rows drift' satisfies PeopleJob;
export const CLERK_JOB = 'reconcile clerk ban locks' satisfies PeopleJob;
export const METHODS_JOB = 'refresh sign-in methods' satisfies PeopleJob;

/**
 * One of the family's own crons from the console's Health summary: when it runs, what it holds (its
 * parked count as Health counted it, a floor where Health's read stopped: *20+*).
 */
export type SummaryCron = { schedule: CronSchedule; parked: CappedCount };

/** What the page's own reads hold (each `undefined` while it isn't in, or failed: its toast said). */
export type PeopleReads = {
  facts: PeopleFactsRead | undefined;
  resets: PeopleResetsRead | undefined;
  parked: PeopleParkedRead | undefined;
  /** The daily retry's schedule, and the sweep's parked count, from the Health summary. */
  retry: SummaryCron | null;
  sweep: SummaryCron | null;
};

/** A family cron from the summary's crons, or `null` when it doesn't carry it. */
export function summaryCronOf(
  crons: readonly HealthCronView[] | undefined,
  job: PeopleJob,
): SummaryCron | null {
  const cron = crons?.find((c) => c.job === job);
  return cron === undefined
    ? null
    : { schedule: cron.schedule, parked: { n: cron.facts.parked, capped: cron.capped } };
}

/** A daily cron's time on the viewer's clock (*05:50*), or `null` for a schedule with no one time. */
export function dailyClockOf(
  schedule: CronSchedule | undefined,
  now: number,
  timeZone?: string,
): string | null {
  if (schedule === undefined || !('daily' in schedule)) return null;
  return fixedTimeClock(schedule.daily, now, timeZone).clock;
}

const fig = (n: number) => n.toLocaleString('en-US');

/** A count a read may have stopped short on: *50+*. */
export const cappedWords = (c: CappedCount) => `${fig(c.n)}${c.capped ? '+' : ''}`;

// ── Each cron's counts ──────────────────────────────────────────────────────────────────────────

/** The count a row's bars and its *Last 30 days* draw: the people reset, the rows drifted, repairs, updates. */
export const BAR_COUNT: Readonly<Record<PeopleJob, string>> = {
  [RESET_JOB]: 'reset',
  [RETRY_JOB]: 'reset',
  [DRIFT_JOB]: 'drifted',
  [CLERK_JOB]: 'repaired',
  [METHODS_JOB]: 'updated',
};

/** Each cron's runs table: the counts worth a column, in the board's order. */
export const RUN_COLUMNS: Readonly<Record<PeopleJob, readonly string[]>> = {
  [RESET_JOB]: ['reset', 'failed', 'parked', 'skipped'],
  [RETRY_JOB]: ['tried', 'reset', 'failed', 'skipped'],
  [DRIFT_JOB]: ['checked', 'drifted', 'failed'],
  [CLERK_JOB]: ['steps', 'repaired', 'clerkReads'],
  [METHODS_JOB]: ['checked', 'updated', 'clerkReads'],
};

/** A cron's run columns, each a key its report has, in this page's words. */
export function runColumnsOf(job: PeopleJob): { key: string; label: string }[] {
  const keys = PEOPLE_COUNTS[job].keys as readonly string[];
  return RUN_COLUMNS[job]
    .filter((k) => keys.includes(k))
    .map((key) => ({ key, label: P.COUNT_LABEL[key] ?? key }));
}

/** The week's count of a key as words, or `null` when the day reads aren't in. */
function weekOf(
  at: Pick<FamilyCronContext, 'week' | 'counted'>,
  key: string,
  some: (n: string) => string,
  none: string,
): string | null {
  if (!at.counted) return null;
  const n = at.week.counts[key] ?? 0;
  if (n === 0) return at.week.floor ? null : none;
  return some(totalWords(n, at.week.floor));
}

/**
 * **A row's sub-line** (after its schedule and any trouble): the sweep its week's resets, the daily
 * retry what is parked, the drift repair its week's drifted rows, the Clerk check its week's repairs
 * or *in step*, the sign-in methods its week's updates. `null` when nothing is known.
 */
export function subLineOf(
  job: PeopleJob,
  at: Pick<FamilyCronContext, 'week' | 'counted'>,
  reads: Pick<PeopleReads, 'sweep'>,
): string | null {
  switch (job) {
    case RESET_JOB:
      return weekOf(at, 'reset', P.resetThisWeek, P.NONE_RESET_THIS_WEEK);
    case RETRY_JOB: {
      const parked = reads.sweep?.parked;
      if (parked === undefined) return null;
      return parked.n > 0 ? P.parkedSub(cappedWords(parked)) : P.NOTHING_PARKED;
    }
    case DRIFT_JOB:
      return weekOf(at, 'drifted', P.driftedThisWeek, P.NONE_DRIFTED_THIS_WEEK);
    case METHODS_JOB:
      return weekOf(at, 'updated', P.updatedThisWeek, P.NONE_UPDATED_THIS_WEEK);
    default:
      return weekOf(at, 'repaired', P.repairedThisWeek, P.IN_STEP_SUB);
  }
}

// ── The bar ─────────────────────────────────────────────────────────────────────────────────────

/**
 * **Each cron's bar**: Health's *Retry parked now* (the daily retry's press, audited) on the daily
 * retry, and on the sweep while it holds parked work; every other bar *Runs on schedule only* with its
 * reason. Health's gate draws the press off, *Nothing is parked right now*, when nothing is; the
 * server's half-hour rule is its refusal, a toast.
 */
export function actionOf(
  job: PeopleJob,
  at: Pick<FamilyCronContext, 'schedule' | 'now' | 'timeZone' | 'cron'> | undefined,
  reads: Pick<PeopleReads, 'retry'>,
): FamilyAction {
  const clockOf = (schedule: CronSchedule | undefined) =>
    at === undefined ? null : dailyClockOf(schedule, at.now, at.timeZone);
  const retryClock = clockOf(reads.retry?.schedule);
  const parked = at?.cron.facts.parked ?? 0;
  if (job === RETRY_JOB || (job === RESET_JOB && parked > 0)) {
    return {
      kind: 'runNow',
      job: RETRY_JOB,
      label: P.RETRY_LABEL,
      noun: P.RETRY_NOUN,
      what: P.retryWhat(retryClock),
    };
  }
  const ownClock = job === CLERK_JOB || job === METHODS_JOB ? clockOf(at?.schedule) : null;
  return { kind: 'scheduleOnly', reason: P.scheduleOnlyReason(ownClock, retryClock)[job] };
}

// ── The detail's stats ──────────────────────────────────────────────────────────────────────────

/** The oldest parked reset's parking, or `null` with none listed. */
function oldestParkedAt(parked: PeopleParkedRead | undefined): number | null {
  const times = parked?.people.map((p) => p.parkedAt) ?? [];
  return times.length === 0 ? null : Math.min(...times);
}

/** *Parked*: the people out of tries, red, since the oldest one parked. */
function parkedStat(
  parked: PeopleParkedRead | undefined,
  now: number,
  timeZone?: string,
): FamilyStatView | null {
  if (parked === undefined || parked.count.n === 0) return null;
  const oldest = oldestParkedAt(parked);
  return {
    key: 'parked',
    label: P.STAT_PARKED,
    value: cappedWords(parked.count),
    unit: P.peopleUnit(parked.count.n, parked.count.capped),
    tone: 'bad',
    ...(oldest !== null && { sub: P.outOfTriesSince(dayWords(oldest, now, timeZone)) }),
  };
}

/**
 * **The detail's stats beyond the scaffold's three**: the sweep's *Next to lapse* (or its *Parked*
 * while it holds any), the retry's *Parked*, the drift repair's backlog and failing refreshes, and the
 * Clerk check's requests to Clerk on its last run. A read not in draws nothing.
 */
export function statsOf(
  job: PeopleJob,
  at: Pick<FamilyCronContext, 'now' | 'timeZone' | 'cron'>,
  reads: Pick<PeopleReads, 'facts' | 'parked'>,
): FamilyStatView[] {
  const { now, timeZone: tz } = at;
  const facts = reads.facts;
  switch (job) {
    case RESET_JOB: {
      const parked = parkedStat(reads.parked, now, tz);
      if (parked !== null) return [parked];
      if (facts === undefined) return [];
      if (facts.nextEndsAt === null) {
        return [
          {
            key: 'nextToLapse',
            label: P.STAT_NEXT_TO_LAPSE,
            value: P.NONE,
            tone: 'dim',
            sub: facts.suspended.n > 0 ? P.NO_END_SET : P.NOBODY_SUSPENDED,
          },
        ];
      }
      return [
        {
          key: 'nextToLapse',
          label: P.STAT_NEXT_TO_LAPSE,
          value: dayWords(facts.nextEndsAt, now, tz),
          sub: P.nextToLapseSub(clock(facts.nextEndsAt, tz), cappedWords(facts.suspended)),
        },
      ];
    }
    case RETRY_JOB: {
      const parked = parkedStat(reads.parked, now, tz);
      return parked === null ? [] : [parked];
    }
    case DRIFT_JOB: {
      if (facts === undefined) return [];
      const out: FamilyStatView[] = [
        {
          key: 'stale',
          label: P.STAT_STALE,
          value: cappedWords(facts.stale),
          unit: P.rowsUnit(facts.stale.n, facts.stale.capped),
          sub: facts.stale.n === 0 ? P.ALL_REFRESHED : P.CATCHING_UP,
        },
      ];
      if (facts.driftFailing.n > 0) {
        out.push({
          key: 'failing',
          label: P.STAT_DRIFT_FAILING,
          value: cappedWords(facts.driftFailing),
          unit: P.rowsUnit(facts.driftFailing.n, facts.driftFailing.capped),
          tone: 'warn',
          sub: P.TRIED_AGAIN_LATER,
        });
      }
      return out;
    }
    case METHODS_JOB:
      return [];
    default: {
      const run = facts?.clerk.lastRun;
      if (run === undefined || run === null || facts?.clerk.unfinished?.scope === 'retrying') {
        return [];
      }
      const asked = run.counts.clerkReads;
      if (asked === undefined) return [];
      const steps = run.counts.steps ?? 1;
      return [
        {
          key: 'clerkReads',
          label: P.STAT_CLERK_READS,
          value: fig(asked),
          unit: P.THIS_RUN,
          sub: P.inSteps(steps),
        },
      ];
    }
  }
}

// ── The head ────────────────────────────────────────────────────────────────────────────────────

/** A head stat (its `key` names its `head-<key>` slot). */
export type Stat = FamilyStatView;

/** The last-30-days total of a key over some of the family's crons, or `null` while not counted. */
function monthTotal(
  crons: readonly Pick<FamilyCronState, 'job' | 'month' | 'counted'>[],
  jobs: readonly PeopleJob[],
  key: string,
): { n: number; floor: boolean } | null {
  const found = jobs.map((j) => crons.find((c) => c.job === j));
  if (found.some((c) => c === undefined || !c.counted)) return null;
  return {
    n: found.reduce((sum, c) => sum + (c?.month.counts[key] ?? 0), 0),
    floor: found.some((c) => c?.month.floor === true),
  };
}

/** The Clerk check's last tick, from its heartbeat; `null` before its first. */
function clerkTickOf(crons: readonly Pick<FamilyCronState, 'job' | 'cron'>[]): number | null {
  const tick = crons.find((c) => c.job === CLERK_JOB)?.cron.inputs.lastTickAt;
  return typeof tick === 'number' && Number.isFinite(tick) ? tick : null;
}

/**
 * **The head's *Clerk locks***: *Checking* (amber) while a Clerk read waits on its retry, *Stopped*
 * (red) once the ladder ran out and the operator was emailed, *Unfinished* (amber) at a limit; else
 * *In step* with when it last checked and what it found: every check that read Clerk is a run (the
 * founder, 2026-12-12), so the tally is there once the check's run is; until then, the time alone.
 */
export function clerkHeadOf(
  facts: PeopleFactsRead | undefined,
  tick: number | null,
  timeZone?: string,
): Stat {
  const base = { key: 'clerk', label: P.HEAD_CLERK };
  if (facts === undefined) return { ...base, value: F.UNKNOWN, tone: 'dim' };
  const u = facts.clerk.unfinished;
  if (u !== null) {
    if (u.scope === 'retrying') {
      return {
        ...base,
        value: P.CHECKING,
        tone: 'warn',
        sub: P.turnedDownAt(clock(u.since, timeZone)),
      };
    }
    if (u.scope === 'stopped') {
      return {
        ...base,
        value: P.STOPPED,
        tone: 'bad',
        sub: P.stoppedEmailed(clock(u.at, timeZone)),
      };
    }
    return {
      ...base,
      value: P.UNFINISHED,
      tone: 'warn',
      sub: u.scope === 'limit' ? P.STOPPED_AT_LIMIT : P.causeLine(u.cause),
    };
  }
  if (tick === null) return { ...base, value: F.NOT_YET, tone: 'dim' };
  const at = clock(tick, timeZone);
  const run = facts.clerk.lastRun;
  const ofTick = run !== null && run.startedAt >= tick - 1_000 ? run : null;
  if (ofTick === null) return { ...base, value: P.IN_STEP, sub: P.checked(at) };
  const repaired = ofTick.counts.repaired ?? 0;
  return {
    ...base,
    value: P.IN_STEP,
    sub:
      repaired > 0
        ? P.repairedSub(at, repaired)
        : P.checkedTally(at, ofTick.counts.convexChecked ?? 0, ofTick.counts.clerkChecked ?? 0),
  };
}

/**
 * **The head's five numbers.** Who is suspended now and whose ends next, and the rows drift's backlog,
 * from `machineryPeople.facts` (`—` while it isn't in); the resets and the drifted rows of the last 30
 * UTC days from the scaffold's day reads (*at least N* where a day wasn't counted); the parked resets
 * from the Health summary (as Health counts them); the Clerk check's state.
 */
export function headStatsOf(
  reads: Pick<PeopleReads, 'facts' | 'retry' | 'sweep'>,
  crons: readonly Pick<FamilyCronState, 'job' | 'month' | 'counted' | 'cron'>[],
  now: number,
  timeZone?: string,
): Stat[] {
  const unknown = (key: string, label: string, sub?: string): Stat => ({
    key,
    label,
    value: F.UNKNOWN,
    tone: 'dim',
    ...(sub !== undefined && { sub }),
  });
  const out: Stat[] = [];
  const facts = reads.facts;
  if (facts === undefined) {
    out.push(unknown('suspended', P.HEAD_SUSPENDED));
  } else {
    const s = facts.suspended;
    out.push({
      key: 'suspended',
      label: P.HEAD_SUSPENDED,
      value: cappedWords(s),
      unit: P.peopleUnit(s.n, s.capped),
      sub:
        facts.nextEndsAt !== null
          ? P.nextEnds(dayWords(facts.nextEndsAt, now, timeZone))
          : s.n > 0
            ? P.NO_END_SET
            : P.NOBODY_SUSPENDED,
    });
  }
  const reset = monthTotal(crons, [RESET_JOB, RETRY_JOB], 'reset');
  out.push(
    reset === null
      ? unknown('reset', P.HEAD_RESET, P.RAN_ITS_COURSE)
      : {
          key: 'reset',
          label: P.HEAD_RESET,
          value: totalWords(reset.n, reset.floor),
          unit: P.peopleUnit(reset.n, reset.floor),
          sub: P.RAN_ITS_COURSE,
        },
  );
  const retryClock = dailyClockOf(reads.retry?.schedule, now, timeZone);
  const parked = reads.sweep?.parked;
  out.push(
    parked === undefined
      ? unknown('parked', P.HEAD_PARKED, P.retriedDailyAt(retryClock))
      : {
          key: 'parked',
          label: P.HEAD_PARKED,
          value: cappedWords(parked),
          unit: P.peopleUnit(parked.n, parked.capped),
          sub: P.retriedDailyAt(retryClock),
          ...(parked.n > 0 && { tone: 'bad' as const }),
        },
  );
  out.push(clerkHeadOf(facts, clerkTickOf(crons), timeZone));
  const drifted = monthTotal(crons, [DRIFT_JOB], 'drifted');
  out.push(
    drifted === null
      ? unknown('drifted', P.HEAD_DRIFTED, P.FOUND_BY_CHECK)
      : {
          key: 'drifted',
          label: P.HEAD_DRIFTED,
          value: totalWords(drifted.n, drifted.floor),
          unit: P.rowsUnit(drifted.n, drifted.floor),
          sub: P.FOUND_BY_CHECK,
        },
  );
  return out;
}

// ── The people the sweep reset ──────────────────────────────────────────────────────────────────

/** A person as a reset's row draws them: named for a viewer who may see people, else *Someone*. */
export type PersonView = {
  userId: string | null;
  name: string | null;
  handle: string | null;
  imageUrl: string | null;
};

/** One row of *Reset this week*. */
export type ResetRowView = PersonView & { key: string; until: string; resetAt: string };

/** *Reset this week*'s rows, newest first: who, when the suspension ended, when it was reset. */
export function resetRowsOf(
  read: PeopleResetsRead,
  now: number,
  timeZone?: string,
): ResetRowView[] {
  return read.people.map((p) => ({
    key: p.key,
    userId: p.userId,
    name: p.name,
    handle: p.handle,
    imageUrl: p.imageUrl,
    until: p.suspendedUntil === null ? P.UNKNOWN_END : dayClock(p.suspendedUntil, now, timeZone),
    resetAt: dayClock(p.resetAt, now, timeZone),
  }));
}

// ── Parked ──────────────────────────────────────────────────────────────────────────────────────

/** One parked reset as the shared table draws it (its person and *Open in People →* the section's). */
export type ParkedPersonView = PersonView & {
  key: string;
  itemSub: string | undefined;
  tries: string;
  error: { line: string; cls: string };
  parkedAt: string;
  retry: { when: string; what?: string };
};

/**
 * **The parked resets' rows**, as the mirrors list them: who, until when they were suspended, their
 * tries (*3 / 3*), the last error in plain words over its class, when it parked, and what the daily
 * retry did — *Not yet*, or when it last tried and failed again.
 */
export function parkedRowsOf(
  read: PeopleParkedRead,
  now: number,
  timeZone?: string,
): ParkedPersonView[] {
  return read.people.map((p) => ({
    key: p.key,
    userId: p.userId,
    name: p.name,
    handle: p.handle,
    imageUrl: p.imageUrl,
    itemSub:
      p.suspendedUntil === null ? undefined : P.until(shortWhen(p.suspendedUntil, now, timeZone)),
    tries: F.triesOf(Math.min(p.tries, read.maxTries), read.maxTries),
    error: { line: errorClassLine(p.errorClass), cls: p.errorClass },
    parkedAt: shortWhen(p.parkedAt, now, timeZone),
    retry:
      p.retriedAt === null
        ? { when: F.NOT_YET_RETRIED }
        : { when: shortWhen(p.retriedAt, now, timeZone), what: F.FAILED_AGAIN },
  }));
}

/**
 * Who the parked note names: the one parked person's first name (masked where drawn), or nobody — a
 * note about several, or about people this viewer may not see, says *They*.
 */
export function parkedNoteNameOf(read: PeopleParkedRead): string | null {
  if (read.people.length !== 1 || read.count.capped) return null;
  const name = read.people[0]?.name?.trim();
  if (name === undefined || name === '') return null;
  return name.split(/\s+/)[0] ?? null;
}

/** The parked lockup: the oldest parked reset, its tries spent, its error over its class. */
export type ParkedLockupView = { title: string; aside: string; message: string; trace: string };

/**
 * An id, shortened as a run's log shortens one (*k3tb…n8w*). The parked lockup's is the parked
 * reset's own (its mirror row's), never the person's: the server keeps that behind `people.read`.
 */
export const shortId = (id: string) => (id.length <= 9 ? id : `${id.slice(0, 4)}…${id.slice(-3)}`);

export function parkedLockupOf(
  read: PeopleParkedRead,
  now: number,
  timeZone?: string,
): ParkedLockupView | null {
  const oldest = [...read.people].sort((a, b) => a.parkedAt - b.parkedAt)[0];
  if (oldest === undefined) return null;
  return {
    title: P.parkedTitle(dayClock(oldest.parkedAt, now, timeZone)),
    aside: P.triesSpent(F.triesOf(Math.min(oldest.tries, read.maxTries), read.maxTries)),
    message: errorClassLine(oldest.errorClass),
    trace: P.resetOf(oldest.errorClass, shortId(oldest.key)),
  };
}

// ── The Clerk check ─────────────────────────────────────────────────────────────────────────────

/** One side of *What it found*. */
export type TallySide = { title: string; rows: { key: string; label: string; n: number }[] };

/** *What it found*: the run's tally both ways, when it was, and what went over the repair limit. */
export type ClerkTallyView = { at: number; banned: TallySide; locked: TallySide; overCap: number };

/** The Clerk check's tally from its last kept run, or `null` with none kept. */
export function clerkTallyOf(run: ClerkRun | null): ClerkTallyView | null {
  if (run === null) return null;
  const side = (title: string, keys: readonly string[]): TallySide => ({
    title,
    rows: keys.map((key) => ({ key, label: P.TALLY_LABEL[key] ?? key, n: run.counts[key] ?? 0 })),
  });
  return {
    at: run.startedAt,
    banned: side(P.BANNED_HERE, P.BANNED_KEYS),
    locked: side(P.LOCKED_THERE, P.LOCKED_KEYS),
    overCap: run.counts.overCap ?? 0,
  };
}

/** A step of the retry ladder: turned down, waiting now, or not reached. */
export type LadderStep = {
  key: string;
  tone: 'fail' | 'now' | 'skip';
  title: string;
  sub: string;
};

/**
 * **The retry ladder** while a Clerk read waits on a retry (the sync's 30 s, 5 min, 30 min, then the
 * operator's mail): the retries before this one turned down, this one waiting with its time, the rest
 * not reached.
 */
export function ladderOf(u: ClerkUnfinished, timeZone?: string): LadderStep[] {
  const steps: LadderStep[] = PEOPLE_CLERK_RETRY_MS.map((ms, i) => {
    const title = P.ladderAfter(ms);
    if (i < u.tries - 1)
      return {
        key: `r${i}`,
        tone: 'fail',
        title: `${title} · ${P.TURNED_DOWN}`,
        sub: P.causeLine(u.cause),
      };
    if (i === u.tries - 1) {
      return {
        key: `r${i}`,
        tone: 'now',
        title: `${title} · ${P.WAITING}`,
        sub: u.retryAt === null ? P.TRYING_AGAIN : P.triesAt(clock(u.retryAt, timeZone)),
      };
    }
    return { key: `r${i}`, tone: 'skip', title, sub: P.NOT_REACHED };
  });
  steps.push({ key: 'mail', tone: 'skip', title: P.THEN_EMAILED, sub: P.NOT_REACHED });
  return steps;
}

/** The Clerk check's trouble, as its lockup draws it: amber while it retries or at a limit, red stopped. */
export type ClerkTroubleView = {
  tone: 'warn' | 'bad';
  title: string;
  aside: string;
  message: string;
  trace: string | null;
  note: string;
  ladder: LadderStep[] | null;
};

export function clerkTroubleOf(
  u: ClerkUnfinished | null,
  now: number,
  timeZone?: string,
): ClerkTroubleView | null {
  if (u === null) return null;
  if (u.scope === 'retrying') {
    return {
      tone: 'warn',
      title: P.turnedDownTitle(dayClock(u.since, now, timeZone)),
      aside: u.retryAt === null ? P.TRYING_AGAIN : P.tryingAgainAt(clock(u.retryAt, timeZone)),
      message: P.causeLine(u.cause),
      trace: P.SAME_PLACE,
      note: P.HALF_READ,
      ladder: ladderOf(u, timeZone),
    };
  }
  if (u.scope === 'stopped') {
    return {
      tone: 'bad',
      title: P.stoppedTitle(dayClock(u.at, now, timeZone)),
      aside: P.YOU_WERE_EMAILED,
      message: P.causeLine(u.cause),
      // Only the waits it reached: a check stopped on its second try waited once.
      trace:
        u.tries > 1
          ? P.triedAgainAfter(PEOPLE_CLERK_RETRY_MS.slice(0, u.tries - 1).map(P.waitWords))
          : null,
      note: P.STARTS_OVER,
      ladder: null,
    };
  }
  // A row from before scopes: unfinished, as the head says, and nothing more claimed.
  if (u.scope === null) {
    return {
      tone: 'warn',
      title: P.unfinishedTitle(dayClock(u.at, now, timeZone)),
      aside: P.UNTIL_A_RUN_FINISHES,
      message: P.causeLine(u.cause),
      trace: null,
      note: P.LIMIT_NOTE,
      ladder: null,
    };
  }
  return {
    tone: 'warn',
    title: P.limitTitle(dayClock(u.at, now, timeZone)),
    aside: P.LIMIT_ASIDE,
    message: P.causeLine(u.cause),
    trace: null,
    note: P.LIMIT_NOTE,
    ladder: null,
  };
}

// ── The rows drift ──────────────────────────────────────────────────────────────────────────────

/** *What had drifted* over the last 30 UTC days, one row a kind; `null` while the days aren't in. */
export function driftKindsOf(
  at: Pick<FamilyCronContext, 'month' | 'counted'>,
): { floor: boolean; rows: { key: string; label: string; n: number }[] } | null {
  if (!at.counted) return null;
  return {
    floor: at.month.floor,
    rows: PEOPLE_DRIFT_KEYS.map((key) => ({
      key,
      label: P.DRIFT_KIND[key],
      n: at.month.counts[key] ?? 0,
    })),
  };
}
