import {
  HEALTH_WORDS,
  type HealthTone,
  type HealthVerdict,
  type HealthWord,
  healthVerdict,
} from '@skating/core';

import { TAIL_TONE_OF } from './words/machineryWords';

/**
 * **One reading of a lane's health for the whole sidebar** (B01-8e-2, D356) — pure. Imagery's and
 * Weather's lanes fold the server's verdict into the worst cron they re-read on the browser's clock
 * ({@link foldLaneHealth}, {@link laneHealthOf}); the Health lane reads the console's summary's
 * counts ({@link healthLaneWords}). Every tone goes through the one table (`TAIL_TONE_OF`), so a red
 * lane and a red count can never be two shades of trouble.
 */

/**
 * **A lane's worst reading folded with the server's verdict for it** (`health` on
 * `machineryRuns.lanes`' tails). The sidebar re-reads the crons on its own clock, so lateness shows
 * the second it starts; but the server also counted the work the crons own (parked and still-failing
 * keys), which the lane's crons don't carry. So the server's red or amber stands where it is worse
 * than the re-read; a calmer word of the server's is an older clock's and never overrides it. `null`
 * (a tail read from the page, which counts the work itself) changes nothing.
 */
export function foldLaneHealth(
  worst: { state: HealthWord; at: number | null },
  health: HealthVerdict | null,
): { state: HealthWord; at: number | null } {
  if (health === null || (health.tone !== 'red' && health.tone !== 'amber')) return worst;
  return HEALTH_WORDS.indexOf(health.word) < HEALTH_WORDS.indexOf(worst.state)
    ? { state: health.word, at: worst.at }
    : worst;
}

/**
 * A lane tail's `health` as the server sent it, or `null` for anything else (absent, or a word this
 * build doesn't know) — never a guess.
 */
export function laneHealthOf(raw: unknown): HealthVerdict | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const word = (raw as { word?: unknown }).word;
  return typeof word === 'string' && (HEALTH_WORDS as readonly string[]).includes(word)
    ? healthVerdict(word as HealthWord)
    : null;
}

/** The two callout counts: *needs a hand* (red) and *retrying on its own* (amber). */
export type HealthCounts = { needsHand: number; retrying: number };

/** The worst tone a pair of counts carries: red with any needing a hand, amber with any retrying. */
export function countsTone(counts: HealthCounts): HealthTone {
  if (counts.needsHand > 0) return 'red';
  if (counts.retrying > 0) return 'amber';
  return 'ok';
}

/**
 * **The Health lane's tail** (board 6.0: a bare figure, Ma50 — the lane's tail stays short): the
 * needs-a-hand count in red, else the retrying count in amber, else a quiet *ok*. The figure is the
 * rail badge's when red, so the two never disagree.
 */
export function healthLaneWords(counts: HealthCounts): {
  word: string;
  tone: 'default' | 'lit' | 'warn' | 'bad';
} {
  const tone = countsTone(counts);
  const n = tone === 'red' ? counts.needsHand : tone === 'amber' ? counts.retrying : null;
  return { word: n === null ? 'ok' : n.toLocaleString('en-US'), tone: TAIL_TONE_OF[tone] };
}
