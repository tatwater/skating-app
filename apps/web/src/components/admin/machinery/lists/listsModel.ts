import type { api } from '@skating/convex/api';
import {
  CORPUS_DRIFT_KEYS,
  type CronSchedule,
  FAMILY_TOTAL_DAYS,
  LISTS_COUNTS,
  type ListsJob,
  SEASON_START_MONTH,
  seasonOf,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';
import { clock, fixedTimeClock, nextOccurrence, utcWeekday } from '../../shell/timeWords';
import { dayWords, shortWhen } from '../crons/cronFormat';
import { sparseQuiet } from '../crons/cronModel';
import type { FamilyCronContext, FamilyCronState, FamilyStatView } from '../family/familyModel';
import { nextWords, totalWords } from '../family/familyModel';
import * as F from '../family/familyWords';
import type { HealthCronView } from '../machineryTypes';
import { errorClassLine } from '../words/machineryWords';
import * as L from './listsWords';

/**
 * **Machinery › Lists's model** (B01-8i, board 6.12): what the page says about its five crons beyond
 * the scaffold's own — a row's sub-line, the detail's stats, the head's five numbers, the parked
 * bodies, what the Corpus tasks drift found, the busy drain's progress, the season turn's idle and
 * July words. Pure: no clock of its own, no read.
 *
 * Every count is the reads'; one a read stopped short on reads *N+*, a total a day of which wasn't
 * counted reads *at least N*, and a count no read gave is left out or drawn *—*, never zero.
 */

/** `machineryLists.head`, as the server types it. */
export type ListsHeadRead = FunctionReturnType<typeof api.machineryLists.head>;
/** `machineryLists.parked`, as the server types it. */
export type ListsParkedRead = FunctionReturnType<typeof api.machineryLists.parked>;
type CappedCount = { count: number; capped: boolean };

/** *Retry parked recurring work*, from the console's one Health summary: when it runs. */
export type DailyRetry = { schedule: CronSchedule; lastTickAt: number | null };

/** What the page's own reads hold (each `undefined` while it isn't in, or failed: its toast said). */
export type ListsReads = {
  head: ListsHeadRead | undefined;
  parked: ListsParkedRead | undefined;
  dailyRetry: DailyRetry | null;
};

/** The daily retry's cron, by its registry name. */
export const DAILY_RETRY_JOB = 'retry parked recurring work';

/** The daily retry from the summary's crons, or `null` when the summary doesn't carry it. */
export function dailyRetryOf(crons: readonly HealthCronView[] | undefined): DailyRetry | null {
  const cron = crons?.find((c) => c.job === DAILY_RETRY_JOB);
  if (cron === undefined) return null;
  const tick = cron.inputs.lastTickAt;
  return {
    schedule: cron.schedule,
    lastTickAt: typeof tick === 'number' && Number.isFinite(tick) ? tick : null,
  };
}

/** The daily retry's time on the viewer's clock (*05:50*), or `null` for a schedule with no one time. */
export function dailyRetryClock(
  retry: DailyRetry | null,
  now: number,
  timeZone?: string,
): string | null {
  if (retry === null || !('daily' in retry.schedule)) return null;
  return fixedTimeClock(retry.schedule.daily, now, timeZone).clock;
}

/** Its next run (*tomorrow 05:50*), or `null`. */
export function dailyRetryNext(
  retry: DailyRetry | null,
  now: number,
  timeZone?: string,
): string | null {
  if (retry === null || !('daily' in retry.schedule)) return null;
  return nextWords(nextOccurrence(retry.schedule.daily, now), now, timeZone);
}

// ── Each cron's counts ──────────────────────────────────────────────────────────────────────────

/**
 * The count a row's bars and its *Last 30 days* draw: what it refreshed (the drain, the season
 * turn), what it fixed (the three drift repairs — a fix is a row that changed, the founder's ruling).
 */
export const BAR_COUNT: Readonly<Record<ListsJob, string>> = {
  'drain the bodies library queue': 'refreshed',
  'turn the bodies library season': 'refreshed',
  'repair bodies library drift': 'fixed',
  'repair inbox items drift': 'fixed',
  'repair corpus tasks drift': 'fixed',
};

/** Each cron's runs table: the counts worth a column, in the board's order. */
export const RUN_COLUMNS: Readonly<Record<ListsJob, readonly string[]>> = {
  'drain the bodies library queue': ['refreshed', 'failed', 'waiting'],
  'turn the bodies library season': ['refreshed', 'failed', 'closed'],
  'repair bodies library drift': ['checked', 'fixed', 'skipped', 'failed'],
  'repair inbox items drift': ['checked', 'decidedChecked', 'fixed', 'failed'],
  'repair corpus tasks drift': ['checked', 'lapped', 'fixed', 'failed'],
};

/** A cron's run columns, each a key its report has, in this page's words. */
export function runColumnsOf(job: ListsJob): { key: string; label: string }[] {
  const keys = LISTS_COUNTS[job].keys as readonly string[];
  return RUN_COLUMNS[job]
    .filter((k) => keys.includes(k))
    .map((key) => ({ key, label: L.COUNT_LABEL[key] ?? key }));
}

/** A count a read may have stopped short on: *500+*. */
export const cappedWords = (c: CappedCount) =>
  `${c.count.toLocaleString('en-US')}${c.capped ? '+' : ''}`;

const fig = (n: number) => n.toLocaleString('en-US');

/** Whether `now` falls in July by the season's own clock (UTC: the season turns 1 July UTC). */
export function inJuly(now: number): boolean {
  return new Date(now).getUTCMonth() === SEASON_START_MONTH - 1;
}

/** The next season's first day, 1 July UTC. */
export function nextTurnAt(now: number): number {
  return Date.UTC(seasonOf(now) + 1, SEASON_START_MONTH - 1, 1);
}

/** The week's count of a drift repair's fixes, as words; `null` when the day reads aren't in. */
function weekFixed(at: Pick<FamilyCronContext, 'week' | 'counted'>): string | null {
  if (!at.counted) return null;
  const n = at.week.counts.fixed ?? 0;
  if (n === 0) return at.week.floor ? null : L.NONE_FOUND_THIS_WEEK;
  return L.fixedThisWeek(totalWords(n, at.week.floor));
}

/**
 * **A row's sub-line** (after its schedule and any trouble): the drain what waits (*282 waiting*,
 * *nothing queued*), the season turn *idle until 1 July* outside July, a drift repair its week's
 * fixes; a sparse cron whose last tick was quiet says its quiet ticks are kept hourly, as
 * Notifications' flush does. `null` when nothing is known.
 */
export function subLineOf(
  job: ListsJob,
  at: Pick<FamilyCronContext, 'cron' | 'week' | 'counted' | 'now'>,
  reads: Pick<ListsReads, 'head'>,
): string | null {
  let main: string | null;
  switch (job) {
    case 'drain the bodies library queue': {
      const waiting = reads.head?.queue.waiting;
      main =
        waiting === undefined
          ? null
          : waiting.count > 0
            ? L.waitingSub(cappedWords(waiting))
            : L.NOTHING_QUEUED;
      break;
    }
    case 'turn the bodies library season':
      main = inJuly(at.now) ? L.TURNING_NOW : L.IDLE_UNTIL_JULY;
      break;
    default:
      main = weekFixed(at);
  }
  // The console's one rule for a quiet sparse tick (the cron card's and the scaffold's).
  if (!sparseQuiet(at.cron, at.now)) return main;
  return main === null ? L.QUIET_HOURLY : `${main} · ${L.QUIET_HOURLY}`;
}

// ── The busy drain ──────────────────────────────────────────────────────────────────────────────

/**
 * A spell still going: its newest run no older than this **by the answer's own clock**. The page's
 * clock runs ahead of it (the read clock is floored to ten minutes, and the paced read rests ten
 * more), so the browser's would drop a draining spell mid-drain.
 */
const SPELL_LIVE_MS = 10 * 60_000;

/** The drain's progress while bodies wait: what this spell refreshed of it and what is left. */
export type DrainProgress = {
  done: number;
  total: number;
  /** The spell's sums stopped at the read's bound, or the queue at its cap: a floor. */
  floor: boolean;
  /** `done / total`, in `[0, 100]`; `null` when what waits is past its count's cap (no true total). */
  percent: number | null;
  words: string;
};

/**
 * **The busy drain's progress**: bodies wait, and the drain's newest spell is still going — what it
 * refreshed, of that and what waits. `null` while nothing waits or no spell is live.
 */
export function drainProgressOf(head: ListsHeadRead | undefined): DrainProgress | null {
  if (head === undefined) return null;
  const waiting = head.queue.waiting;
  const spell = head.drainSpell;
  if (waiting.count === 0 || spell === null || head.answeredAt - spell.lastAt > SPELL_LIVE_MS)
    return null;
  const done = spell.refreshed;
  const total = done + waiting.count;
  const floor = spell.capped || waiting.capped;
  const words = floor
    ? L.progressFloor(fig(done), `${fig(total)}+`)
    : L.progressWords(fig(done), fig(total));
  // Past the queue's cap the total is a floor and any fraction of it overstates: no meter's fill.
  const percent = waiting.capped ? null : total === 0 ? 0 : (100 * done) / total;
  return { done, total, floor, percent, words };
}

/**
 * Minutes the queue takes at ten a minute, in words (*About 29 minutes left*); past the count's
 * cap (500, so under an hour of it) *At least 50 minutes left*.
 */
export function minutesLeftWords(waiting: CappedCount): string {
  const minutes = Math.ceil(waiting.count / 10);
  const n = minutes === 1 ? '1 minute' : `${minutes} minutes`;
  return waiting.capped ? L.minutesLeftFloor(n) : L.minutesLeft(n);
}

// ── The detail's own stats ──────────────────────────────────────────────────────────────────────

type Stat = FamilyStatView;

/** The library lap's stat value: the row read longest ago, as a lap (*3½ days*), or `null`. */
export function libraryLapOf(head: ListsHeadRead, now: number): string | null {
  const oldest = head.library.oldestRefreshedAt;
  return oldest === null ? null : L.lapDaysWords(Math.max(0, now - oldest));
}

/** The Corpus tasks lap as a stat (value, unit, sub). */
export function corpusLapStat(
  key: string,
  label: string,
  head: ListsHeadRead,
  now: number,
  timeZone?: string,
): Stat {
  const lap = head.corpusLap;
  if (lap === null) return { key, label, value: L.NOT_STARTED, tone: 'dim', sub: L.LAP_SUB };
  if (lap.done) return { key, label, value: L.LAP_DONE, sub: L.LAP_DONE_SUB };
  return {
    key,
    label,
    value: L.PART_OF(lap.part, lap.parts),
    unit: L.PARTS,
    sub: L.lapBegan(dayWords(lap.startedAt, now, timeZone)),
  };
}

/**
 * **The detail's stats beyond the scaffold's**:
 *
 * - the drain: *Waiting* (the oldest queued under it); while busy *Pace* and *Refreshed* this drain;
 *   with bodies parked, *Parked* in red (out of tries since the oldest) and the *Daily retry*'s next
 *   run; otherwise *Last busy* (the newest spell: when, and what it refreshed).
 * - the season turn: *Last turned* (its last run, the only kind it records when it changes rows) and
 *   *Next turn* (1 July, a named UTC day); in July, what it re-counted and closed this July instead.
 * - the library drift: its *Lap*; the Corpus tasks drift: its *Lap*.
 * - the two walks that retry their own failures: *Still failing* in amber.
 */
export function statsOf(
  job: ListsJob,
  at: Pick<FamilyCronContext, 'cron' | 'month' | 'counted' | 'now' | 'timeZone' | 'failingSince'> &
    Partial<Pick<FamilyCronContext, 'verdict'>>,
  reads: ListsReads,
): Stat[] {
  const { now, timeZone: tz } = at;
  const head = reads.head;
  const out: Stat[] = [];
  switch (job) {
    case 'drain the bodies library queue': {
      if (head === undefined) break;
      const { waiting, parked, oldestQueuedAt } = head.queue;
      out.push({
        key: 'waiting',
        label: L.STAT_WAITING,
        value: cappedWords(waiting),
        unit: L.bodiesUnit(waiting.count, waiting.capped),
        sub:
          oldestQueuedAt === null
            ? capitalized(L.NOTHING_QUEUED)
            : L.queuedAt(shortWhen(oldestQueuedAt, now, tz)),
      });
      const progress = drainProgressOf(head);
      if (progress !== null) {
        out.push({
          key: 'pace',
          label: L.STAT_PACE,
          value: L.TEN,
          unit: L.A_MINUTE,
          sub: minutesLeftWords(waiting),
        });
        const failed = head.drainSpell?.failed ?? 0;
        // The spell's sums stop at its newest hour of runs: past it, a floor of that hour's.
        const short = head.drainSpell?.capped === true;
        out.push({
          key: 'failed',
          label: L.STAT_FAILED,
          value: short && failed > 0 ? `${fig(failed)}+` : fig(failed),
          unit: L.bodiesUnit(failed, short && failed > 0),
          sub: short
            ? failed === 0
              ? L.NONE_IN_ITS_LAST_HOUR
              : L.inItsLastHour(fig(failed))
            : failed === 0
              ? L.NONE_THIS_DRAIN
              : L.thisDrain(fig(failed)),
          ...(failed > 0 && { tone: 'warn' as const }),
        });
      }
      if (parked.count > 0) {
        const oldest = reads.parked?.rows[0];
        // A body the daily retry tried is re-stamped: its row reads Earlier, and so does this.
        const since =
          oldest === undefined
            ? undefined
            : oldest.dailyTries > 0
              ? L.outOfTriesEarlier(dayWords(oldest.parkedAt, now, tz))
              : L.outOfTriesSince(dayWords(oldest.parkedAt, now, tz));
        out.push({
          key: 'parked',
          label: L.STAT_PARKED,
          value: cappedWords(parked),
          unit: L.bodiesUnit(parked.count, parked.capped),
          tone: 'bad',
          ...(since !== undefined && { sub: since }),
        });
        const next = dailyRetryNext(reads.dailyRetry, now, tz);
        out.push({
          key: 'dailyRetry',
          label: L.STAT_DAILY_RETRY,
          value: next === null ? F.UNKNOWN : L.dailyRetryNext(next),
          sub: L.WITH_THE_OTHER_PARKED,
          ...(next === null && { tone: 'dim' as const }),
        });
      }
      const spell = head.drainSpell;
      if (progress === null && spell !== null) {
        out.push({
          key: 'lastBusy',
          label: L.STAT_LAST_BUSY,
          value: clock(spell.lastAt, tz),
          sub: L.lastBusySub(
            dayWords(spell.lastAt, now, tz),
            spell.capped ? F.atLeast(fig(spell.refreshed)) : fig(spell.refreshed),
          ),
        });
      }
      break;
    }
    case 'turn the bodies library season': {
      if (inJuly(now)) {
        if (at.counted) {
          // The 30-day totals miss 1 July once July's 31st is in: then this July's are floors.
          const floor = at.month.floor || new Date(now).getUTCDate() > FAMILY_TOTAL_DAYS;
          out.push({
            key: 'recounted',
            label: L.STAT_RECOUNTED,
            value: totalWords(at.month.counts.refreshed ?? 0, floor),
            unit: L.BODIES,
            sub: L.TEN_AN_HOUR,
          });
          out.push({
            key: 'closed',
            label: L.STAT_CLOSED,
            value: totalWords(at.month.counts.closed ?? 0, floor),
            unit: L.BODIES,
            sub: L.CLOSED_SUB,
          });
        }
        break;
      }
      const last = at.cron.lastRun;
      out.push(
        last === null
          ? {
              key: 'lastTurned',
              label: L.STAT_LAST_TURNED,
              value: L.NOT_YET,
              tone: 'dim',
              sub: L.FIRST_TURN,
            }
          : {
              key: 'lastTurned',
              label: L.STAT_LAST_TURNED,
              value: dayWords(last.startedAt, now, tz),
              sub: clock(last.startedAt, tz),
            },
      );
      const turn = nextTurnAt(now);
      out.push({
        key: 'nextTurn',
        label: L.STAT_NEXT_TURN,
        value: `${utcWeekday(turn)} 1 July`,
        sub: L.TEN_AN_HOUR,
      });
      break;
    }
    case 'repair bodies library drift': {
      if (head === undefined) break;
      const lap = libraryLapOf(head, now);
      out.push({
        key: 'lap',
        label: L.STAT_LAP,
        value: lap ?? L.NO_ROWS_YET,
        ...(lap !== null ? { unit: L.A_LAP } : { tone: 'dim' as const }),
        sub: L.libraryLapSub(head.library.bodies, at.verdict?.word !== 'notRunHere'),
      });
      break;
    }
    case 'repair corpus tasks drift':
      if (head !== undefined) out.push(corpusLapStat('lap', L.STAT_LAP, head, now, tz));
      break;
    case 'repair inbox items drift':
      break;
  }
  // The two walks that meet their own failures again: amber, never parked (the founder's ruling).
  const failing = at.cron.facts.failing;
  if (
    (job === 'repair inbox items drift' || job === 'repair corpus tasks drift') &&
    failing > 0 &&
    at.cron.facts.failStreak === 0
  ) {
    out.push({
      key: 'failing',
      label: STILL_FAILING,
      value: `${fig(failing)}${at.cron.capped ? '+' : ''}`,
      sub:
        at.failingSince === null
          ? TRIES_NEXT_LAP
          : `${TRIES_NEXT_LAP} · since ${dayWords(at.failingSince, now, tz)}`,
      tone: 'warn',
    });
  }
  return out;
}

const STILL_FAILING = 'Still failing';
const TRIES_NEXT_LAP = 'Tries again next lap';

const capitalized = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ── The head ────────────────────────────────────────────────────────────────────────────────────

/** The drift repairs whose fixes the head's *Drift found* sums, in its sub-line's order on a tie. */
const FOUND_JOBS = {
  inbox: 'repair inbox items drift',
  corpus: 'repair corpus tasks drift',
  library: 'repair bodies library drift',
} as const;

/**
 * **The head's five numbers.** The queue's and the laps' from `machineryLists.head` (`—` while it
 * isn't in); *Drift found* from the scaffold's 30-day totals of the three drift repairs' fixes (*at
 * least N* where a day wasn't counted; `—` while the day reads aren't in).
 */
export function headStatsOf(
  head: ListsHeadRead | undefined,
  crons: readonly (Pick<FamilyCronState, 'job' | 'month' | 'counted'> &
    Partial<Pick<FamilyCronState, 'verdict'>>)[],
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
  if (head === undefined) {
    out.push(unknown('queue', L.HEAD_QUEUE, L.DRAINS_TEN));
    out.push(unknown('parked', L.HEAD_PARKED, L.KEEP_LAST_FACTS));
    out.push(unknown('drift', L.HEAD_DRIFT));
  } else {
    const { waiting, parked } = head.queue;
    out.push({
      key: 'queue',
      label: L.HEAD_QUEUE,
      value: cappedWords(waiting),
      unit: L.bodiesUnit(waiting.count, waiting.capped),
      sub: waiting.count > 0 ? minutesLeftWords(waiting) : L.DRAINS_TEN,
    });
    out.push({
      key: 'parked',
      label: L.HEAD_PARKED,
      value: cappedWords(parked),
      unit: L.bodiesUnit(parked.count, parked.capped),
      sub: L.KEEP_LAST_FACTS,
      ...(parked.count > 0 && { tone: 'bad' as const }),
    });
    const lap = libraryLapOf(head, now);
    out.push({
      key: 'drift',
      label: L.HEAD_DRIFT,
      value: lap ?? L.NO_ROWS_YET,
      ...(lap !== null ? { unit: L.A_LAP } : { tone: 'dim' as const }),
      sub: L.libraryLapSub(
        head.library.bodies,
        crons.find((c) => c.job === 'repair bodies library drift')?.verdict?.word !== 'notRunHere',
      ),
    });
  }
  const found = Object.entries(FOUND_JOBS).map(([k, job]) => {
    const c = crons.find((s) => s.job === job);
    return { k, c };
  });
  if (found.some(({ c }) => c === undefined || !c.counted)) {
    out.push(unknown('found', L.HEAD_FOUND));
  } else {
    const floor = found.some(({ c }) => c?.month.floor === true);
    // Biggest first, the board's order on a tie (*3 Corpus tasks · 1 Inbox item · 0 library*).
    const parts = found
      .map(({ k, c }) => ({ kind: k as keyof typeof FOUND_JOBS, n: c?.month.counts.fixed ?? 0 }))
      .sort((a, b) => b.n - a.n);
    const total = parts.reduce((sum, p) => sum + p.n, 0);
    const words = (x: number) => (floor ? F.atLeast(fig(x)) : fig(x));
    out.push({
      key: 'found',
      label: L.HEAD_FOUND,
      value: totalWords(total, floor),
      unit: total === 1 && !floor ? L.ROW : L.ROWS,
      sub: L.foundSub(parts.map((p) => ({ kind: p.kind, n: words(p.n) }))),
    });
  }
  out.push(
    head === undefined
      ? unknown('lap', L.HEAD_LAP, L.LAP_SUB)
      : corpusLapStat('lap', L.HEAD_LAP, head, now, timeZone),
  );
  return out;
}

// ── Parked bodies ───────────────────────────────────────────────────────────────────────────────

/** One parked body as the shared table draws it (its *Open in Body →* the route's). */
export type ParkedBodyView = {
  key: string;
  id: string;
  item: string;
  itemSub: string;
  tries: string;
  error: { line: string; cls: string } | null;
  parkedAt: string;
  retry: { when: string; what?: string };
};

/**
 * **The parked table's note**: what a parked body is skipped by and what frees it, led by *The first
 * N parked* when the list is shorter than the count (the read stops before a body's library row it
 * has no room for, so the count, the queue's own, can be more than the rows it names).
 */
export function parkedNoteOf(shown: number, count: { count: number }): string {
  return shown < count.count ? `${L.parkedFirst(shown)} ${L.PARKED_NOTE}` : L.PARKED_NOTE;
}

/**
 * **The parked bodies' rows**, oldest first: a body's name from its library row (*Not listed yet*
 * for one with none — its document is never read on this page), when its rows are from, its tries
 * of the drain's (*3 / 3*), its last error in plain words over its class, when it parked, and what
 * the daily retry did: *Not yet*, or when it last failed again — the retry re-stamps a body it
 * tried, so for one it has tried, when it first parked is *Earlier*.
 */
export function parkedRowsOf(
  read: ListsParkedRead,
  now: number,
  timeZone?: string,
): ParkedBodyView[] {
  return read.rows.map((r) => {
    const retried = r.dailyTries > 0;
    return {
      key: r.waterBodyId,
      id: r.waterBodyId,
      item: r.name ?? L.NOT_LISTED_YET,
      // Once the drift repair refreshed its rows past its parking, the time is only a bound.
      itemSub:
        r.rowsFrom === null
          ? L.NO_ROWS_FOR_IT
          : (r.rowsBefore ? L.rowsFromBefore : L.rowsFrom)(dayWords(r.rowsFrom, now, timeZone)),
      tries: F.triesOf(Math.min(r.attempts, read.maxTries), read.maxTries),
      error:
        r.lastErrorClass === null
          ? null
          : { line: errorClassLine(r.lastErrorClass), cls: r.lastErrorClass },
      parkedAt: retried ? L.EARLIER : shortWhen(r.parkedAt, now, timeZone),
      retry: retried
        ? { when: shortWhen(r.parkedAt, now, timeZone), what: F.FAILED_AGAIN }
        : { when: F.NOT_YET_RETRIED },
    };
  });
}

// ── What was out of step ────────────────────────────────────────────────────────────────────────

/** The Corpus tasks drift's newest finds, one row a kind, in the board's order. */
export function outOfStepOf(
  head: ListsHeadRead | undefined,
): { at: number; rows: { key: string; label: string; n: number }[] } | null {
  const drift = head?.corpusDrift;
  if (drift === undefined || drift === null) return null;
  return {
    at: drift.at,
    rows: CORPUS_DRIFT_KEYS.map((key) => ({
      key,
      label: L.DRIFT_KIND[key] ?? key,
      n: drift.counts[key] ?? 0,
    })),
  };
}

/** The tick strip's range: the six hours to `to`. */
export const SIX_HOURS_MS = 6 * 3_600_000;
