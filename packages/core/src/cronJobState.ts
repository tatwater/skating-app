/**
 * **A cron's card state** (B01-8b): the one mapping from core's `cronLiveness` verdict and a cron's
 * last run to the state a card draws — shared by the Overview's Machinery card (`machinery.ts`), the
 * Imagery lane (`machineryImagery.imageryLaneTail`) and the web's cron card, so the pages can't
 * disagree. It folds a killed tick into `failed` (the Overview's reading); Machinery's own cron card
 * draws `killed` as its own state (the governor's ruling, 2026-11-28), reading the verdict first.
 * Moved from `packages/convex/convex/machinery.ts` unchanged in behavior (B01-8b-2).
 *
 * **A chained job's open run** (D349, B01-8c-2): a job whose run continues past its tick (the weather
 * appends, the gap repair, the registry walk) is judged by its open run too, not by its heartbeat
 * alone — the heartbeat reads *ok* on a quiet or stopped chain, since its tick ended when the head
 * returned. Every function here takes the open run ({@link CronOpenRun}, from
 * {@link cronOpenRunAt}) as an optional last argument; absent or `null`, the answer is 8b-2's.
 */

import { type ChainLiveness, type ChainState, chainLiveness } from './cronChain';
import type { CronLiveness } from './cronLiveness';

/** A cron's last run as the mapping reads it: the newest tick that did work or failed. */
export type CronLastRun = { startedAt: number; outcome: string } | null;

/**
 * A job's last word, worst first — the card's order. `running` is a corpus run reporting on time
 * (shown, so the card says the campaign is going); `never` hasn't run this season.
 */
export const JOB_STATES = [
  'stalled',
  'failed',
  'late',
  'retried',
  'running',
  'ok',
  'never',
] as const;
export type JobState = (typeof JOB_STATES)[number];

/**
 * A chained job's open run as the rule reads it at `now` ({@link cronOpenRunAt}): core's
 * `chainLiveness` of its chain — never `closed` (a closed run is no open run) — and the two instants
 * a row dates it by: when it started, and its last step's end.
 */
export interface CronOpenRun {
  liveness: Exclude<ChainLiveness, 'closed'>;
  startedAt: number;
  progressAt: number;
}

/**
 * The open run the rule reads, from a run view (`openRun` on the weather page and the lane) at
 * `now`: `null` for no run, a run that isn't chained, or a chain that has closed.
 */
export function cronOpenRunAt(
  run: { startedAt: number; chain: ChainState | null } | null | undefined,
  now: number,
): CronOpenRun | null {
  if (run == null || run.chain == null) return null;
  const liveness = chainLiveness(run.chain, now);
  if (liveness === 'closed') return null;
  return { liveness, startedAt: run.startedAt, progressAt: run.chain.progressAt };
}

/**
 * **What an open chain says on its own**, in the card's states: `running` while a step ended inside
 * the quiet window; `late` once it goes quiet (*No word since …*: it may still be alive, so it is
 * amber, never red); `killed` once it has stopped (no batch can still be alive: *Cut off*, the word
 * the card already has, which the Overview folds into `failed`).
 */
export const CHAIN_CARD_STATE = {
  running: 'running',
  quiet: 'late',
  stopped: 'killed',
} as const satisfies Record<CronOpenRun['liveness'], CronCardState>;

/** A last run that failed or was killed: the card stays failed until a later run supersedes it. */
const lastRunFailed = (lastRun: CronLastRun) =>
  lastRun?.outcome === 'failed' || lastRun?.outcome === 'killed';

/**
 * A cron's card state, from core's verdict — the one Machinery's cron cards draw, so the two can't
 * disagree on lateness. A tick killed mid-run is failed (it needs a look). On time, the card also
 * reads the cron's **last run** (the newest tick that did work or failed, `lastRunId`), as it read
 * the newest `imageryRuns` row before the backbone: a run that failed or was killed stays failed
 * until a later run supersedes it — so the pump's failure doesn't flip to ok on the quiet tick three
 * minutes on, while it backs off for half an hour — and one a machine host turned down (the pump
 * backing off) reads retried. `never` is a cron with no tick recorded yet — right after the deploy that began
 * recording, before its first tick (the pump's within three minutes, the poll's within six hours,
 * whether or not the history copy has run) — which the card draws quiet, with no time, never red,
 * and never counts as ok.
 *
 * With an open run ({@link CronOpenRun}), the Overview's fold of {@link cronCardState}: the worse of
 * the heartbeat's state and the chain's own ({@link CHAIN_CARD_STATE}).
 */
export function cronJobState(
  liveness: CronLiveness,
  lastRun: CronLastRun,
  open: CronOpenRun | null = null,
): JobState {
  if (open === null) return heartbeatJobState(liveness, lastRun);
  return foldCardState(cronCardState(liveness, lastRun, open));
}

function heartbeatJobState(liveness: CronLiveness, lastRun: CronLastRun): JobState {
  switch (liveness.state) {
    case 'killed':
      return 'failed';
    case 'running':
      // A tick under way hasn't superseded a failed run yet: the pump backing off from one starts
      // (and skips) a tick every three minutes, and the card must not flicker off failed for each.
      return lastRunFailed(lastRun) ? 'failed' : 'running';
    case 'ok':
      if (lastRunFailed(lastRun)) return 'failed';
      return lastRun?.outcome === 'refused' ? 'retried' : 'ok';
    default:
      return liveness.state;
  }
}

/**
 * When the row says it last ran: the last run, when the row's state is that run's (a failed or
 * refused one the ticks since haven't superseded); else the last tick, the start of the tick still
 * running, or none. A state the open run set is dated by it: a running chain by its start, a quiet
 * or stopped one by its last step's end.
 */
export function cronJobAt(
  liveness: CronLiveness,
  lastRun: CronLastRun,
  state: JobState,
  open: CronOpenRun | null = null,
): number | null {
  // The open run's own state is dated by the run: a running chain from its start, a quiet or stopped
  // one from its last word (*No word since 02:40*).
  if (open !== null && state === foldCardState(CHAIN_CARD_STATE[open.liveness])) {
    return open.liveness === 'running' ? open.startedAt : open.progressAt;
  }
  if (lastRun !== null && (state === 'failed' || state === 'retried')) {
    if (liveness.state === 'running' || liveness.state === 'ok') return lastRun.startedAt;
  }
  if (liveness.state === 'running' || liveness.state === 'killed') return liveness.since;
  if (liveness.state === 'never') return null;
  return liveness.lastTickAt;
}

/**
 * **Machinery's own cron card** (B01-8b-2): the Overview's reading, with one difference the governor
 * ruled (2026-11-28) — a run cut off mid-way is drawn as its own state (*Cut off*), where the
 * Overview's row folds it into `failed`. Cut off is a tick the rule calls killed now, or a last run
 * recorded killed that no later run has superseded; everything else is {@link cronJobState}'s answer,
 * so the card, the lane and the Overview agree on every other state at the same `now`.
 */
export type CronCardState = JobState | 'killed';

/**
 * The card's states worst first: {@link JOB_STATES} with `killed` just ahead of `failed` (a cut-off
 * run is the newer, more particular fact; a stalled cron outranks both, as 8b-2's card had it).
 */
export const CARD_STATES = [
  'stalled',
  'killed',
  'failed',
  'late',
  'retried',
  'running',
  'ok',
  'never',
] as const satisfies readonly CronCardState[];

/** The worse of two card states, by {@link CARD_STATES}. */
export function worseCardState(a: CronCardState, b: CronCardState): CronCardState {
  return CARD_STATES.indexOf(b) < CARD_STATES.indexOf(a) ? b : a;
}

/**
 * **The one combining rule** (B01-8c-2): the heartbeat's card state (8b-2's), and — for a chained job
 * with an open run — the worse of that and what the chain says ({@link CHAIN_CARD_STATE}). So a quiet
 * chain reads *late* though its heartbeat is *ok*, a stopped one *Cut off*, and a running one
 * *Running*; a heartbeat already worse (stalled, failed, late) keeps its word. `never` (the registry
 * walk a corpus load started, which moves no heartbeat) gives way to the chain's state.
 */
export function cronCardState(
  liveness: CronLiveness,
  lastRun: CronLastRun,
  open: CronOpenRun | null = null,
): CronCardState {
  const beat = heartbeatCardState(liveness, lastRun);
  return open === null ? beat : worseCardState(beat, CHAIN_CARD_STATE[open.liveness]);
}

function heartbeatCardState(liveness: CronLiveness, lastRun: CronLastRun): CronCardState {
  if (liveness.state === 'killed') return 'killed';
  const state = heartbeatJobState(liveness, lastRun);
  return state === 'failed' && lastRun?.outcome === 'killed' ? 'killed' : state;
}

/** The Overview's state a card state folds into (`killed` → `failed`): the one comparison point. */
export const foldCardState = (state: CronCardState): JobState =>
  state === 'killed' ? 'failed' : state;

/**
 * **The worst of a pipeline's crons** (the Imagery and Weather lanes' tails, on the server and the
 * web): each cron's {@link cronJobState} with its open run, if any, worst first by {@link JOB_STATES} (so `never` ranks below `ok`: a cron
 * not yet recorded never outranks one that is), dated by {@link cronJobAt}; among equals, the newest
 * time. No crons is `never`.
 */
export function worstCronJob(
  jobs: readonly { liveness: CronLiveness; lastRun: CronLastRun; open?: CronOpenRun | null }[],
): {
  state: JobState;
  at: number | null;
} {
  let worst: { state: JobState; at: number | null } = { state: 'never', at: null };
  for (const job of jobs) {
    const open = job.open ?? null;
    const state = cronJobState(job.liveness, job.lastRun, open);
    const at = cronJobAt(job.liveness, job.lastRun, state, open);
    const rank = JOB_STATES.indexOf(state);
    const was = JOB_STATES.indexOf(worst.state);
    if (rank < was || (rank === was && (at ?? 0) > (worst.at ?? 0))) worst = { state, at };
  }
  return worst;
}

/**
 * **Machinery's Weather lane** (B01-8c-2): the worst of its crons ({@link worstCronJob}, each with
 * its open run) — except that while the archive's season is shut, a lane with nothing that needs a
 * look (its worst `ok`, `running` or `never`) reads `seasonShut`, quiet, not amber: the four archive
 * crons tick quietly most of the year. A failure, a late or stalled cron still says so in any season
 * (the NWS alerts and hazard weather run all year).
 */
export function weatherLaneTail(
  jobs: readonly { liveness: CronLiveness; lastRun: CronLastRun; open?: CronOpenRun | null }[],
  gate: { seasonOpen: boolean },
): { state: JobState | 'seasonShut'; at: number | null } {
  const worst = worstCronJob(jobs);
  if (gate.seasonOpen) return worst;
  const quiet = worst.state === 'ok' || worst.state === 'running' || worst.state === 'never';
  return quiet ? { state: 'seasonShut', at: worst.at } : worst;
}
