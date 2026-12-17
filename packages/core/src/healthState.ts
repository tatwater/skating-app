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
 * - **live**: running; **ok**; **quiet**: not recorded yet (and, for a laptop pass, waiting on you),
 *   or not run here (a production-only job on a deployment that doesn't write shared data, B07 §2.3).
 *
 * Decay here is confidence about a job, never anything about the ice (D3).
 *
 * The heartbeat counts its failures in a row (`cronHeartbeats.failStreak`, written by the recorder);
 * a row from before the widen reads through {@link failStreakOf}.
 */

import type { CronLastRun, CronOpenRun } from './cronJobState';
import type { CronLiveness, CronOutcome } from './cronLiveness';
import type { RunLiveness } from './runLiveness';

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
 * (never a cron's word, never counted in either callout); `refused` is a laptop run that stopped
 * itself and said why (a summer aerial stage's refused note: never a cron's word — a cron's refused
 * run is *retried*), red as a failure is; `checksFailed` is a summer aerial build whose verify ran
 * every check and closed with its report, some check counting problems (core's
 * `aerialChecksVerdict`: never a cron's word, and a verify that crashed is *failed*), red too.
 * `noTier` is the deployment's own reading, never a cron's: it states no tier (B07 §2.3), so nothing
 * that writes shared data runs — the worst there is, ranked first and counted as one item needing a
 * hand, so the rail and the Overview show it, not only Health.
 */
export const HEALTH_WORDS = [
  'noTier',
  'stalled',
  'cutOff',
  'failed',
  'refused',
  'checksFailed',
  'parked',
  'late',
  'retrying',
  'retried',
  'running',
  'ok',
  'waitingOnYou',
  'notRecorded',
  'notRunHere',
] as const;
export type HealthWord = (typeof HEALTH_WORDS)[number];

/** Each word's tone: one table, so a word can't be drawn in two colors. */
export const HEALTH_WORD_TONE: Readonly<Record<HealthWord, HealthTone>> = {
  noTier: 'red',
  stalled: 'red',
  cutOff: 'red',
  failed: 'red',
  refused: 'red',
  checksFailed: 'red',
  parked: 'red',
  late: 'amber',
  retrying: 'amber',
  retried: 'amber',
  running: 'live',
  ok: 'ok',
  waitingOnYou: 'quiet',
  notRecorded: 'quiet',
  notRunHere: 'quiet',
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
  /**
   * A chained job's closed runs in a row, newest first, that ended `failed` or `killed`
   * ({@link chainFailStreakOf}); absent or 0 for a job that doesn't chain. A chain that dies after
   * its head's tick worked never moves the heartbeat's streak, so this is how three dead chains in a
   * row still read red.
   */
  chainFailStreak?: number;
  /**
   * `cronHeartbeats.lastOkAt`: the job's last tick that didn't fail. A good tick after a chained run
   * that failed or died (the next day's quiet tick with the season shut, say) is the job trying again
   * on its own and finding nothing to do, so that run and the chain's streak no longer count. Absent
   * or `null`: nothing supersedes them.
   */
  lastOkAt?: number | null;
  /**
   * When the job's newest chained run started (the one `chainFailStreak` counts from), so a good tick
   * since can settle the streak even when no last run is read for it (a job whose heartbeat names no
   * run: the rollover's quiet ticks report none). Absent: the last run's start stands in.
   */
  chainNewestAt?: number | null;
}

/**
 * The rule's whole input for a cron at `now`: core's `cronLiveness` verdict at that `now`, its last
 * run (a `refused` one is *retried*: an outside service turned it down; a `killed` one names a red
 * streak *cut off*; a `failed` one the heartbeat never saw fail is *retrying*), its open chain if
 * it is a chained job ({@link CronOpenRun}, from `cronOpenRunAt`), and its {@link HealthFacts}.
 */
export interface HealthInput {
  liveness: CronLiveness;
  lastRun: CronLastRun;
  open?: CronOpenRun | null;
  facts: HealthFacts;
}

/**
 * **A dead chain is a finished run that was cut off** (Ma93): an open chain past the action limit
 * (`stopped`: no batch of it can still be alive) is read as what it is — its run's last word was a
 * kill — rather than as the job's live state. It becomes the last run, `killed`, dated by its start
 * (unless the last run given is newer), and there is no open chain left to read. A chain still
 * running or quiet is returned as it was. The daily sweep (`cronRuns.closeStoppedChains`) and the
 * job's next run close the row itself `killed`, and the reading doesn't move when they do.
 */
export function settledRunsOf(
  lastRun: CronLastRun,
  open: CronOpenRun | null,
): { lastRun: CronLastRun; open: CronOpenRun | null; cutOff: boolean } {
  if (open?.liveness !== 'stopped') return { lastRun, open, cutOff: false };
  const newer = lastRun === null || !(lastRun.startedAt > open.startedAt);
  return {
    lastRun: newer ? { startedAt: open.startedAt, outcome: 'killed' } : lastRun,
    open: null,
    cutOff: true,
  };
}

/** The run outcomes that end a chain's streak of failures in a row (anything else closed resets it). */
const CHAIN_FAILED = new Set(['failed', 'killed']);

/**
 * **A chained job's closed runs in a row that failed or were cut off**, from its runs newest first
 * (the chained ones among them; a run with no chain is skipped). An open chain is skipped too: while
 * it lives it is no failure yet, and once it stops {@link healthState} counts it (one more) through
 * {@link settledRunsOf}. Counting stops at the first closed chain that ended any other way.
 */
export function chainFailStreakOf(
  runs: readonly { outcome: string; chain?: { open: number } | null | undefined }[],
): number {
  let n = 0;
  for (const run of runs) {
    if (run.chain == null || run.chain.open > 0) continue;
    if (!CHAIN_FAILED.has(run.outcome)) break;
    n++;
  }
  return n;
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
 * 0. not run here (B07 §2.3) → *not run here* (quiet), whatever else it holds;
 * 1. no tick recorded → *not recorded yet* (quiet) — until its first due time since recording
 *    began for it has passed (Ma157), when it reads *late* (amber), then *stalled* (red), by the
 *    thresholds below;
 * 2. running inside the action limit, or an open chain running → *running* (live);
 * 3. stalled → *stalled* (red). An open chain that stopped is no live state at all: it is read as a
 *    last run that was cut off ({@link settledRunsOf}, Ma93), so it falls to rows 4, 7 and 8;
 * 4. `failStreak ≥ 3`, or three chained runs in a row that failed or were cut off
 *    (`chainFailStreak`, the stopped one counted) → *failed*, or *cut off* when the last tick or
 *    run was killed (red);
 * 5. parked work → *parked* (red);
 * 6. late, or an open chain quiet → *late* (amber);
 * 7. `failStreak` 1–2 → *retrying* (amber; a killed last tick says so in the sub-line, since
 *    *cut off* is red by {@link HEALTH_WORD_TONE});
 * 8. failing work not parked, or a last run that failed or was cut off where the heartbeat never
 *    saw it ({@link unrecordedFailure}: a chained run that closed failed, or died, after its head's
 *    tick worked) → *retrying* (amber: its next run tries again on its own);
 * 9. last good with a failure inside {@link RETRIED_WINDOW_MS}, or a last run refused → *retried*;
 * 10. otherwise *ok*.
 *
 * **As built: the worst of three readings**, by {@link HEALTH_WORDS} ({@link worseHealth}) — what
 * the heartbeat's liveness says, what its facts say, and what its open chain says. Since
 * `HEALTH_WORDS` is ordered as the table is, this is the table's first match for every row from 3
 * down; it differs only where the table puts a quiet or live word (rows 1–2) ahead of a red one:
 *
 * - **a running tick doesn't hide a failure** — a job holding parked work, or three failures in a
 *   row, is red while its next tick runs (D356: red is *holds parked work*, with no exception for a
 *   tick under way), and one failing once or twice stays *retrying*, so the pump starting (and
 *   skipping) a tick every three minutes while it backs off never flickers to *running*;
 * - **an open chain combines as the worse** of it and the heartbeat (8c-2's combining rule, the
 *   design's edge case): a running chain doesn't hide a stalled heartbeat;
 * - **parked work reads parked before the first tick is recorded** (work parked before recording
 *   began still needs a person).
 *
 * The streak is the server's (`facts.failStreak`); the rule reads it as a number and assumes
 * nothing about what resets it, with two floors drawn from the liveness: a last tick the liveness
 * reads failed counts as at least one failure, and a tick it reads killed — not yet recorded, since
 * the next tick's `begin` records a kill — counts as one more on top of the stored streak.
 */
export function healthState(input: HealthInput, now: number): HealthVerdict {
  const { liveness } = input;
  // Not run here (B07 §2.3): no fact of an old heartbeat, chain or parked work makes it late or red.
  if (liveness.state === 'notRunHere') return healthVerdict('notRunHere');
  const { lastRun, open } = settledRunsOf(input.lastRun, input.open ?? null);
  const beat = livenessVerdict(liveness);
  const said = factsVerdict(input, lastRun, now);
  const verdict = said === null ? beat : worseHealth(beat, said);
  return open === null ? verdict : worseHealth(verdict, healthVerdict(CHAIN_WORD[open.liveness]));
}

/**
 * **A laptop run's reading** (the design's *Laptop runs*, D356): a laptop never retries itself, so a
 * run that failed, was marked failed, or stalled is red; one late, waiting out *Wait 30 minutes*, or
 * running with no heartbeat recorded (nothing says it died, and it isn't fine) is amber; running on
 * time is live; a finished run that didn't fail is ok. `failed` is the run's own: its status failed,
 * or a person marked it failed. `failedAs` (a summer aerial build's, by core's `aerialFailedAs`)
 * says how a failed run's build ended where its page says more than *failed*: *refused* for a stage
 * that stopped itself, *checks failed* for a verify whose checks found problems. Each is as red as
 * *failed*, and means nothing on a run that didn't fail.
 */
export function runHealth(
  run: { failed: boolean; failedAs?: 'refused' | 'checksFailed' | null },
  liveness: RunLiveness,
): HealthVerdict {
  switch (liveness.state) {
    case 'finished':
      return healthVerdict(run.failed ? (run.failedAs ?? 'failed') : 'ok');
    case 'running':
      return healthVerdict('running');
    case 'stalled':
      return healthVerdict('stalled');
    default:
      return healthVerdict('late');
  }
}

/**
 * What an open chain says on its own: running, or quiet (it may still be alive). A stopped one never
 * reaches here: {@link settledRunsOf} reads it as a run that was cut off.
 */
const CHAIN_WORD = {
  running: 'running',
  quiet: 'late',
  stopped: 'cutOff',
} as const satisfies Record<CronOpenRun['liveness'], HealthWord>;

/** What the liveness alone says (a failed or killed tick is read through the streak). */
function livenessVerdict(liveness: CronLiveness): HealthVerdict {
  switch (liveness.state) {
    case 'never':
      // Past its first due time since recording began (Ma157): late, then stalled, as any cron.
      return healthVerdict(liveness.overdue ?? 'notRecorded');
    case 'running':
      return healthVerdict('running');
    case 'stalled':
      return healthVerdict('stalled');
    case 'late':
      return healthVerdict('late');
    default:
      return healthVerdict('ok');
  }
}

/** A count the rule reads: a finite non-negative whole number, else 0. */
const count = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);

/**
 * A last run that failed, or was cut off (`killed`), where the heartbeat never saw it fail: a chained
 * run that closed `failed` — or died, its chain stopped — after its head's tick returned (the tick worked, so the streak and `lastFailedAt` didn't move), or
 * a chain a corpus load started, which moves no heartbeat. A failed tick stamps `lastFailedAt` at its
 * run's own start, so an unchained failure is never counted twice.
 */
export function unrecordedFailure(
  lastRun: CronLastRun,
  facts: Pick<HealthFacts, 'lastFailedAt' | 'lastOkAt'>,
): boolean {
  if (lastRun === null || !CHAIN_FAILED.has(lastRun.outcome)) return false;
  if (!Number.isFinite(lastRun.startedAt)) return false;
  // A good tick since (the job tried again and found nothing to do) settles it.
  if (supersededBy(facts.lastOkAt, lastRun.startedAt)) return false;
  const failedAt = facts.lastFailedAt;
  return failedAt === null || !Number.isFinite(failedAt) || lastRun.startedAt > failedAt;
}

/** A good tick at `lastOkAt` came after a run that started at `startedAt`. */
const supersededBy = (lastOkAt: number | null | undefined, startedAt: number): boolean =>
  lastOkAt != null && Number.isFinite(lastOkAt) && lastOkAt > startedAt;

/**
 * **The failures in a row the rule reads**, and whether the last of them was cut off — the one count
 * the verdict and every sub-line (*Failed 3 times in a row, the last cut off*) read. The stored
 * streak, floored by what the liveness shows (a failed tick is at least one; a tick dead past the
 * limit is one more), and by the chain's own (`chainFailStreak`, plus one for a dead chain still
 * open) unless a good tick has come since the chain's newest run ({@link HealthFacts.lastOkAt}).
 */
export function healthStreakOf(input: HealthInput): { streak: number; lastCutOff: boolean } {
  const { liveness, facts } = input;
  if (liveness.state === 'notRunHere') return { streak: 0, lastCutOff: false };
  const open = input.open ?? null;
  const { lastRun, cutOff } = settledRunsOf(input.lastRun, open);
  let streak = count(facts.failStreak);
  if (liveness.state === 'killed') streak += 1;
  else if (liveness.state === 'failed') streak = Math.max(streak, 1);
  const newestChainAt = cutOff
    ? (open as CronOpenRun).startedAt
    : (facts.chainNewestAt ?? lastRun?.startedAt ?? null);
  const chainLive = newestChainAt === null || !supersededBy(facts.lastOkAt, newestChainAt);
  const chain = chainLive ? count(facts.chainFailStreak ?? 0) + (cutOff ? 1 : 0) : 0;
  return {
    streak: Math.max(streak, chain),
    lastCutOff: liveness.state === 'killed' || lastRun?.outcome === 'killed',
  };
}

/**
 * What the facts say — the streak, parked and failing work, a recent recovery — or `null` when they
 * say nothing (so a job not recorded yet stays *not recorded yet*, never *ok*).
 */
function factsVerdict(input: HealthInput, lastRun: CronLastRun, now: number): HealthVerdict | null {
  const { facts } = input;
  const { streak, lastCutOff } = healthStreakOf(input);
  if (streak >= FAIL_STREAK_RED) return healthVerdict(lastCutOff ? 'cutOff' : 'failed');
  if (count(facts.parked) > 0) return healthVerdict('parked');
  if (streak > 0 || count(facts.failing) > 0 || unrecordedFailure(lastRun, facts)) {
    return healthVerdict('retrying');
  }
  const failedAt = facts.lastFailedAt;
  // A failure stamped ahead of `now` (a browser clock behind the server's) is inside the window.
  const recovered =
    failedAt !== null && Number.isFinite(failedAt) && now - failedAt < RETRIED_WINDOW_MS;
  return recovered || lastRun?.outcome === 'refused' ? healthVerdict('retried') : null;
}
