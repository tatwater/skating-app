/**
 * **Machinery › Rollovers' pure rules** (B01-8h-2, D409–D419): the two once-a-year jobs
 * that carry the corpus from one season into the next, their windows, the countdown to the next one,
 * the standing walk's record (its live beat, the going-dormant list it keeps in pages), and the words
 * the page's two presses refuse with.
 *
 * - **Corpus standing** (*demote inactive bodies at the rollover*, `standing.ts`): 1–14 July UTC;
 *   every active body nobody used in `INACTIVE_SEASONS` seasons goes dormant — reversible, nothing
 *   deleted (D48). Its run is an `importRuns` row (`standing_rollover`), listed on Machinery › Corpus.
 * - **Hazard recurrence** (*recompute hazard recurrence at the rollover*): 1–7 July UTC
 *   (`corpusPass.rolloverWindow`); since B01-7d the compute half of the Pre-Season Pass, whose
 *   patterns and decisions Corpus owns (the founder's V3 (a)). Its run is a chained `cronRuns` row.
 *
 * **Everything is UTC**, as the season is (`season.ts`). Nothing here reads the machine's clock or
 * its time zone: every answer is a function of an instant, so the day math stays apart from what a
 * page says about it (a console-wide move to the viewer's own day changes the words, not this).
 *
 * A rollover is about records, never conditions (D3): *dormant* is a body's standing on the map, and
 * nothing here says anything about a lake's ice.
 */

import { ROLLOVER_WINDOW_DAYS } from './corpusPass';
import { type Season, seasonOf, seasonStartMs } from './season';

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

// ── The jobs ──────────────────────────────────────────────────────────────────────────────────────

/** The recurrence rollover's registered name (`corpusPasses.ROLLOVER_JOB`, a test holds it equal). */
export const ROLLOVER_RECURRENCE_JOB = 'recompute hazard recurrence at the rollover';
/** The standing rollover's registered name (`cronJobs.ts`). */
export const ROLLOVER_STANDING_JOB = 'demote inactive bodies at the rollover';

/** The family's two crons, in the board's order (standing first). */
export const ROLLOVER_JOBS = [ROLLOVER_STANDING_JOB, ROLLOVER_RECURRENCE_JOB] as const;
export type RolloverJob = (typeof ROLLOVER_JOBS)[number];

/** The page's short key for each job (`?job=` keeps the registry name; these key words and parts). */
export const ROLLOVER_JOB_KEY: Readonly<Record<RolloverJob, 'standing' | 'recurrence'>> = {
  [ROLLOVER_STANDING_JOB]: 'standing',
  [ROLLOVER_RECURRENCE_JOB]: 'recurrence',
};

/**
 * How many days the standing rollover's window lasts: 1–14 July UTC (`maybeRunStandingRollover`'s
 * gate, which reads {@link standingWindow}). Two weeks, so a failed walk has room to be tried again.
 * The recurrence window is `corpusPass.ROLLOVER_WINDOW_DAYS` (7).
 */
export const STANDING_WINDOW_DAYS = 14;

/**
 * **The two daily checks' fixed UTC times** (D412, after D379's rule for daily jobs; were
 * 24-hour intervals from the deploy's phase, so the page could say neither *checked* nor *next*).
 * 03:00 and 03:05 UTC: clear of every other fixed-time cron (the six-hourly prunes' 02:05–02:25, the
 * weekly 05:00 walks, 06:00–06:55, 07:00, 07:15, 09:40–11:30). The first check of 1 July is the first
 * of exactly seven (recurrence) and fourteen (standing) inside the windows. The registry's entries
 * must equal these (a Convex package test).
 */
export const ROLLOVER_DAILY_TIMES = {
  [ROLLOVER_RECURRENCE_JOB]: { hourUTC: 3, minuteUTC: 0 },
  [ROLLOVER_STANDING_JOB]: { hourUTC: 3, minuteUTC: 5 },
} as const satisfies Record<RolloverJob, { hourUTC: number; minuteUTC: number }>;

// ── Windows and the countdown ────────────────────────────────────────────────────────────────────

/** A job's window at an instant: the season it rolls into, whether `now` is inside, and its end. */
export interface JobWindow {
  season: Season;
  inWindow: boolean;
  /** The window's first instant (1 July 00:00 UTC of `season`). */
  windowStartMs: number;
  /** Exclusive: the first instant after the window. */
  windowEndMs: number;
}

function windowOf(now: number, days: number): JobWindow {
  const season = seasonOf(now);
  const windowStartMs = seasonStartMs(season);
  const windowEndMs = windowStartMs + days * DAY_MS;
  return {
    season,
    inWindow: now >= windowStartMs && now < windowEndMs,
    windowStartMs,
    windowEndMs,
  };
}

/**
 * **The standing rollover's one window rule**: 1–14 July UTC of the season `now` is in. The cron's
 * gate and the page both ask this, so they agree at every instant, the boundary milliseconds
 * included.
 */
export function standingWindow(now: number): JobWindow {
  return windowOf(now, STANDING_WINDOW_DAYS);
}

/** The recurrence window as a {@link JobWindow} (the same instants as `corpusPass.rolloverWindow`). */
export function recurrenceWindow(now: number): JobWindow {
  return windowOf(now, ROLLOVER_WINDOW_DAYS);
}

/**
 * Where the year stands for the rollovers at `now` — the page's countdown, in UTC days:
 *
 * - `next` — the season the next rollover rolls into (the coming 1 July; inside July's windows it is
 *   still the coming one, a year on, and `current` is the one being rolled into now);
 * - `daysToNext` — whole UTC days from `now`'s UTC day to that 1 July (1 on 30 June);
 * - `dayOfWindow` — inside 1–14 July, which day of the standing window `now` is (1–14); else `null`.
 */
export interface RolloverCountdown {
  current: Season;
  next: Season;
  daysToNext: number;
  dayOfWindow: number | null;
}

export function rolloverCountdown(now: number): RolloverCountdown {
  const current = seasonOf(now);
  const next = current + 1;
  const today = Math.floor(now / DAY_MS);
  const daysToNext = Math.floor(seasonStartMs(next) / DAY_MS) - today;
  const standing = standingWindow(now);
  const dayOfWindow = standing.inWindow
    ? Math.floor((now - standing.windowStartMs) / DAY_MS) + 1
    : null;
  return { current, next, daysToNext, dayOfWindow };
}

// ── The standing walk's record ───────────────────────────────────────────────────────────────────

/**
 * The standing walk beats (`importRuns.progress`: `pages`, `scanned`, `demoted` or `wouldDemote`,
 * `retained`, `dormantPages`) once a minute and at each continuation, so the stall rule can judge it
 * (`runLiveness.RUN_QUIET_MS.standing_rollover`) and the page can draw it live. By the clock, not by
 * pages: the July pass is ~8,300 pages of three bodies (its page is sized from the worst outline), and
 * a beat every few pages would re-run every reader of `importRuns` hundreds of times a run.
 */
export const STANDING_BEAT_MS = MINUTE_MS;

/**
 * **The going-dormant list, kept whole, in pages** (the founder's V2 (c), D410): every body
 * a standing walk made (or, dry, would make) dormant, as one `rolloverDormantPages` row per this many
 * entries — under Convex's 8,192-item array cap with room, and at the entry's worst
 * ({@link DORMANT_ENTRY_MAX_BYTES}) about 300 KB, under the 1 MiB document limit with room.
 */
export const DORMANT_PAGE_ENTRIES = 500;
/** A body's name as a dormant entry keeps it, at most (cut at the write, with an ellipsis). */
export const DORMANT_NAME_MAX = 120;
/** A dormant entry's states, at most (a body crosses at most a few; the rest are dropped). */
export const DORMANT_STATES_MAX = 6;
/**
 * One entry at its worst: an id (~40 B), a name of {@link DORMANT_NAME_MAX} four-byte characters, six
 * two-letter states and three numbers, with the field names — under 640 bytes.
 */
export const DORMANT_ENTRY_MAX_BYTES = 640;

/** One body on the going-dormant list: a place, never a person (lakes are not people). */
export interface DormantEntry {
  waterBodyId: string;
  name: string;
  states: string[];
  /** The body's surface area, square meters; `null` when it has none on record. */
  areaSqM: number | null;
  /**
   * *What it has*: the Bodies library's completeness for it (`completeHave` of `completeOf`), read
   * where the walk decides it; `null`s when it has no library row.
   */
  completeHave: number | null;
  completeOf: number | null;
}

/**
 * How long a walk's going-dormant pages are kept past its finish: a dry run's 30 days (the preview is
 * for the coming July, and a newer dry run replaces it); the July pass's 400 days (its list stays
 * until the next July's has been written). Swept by *prune cron records* past `keepUntil`.
 */
export const DORMANT_DRY_KEEP_MS = 30 * DAY_MS;
export const DORMANT_APPLIED_KEEP_MS = 400 * DAY_MS;

/** A stored page's `keepUntil`. */
export function dormantKeepUntil(applied: boolean, writtenAt: number): number {
  return writtenAt + (applied ? DORMANT_APPLIED_KEEP_MS : DORMANT_DRY_KEEP_MS);
}

/** A name cut to {@link DORMANT_NAME_MAX} characters (code points), with an ellipsis when cut. */
export function dormantName(name: string): string {
  const chars = Array.from(name.trim());
  return chars.length <= DORMANT_NAME_MAX
    ? chars.join('')
    : `${chars.slice(0, DORMANT_NAME_MAX - 1).join('')}…`;
}

// ── The presses ──────────────────────────────────────────────────────────────────────────────────

/**
 * *Dry run now* is refused within this long of the last dry run's successful finish (the founder's V1
 * (a)): a dry run reads the whole corpus, as the July pass does, and a week's corpus changes little. A
 * dry run that failed starts no wait: it has no numbers to wait on.
 */
export const DRY_RUN_COOLDOWN_MS = 7 * DAY_MS;

/**
 * How long a `running` standing walk is trusted after its last beat before it is treated as dead
 * (`standing.ts`' `ROLLOVER_STALE_MS`, the gate's rule; a test holds them equal). The walk beats once a
 * minute ({@link STANDING_BEAT_MS}), so six hours of silence is a dead action, never a slow one.
 */
export const STANDING_STALE_MS = 6 * 60 * 60 * 1000;

/** What {@link standingWalkGoing} reads of a walk's `importRuns` row. */
export interface StandingWalkFacts {
  status: 'running' | 'succeeded' | 'failed';
  startedAt: number;
  /** Its last beat; a row that never beat is judged from its start. */
  progressAt?: number | null;
}

/**
 * **Whether a standing walk is still going at `now`** — the one rule the daily check, *Dry run now* and
 * the dead-row close read: `running`, and its last beat (else its start) inside
 * {@link STANDING_STALE_MS}. By the last beat, never the start, so a long walk that is beating is never
 * judged dead and never gets a second walk beside it.
 */
export function standingWalkGoing(run: StandingWalkFacts | null, now: number): boolean {
  return (
    run !== null &&
    run.status === 'running' &&
    now - (run.progressAt ?? run.startedAt) < STANDING_STALE_MS
  );
}

/**
 * The first standing daily check (03:05 UTC, {@link ROLLOVER_DAILY_TIMES}) at or after `at`.
 */
export function nextStandingCheckMs(at: number): number {
  const { hourUTC, minuteUTC } = ROLLOVER_DAILY_TIMES[ROLLOVER_STANDING_JOB];
  const day = Math.floor(at / DAY_MS) * DAY_MS;
  const today = day + hourUTC * 60 * MINUTE_MS + minuteUTC * MINUTE_MS;
  return today >= at ? today : today + DAY_MS;
}

/**
 * **What follows a July walk that failed, or stopped answering**, for the season it rolled into: the
 * daily check that would start it again is the first at or after `now` — for a walk still `running`,
 * the first after it has been silent {@link STANDING_STALE_MS} — and if that check falls before the
 * season's window end, it does (`nextCheck`); otherwise the walk waits for next July's pass
 * (`nextJuly`): there is no press to start it by hand (the founder's ruling, 2026-12-05). `seasons`
 * carries each season's window end so the page can ask this on its clock.
 */
export type StandingRetry = 'nextCheck' | 'nextJuly';
export function standingRetryOf(
  windowEndMs: number,
  now: number,
  walk: StandingWalkFacts,
): StandingRetry {
  const deadAt =
    walk.status === 'running' ? (walk.progressAt ?? walk.startedAt) + STANDING_STALE_MS : now;
  return nextStandingCheckMs(Math.max(now, deadAt)) < windowEndMs ? 'nextCheck' : 'nextJuly';
}

/** The presses' refusals (each a toast): relaxed words, one place, read by the server and the tests. */
export const ROLLOVER_REFUSALS = {
  /** A dry run asked for inside 1–14 July. */
  dryRunInWindow: 'The real pass runs these two weeks, so there’s nothing to preview.',
  /** A dry run asked for while one is going. */
  dryRunRunning: 'A dry run is already going. Its numbers land here when it’s done.',
  /** A dry run asked for while this season's July pass is still going (after its window, or late). */
  julyPassRunning: 'The July pass is still going. Try a dry run once it’s done.',
  /** A dry run asked for within the cooldown of the last. */
  dryRunRecent: 'A dry run finished this week. The numbers won’t have moved much yet.',
  /** *Resume the pass* asked for when this season's pass isn't stopped. */
  passNotStopped: 'This season’s pass isn’t stopped, so there’s nothing to resume.',
} as const;
