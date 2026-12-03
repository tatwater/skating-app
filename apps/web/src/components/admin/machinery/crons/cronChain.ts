import { type ChainLiveness, chainLiveness } from '@skating/core';

import { shortWhen } from './cronFormat';
import { runTone } from './cronModel';
import type { CronCauseTallyView, CronRunRow, RunChainView } from './cronViews';
import { CHAIN_WORDS, RUN_OUTCOME_WORDS } from './cronWords';

/**
 * **A chained run, as the cron pieces read it** (D349) — pure. A chained job's run opens before its
 * first batch, every batch adds a step, and it closes when its last branch ends; while it is open it
 * has no end and no duration. Whether an open run is still going is core's `chainLiveness`, read on
 * the viewer's ticking clock from the chain the server sent — the one rule the card, the lane and
 * `openRun` read it by, so no threshold lives here.
 *
 * A run with no chain (`null`, or a read that doesn't send one) is every other run, drawn exactly as
 * before.
 */

/** A run's chain, or `null` for a run that isn't chained. */
export const runChain = (run: Pick<CronRunRow, 'chain'>): RunChainView | null => run.chain ?? null;

/** A run's failures by cause, `[]` when it has none (or the read doesn't send them). */
export const runCauses = (run: Pick<CronRunRow, 'causes'>): readonly CronCauseTallyView[] =>
  run.causes ?? [];

/** How many pieces of work failed, over every cause. */
export const causesTotal = (causes: readonly Pick<CronCauseTallyView, 'count'>[]): number =>
  causes.reduce((n, c) => n + (Number.isFinite(c.count) ? Math.max(0, c.count) : 0), 0);

/** Whether a run is a chain still open (`open > 0`): no end time, no duration yet. */
export const isOpenChain = (run: Pick<CronRunRow, 'chain'>): boolean => (run.chain?.open ?? 0) > 0;

/** The tone a chained run's progress is drawn in: going (live), quiet (amber), stopped (red). */
export type ChainTone = 'live' | 'warn' | 'bad' | 'quiet';

const CHAIN_TONE: Record<ChainLiveness, ChainTone> = {
  running: 'live',
  quiet: 'warn',
  stopped: 'bad',
  closed: 'quiet',
};

/** What a chained run's progress says at `now`. */
export type ChainProgress = {
  /** Core's `chainLiveness` at `now`. */
  state: ChainLiveness;
  tone: ChainTone;
  /** Its steps so far. */
  steps: number;
  /** When its last step ended. */
  progressAt: number;
  /** "Running · step 12", "Step 12 · no word since 14:02", "Cut off after step 12", "Done in 77 steps". */
  text: string;
};

/**
 * **A chained run's progress at `now`** — the words for "step 12 · no word since 14:02" — or `null`
 * for a run that isn't chained. The state is core's rule on the viewer's clock; the time is the
 * viewer's clock too (`progressAt` is a UTC instant).
 */
export function chainProgressOf(
  run: Pick<CronRunRow, 'chain'>,
  now: number,
  timeZone?: string,
): ChainProgress | null {
  const chain = runChain(run);
  if (chain === null) return null;
  const state = chainLiveness(chain, now);
  const steps = Math.max(0, chain.steps);
  const text =
    state === 'running'
      ? CHAIN_WORDS.running(steps)
      : state === 'quiet'
        ? CHAIN_WORDS.quiet(steps, shortWhen(chain.progressAt, now, timeZone))
        : state === 'stopped'
          ? CHAIN_WORDS.stopped(steps)
          : CHAIN_WORDS.done(steps);
  return { state, tone: CHAIN_TONE[state], steps, progressAt: chain.progressAt, text };
}

/**
 * The tone a run's row is drawn in. An open chain by its progress (live, quiet, stopped); a run that
 * did its work but met failures on the way amber, so *Done · 3 failed* never reads as a clean run; an
 * OK run with parts that never reported back (`counts.unreported`: the rollup's links, a flush's
 * deliveries) amber too, never the quiet of a run that had nothing to do; everything else as before
 * (`runTone`).
 */
export function runRowTone(
  run: Pick<CronRunRow, 'outcome' | 'chain' | 'causes'> & {
    counts?: CronRunRow['counts'] | undefined;
  },
  now: number,
): ChainTone {
  if (isOpenChain(run)) return (chainProgressOf(run, now) as ChainProgress).tone;
  const tone = runTone(run);
  if (tone === 'quiet' && causesTotal(runCauses(run)) > 0) return 'warn';
  if (tone === 'quiet' && (run.counts?.unreported ?? 0) > 0) return 'warn';
  return tone;
}

/**
 * **What a run's outcome cell says.** An open chain says how it is going (the page's words can't
 * know); a closed one the page's words, else *Done · 15 failed* (its steps have their own column), or
 * its failure; a run
 * cut off before it finished says so. A run that isn't chained: the page's words, the run's own, its
 * counts, or its outcome — as before.
 */
export function runOutcomeWordsAt(
  run: CronRunRow,
  now: number,
  timeZone: string | undefined,
  headlineOf: ((run: CronRunRow) => string | null) | undefined,
  plain: (run: CronRunRow) => string,
): string {
  const progress = chainProgressOf(run, now, timeZone);
  if (progress === null) return plain(run);
  if (progress.state !== 'closed') return progress.text;
  const own = headlineOf?.(run) ?? null;
  if (own !== null) return own;
  if (run.outcome === 'killed') return RUN_OUTCOME_WORDS.killed;
  if (run.outcome === 'failed') return run.error ?? RUN_OUTCOME_WORDS.failed;
  // The steps have a column of their own: the outcome says only how it ended.
  const failed = causesTotal(runCauses(run));
  return failed > 0 ? `${CHAIN_WORDS.closed} · ${CHAIN_WORDS.failed(failed)}` : CHAIN_WORDS.closed;
}

/** One gap in a log's kept lines: after the line with `afterSeq`, `count` lines weren't kept. */
export type LogGap = { afterSeq: number; count: number };

/**
 * **Where a long chained run's log left lines out.** A chained run keeps its first 200 lines and its
 * newest 100, numbered as they arrived (`seq`, never reused), so the middle it dropped is a jump in
 * `seq` between two kept lines. Read only when the run says it dropped some (`linesDropped > 0`):
 * the lines are oldest first; a gap is counted only between two lines both loaded.
 */
export function logGaps(lines: readonly { seq: number }[], linesDropped: number): LogGap[] {
  if (!(linesDropped > 0)) return [];
  const gaps: LogGap[] = [];
  for (let i = 1; i < lines.length; i++) {
    const prev = (lines[i - 1] as { seq: number }).seq;
    const next = (lines[i] as { seq: number }).seq;
    if (next - prev > 1) gaps.push({ afterSeq: prev, count: next - prev - 1 });
  }
  return gaps;
}
