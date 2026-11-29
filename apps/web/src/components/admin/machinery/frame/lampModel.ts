import { CONVEX_ACTION_LIMIT_MS, cronOpenRunAt, healthTitleOf } from '@skating/core';

import { judgedAt, laneTailAt } from '../liveness';
import type { HealthSummaryView, MachineryLanesView } from '../machineryTypes';
import { AERIAL_RUN, CORPUS_RUN, ENRICHMENT_RUN } from './frameWords';

/**
 * **What the status bar's lamp says is running** (B01-8e-2, *The lamp*) — pure.
 *
 * - **The crons**: the console's summary's `running` list (announcing actions inside the action limit,
 *   open chains), each by its title. On the browser's clock an action drops once its start passes the
 *   action limit (Convex has killed it by then, whatever the last look said), and a chain once its open
 *   run no longer reads running (`cronOpenRunAt`).
 * - **The laptop runs**: the frame's lanes' Corpus, Enrichment and Summer aerial tails, re-read on the same clock
 *   (`laneTailAt`) — only a tail that reads *running*. A tail carries when the run last reported, not
 *   when it began, so a laptop run has no *since* (`null`).
 *
 * Oldest first: the run that has been going longest leads the lamp, a laptop run after the crons. `null` while the summary isn't
 * read — the lamp draws nothing rather than guess *Nothing running*.
 */

/** One running job: its title, and when it began (`null` for a laptop run, whose start the lanes don't carry). */
export type LampRun = { key: string; title: string; since: number | null };

export type LampView = {
  /** What was running, oldest first. */
  running: LampRun[];
  /** The summary's answer time: *Updated* and the tooltip's *As of*. */
  answeredAt: number;
};

export function lampOf(
  summary: HealthSummaryView | undefined,
  lanes: MachineryLanesView | undefined,
  now: number,
  /** When the frame's held lanes are judged while their read rests (`null`: at `now`). */
  lanesJudgeAt: number | null = null,
): LampView | null {
  if (summary === undefined) return null;
  const byJob = new Map(summary.crons.map((c) => [c.job, c]));
  const crons: LampRun[] = [];
  for (const run of summary.running) {
    const cron = byJob.get(run.job);
    const open = cron?.openRun ?? null;
    const chained = open !== null && open.startedAt === run.since;
    const still = chained
      ? cronOpenRunAt(open, now)?.liveness === 'running'
      : now < run.since + CONVEX_ACTION_LIMIT_MS;
    if (still)
      crons.push({ key: run.job, title: cron?.title ?? healthTitleOf(run.job), since: run.since });
  }
  const local: LampRun[] = [];
  if (lanes !== undefined) {
    // A held answer resting on its pace is judged as of when it arrived: its heartbeats can't move.
    const at = judgedAt(lanesJudgeAt, now);
    const corpus = laneTailAt(lanes.corpus, at);
    if (corpus.state === 'running') local.push({ key: 'corpus', title: CORPUS_RUN, since: null });
    // An older server's answer may not carry the lane yet.
    if (lanes.enrichment !== undefined) {
      const enrichment = laneTailAt(lanes.enrichment, at);
      if (enrichment.state === 'running') {
        local.push({ key: 'enrichment', title: ENRICHMENT_RUN, since: null });
      }
    }
    // Summer aerial (B05-3): a build's stage at work on the laptop; an older answer carries none.
    if (lanes.aerial !== undefined) {
      const aerial = laneTailAt(lanes.aerial, at);
      if (aerial.state === 'running') local.push({ key: 'aerial', title: AERIAL_RUN, since: null });
    }
  }
  const running = [...crons, ...local]
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (a.r.since ?? Infinity) - (b.r.since ?? Infinity) || a.i - b.i)
    .map(({ r }) => r);
  return { running, answeredAt: summary.answeredAt };
}
