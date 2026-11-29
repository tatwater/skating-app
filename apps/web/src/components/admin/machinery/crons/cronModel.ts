import {
  type ChainState,
  type CronLastRun as CoreCronLastRun,
  CRON_TICK_CODES,
  type CronLiveness,
  type CronLivenessInput,
  type CronOpenRun,
  type CronSchedule,
  cronLiveness,
  cronNextDueAt,
  cronOpenRunAt,
  failStreakOf,
  HEALTH_WORD_TONE,
  HEALTH_WORDS,
  type HealthFacts,
  type HealthTone,
  type HealthVerdict,
  type HealthWord,
  healthState,
  healthVerdict,
  unrecordedFailure,
} from '@skating/core';

import type { CronRunView, CronTickView } from './cronViews';

/**
 * **The cron pieces' one reading of a cron** — pure. The verdict is core's state rule
 * (`healthState`, D356: red needs a person, amber is late or retrying on its own), re-read on the
 * web's ticking clock from the inputs the server sent with it (8a's pattern, `../liveness`): one
 * rule, so the card, the drawer's tabs, Weather's rows, the lanes and the Overview never disagree,
 * and a cron turns late on the second it does rather than at the next read. No threshold lives here.
 */

/** A cron's verdict at `now`, from the inputs its read carried. */
export function cronLivenessAt(
  job: { inputs: CronLivenessInput; schedule: CronSchedule },
  now: number,
): CronLiveness {
  return cronLiveness(job.inputs, job.schedule, now);
}

/** What a card's state is: the rule's word (core's `HealthWord`). */
export type CronCardState = HealthWord;

/** The tone a state is drawn in: red needs a person, amber is late or retrying, live breathes. */
export type CronTone = 'bad' | 'warn' | 'live' | 'quiet' | 'hollow';

/** Each of the rule's tones as the cron pieces draw it. */
export const CRON_TONE_OF: Readonly<Record<HealthTone, CronTone>> = {
  red: 'bad',
  amber: 'warn',
  live: 'live',
  ok: 'quiet',
  quiet: 'hollow',
};

/** Each word's tone, as the cron pieces draw it: core's one table, so a word has one color. */
export const CRON_WORD_TONE = Object.fromEntries(
  Object.entries(HEALTH_WORD_TONE).map(([word, tone]) => [word, CRON_TONE_OF[tone]]),
) as Readonly<Record<HealthWord, CronTone>>;

/**
 * A cron's work counted for it by the page's own read: pieces parked (their tries spent) and pieces
 * still failing in their walk; `capped` when the read stopped counting (*20+*). Imagery's crons own
 * none.
 */
export type CronWork = { parked: number; failing: number; capped?: boolean };

/** No work counted: what a cron that owns no failing job, or a read that doesn't count it, has. */
export const NO_WORK: CronWork = { parked: 0, failing: 0 };

/**
 * The heartbeat's half of the facts as a read carries them (`facts`, B01-8e-1), or — on a read that
 * doesn't carry them yet (a lane tail from an older server) — derived from the heartbeat's last
 * outcome as core derives a row from before the streak was stored.
 */
type FactsCarried = { failStreak: number; lastFailedAt: number | null };

/** What the reading reads of a cron: its schedule, heartbeat inputs, last run and facts. */
export type CronReadInput = {
  schedule: CronSchedule;
  inputs: CronLivenessInput;
  lastRun: CoreCronLastRun;
  facts?: FactsCarried | undefined;
};

/** The rule's facts for a cron: the heartbeat's (carried or derived) and its work. */
export function cronFactsOf(job: CronReadInput, work: CronWork = NO_WORK): HealthFacts {
  const carried = job.facts;
  return {
    failStreak:
      carried !== undefined && Number.isFinite(carried.failStreak)
        ? Math.max(0, Math.floor(carried.failStreak))
        : failStreakOf(job.inputs),
    lastFailedAt: carried?.lastFailedAt ?? null,
    parked: Math.max(0, work.parked),
    failing: Math.max(0, work.failing),
  };
}

/**
 * When a reading says the cron last did what its word is about: the tick under way or the open
 * chain's start (*running*), the last word of a quiet or stopped chain, the last failure (*failed*,
 * *cut off*, *retrying*), the refused run or the failure it came back from (*retried*), else the
 * last tick; `null` with nothing recorded.
 */
export function cronAtOf(
  word: HealthWord,
  liveness: CronLiveness,
  lastRun: CoreCronLastRun,
  open: CronOpenRun | null,
  facts: Pick<HealthFacts, 'lastFailedAt'>,
): number | null {
  const tick =
    liveness.state === 'running' || liveness.state === 'killed'
      ? liveness.since
      : liveness.state === 'never'
        ? null
        : liveness.lastTickAt;
  switch (word) {
    case 'notRecorded':
    case 'waitingOnYou':
      return tick;
    case 'running':
      return open?.liveness === 'running' ? open.startedAt : tick;
    case 'stalled':
      return open?.liveness === 'stopped' ? open.progressAt : tick;
    case 'late':
      return open?.liveness === 'quiet' ? open.progressAt : tick;
    case 'failed':
    case 'cutOff':
    case 'retrying':
      if (liveness.state === 'killed') return liveness.since;
      // A chained run that closed failed after its tick worked: dated by the run.
      if (lastRun !== null && unrecordedFailure(lastRun, facts)) return lastRun.startedAt;
      return facts.lastFailedAt ?? tick;
    case 'retried':
      if (lastRun !== null && lastRun.outcome === 'refused') return lastRun.startedAt;
      return facts.lastFailedAt ?? tick;
    default:
      return tick;
  }
}

/**
 * A fixed-time cron's next run (ruling 17): the rule's `nextAt` once it has ticked, else the next
 * due time after `now`. `null` for an interval cron, whose phase is set at deploy and can't be read.
 */
export function cronNextAt(
  schedule: CronSchedule,
  liveness: CronLiveness,
  now: number,
): number | null {
  if ('every' in schedule) return null;
  const fromRule = 'nextAt' in liveness ? liveness.nextAt : null;
  // A due time already past (the job is late) is no next run to promise; name the one after now.
  if (fromRule !== null && fromRule > now) return fromRule;
  return cronNextDueAt(schedule, now);
}

/** Everything a card or a tab draws about a cron at `now`. */
export type CronReading = {
  liveness: CronLiveness;
  /** The rule's verdict: its word and its tone. */
  verdict: HealthVerdict;
  /** The verdict's word. */
  state: CronCardState;
  /** The verdict's tone, as the cron pieces draw it. */
  tone: CronTone;
  /** The facts the rule read (the streak, the last failure, the work). */
  facts: HealthFacts;
  /** The open chain the rule read, or `null`. */
  open: CronOpenRun | null;
  /** When it last did what its word is about (see {@link cronAtOf}). */
  at: number | null;
  /** A fixed-time cron's next run; `null` for an interval. */
  nextAt: number | null;
};

/**
 * A chained job's open run as a read sends it (`openRun` on the Weather page and lane): when it
 * started, and its chain. Core's `cronOpenRunAt` reads it at `now`.
 */
export type CronOpenRunInput = { startedAt: number; chain: ChainState | null } | null | undefined;

/**
 * Everything a card, a row or a tab draws about a cron at `now`: core's state rule over the cron's
 * liveness, its last run, its open chain (`open`, the weather chains) and its facts — the streak the
 * read carried and the work the page counted for it (`work`) — so a first or second failure reads
 * *retrying* (amber), the third *failed* (red), parked work *parked* (red), a recovery within the day
 * *retried*. The same answer the server's summary, the lanes and the Overview give at the same `now`.
 */
export function cronReading(
  job: CronReadInput,
  now: number,
  open?: CronOpenRunInput,
  work?: CronWork,
): CronReading {
  const liveness = cronLivenessAt(job, now);
  const openRun = cronOpenRunAt(open, now);
  const facts = cronFactsOf(job, work);
  const verdict = healthState({ liveness, lastRun: job.lastRun, open: openRun, facts }, now);
  return {
    liveness,
    verdict,
    state: verdict.word,
    tone: CRON_TONE_OF[verdict.tone],
    facts,
    open: openRun,
    at: cronAtOf(verdict.word, liveness, job.lastRun, openRun, facts),
    nextAt: cronNextAt(job.schedule, liveness, now),
  };
}

/**
 * **A lane's worst reading folded with the server's verdict for it** (`health` on `machineryRuns.lanes`'
 * tails, D356). The sidebar re-reads the crons on its own clock, so lateness shows the second it
 * starts; but the server also counted the work the crons own (parked and still-failing keys), which
 * the lane's crons don't carry. So the server's red or amber stands where it is worse than the
 * re-read; a calmer word of the server's is an older clock's and never overrides it. `null` (a tail
 * read from the page, which counts the work itself) changes nothing.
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

// ── Ticks ────────────────────────────────────────────────────────────────────────────────────

/** A tick's kind, from its packed code (core's `CRON_TICK_CODES`). */
export type TickKind = 'quiet' | 'worked' | 'failed' | 'killed' | 'refused';

const KIND_OF_CODE = new Map<number, TickKind>([
  [CRON_TICK_CODES.ok, 'quiet'],
  [CRON_TICK_CODES.worked, 'worked'],
  [CRON_TICK_CODES.failed, 'failed'],
  [CRON_TICK_CODES.killed, 'killed'],
  [CRON_TICK_CODES.refused, 'refused'],
]);

/** A code the web doesn't know (a later outcome) reads as work done, never as quiet. */
export const tickKind = (code: number): TickKind => KIND_OF_CODE.get(code) ?? 'worked';

/** The legend's order, the quiet first. */
export const TICK_KINDS: readonly TickKind[] = ['worked', 'quiet', 'refused', 'failed', 'killed'];

/** The ticks oldest first, whatever order they came in (a row is in recorded order). */
export function sortTicks(ticks: readonly CronTickView[]): CronTickView[] {
  return [...ticks].filter((t) => Number.isFinite(t.at)).sort((a, b) => a.at - b.at);
}

/** How many of each kind. */
export function tickCounts(ticks: readonly CronTickView[]): Record<TickKind, number> {
  const out: Record<TickKind, number> = { quiet: 0, worked: 0, failed: 0, killed: 0, refused: 0 };
  for (const t of ticks) out[tickKind(t.code)] += 1;
  return out;
}

/** A tick placed on the strip: its whole-pixel offset from the left. */
export type TickMark = CronTickView & { kind: TickKind; x: number };

/**
 * Each tick's place on a strip `width` wide spanning `from`–`to`, oldest first: by its time,
 * snapped to a whole pixel and held inside the strip (a tick at `to` sits on the last pixel).
 */
export function placeTicks(
  ticks: readonly CronTickView[],
  from: number,
  to: number,
  width: number,
): TickMark[] {
  const span = Math.max(1, to - from);
  const last = Math.max(0, Math.floor(width) - 1);
  return sortTicks(ticks)
    .filter((t) => t.at >= from && t.at <= to)
    .map((t) => ({
      ...t,
      kind: tickKind(t.code),
      x: Math.min(last, Math.max(0, Math.floor(((t.at - from) / span) * width))),
    }));
}

/**
 * The tick a pointer at `x` is on: the nearest by pixel, and of two on the same pixel the one that
 * says more (a failure over a quiet tick), then the newer. `null` when none is within `reach`.
 */
export function tickAt(marks: readonly TickMark[], x: number, reach = 6): TickMark | null {
  let best: TickMark | null = null;
  let bestD = Infinity;
  for (const m of marks) {
    const d = Math.abs(m.x - x);
    if (d > reach) continue;
    // At the same distance the louder wins; only between equals does the newer.
    const louder = best !== null && weight(m.kind) > weight(best.kind);
    const newerEqual = best !== null && weight(m.kind) === weight(best.kind) && m.at > best.at;
    if (d < bestD || (d === bestD && (louder || newerEqual))) {
      best = m;
      bestD = d;
    }
  }
  return best;
}

const WEIGHT: Record<TickKind, number> = { quiet: 0, worked: 1, refused: 2, failed: 3, killed: 4 };
const weight = (k: TickKind) => WEIGHT[k];

// ── The runs list, with its quiet ticks folded ───────────────────────────────────────────────

/** A row of the runs list: a run, or the quiet ticks between two runs folded into one line. */
export type RunsListRow =
  | { kind: 'run'; run: CronRunView }
  | { kind: 'quiet'; count: number; from: number; to: number };

/** A tick and a run are one when they started in the same second (ticks are kept to the second). */
const sameStart = (tick: number, run: number) => Math.abs(tick - run) < 1_000;

/**
 * **The runs with the quiet ticks between them folded** (ruling 15: no row per quiet tick). The runs
 * are newest first; each stretch of quiet ticks between two of them (and above the newest) becomes
 * one line with its count and its first and last tick. Ticks older than the oldest run listed are
 * folded only once the list is `complete` — until then, older runs may still land among them. A
 * quiet tick that started in a run's second is that run (a press that found nothing is a run row).
 */
export function foldQuiet(
  runs: readonly CronRunView[],
  ticks: readonly CronTickView[],
  complete: boolean,
): RunsListRow[] {
  const runStarts = runs.map((r) => r.startedAt);
  const quiet = sortTicks(ticks)
    .filter((t) => tickKind(t.code) === 'quiet')
    .filter((t) => !runStarts.some((s) => sameStart(t.at, s)))
    .reverse(); // newest first, as the runs are
  const rows: RunsListRow[] = [];
  let q = 0;
  const flush = (after: number) => {
    // Every quiet tick newer than `after`, from where the last fold stopped.
    const start = q;
    while (q < quiet.length && (quiet[q] as CronTickView).at > after) q += 1;
    if (q > start) {
      const stretch = quiet.slice(start, q);
      rows.push({
        kind: 'quiet',
        count: stretch.length,
        from: (stretch.at(-1) as CronTickView).at,
        to: (stretch[0] as CronTickView).at,
      });
    }
  };
  for (const run of runs) {
    flush(run.startedAt);
    rows.push({ kind: 'run', run });
  }
  if (complete || runs.length === 0) flush(-Infinity);
  return rows;
}

/** Whether a run's log opens by itself: a failed or killed run's does, a successful one's doesn't. */
export const opensByItself = (run: Pick<CronRunView, 'outcome'>) =>
  run.outcome === 'failed' || run.outcome === 'killed';

/** How many failed runs open their logs by themselves at once (each open log is a read). */
export const MAX_OPEN_BY_ITSELF = 3;

/** The tone a run's row is drawn in. */
export function runTone(run: Pick<CronRunView, 'outcome'>): 'bad' | 'warn' | 'quiet' {
  if (run.outcome === 'failed' || run.outcome === 'killed') return 'bad';
  if (run.outcome === 'refused' || run.outcome === 'capped') return 'warn';
  return 'quiet';
}
