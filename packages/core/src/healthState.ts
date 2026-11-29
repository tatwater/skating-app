/**
 * **The one state rule for every Machinery reading** (B01-8e, D356; the founder's ruling 2): red
 * needs a person, amber is late or retrying on its own. Health, the Machinery lanes, the Imagery and
 * Weather cards and the Overview's card all read a cron's tone and word here, so one cron reads the
 * same everywhere.
 *
 * - **red**: stalled, failed three ticks in a row ({@link FAIL_STREAK_RED}), or holding parked work
 *   (its retries spent: only the daily retry or a person moves it);
 * - **amber**: late, failing once or twice (*retrying*), failing-but-not-parked work in its walk, or
 *   recovered within a day (*retried*, {@link RETRIED_WINDOW_MS});
 * - **live**: running; **ok**; **quiet**: not recorded yet (and, for a laptop pass, waiting on you).
 *
 * Decay here is confidence about a job, never anything about the ice (D3).
 *
 * The heartbeat counts its failures in a row (`cronHeartbeats.failStreak`, written by the recorder);
 * a row from before the widen reads through {@link failStreakOf}.
 *
 * `JOB_STATES`, `cronJobState`, `cronCardState` and `worstCronJob` (`cronJobState.ts`) stay as they
 * are while their callers move here; nothing new may read them.
 */

import type { CronLastRun, CronOpenRun } from './cronJobState';
import type { CronLiveness, CronOutcome } from './cronLiveness';

const HOUR = 3_600_000;

/** Failures in a row at which a cron reads red (D258's three in a row). */
export const FAIL_STREAK_RED = 3;

/** How long a recovered failure keeps a cron amber (*retried*). */
export const RETRIED_WINDOW_MS = 24 * HOUR;

/** A reading's tone, the color the console draws it in. */
export const HEALTH_TONES = ['red', 'amber', 'live', 'ok', 'quiet'] as const;
export type HealthTone = (typeof HEALTH_TONES)[number];

/**
 * A reading's word, worst first: the order Health's *Needs a look* and the lanes' tails rank by.
 * `cutOff` is a failure whose last tick Convex killed; `waitingOnYou` is a laptop pass owed by hand
 * (never a cron's word, never counted in either callout).
 */
export const HEALTH_WORDS = [
  'stalled',
  'cutOff',
  'failed',
  'parked',
  'late',
  'retrying',
  'retried',
  'running',
  'ok',
  'waitingOnYou',
  'notRecorded',
] as const;
export type HealthWord = (typeof HEALTH_WORDS)[number];

/** Each word's tone: one table, so a word can't be drawn in two colors. */
export const HEALTH_WORD_TONE: Readonly<Record<HealthWord, HealthTone>> = {
  stalled: 'red',
  cutOff: 'red',
  failed: 'red',
  parked: 'red',
  late: 'amber',
  retrying: 'amber',
  retried: 'amber',
  running: 'live',
  ok: 'ok',
  waitingOnYou: 'quiet',
  notRecorded: 'quiet',
};

/** A reading: its tone and its word ({@link HEALTH_WORD_TONE} of the word, always). */
export interface HealthVerdict {
  tone: HealthTone;
  word: HealthWord;
}

/**
 * What the rule reads of a cron beyond its liveness: the heartbeat's failures in a row and its last
 * failure, and the job's failing and parked work (`jobFailures`, and the erasure and library parked
 * reads), counted for the cron that owns it.
 */
export interface HealthFacts {
  /** Failures in a row ({@link failStreakOf}); 0 after a good tick. */
  failStreak: number;
  /** `cronHeartbeats.lastFailedAt`, or `null`. */
  lastFailedAt: number | null;
  /** Parked pieces of the job's work (a read capped by the caller counts as its cap). */
  parked: number;
  /** Failing pieces still in their walk, not parked. */
  failing: number;
}

/**
 * The rule's whole input for a cron at `now`: core's `cronLiveness` verdict at that `now`, its last
 * run (only a `refused` one is read: an outside service turned it down, *retried*), its open chain if
 * it is a chained job ({@link CronOpenRun}, from `cronOpenRunAt`), and its {@link HealthFacts}.
 */
export interface HealthInput {
  liveness: CronLiveness;
  lastRun: CronLastRun;
  open?: CronOpenRun | null;
  facts: HealthFacts;
}

/**
 * A heartbeat's failures in a row: the stored `failStreak`, or — on a row from before the widen,
 * until its next tick writes one — 1 when its last tick failed or was killed, else 0.
 */
export function failStreakOf(hb: { failStreak?: number; lastOutcome?: CronOutcome }): number {
  if (hb.failStreak !== undefined && Number.isFinite(hb.failStreak)) {
    return Math.max(0, Math.floor(hb.failStreak));
  }
  return hb.lastOutcome === 'failed' || hb.lastOutcome === 'killed' ? 1 : 0;
}

/** A verdict for a word: the word and its tone. */
export const healthVerdict = (word: HealthWord): HealthVerdict => ({
  word,
  tone: HEALTH_WORD_TONE[word],
});

/** The worse of two verdicts, by {@link HEALTH_WORDS}. */
export function worseHealth(a: HealthVerdict, b: HealthVerdict): HealthVerdict {
  return HEALTH_WORDS.indexOf(b.word) < HEALTH_WORDS.indexOf(a.word) ? b : a;
}

/**
 * The two callouts' counts over a set of verdicts: *Needs a hand* is every red one, *Retrying on its
 * own* every amber one. The lane's tail, the rail badge and Health's head all read these.
 */
export function healthCounts(verdicts: readonly HealthVerdict[]): {
  needsHand: number;
  retrying: number;
} {
  let needsHand = 0;
  let retrying = 0;
  for (const v of verdicts) {
    if (v.tone === 'red') needsHand++;
    else if (v.tone === 'amber') retrying++;
  }
  return { needsHand, retrying };
}

/**
 * **A cron's reading at `now`** — the one place a job's tone is decided. First match wins:
 *
 * 1. no tick recorded → *not recorded yet* (quiet);
 * 2. running inside the action limit, or an open chain running → *running* (live);
 * 3. stalled, or an open chain stopped → *stalled* (red);
 * 4. `failStreak ≥ 3` → *failed*, or *cut off* when the last tick was killed (red);
 * 5. parked work → *parked* (red);
 * 6. late, or an open chain quiet → *late* (amber);
 * 7. `failStreak` 1–2 → *retrying* (amber; a killed last tick says so in the sub-line, since
 *    *cut off* is red by {@link HEALTH_WORD_TONE});
 * 8. failing work not parked → *retrying* (amber);
 * 9. last good with a failure inside {@link RETRIED_WINDOW_MS}, or a last run refused → *retried*;
 * 10. otherwise *ok*.
 *
 * PLACEHOLDER (B01-8e-1 seams): not built — C3 builds it with its property tests. It throws rather
 * than answer, so nothing can draw a reading the rule never gave.
 */
export function healthState(_input: HealthInput, _now: number): HealthVerdict {
  throw new Error('healthState is not built yet (B01-8e-1, C3).');
}
